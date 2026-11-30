import { randomUUID } from 'node:crypto'
import { mkdir, readFile, rename, rm, writeFile } from 'node:fs/promises'
import path from 'node:path'
import type {
  CategoryRecord,
  CategorySavePayload,
  DocumentRecord,
  DocumentSavePayload,
  DocumentSummary,
  JournalRecord,
  JournalSavePayload,
  JournalSummary,
  RecordKind,
  RevisionSummary,
  SaveReceipt,
  SearchHit,
  TiptapDocument,
} from '../shared/document.js'
import {
  countDocumentCharacters,
  documentPlainText,
  searchSnippet,
} from '../shared/documentText.js'
import {
  validateCategorySavePayload,
  validateDocumentSavePayload,
  validateJournalSavePayload,
} from '../shared/validation.js'

/**
 * Persistence for documents, journals and categories.
 *
 * On disk the knowledge base is an index (`shizhi-documents.json`) plus one
 * file per record body under `shizhi-records/{documents,journals}/<id>.json`.
 * Earlier versions kept everything in the index, which meant every autosave
 * rewrote every document in the library and every list call shipped every body
 * over IPC. The index now holds the searchable text and no bodies, so listing
 * is cheap and saving touches one file.
 *
 * The index is still written atomically, and a record body is written before
 * the index that points at it, so a crash leaves an orphaned body rather than
 * an index entry without content.
 */

/** What the index stores per document: metadata, character count, search text. */
interface DocumentIndexEntry extends Omit<DocumentRecord, 'content'> {
  characters: number
  searchText: string
}

interface JournalIndexEntry extends Omit<JournalRecord, 'content'> {
  characters: number
  searchText: string
}

interface KnowledgeIndexFile {
  schemaVersion: 3
  documents: Record<string, DocumentIndexEntry>
  categories: Record<string, CategoryRecord>
  journalEntries: Record<string, JournalIndexEntry>
}

interface KnowledgeDatabaseV1 {
  schemaVersion: 1
  documents: Record<string, LegacyDocumentRecord>
}

interface LegacyDocumentRecord extends Omit<DocumentRecord, 'categoryId'> {
  categoryId?: string | null
}

interface KnowledgeDatabaseV2 {
  schemaVersion: 2
  documents: Record<string, DocumentRecord>
  categories: Record<string, CategoryRecord>
  journalEntries: Record<string, JournalRecord>
}

/** Retained versions per record; older ones roll off. */
export const MAX_REVISIONS = 20
/** Tombstones older than this are purged with their bodies. */
export const TRASH_RETENTION_DAYS = 30

const EMPTY_INDEX = (): KnowledgeIndexFile => ({
  schemaVersion: 3,
  documents: {},
  categories: {},
  journalEntries: {},
})

/**
 * A backdated import may not point at the future. Such a value is ignored
 * rather than rejected: a wrong system clock should not block the save.
 */
function isPastTimestamp(value: string | undefined, now: string): value is string {
  if (!value) return false
  const time = Date.parse(value)
  return Number.isFinite(time) && time <= Date.parse(now)
}

export class AtomicDocumentRepository {
  private writeQueue: Promise<void> = Promise.resolve()

  constructor(private readonly userDataDir: string) {}

  private get databasePath(): string {
    return path.join(this.userDataDir, 'shizhi-documents.json')
  }

  private get recordsDir(): string {
    return path.join(this.userDataDir, 'shizhi-records')
  }

  private recordDirectory(kind: RecordKind): string {
    return path.join(this.recordsDir, kind === 'document' ? 'documents' : 'journals')
  }

  private recordPath(kind: RecordKind, id: string): string {
    return path.join(this.recordDirectory(kind), `${id}.json`)
  }

  private revisionsPath(kind: RecordKind, id: string): string {
    return path.join(this.recordsDir, 'revisions', kind, `${id}.json`)
  }

  /* ------------------------------------------------------------------ list */

  list(): Promise<DocumentSummary[]> {
    return this.enqueue(async () => {
      const index = await this.readIndex()
      return Object.values(index.documents)
        .filter((document) => document.deletedAt === null)
        .map(toSummary)
        .sort((a, b) => b.updatedAt.localeCompare(a.updatedAt)) as DocumentSummary[]
    })
  }

  listJournals(): Promise<JournalSummary[]> {
    return this.enqueue(async () => {
      const index = await this.readIndex()
      return Object.values(index.journalEntries)
        .filter((journal) => journal.deletedAt === null)
        .map(toSummary)
        .sort((a, b) => b.updatedAt.localeCompare(a.updatedAt)) as JournalSummary[]
    })
  }

  listCategories(): Promise<CategoryRecord[]> {
    return this.enqueue(async () => {
      const index = await this.readIndex()
      // Manual order first; records written before ordering fall back to the
      // creation time so an existing library keeps its old arrangement.
      return Object.values(index.categories)
        .filter((category) => category.deletedAt === null)
        .sort(compareCategories)
    })
  }

