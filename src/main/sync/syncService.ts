import { mkdir, readFile, readdir, rename, stat, writeFile } from 'node:fs/promises'
import path from 'node:path'
import os from 'node:os'
import { randomUUID } from 'node:crypto'
import type { CategoryRecord, DocumentRecord, JournalRecord, RecordKind } from '../../shared/document.js'
import type { AppSettings } from '../../shared/settings.js'
import type { SyncPeerInfo, SyncRunResult, SyncStatus } from '../../shared/api.js'
import { rewriteAttachmentUrls } from '../backupService.js'
import type { AttachmentStore } from '../attachments.js'
import type { AtomicDocumentRepository } from '../documentRepository.js'
import {
  SYNC_FORMAT,
  SYNC_VERSION,
  conflictTitle,
  parseManifest,
  recordHash,
  syncKey,
  type SyncManifest,
  type SyncManifestEntry,
} from './syncProtocol.js'

const ATTACHMENTS_DIR = 'attachments'
const DEVICES_DIR = 'devices'
const STATE_VERSION = 1

interface DeviceState {
  /** Manifest version per key that this device last saw from the peer. */
  seen: Record<string, number>
  manifestAt: string | null
}

interface SyncState {
  version: number
  deviceId: string
  /** Folder the peer/push maps belong to; switching folders resets them. */
  folder: string
  lastSyncAt: string | null
  lastError: string | null
  /** Version of each local record the last time it was written to the folder. */
  pushed: Record<string, number>
  peers: Record<string, DeviceState>
}

export interface SyncServiceOptions {
  userDataDir: string
  repository: AtomicDocumentRepository
  attachments?: AttachmentStore
  getSettings(): Promise<AppSettings>
}

/**
 * Folder synchronization.
 *
 * Every device writes its own `devices/<id>/` tree, so two machines never
 * write the same file. Peers read each other's manifests and merge by version;
 * a record both sides edited since the last pass becomes a conflict copy
 * instead of a silent last-writer-wins. Deletions travel as tombstones and move
 * the other side's copy to the trash rather than purging it.
 */
export class SyncService {
  private running: Promise<SyncRunResult> | null = null
  private stateCache: SyncState | null = null

  constructor(private readonly options: SyncServiceOptions) {}

  async status(): Promise<SyncStatus> {
    const settings = await this.options.getSettings()
    const state = await this.loadState()
    const deviceName = settings.deviceName.trim() || safeHostName()
    const peers: SyncPeerInfo[] = []
    if (settings.syncFolder) {
      for (const peer of await this.readPeerManifests(settings.syncFolder, state.deviceId)) {
        peers.push({ deviceId: peer.manifest.deviceId, deviceName: peer.manifest.deviceName, manifestAt: peer.manifest.generatedAt })
      }
    }
    return {
      enabled: settings.syncEnabled,
      folder: settings.syncFolder,
      deviceId: state.deviceId,
      deviceName,
      lastSyncAt: state.lastSyncAt,
      lastError: state.lastError,
      peers,
    }
  }

  /** Runs one pull→merge→push pass. Concurrent callers share the same run. */
  run(): Promise<SyncRunResult> {
    this.running ??= this.doRun().finally(() => {
      this.running = null
    })
    return this.running
  }

  private async doRun(): Promise<SyncRunResult> {
    const started = Date.now()
    const settings = await this.options.getSettings()
    if (!settings.syncEnabled || !settings.syncFolder) throw new Error('同步尚未启用')
    const state = await this.loadState()
    if (state.folder !== settings.syncFolder) {
      // A different folder is a different shared history.
      state.folder = settings.syncFolder
      state.peers = {}
      state.pushed = {}
    }
    const root = syncRoot(settings.syncFolder)
    const ownDir = path.join(root, DEVICES_DIR, state.deviceId)
    await mkdir(path.join(ownDir, 'records', 'documents'), { recursive: true })
    await mkdir(path.join(ownDir, 'records', 'journals'), { recursive: true })
    await mkdir(path.join(root, ATTACHMENTS_DIR), { recursive: true })

    const result: SyncRunResult = {
      applied: 0,
      conflicts: 0,
      deleted: 0,
      pushed: 0,
      pulled: 0,
      failures: 0,
      durationMs: 0,
    }

    try {
      await this.pull(settings.syncFolder, root, state, result)
      await this.push(root, ownDir, state, result)
      state.lastSyncAt = new Date().toISOString()
      state.lastError = null
      await this.saveState(state)
    } catch (error) {
      state.lastError = error instanceof Error ? error.message : String(error)
      await this.saveState(state)
      throw error
    }
    result.durationMs = Date.now() - started
    return result
  }

