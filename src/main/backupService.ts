import { createHash } from 'node:crypto'
import { cp, mkdir, readdir, readFile, rm, stat, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import type { DocumentRecord, JournalRecord, CategoryRecord } from '../shared/document.js'
import type { BackupInfo } from '../shared/settings.js'
import { normalizeDocumentJson, isTiptapDocument } from '../shared/document.js'
import type { AttachmentStore } from './attachments.js'
import type { AtomicDocumentRepository } from './documentRepository.js'

/**
 * Manual and automatic backups.
 *
 * Two shapes:
 *
 * - **Archive** (`exportToFile`): one self-contained JSON file with the library
 *   and every attachment inline as base64. It survives being copied to another
 *   machine, which is what "back up my data" means for a local-first app.
 * - **Snapshot** (`createSnapshot`): a directory copy under `backups/<name>/`
 *   taken automatically. Attachments are hard-linked where the file system
 *   allows it, so a snapshot costs little more than the database itself.
 *
 * Restores merge rather than replace: records are matched by id and the newer
 * `updatedAt` wins, so importing an old backup never rolls back newer work.
 */

const ARCHIVE_FORMAT = 'shizhi-backup'
const ARCHIVE_VERSION = 1
/** Automatic snapshots kept; the oldest rolls off. */
export const MAX_SNAPSHOTS = 7

export interface BackupArchive {
  format: typeof ARCHIVE_FORMAT
  version: number
  exportedAt: string
  documents: DocumentRecord[]
  journals: JournalRecord[]
  categories: CategoryRecord[]
  /** Stored attachment file name → base64 payload. */
  attachments: Record<string, string>
}

export interface BackupServiceOptions {
  repository: AtomicDocumentRepository
  attachments?: AttachmentStore
  /** Directory holding the automatic snapshots: `<userData>/backups`. */
  backupsDir: string
}

export class BackupService {
  constructor(private readonly options: BackupServiceOptions) {}

  /** Builds the archive payload shared by the file export and the snapshots. */
  async buildArchive(): Promise<BackupArchive> {
    const snapshot = await this.options.repository.exportSnapshot()
    const attachments: Record<string, string> = {}
    const store = this.options.attachments
    if (store) {
      for (const name of await store.listFiles()) {
        const file = await store.read(`shizhi-attachment://${name}`)
        if (file) attachments[name] = file.bytes.toString('base64')
      }
    }
    return {
      format: ARCHIVE_FORMAT,
      version: ARCHIVE_VERSION,
      exportedAt: new Date().toISOString(),
      documents: snapshot.documents,
      journals: snapshot.journals,
      categories: snapshot.categories,
      attachments,
    }
  }

  async exportToFile(filePath: string): Promise<{ attachments: number }> {
    const archive = await this.buildArchive()
    await mkdir(join(filePath, '..'), { recursive: true })
    await writeFile(filePath, JSON.stringify(archive, null, 2), 'utf8')
    return { attachments: Object.keys(archive.attachments).length }
  }

  /** Reads and validates an archive file before anything is merged. */
  async readArchive(filePath: string): Promise<BackupArchive> {
    const raw = await readFile(filePath, 'utf8')
    return parseArchive(raw)
  }

  /**
   * Merges an archive back into the library.
   *
   * Attachments are rewritten into the store under fresh ids and every
   * `shizhi-attachment://` URL in the restored bodies is remapped, so an
   * archive restored on another machine still resolves its images.
   */
  async restoreArchive(archive: BackupArchive): Promise<{ documents: number; journals: number; categories: number; attachments: number }> {
    const remap = new Map<string, string>()
    let attachments = 0
    const store = this.options.attachments
    if (store) {
      for (const [name, base64] of Object.entries(archive.attachments)) {
        if (typeof base64 !== 'string' || !base64) continue
        try {
          const bytes = Buffer.from(base64, 'base64')
          const reference = await store.addNamed(bytes, name)
          remap.set(`shizhi-attachment://${name}`, reference.url)
          attachments += 1
        } catch {
          // A corrupt entry must not abort the restore of everything else.
        }
      }
    }
    const rewrite = (record: DocumentRecord | JournalRecord): DocumentRecord | JournalRecord =>
      remap.size ? { ...record, content: rewriteAttachmentUrls(record.content, remap) } : record
    const result = await this.options.repository.importSnapshot({
      documents: archive.documents.map((record) => rewrite(record) as DocumentRecord),
      journals: archive.journals.map((record) => rewrite(record) as JournalRecord),
      categories: archive.categories,
    })
    return { ...result, attachments }
  }

  /* ------------------------------------------------------------- snapshots */

  async listSnapshots(): Promise<BackupInfo[]> {
    let names: string[]
    try {
      names = await readdir(this.options.backupsDir)
    } catch {
      return []
    }
    const snapshots: BackupInfo[] = []
    for (const name of names) {
      const info = await this.readSnapshotInfo(name)
      if (info) snapshots.push(info)
    }
    return snapshots.sort((a, b) => b.name.localeCompare(a.name))
  }

  async createSnapshot(now = new Date()): Promise<BackupInfo> {
    const name = snapshotName(now)
    const target = join(this.options.backupsDir, name)
    // `recursive: false` fails when the name already exists; a second snapshot
    // in the same second would only overwrite itself with the same data.
    await mkdir(this.options.backupsDir, { recursive: true })
    await rm(target, { recursive: true, force: true })
    await mkdir(target, { recursive: true })

    const archive = await this.buildArchive()
    await writeFile(join(target, 'shizhi-backup.json'), JSON.stringify(archive, null, 2), 'utf8')

    const store = this.options.attachments
    if (store) {
      const files = join(target, 'attachments')
      await mkdir(files, { recursive: true })
      for (const fileName of Object.keys(archive.attachments)) {
        const source = join(store.directory, fileName)
        try {
          // A hard link shares the bytes; a copy is the fallback on file systems
          // that refuse it (FAT, some network drives).
          const { link } = await import('node:fs/promises')
          await link(source, join(files, fileName))
        } catch {
          try {
            await cp(source, join(files, fileName))
          } catch {
            // Missing file: the archive copy still holds the bytes.
          }
        }
      }
    }

    const stat_ = await stat(join(target, 'shizhi-backup.json'))
    await this.prune()
    return {
      name,
      createdAt: now.toISOString(),
      documents: archive.documents.length,
      journals: archive.journals.length,
      size: stat_.size,
    }
  }

  /** Snapshots are independent directories; dropping the extras is one rm each. */
  async prune(keep = MAX_SNAPSHOTS): Promise<void> {
    const snapshots = await this.listSnapshots()
    for (const snapshot of snapshots.slice(keep)) {
      await rm(join(this.options.backupsDir, snapshot.name), { recursive: true, force: true })
    }
  }

  /**
   * True when a new snapshot is due: none yet, or the newest is older than the
   * configured interval (in whole days).
   */
  async isDue(intervalDays: number, now = new Date()): Promise<boolean> {
    const snapshots = await this.listSnapshots()
    const newest = snapshots[0]
    if (!newest) return true
    const created = Date.parse(newest.createdAt)
    if (!Number.isFinite(created)) return true
    return now.getTime() - created >= Math.max(1, intervalDays) * 86_400_000
  }

  private async readSnapshotInfo(name: string): Promise<BackupInfo | null> {
    const file = join(this.options.backupsDir, name, 'shizhi-backup.json')
    try {
      const details = await stat(file)
      const parsed = JSON.parse(await readFile(file, 'utf8')) as Partial<BackupArchive>
      if (parsed.format !== ARCHIVE_FORMAT) return null
      return {
        name,
        createdAt: typeof parsed.exportedAt === 'string' ? parsed.exportedAt : name,
        documents: Array.isArray(parsed.documents) ? parsed.documents.length : 0,
        journals: Array.isArray(parsed.journals) ? parsed.journals.length : 0,
        size: details.size,
      }
    } catch {
      return null
    }
  }
}

/** `20261128-101500`, sortable and unique per second. */
function snapshotName(now: Date): string {
  const pad = (value: number): string => String(value).padStart(2, '0')
  return `${now.getFullYear()}${pad(now.getMonth() + 1)}${pad(now.getDate())}`
    + `-${pad(now.getHours())}${pad(now.getMinutes())}${pad(now.getSeconds())}`
}

/** Validates the archive shape before any record is trusted. */
export function parseArchive(raw: string): BackupArchive {
  let parsed: unknown
  try {
    parsed = JSON.parse(raw)
  } catch (error) {
    throw new Error(`备份文件不是合法 JSON：${message(error)}`)
  }
  if (!isRecord(parsed) || parsed.format !== ARCHIVE_FORMAT) {
    throw new Error('不是拾知备份文件')
  }
  if (typeof parsed.version !== 'number' || parsed.version > ARCHIVE_VERSION) {
    throw new Error('备份文件版本不受支持')
  }
  const documents = asRecordArray(parsed.documents)
  const journals = asRecordArray(parsed.journals)
  const categories = asRecordArray(parsed.categories)
  const attachments = isRecord(parsed.attachments) ? parsed.attachments : {}
  return {
    format: ARCHIVE_FORMAT,
    version: parsed.version,
    exportedAt: typeof parsed.exportedAt === 'string' ? parsed.exportedAt : new Date().toISOString(),
    documents: documents as unknown as DocumentRecord[],
    journals: journals as unknown as JournalRecord[],
    categories: categories as unknown as CategoryRecord[],
    attachments: Object.fromEntries(
      Object.entries(attachments).filter((entry): entry is [string, string] => typeof entry[1] === 'string'),
    ),
  }
}

function asRecordArray(value: unknown): Array<Record<string, unknown>> {
  return Array.isArray(value) ? value.filter(isRecord) : []
}

/**
 * Rewrites every `shizhi-attachment://` URL through the remap.
 *
 * Only nodes whose `src`/`url` attribute points into the old attachment store
 * are touched; external images keep their address.
 */
export function rewriteAttachmentUrls(
  content: unknown,
  remap: ReadonlyMap<string, string>,
): import('../shared/document.js').TiptapDocument {
  const document = normalizeDocumentJson(content)
  const visit = (node: { attrs?: Record<string, unknown> | null; content?: unknown[] }): void => {
    if (node.attrs) {
      for (const key of ['src', 'url'] as const) {
        const value = node.attrs[key]
        if (typeof value !== 'string') continue
        const replacement = remap.get(stripQuery(value))
        if (replacement) node.attrs[key] = replacement
      }
    }
    for (const child of node.content ?? []) {
      if (isRecord(child)) visit(child as { attrs?: Record<string, unknown> | null; content?: unknown[] })
    }
  }
  visit(document as { attrs?: Record<string, unknown> | null; content?: unknown[] })
  return document
}

function stripQuery(value: string): string {
  const index = value.indexOf('?')
  return index < 0 ? value : value.slice(0, index)
}

/** Stable id used to dedupe snapshots in tests and diagnostics. */
export function snapshotFingerprint(archive: BackupArchive): string {
  return createHash('sha1').update(JSON.stringify(archive)).digest('hex')
}

function message(error: unknown): string {
  return error instanceof Error ? error.message : String(error)
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

export { isTiptapDocument }