  /** Tombstoned documents, newest deletion first. */
  listDeletedDocuments(): Promise<DocumentSummary[]> {
    return this.enqueue(async () => {
      const index = await this.readIndex()
      return Object.values(index.documents)
        .filter((document) => document.deletedAt !== null)
        .map(toSummary)
        .sort((a, b) => String(b.deletedAt).localeCompare(String(a.deletedAt))) as DocumentSummary[]
    })
  }

  listDeletedJournals(): Promise<JournalSummary[]> {
    return this.enqueue(async () => {
      const index = await this.readIndex()
      return Object.values(index.journalEntries)
        .filter((journal) => journal.deletedAt !== null)
        .map(toSummary)
        .sort((a, b) => String(b.deletedAt).localeCompare(String(a.deletedAt))) as JournalSummary[]
    })
  }

  /** Snapshot used by the trash view and by diagnostics. */
  listDeleted(): Promise<{ documents: DocumentSummary[]; journals: JournalSummary[] }> {
    return this.enqueue(async () => {
      const index = await this.readIndex()
      return {
        documents: Object.values(index.documents)
          .filter((document) => document.deletedAt !== null)
          .map(toSummary as (entry: DocumentIndexEntry) => DocumentSummary)
          .sort((a, b) => String(b.deletedAt).localeCompare(String(a.deletedAt))),
        journals: Object.values(index.journalEntries)
          .filter((journal) => journal.deletedAt !== null)
          .map(toSummary as (entry: JournalIndexEntry) => JournalSummary)
          .sort((a, b) => String(b.deletedAt).localeCompare(String(a.deletedAt))),
      }
    })
  }

  /* ------------------------------------------------------------------- get */

  get(id: string): Promise<DocumentRecord | null> {
    return this.enqueue(async () => {
      const index = await this.readIndex()
      const entry = index.documents[id]
      if (!entry || entry.deletedAt !== null) return null
      return (await this.readBody('document', entry.id)) as DocumentRecord | null
    })
  }

  getJournal(id: string): Promise<JournalRecord | null> {
    return this.enqueue(async () => {
      const index = await this.readIndex()
      const entry = index.journalEntries[id]
      if (!entry || entry.deletedAt !== null) return null
      return (await this.readBody('journal', entry.id)) as JournalRecord | null
    })
  }

  /* ------------------------------------------------------------------ save */

  save(payload: DocumentSavePayload): Promise<SaveReceipt> {
    return this.enqueue(async () => {
      const validated = validateDocumentSavePayload(payload)
      const index = await this.readIndex()
      const current = index.documents[validated.id]
      // A tombstoned record never accepts a save; it must be restored first.
      if (current && current.deletedAt !== null) {
        return {
          revision: current.revision,
          version: current.version,
          savedAt: current.updatedAt,
          created: false,
        }
      }
      if (current && current.revision > validated.revision) {
        return {
          revision: current.revision,
          version: current.version,
          savedAt: current.updatedAt,
          created: false,
        }
      }

      const now = new Date().toISOString()
      // A backdated timestamp only applies when the record is first created;
      // later edits always move updatedAt to the present.
      const backdated = !current && isPastTimestamp(validated.createdAt, now) ? validated.createdAt : null
      const createdAt = current?.createdAt ?? backdated ?? now
      const updatedAt = backdated ?? now
      const record: DocumentRecord = {
        id: validated.id,
        title: validated.title.trim() || '无标题文档',
        categoryId: validated.categoryId,
        tags: [...validated.tags],
        favorite: validated.favorite,
        content: validated.content,
        revision: validated.revision,
        version: Math.max(validated.version, (current?.version ?? 0) + 1),
        createdAt,
        updatedAt,
        deletedAt: null,
        sourceJournalId: validated.sourceJournalId ?? current?.sourceJournalId ?? null,
      }
      // Read the version being superseded *before* the new body lands: the
      // history must hold what the user had, not what they just wrote.
      const previousBody = current ? await this.tryReadBody('document', current.id) : null
      // Body first, then the index: a crash in between orphans a body (harmless)
      // instead of leaving an index entry whose content is missing.
      await this.writeBody('document', record)
      if (current) await this.appendRevision('document', current, previousBody)
      index.documents[record.id] = toIndexEntry(record) as DocumentIndexEntry
      await this.writeIndex(index)
      return { revision: record.revision, version: record.version, savedAt: updatedAt, created: !current }
    })
  }