  /* ---------------------------------------------------------------- pull */

  private async pull(
    folder: string,
    root: string,
    state: SyncState,
    result: SyncRunResult,
  ): Promise<void> {
    const peers = await this.readPeerManifests(folder, state.deviceId)
    const localCategories = new Map<string, CategoryRecord>()
    for (const category of await this.options.repository.listCategories()) localCategories.set(category.id, category)

    for (const { manifest } of peers) {
      const peerState = state.peers[manifest.deviceId] ?? { seen: {}, manifestAt: null }
      for (const category of manifest.categories) {
        const existing = localCategories.get(category.id)
        if (existing && existing.updatedAt >= category.updatedAt) continue
        try {
          await this.options.repository.saveCategory({
            id: category.id,
            name: category.name,
            ...(category.order === undefined ? {} : { order: category.order }),
          })
          localCategories.set(category.id, category)
        } catch {
          result.failures += 1
        }
      }

      for (const [kind, entries] of [
        ['document', manifest.documents],
        ['journal', manifest.journals],
      ] as const) {
        for (const [id, entry] of Object.entries(entries)) {
          result.pulled += 1
          try {
            await this.mergeEntry(kind, id, entry, manifest.deviceId, peerState, root, result)
          } catch {
            result.failures += 1
          }
        }
      }

      for (const [id, entry] of Object.entries(manifest.documents)) peerState.seen[syncKey('document', id)] = entry.version
      for (const [id, entry] of Object.entries(manifest.journals)) peerState.seen[syncKey('journal', id)] = entry.version
      peerState.manifestAt = manifest.generatedAt
      state.peers[manifest.deviceId] = peerState
    }
  }

  private async mergeEntry(
    kind: RecordKind,
    id: string,
    entry: SyncManifestEntry,
    peerId: string,
    peerState: DeviceState,
    root: string,
    result: SyncRunResult,
  ): Promise<void> {
    const repository = this.options.repository
    const meta = await repository.getSyncMeta(kind, id)
    const local = meta && meta.deletedAt === null ? await getBody(repository, kind, id) : null

    if (entry.deletedAt) {
      if (local) {
        if (await repository.applySyncedTombstone(kind, id, entry.deletedAt)) result.deleted += 1
      }
      return
    }

    if (!local) {
      // A local tombstone wins over an older remote record: a deletion must not
      // be undone by a device that had not seen it yet.
      if (meta) return
      const remote = await this.readRemoteRecord(root, peerId, kind, id)
      if (!remote) {
        result.failures += 1
        return
      }
      await repository.applySyncedRecord(kind, await this.hydrateAttachment(remote, root))
      result.applied += 1
      return
    }

    if (entry.hash && recordHash(local.content) === entry.hash) return
    const localVersion = local.version
    const seen = peerState.seen[syncKey(kind, id)]
    const remoteChanged = seen === undefined || seen !== entry.version
    const pushed = this.stateCache?.pushed[syncKey(kind, id)]
    const localChanged = pushed !== undefined && pushed !== localVersion
    const remote = await this.readRemoteRecord(root, peerId, kind, id)
    if (!remote) {
      result.failures += 1
      return
    }

    if (localChanged && remoteChanged) {
      await this.saveConflictCopy(kind, await this.hydrateAttachment(remote, root))
      result.conflicts += 1
      return
    }
    if (remote.updatedAt > local.updatedAt) {
      await repository.applySyncedRecord(kind, await this.hydrateAttachment(remote, root))
      result.applied += 1
    }
  }

  /* ---------------------------------------------------------------- push */