  saveJournal(payload: JournalSavePayload): Promise<SaveReceipt> {
    return this.enqueue(async () => {
      const validated = validateJournalSavePayload(payload)
      const index = await this.readIndex()
      const current = index.journalEntries[validated.id]
      // A tombstoned entry never accepts a save: an autosave armed before the
      // delete must not resurrect it.
      if (current && current.deletedAt !== null) {
        return {
          revision: current.revision,
          version: current.version,
          savedAt: current.updatedAt,
          created: false,
        }
      }
      if (current && current.revision > validated.revision) {
        return {
          revision: current.revision,
          version: current.version,
          savedAt: current.updatedAt,
          created: false,
        }
      }

      const now = new Date().toISOString()
      // Same rule as documents: an imported entry keeps the day it was written
      // on when it is first saved, and later edits move to the present.
      const backdated = !current && isPastTimestamp(validated.createdAt, now) ? validated.createdAt : null
      const record: JournalRecord = {
        id: validated.id,
        title: validated.title.trim() || '无标题日志',
        content: validated.content,
        categoryId: validated.categoryId,
        revision: validated.revision,
        version: Math.max(validated.version, (current?.version ?? 0) + 1),
        createdAt: current?.createdAt ?? backdated ?? now,
        updatedAt: backdated ?? now,
        deletedAt: null,
        documentId: validated.documentId ?? current?.documentId ?? null,
      }
      // Same rule as documents: read the superseded body before overwriting it.
      const previousBody = current ? await this.tryReadBody('journal', current.id) : null
      await this.writeBody('journal', record)
      if (current) await this.appendRevision('journal', current, previousBody)
      index.journalEntries[record.id] = toIndexEntry(record) as JournalIndexEntry
      await this.writeIndex(index)
      return { revision: record.revision, version: record.version, savedAt: record.updatedAt, created: !current }
    })
  }

  saveCategory(payload: CategorySavePayload): Promise<CategoryRecord> {
    return this.enqueue(async () => {
      const validated = validateCategorySavePayload(payload)
      const index = await this.readIndex()
      const id = validated.id ?? randomUUID()
      const current = index.categories[id]
      const now = new Date().toISOString()
      // New categories go to the end unless a position was given.
      const order = validated.order ?? current?.order ?? nextCategoryOrder(index.categories)
      const record: CategoryRecord = {
        id,
        name: validated.name,
        order,
        createdAt: current?.createdAt ?? now,
        updatedAt: now,
        deletedAt: null,
      }
      index.categories[id] = record
      await this.writeIndex(index)
      return record
    })
  }

  /**
   * Applies a new manual order.
   *
   * Only ids that are present are touched, and any category missing from the
   * list keeps its old relative position after the ordered ones — a stale
   * renderer list must not shuffle categories the user never moved.
   */
  reorderCategories(ids: readonly string[]): Promise<CategoryRecord[]> {
    return this.enqueue(async () => {
      const index = await this.readIndex()
      const now = new Date().toISOString()
      const seen = new Set<string>()
      let position = 0
      for (const id of ids) {
        const current = index.categories[id]
        if (!current || current.deletedAt !== null || seen.has(id)) continue
        seen.add(id)
        index.categories[id] = { ...current, order: position, updatedAt: now }
        position += 1
      }
      // Categories that were not in the list keep their order values untouched;
      // they simply sort after the explicitly ordered ones.
      await this.writeIndex(index)
      return Object.values(index.categories)
        .filter((category) => category.deletedAt === null)
        .sort(compareCategories)
    })
  }

  /* ---------------------------------------------------------------- remove */

  /** Moves to the trash; the record can be restored until it is purged. */
  remove(id: string): Promise<void> {
    return this.enqueue(async () => {
      const index = await this.readIndex()
      const current = index.documents[id]
      if (!current || current.deletedAt !== null) return
      const now = new Date().toISOString()
      index.documents[id] = {
        ...current,
        version: current.version + 1,
        updatedAt: now,
        deletedAt: now,
      }
      await this.writeIndex(index)
    })
  }

  removeJournal(id: string): Promise<void> {
    return this.enqueue(async () => {
      const index = await this.readIndex()
      const current = index.journalEntries[id]
      if (!current || current.deletedAt !== null) return
      const now = new Date().toISOString()
      index.journalEntries[id] = {
        ...current,
        version: current.version + 1,
        updatedAt: now,
        deletedAt: now,
      }
      await this.writeIndex(index)
    })
  }

  removeCategory(id: string): Promise<void> {
    return this.enqueue(async () => {
      const index = await this.readIndex()
      const current = index.categories[id]
      if (!current || current.deletedAt !== null) return
      const now = new Date().toISOString()
      index.categories[id] = { ...current, updatedAt: now, deletedAt: now }
      // Unfile everything that pointed at it, so the tree never references a
      // category the user can no longer see.
      for (const [documentId, document] of Object.entries(index.documents)) {
        if (document.categoryId === id && document.deletedAt === null) {
          index.documents[documentId] = {
            ...document,
            categoryId: null,
            version: document.version + 1,
            updatedAt: now,
          }
          const body = await this.tryReadBody('document', documentId)
          if (body) {
            body.categoryId = null
            body.version = document.version + 1
            body.updatedAt = now
            await this.writeBody('document', body)
          }
        }
      }
      for (const [journalId, journal] of Object.entries(index.journalEntries)) {
        if (journal.categoryId === id && journal.deletedAt === null) {
          index.journalEntries[journalId] = {
            ...journal,
            categoryId: null,
            version: journal.version + 1,
            updatedAt: now,
          }
          const body = await this.tryReadBody('journal', journalId)
          if (body) {
            body.categoryId = null
            body.version = journal.version + 1
            body.updatedAt = now
            await this.writeBody('journal', body)
          }
        }
      }
      await this.writeIndex(index)
    })
  }