  private async push(
    root: string,
    ownDir: string,
    state: SyncState,
    result: SyncRunResult,
  ): Promise<void> {
    const snapshot = await this.options.repository.exportSyncSnapshot()
    const settings = await this.options.getSettings()
    const manifest: SyncManifest = {
      format: SYNC_FORMAT,
      version: SYNC_VERSION,
      deviceId: state.deviceId,
      deviceName: settings.deviceName.trim() || safeHostName(),
      generatedAt: new Date().toISOString(),
      documents: {},
      journals: {},
      categories: snapshot.categories,
    }

    for (const document of snapshot.documents) {
      const key = syncKey('document', document.id)
      manifest.documents[document.id] = entryFor(document)
      const target = path.join(ownDir, 'records', 'documents', `${document.id}.json`)
      if (state.pushed[key] !== document.version || !(await exists(target))) {
        await atomicWriteJson(target, document)
        state.pushed[key] = document.version
        result.pushed += 1
      }
      await this.pushAttachments(document, root, result)
    }
    for (const journal of snapshot.journals) {
      const key = syncKey('journal', journal.id)
      manifest.journals[journal.id] = entryFor(journal)
      const target = path.join(ownDir, 'records', 'journals', `${journal.id}.json`)
      if (state.pushed[key] !== journal.version || !(await exists(target))) {
        await atomicWriteJson(target, journal)
        state.pushed[key] = journal.version
        result.pushed += 1
      }
      await this.pushAttachments(journal, root, result)
    }
    for (const tombstone of snapshot.tombstones) {
      const key = syncKey(tombstone.kind, tombstone.id)
      const entry: SyncManifestEntry = {
        version: tombstone.version,
        revision: 0,
        updatedAt: tombstone.deletedAt,
        deletedAt: tombstone.deletedAt,
        hash: '',
      }
      if (tombstone.kind === 'document') manifest.documents[tombstone.id] = entry
      else manifest.journals[tombstone.id] = entry
      state.pushed[key] = tombstone.version
    }

    await atomicWriteJson(path.join(ownDir, 'manifest.json'), manifest)
  }

  /* ----------------------------------------------------------- attachments */

  private async pushAttachments(
    record: DocumentRecord | JournalRecord,
    root: string,
    result: SyncRunResult,
  ): Promise<void> {
    const store = this.options.attachments
    if (!store) return
    for (const name of attachmentNames(record.content)) {
      const target = path.join(root, ATTACHMENTS_DIR, name)
      if (await exists(target)) continue
      try {
        const source = await readFile(path.join(store.directory, name))
        await mkdir(path.dirname(target), { recursive: true })
        await writeFile(target, source)
      } catch {
        result.failures += 1
      }
    }
  }

  private async hydrateAttachment(
    record: DocumentRecord | JournalRecord,
    root: string,
  ): Promise<DocumentRecord | JournalRecord> {
    const store = this.options.attachments
    if (!store) return record
    const remap = new Map<string, string>()
    for (const name of attachmentNames(record.content)) {
      const url = `shizhi-attachment://${name}`
      if (await store.read(url)) continue
      try {
        const bytes = await readFile(path.join(root, ATTACHMENTS_DIR, name))
        const reference = await store.addNamed(bytes, name)
        remap.set(url, reference.url)
      } catch {
        // The record still lands; only the image is missing.
      }
    }
    if (!remap.size) return record
    return { ...record, content: rewriteAttachmentUrls(record.content, remap) } as DocumentRecord | JournalRecord
  }

  /* -------------------------------------------------------------- conflict */

  private async saveConflictCopy(kind: RecordKind, remote: DocumentRecord | JournalRecord): Promise<void> {
    const repository = this.options.repository
    const title = conflictTitle(remote.title)
    if (kind === 'document') {
      const record = remote as DocumentRecord
      await repository.save({
        id: randomUUID(),
        title,
        categoryId: record.categoryId,
        tags: [...record.tags],
        favorite: record.favorite,
        content: record.content,
        revision: 0,
        version: 1,
        ...(record.sourceUrl ? { sourceUrl: record.sourceUrl } : {}),
      })
    } else {
      const record = remote as JournalRecord
      await repository.saveJournal({
        id: randomUUID(),
        title,
        categoryId: record.categoryId,
        content: record.content,
        revision: 0,
        version: 1,
      })
    }
  }

  /* ----------------------------------------------------------------- state */

  private get statePath(): string {
    return path.join(this.options.userDataDir, 'shizhi-sync-state.json')
  }

  private async loadState(): Promise<SyncState> {
    if (this.stateCache) return this.stateCache
    let state: SyncState = {
      version: STATE_VERSION,
      deviceId: randomUUID(),
      folder: '',
      lastSyncAt: null,
      lastError: null,
      pushed: {},
      peers: {},
    }
    try {
      const parsed = JSON.parse(await readFile(this.statePath, 'utf8')) as Partial<SyncState>
      if (parsed.version === STATE_VERSION && typeof parsed.deviceId === 'string' && parsed.deviceId) {
        state = {
          version: STATE_VERSION,
          deviceId: parsed.deviceId,
          folder: typeof parsed.folder === 'string' ? parsed.folder : '',
          lastSyncAt: parsed.lastSyncAt ?? null,
          lastError: parsed.lastError ?? null,
          pushed: parsed.pushed ?? {},
          peers: parsed.peers ?? {},
        }
      }
    } catch {
      // First run or a corrupt state file: a fresh device id is safe; the next
      // pass treats every peer record as new and merges by timestamp.
    }
    this.stateCache = state
    return state
  }

  private async saveState(state: SyncState): Promise<void> {
    this.stateCache = state
    await atomicWriteJson(this.statePath, state)
  }

  private async readPeerManifests(
    folder: string,
    ownDeviceId: string,
  ): Promise<Array<{ manifest: SyncManifest }>> {
    const devicesDir = path.join(syncRoot(folder), DEVICES_DIR)
    let names: string[] = []
    try {
      names = await readdir(devicesDir)
    } catch {
      return []
    }
    const output: Array<{ manifest: SyncManifest }> = []
    for (const name of names) {
      if (name === ownDeviceId) continue
      try {
        const manifest = parseManifest(JSON.parse(await readFile(path.join(devicesDir, name, 'manifest.json'), 'utf8')))
        if (manifest) output.push({ manifest })
      } catch {
        // A half-written manifest from a peer is retried on the next pass.
      }
    }
    return output
  }

  private async readRemoteRecord(
    root: string,
    deviceId: string,
    kind: RecordKind,
    id: string,
  ): Promise<DocumentRecord | JournalRecord | null> {
    const target = path.join(root, DEVICES_DIR, deviceId, 'records', kind === 'document' ? 'documents' : 'journals', `${id}.json`)
    try {
      const parsed = JSON.parse(await readFile(target, 'utf8')) as unknown
      if (!parsed || typeof parsed !== 'object') return null
      const record = parsed as Record<string, unknown>
      if (record.id !== id) return null
      if (!record.content || typeof record.content !== 'object') return null
      return parsed as DocumentRecord | JournalRecord
    } catch {
      return null
    }
  }
}

/* --------------------------------------------------------------- helpers */

function syncRoot(folder: string): string {
  return path.join(folder, '.shizhi')
}

function entryFor(record: DocumentRecord | JournalRecord): SyncManifestEntry {
  return {
    version: record.version,
    revision: record.revision,
    updatedAt: record.updatedAt,
    deletedAt: record.deletedAt,
    hash: recordHash(record.content),
  }
}

async function getBody(
  repository: AtomicDocumentRepository,
  kind: RecordKind,
  id: string,
): Promise<DocumentRecord | JournalRecord | null> {
  return kind === 'document' ? repository.get(id) : repository.getJournal(id)
}

function attachmentNames(content: unknown): string[] {
  const names = new Set<string>()
  const visit = (node: unknown): void => {
    if (!node || typeof node !== 'object') return
    const candidate = node as { attrs?: Record<string, unknown>; content?: unknown[] }
    for (const key of ['src', 'url'] as const) {
      const value = candidate.attrs?.[key]
      if (typeof value === 'string' && value.startsWith('shizhi-attachment://')) {
        names.add(value.slice('shizhi-attachment://'.length).split('?')[0]!)
      }
    }
    candidate.content?.forEach(visit)
  }
  visit(content)
  return [...names]
}

async function atomicWriteJson(target: string, value: unknown): Promise<void> {
  await mkdir(path.dirname(target), { recursive: true })
  const temporary = `${target}.${process.pid}.${randomUUID()}.tmp`
  await writeFile(temporary, JSON.stringify(value, null, 2), 'utf8')
  await rename(temporary, target)
}

async function exists(target: string): Promise<boolean> {
  try {
    await stat(target)
    return true
  } catch {
    return false
  }
}

function safeHostName(): string {
  return os.hostname().replace(/[\\/:*?"<>|\s]+/g, '-').slice(0, 40) || 'device'
}