  /* ----------------------------------------------------------------- trash */

  restore(kind: RecordKind, id: string): Promise<boolean> {
    return this.enqueue(async () => {
      const index = await this.readIndex()
      const collection = kind === 'document' ? index.documents : index.journalEntries
      const current = collection[id]
      if (!current || current.deletedAt === null) return false
      const now = new Date().toISOString()
      collection[id] = {
        ...current,
        version: current.version + 1,
        updatedAt: now,
        deletedAt: null,
      }
      const body = await this.tryReadBody(kind, id)
      if (body) {
        body.version = current.version + 1
        body.updatedAt = now
        body.deletedAt = null
        await this.writeBody(kind, body)
      }
      await this.writeIndex(index)
      return true
    })
  }
  /** Deletes a tombstoned record and its history for good. */
  purge(kind: RecordKind, id: string): Promise<void> {
    return this.enqueue(async () => {
      const index = await this.readIndex()
      const collection = kind === 'document' ? index.documents : index.journalEntries
      const current = collection[id]
      // Only a record already in the trash can be purged; this keeps a stray
      // call from destroying live content.
      if (!current || current.deletedAt === null) return
      delete collection[id]
      await this.writeIndex(index)
      await rm(this.recordPath(kind, id), { force: true })
      await rm(this.revisionsPath(kind, id), { force: true })
    })
  }

  purgeExpired(today = new Date()): Promise<number> {
    return this.enqueue(async () => {
      const index = await this.readIndex()
      const cutoff = new Date(today.getTime() - TRASH_RETENTION_DAYS * 86_400_000).toISOString()
      let purged = 0
      for (const kind of ['document', 'journal'] as const) {
        const collection = kind === 'document' ? index.documents : index.journalEntries
        for (const [id, record] of Object.entries(collection)) {
          if (record.deletedAt === null) continue
          if (record.deletedAt >= cutoff) continue
          delete collection[id]
          await rm(this.recordPath(kind, id), { force: true })
          await rm(this.revisionsPath(kind, id), { force: true })
          purged += 1
        }
      }
      if (purged) await this.writeIndex(index)
      return purged
    })
  }

  /* --------------------------------------------------------------- history */

  /** Metadata of retained versions, newest first. */
  async listRevisions(kind: RecordKind, id: string): Promise<RevisionSummary[]> {
    const versions = await this.readRevisions(kind, id)
    return versions
      .map((entry) => ({
        version: entry.version,
        savedAt: entry.savedAt,
        title: entry.title,
        characters: countDocumentCharacters(entry.content),
      }))
      .sort((a, b) => b.savedAt.localeCompare(a.savedAt))
  }

  /** Body of one retained version, for preview or restore. */
  async getRevision(kind: RecordKind, id: string, version: number): Promise<TiptapDocument | null> {
    const versions = await this.readRevisions(kind, id)
    return versions.find((entry) => entry.version === version)?.content ?? null
  }

  /* ---------------------------------------------------------------- search */

  /**
   * Substring search over titles, tags and bodies.
   *
   * The body text lives in the index, so this never opens a record file. Both
   * the query and the stored text are lower-cased with `zh-CN` collation,
   * which is what makes a Chinese phrase match without tokenisation.
   */
  search(query: string, limit = 40): Promise<SearchHit[]> {
    return this.enqueue(async () => {
      const needle = query.trim().toLocaleLowerCase('zh-CN')
      if (!needle) return []
      const index = await this.readIndex()
      const hits: SearchHit[] = []
      const collect = <T extends DocumentIndexEntry | JournalIndexEntry>(
        kind: RecordKind,
        entries: Record<string, T>,
      ): void => {
        for (const entry of Object.values(entries)) {
          if (entry.deletedAt !== null) continue
          const matchedTitle = entry.title.toLocaleLowerCase('zh-CN').includes(needle)
          const matchedTag = kind === 'document'
            && (entry as DocumentIndexEntry).tags.some((tag) => tag.toLocaleLowerCase('zh-CN').includes(needle))
          const snippet = matchedTitle || matchedTag ? null : searchSnippet(entry.searchText, needle)
          if (!matchedTitle && !matchedTag && snippet === null) continue
          hits.push({
            id: entry.id,
            kind,
            title: entry.title,
            snippet: snippet ?? (matchedTag ? entry.searchText.slice(0, 120) : ''),
            matchedTitle: matchedTitle || matchedTag,
            updatedAt: entry.updatedAt,
          })
        }
      }
      collect('document', index.documents)
      collect('journal', index.journalEntries)
      return hits
        .sort((a, b) => b.updatedAt.localeCompare(a.updatedAt))
        .slice(0, Math.max(1, Math.min(200, limit)))
    })
  }

  /* -------------------------------------------------------------- backups */

  /** Whole library including bodies, for the backup writer. */
  exportSnapshot(): Promise<{
    documents: DocumentRecord[]
    categories: CategoryRecord[]
    journals: JournalRecord[]
  }> {
    return this.enqueue(async () => {
      const index = await this.readIndex()
      const documents: DocumentRecord[] = []
      for (const entry of Object.values(index.documents)) {
        if (entry.deletedAt !== null) continue
        const body = await this.tryReadBody('document', entry.id)
        if (body) documents.push(body)
      }
      const journals: JournalRecord[] = []
      for (const entry of Object.values(index.journalEntries)) {
        if (entry.deletedAt !== null) continue
        const body = await this.tryReadBody('journal', entry.id)
        if (body) journals.push(body)
      }
      return {
        documents,
        categories: Object.values(index.categories).filter((category) => category.deletedAt === null),
        journals,
      }
    })
  }

  /**
   * Merges a backup into the library.
   *
   * Anything newer on disk wins, so restoring an old snapshot never rolls back
   * later work. Imported records keep their ids, which lets overlapping
   * documents collapse instead of duplicating.
   */
  importSnapshot(snapshot: {
    documents?: DocumentRecord[]
    categories?: CategoryRecord[]
    journals?: JournalRecord[]
  }): Promise<{ documents: number; categories: number; journals: number }> {
    return this.enqueue(async () => {
      const index = await this.readIndex()
      let documents = 0
      let categories = 0
      let journals = 0

      for (const category of snapshot.categories ?? []) {
        const validated = validateCategorySavePayload({ id: category.id, name: category.name, order: category.order })
        const current = index.categories[validated.id!]
        const createdAt = expectTimestamp(category.createdAt, 'category createdAt')
        const updatedAt = expectTimestamp(category.updatedAt, 'category updatedAt')
        if (current && current.updatedAt >= updatedAt) continue
        index.categories[validated.id!] = {
          id: validated.id!,
          name: validated.name,
          ...(validated.order === undefined ? {} : { order: validated.order }),
          createdAt,
          updatedAt,
          deletedAt: null,
        }
        categories += 1
      }

      for (const document of snapshot.documents ?? []) {
        const record = expectDocumentRecord(document)
        const current = index.documents[record.id]
        if (current && current.updatedAt >= record.updatedAt && current.deletedAt === null) continue
        await this.writeBody('document', record)
        index.documents[record.id] = toIndexEntry(record) as DocumentIndexEntry
        documents += 1
      }

      for (const journal of snapshot.journals ?? []) {
        const record = expectJournalRecord(journal)
        const current = index.journalEntries[record.id]
        if (current && current.updatedAt >= record.updatedAt && current.deletedAt === null) continue
        await this.writeBody('journal', record)
        index.journalEntries[record.id] = toIndexEntry(record) as JournalIndexEntry
        journals += 1
      }

      if (documents || categories || journals) await this.writeIndex(index)
      return { documents, categories, journals }
    })
  }

  /* ------------------------------------------------------------- internals */

  private async readBody(kind: RecordKind, id: string): Promise<DocumentRecord | null>
  private async readBody(kind: RecordKind, id: string): Promise<JournalRecord | null>
  private async readBody(kind: RecordKind, id: string): Promise<DocumentRecord | JournalRecord | null> {
    const body = await this.tryReadBody(kind, id)
    if (body) return body
    // The body file is missing although the index lists it: report it as absent
    // rather than fabricating an empty document over the user's entry.
    throw new Error(`记录内容缺失：${id}`)
  }

  private async tryReadBody(kind: RecordKind, id: string): Promise<DocumentRecord | null>
  private async tryReadBody(kind: RecordKind, id: string): Promise<JournalRecord | null>
  private async tryReadBody(kind: RecordKind, id: string): Promise<DocumentRecord | JournalRecord | null> {
    let raw: string
    try {
      raw = await readFile(this.recordPath(kind, id), 'utf8')
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === 'ENOENT') return null
      throw error
    }
    const parsed = JSON.parse(raw) as unknown
    return kind === 'document' ? expectDocumentRecord(parsed) : expectJournalRecord(parsed)
  }

  private async writeBody(kind: RecordKind, record: DocumentRecord | JournalRecord): Promise<void> {
    await mkdir(this.recordDirectory(kind), { recursive: true })
    await atomicWrite(this.recordPath(kind, record.id), JSON.stringify(record, null, 2))
  }

  private async readRevisions(
    kind: RecordKind,
    id: string,
  ): Promise<Array<{ version: number; savedAt: string; title: string; content: TiptapDocument }>> {
    let raw: string
    try {
      raw = await readFile(this.revisionsPath(kind, id), 'utf8')
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === 'ENOENT') return []
      throw error
    }
    try {
      const parsed = JSON.parse(raw) as unknown
      if (!Array.isArray(parsed)) return []
      return parsed.flatMap((entry) => {
        if (!isRecord(entry) || typeof entry.version !== 'number' || typeof entry.savedAt !== 'string') return []
        if (typeof entry.title !== 'string' || !isTiptap(entry.content)) return []
        return [{ version: entry.version, savedAt: entry.savedAt, title: entry.title, content: entry.content }]
      })
    } catch {
      return []
    }
  }

  /** Stores the version being replaced, keeping only the newest `MAX_REVISIONS`. */
  private async appendRevision(
    kind: RecordKind,
    previous: DocumentIndexEntry | JournalIndexEntry,
    body: DocumentRecord | JournalRecord | null,
  ): Promise<void> {
    // The body read above already holds the content being superseded; a save
    // that races a missing file simply skips keeping this version.
    if (!body) return
    const revisions = await this.readRevisions(kind, previous.id)
    // Two saves of the same revision (autosave retry) must not stack duplicates.
    if (revisions.some((entry) => entry.version === previous.version)) return
    revisions.push({
      version: previous.version,
      savedAt: previous.updatedAt,
      title: previous.title,
      content: body.content,
    })
    revisions.sort((a, b) => b.savedAt.localeCompare(a.savedAt))
    const kept = revisions.slice(0, MAX_REVISIONS)
    const target = this.revisionsPath(kind, previous.id)
    await mkdir(path.dirname(target), { recursive: true })
    await atomicWrite(target, JSON.stringify(kept))
  }

  private async readIndex(): Promise<KnowledgeIndexFile> {
    let raw: string
    try {
      raw = await readFile(this.databasePath, 'utf8')
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === 'ENOENT') return EMPTY_INDEX()
      throw error
    }

    let parsed: unknown
    try {
      parsed = JSON.parse(raw)
    } catch {
      throw new Error('Invalid shizhi document database JSON')
    }
    if (!isRecord(parsed)) throw new Error('Invalid shizhi document database')

    if (parsed.schemaVersion === 1) {
      const migrated = migrateV1Database(parsed)
      // Keep the original next to the new index: it is the only complete copy
      // until every body has been written out.
      await this.backupLegacyFile(1)
      return this.writeMigratedBodies(migrated)
    }
    if (parsed.schemaVersion === 2) {
      const migrated = validateV2Database(parsed)
      await this.backupLegacyFile(2)
      return this.writeMigratedBodies(migrated)
    }
    if (parsed.schemaVersion !== 3) {
      throw new Error(`Unsupported shizhi database schema: ${String(parsed.schemaVersion)}`)
    }
    return validateV3Index(parsed)
  }

  private async writeIndex(index: KnowledgeIndexFile): Promise<void> {
    await mkdir(this.userDataDir, { recursive: true })
    await atomicWrite(this.databasePath, JSON.stringify(index, null, 2))
  }

  private async backupLegacyFile(version: 1 | 2): Promise<void> {
    try {
      await rename(this.databasePath, `${this.databasePath}.v${version}.bak`)
    } catch {
      // The original is still on disk; the migration writes a new index over it
      // atomically. A failed rename only costs the extra copy.
    }
  }

  private async writeMigratedBodies(database: KnowledgeDatabaseV2): Promise<KnowledgeIndexFile> {
    const index = EMPTY_INDEX()
    for (const record of Object.values(database.documents)) {
      await this.writeBody('document', record)
      index.documents[record.id] = toIndexEntry(record) as DocumentIndexEntry
    }
    for (const category of Object.values(database.categories)) {
      index.categories[category.id] = category
    }
    for (const record of Object.values(database.journalEntries)) {
      await this.writeBody('journal', record)
      index.journalEntries[record.id] = toIndexEntry(record) as JournalIndexEntry
    }
    await this.writeIndex(index)
    return index
  }

  private enqueue<T>(task: () => Promise<T>): Promise<T> {
    const result = this.writeQueue.then(task)
    this.writeQueue = result.then(
      () => undefined,
      () => undefined,
    )
    return result
  }
}

/* ----------------------------------------------------------------- helpers */

function toIndexEntry(record: DocumentRecord | JournalRecord): DocumentIndexEntry | JournalIndexEntry {
  const { content, ...metadata } = record
  return {
    ...metadata,
    characters: countDocumentCharacters(content),
    searchText: documentPlainText(content),
  } as DocumentIndexEntry | JournalIndexEntry
}

function toSummary<T extends DocumentIndexEntry | JournalIndexEntry>(entry: T): DocumentSummary | JournalSummary {
  const { searchText, ...rest } = entry
  return { ...rest, excerpt: searchText.slice(0, 120) }
}

function compareCategories(left: CategoryRecord, right: CategoryRecord): number {
  // Records without an explicit order (written before ordering existed) sort
  // after the ordered ones, by creation, so the tree stays stable.
  const leftOrder = left.order ?? Number.MAX_SAFE_INTEGER
  const rightOrder = right.order ?? Number.MAX_SAFE_INTEGER
  if (leftOrder !== rightOrder) return leftOrder - rightOrder
  return left.createdAt.localeCompare(right.createdAt)
}

function nextCategoryOrder(categories: Record<string, CategoryRecord>): number {
  let highest = -1
  for (const category of Object.values(categories)) {
    if (category.deletedAt !== null) continue
    if (typeof category.order === 'number') highest = Math.max(highest, category.order)
  }
  return highest + 1
}

async function atomicWrite(target: string, contents: string): Promise<void> {
  const temporaryPath = `${target}.${process.pid}.${randomUUID()}.tmp`
  await writeFile(temporaryPath, contents, 'utf8')
  await rename(temporaryPath, target)
}

function expectDocumentRecord(value: unknown): DocumentRecord {
  if (!isRecord(value)) throw new Error('Invalid document record')
  const content = value.content
  if (!isTiptap(content)) throw new Error('Invalid document record: content')
  try {
    const payload = validateDocumentSavePayload({
      id: value.id,
      title: value.title,
      categoryId: value.categoryId,
      tags: value.tags,
      favorite: value.favorite ?? false,
      content,
      revision: value.revision,
      version: value.version,
      ...(value.sourceJournalId === undefined || value.sourceJournalId === null
        ? {}
        : { sourceJournalId: value.sourceJournalId }),
    })
    return {
      ...payload,
      content: payload.content,
      sourceJournalId: payload.sourceJournalId ?? null,
      createdAt: expectTimestamp(value.createdAt, 'document createdAt'),
      updatedAt: expectTimestamp(value.updatedAt, 'document updatedAt'),
      deletedAt: value.deletedAt === null || value.deletedAt === undefined
        ? null
        : expectTimestamp(value.deletedAt, 'document deletedAt'),
    }
  } catch (error) {
    throw new Error(`Invalid document record: ${message(error)}`)
  }
}

function expectJournalRecord(value: unknown): JournalRecord {
  if (!isRecord(value)) throw new Error('Invalid journalEntry record')
  const content = value.content
  if (!isTiptap(content)) throw new Error('Invalid journalEntry record: content')
  try {
    const payload = validateJournalSavePayload({
      id: value.id,
      title: value.title,
      categoryId: value.categoryId,
      content,
      revision: value.revision,
      version: value.version,
      ...(value.documentId === undefined || value.documentId === null ? {} : { documentId: value.documentId }),
    })
    return {
      ...payload,
      content: payload.content,
      documentId: payload.documentId ?? null,
      createdAt: expectTimestamp(value.createdAt, 'journalEntry createdAt'),
      updatedAt: expectTimestamp(value.updatedAt, 'journalEntry updatedAt'),
      deletedAt: value.deletedAt === null || value.deletedAt === undefined
        ? null
        : expectTimestamp(value.deletedAt, 'journalEntry deletedAt'),
    }
  } catch (error) {
    throw new Error(`Invalid journalEntry record: ${message(error)}`)
  }
}

/* ------------------------------------------------------- legacy migrations */

function migrateV1Database(value: Record<string, unknown>): KnowledgeDatabaseV2 {
  if (!isRecord(value.documents)) throw new Error('Invalid legacy document database')
  const database = EMPTY_DATABASE_V2()
  for (const [key, rawRecord] of Object.entries(value.documents)) {
    const document = validatePersistedV1Document(rawRecord)
    if (document.id !== key) throw new Error('Invalid legacy document record: id mismatch')
    database.documents[key] = document
  }
  return database
}

const EMPTY_DATABASE_V2 = (): KnowledgeDatabaseV2 => ({
  schemaVersion: 2,
  documents: {},
  categories: {},
  journalEntries: {},
})

function validateV2Database(value: Record<string, unknown>): KnowledgeDatabaseV2 {
  if (!isRecord(value.documents)) throw new Error('Invalid document database: documents')
  if (!isRecord(value.categories)) throw new Error('Invalid document database: categories')
  if (!isRecord(value.journalEntries)) throw new Error('Invalid document database: journalEntries')
  const database = EMPTY_DATABASE_V2()
  for (const collection of ['documents', 'categories', 'journalEntries'] as const) {
    const collectionValue = value[collection]
    if (!isRecord(collectionValue)) throw new Error(`Invalid document database: ${collection}`)
    for (const [key, rawRecord] of Object.entries(collectionValue)) {
      if (collection === 'documents') {
        const record = expectDocumentRecord(rawRecord)
        if (record.id !== key) throw new Error('Invalid document record: id mismatch')
        database.documents[key] = record
      } else if (collection === 'categories') {
        const record = expectCategoryRecord(rawRecord)
        if (record.id !== key) throw new Error('Invalid category record: id mismatch')
        database.categories[key] = record
      } else {
        const record = expectJournalRecord(rawRecord)
        if (record.id !== key) throw new Error('Invalid journalEntry record: id mismatch')
        database.journalEntries[key] = record
      }
    }
  }
  return database
}

function validatePersistedV1Document(value: unknown): DocumentRecord {
  if (!isRecord(value)) throw new Error('Invalid document record')
  try {
    const payload = validateDocumentSavePayload({
      id: value.id,
      title: value.title,
      categoryId: value.categoryId ?? null,
      tags: value.tags,
      favorite: value.favorite ?? false,
      content: value.content,
      revision: value.revision,
      version: value.version,
      ...(value.sourceJournalId === undefined || value.sourceJournalId === null
        ? {}
        : { sourceJournalId: value.sourceJournalId }),
    })
    return {
      ...payload,
      content: payload.content,
      sourceJournalId: payload.sourceJournalId ?? null,
      createdAt: expectTimestamp(value.createdAt, 'document createdAt'),
      updatedAt: expectTimestamp(value.updatedAt, 'document updatedAt'),
      deletedAt: value.deletedAt === null || value.deletedAt === undefined
        ? null
        : expectTimestamp(value.deletedAt, 'document deletedAt'),
    }
  } catch (error) {
    throw new Error(`Invalid document record: ${message(error)}`)
  }
}

function expectCategoryRecord(value: unknown): CategoryRecord {
  if (!isRecord(value)) throw new Error('Invalid category record')
  try {
    const payload = validateCategorySavePayload({ id: value.id, name: value.name, order: value.order })
    return {
      id: payload.id!,
      name: payload.name,
      ...(payload.order === undefined ? {} : { order: payload.order }),
      createdAt: expectTimestamp(value.createdAt, 'category createdAt'),
      updatedAt: expectTimestamp(value.updatedAt, 'category updatedAt'),
      deletedAt: value.deletedAt === null || value.deletedAt === undefined
        ? null
        : expectTimestamp(value.deletedAt, 'category deletedAt'),
    }
  } catch (error) {
    throw new Error(`Invalid category record: ${message(error)}`)
  }
}

function validateV3Index(value: Record<string, unknown>): KnowledgeIndexFile {
  if (!isRecord(value.documents)) throw new Error('Invalid document database: documents')
  if (!isRecord(value.categories)) throw new Error('Invalid document database: categories')
  if (!isRecord(value.journalEntries)) throw new Error('Invalid document database: journalEntries')
  const index = EMPTY_INDEX()
  for (const [key, raw] of Object.entries(value.categories)) {
    const record = expectCategoryRecord(raw)
    if (record.id !== key) throw new Error('Invalid category record: id mismatch')
    index.categories[key] = record
  }
  for (const [key, raw] of Object.entries(value.documents)) {
    const entry = expectIndexEntry(raw, 'document')
    if (entry.id !== key) throw new Error('Invalid document index entry: id mismatch')
    index.documents[key] = entry
  }
  for (const [key, raw] of Object.entries(value.journalEntries)) {
    const entry = expectIndexEntry(raw, 'journal')
    if (entry.id !== key) throw new Error('Invalid journalEntry index entry: id mismatch')
    index.journalEntries[key] = entry
  }
  return index
}

function expectIndexEntry(value: unknown, kind: RecordKind): DocumentIndexEntry & JournalIndexEntry {
  if (!isRecord(value)) throw new Error(`Invalid ${kind} index entry`)
  const searchText = typeof value.searchText === 'string' ? value.searchText : ''
  const characters = typeof value.characters === 'number' && Number.isFinite(value.characters)
    ? Math.max(0, Math.floor(value.characters))
    : searchText.replace(/\s/g, '').length
  const metadata = { ...value, characters, searchText }
  delete (metadata as Record<string, unknown>).content
  return metadata as unknown as DocumentIndexEntry & JournalIndexEntry
}

function isTiptap(value: unknown): value is TiptapDocument {
  return isRecord(value) && value.type === 'doc' && Array.isArray(value.content)
}

function expectTimestamp(value: unknown, field: string): string {
  if (typeof value !== 'string' || Number.isNaN(Date.parse(value))) {
    throw new TypeError(`${field} must be an ISO timestamp`)
  }
  return value
}

function message(error: unknown): string {
  return error instanceof Error ? error.message : String(error)
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

export type { TiptapDocument }
