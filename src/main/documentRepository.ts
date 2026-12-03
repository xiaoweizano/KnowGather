import { randomUUID } from 'node:crypto'
import { copyFile, mkdir, readFile, rename, rm, writeFile } from 'node:fs/promises'
import path from 'node:path'
import type {
  BacklinkHit,
  CategoryRecord,
  CategorySavePayload,
  DocumentRecord,
  DocumentSavePayload,
  DocumentSummary,
  DocumentBlockList,
  JournalRecord,
  JournalSavePayload,
  JournalSummary,
  RecordKind,
  RevisionSummary,
  SaveReceipt,
  SearchCorpusEntry,
  SearchHit,
  SyncRecordMeta,
  TaskItemHit,
  TiptapDocument,
  TiptapNode,
} from '../shared/document.js'
import { assignMissingBlockIds, BLOCK_ID_ATTRIBUTE } from '../shared/blockIds.js'
import { extractWikiLinks } from '../shared/wikiLinks.js'
import { applyTaskCheck, recordTaskHits, taskSavePayload } from '../shared/taskScan.js'
import {
  isEmptySearchQuery,
  parseSearchQuery,
  scoreSearchCandidate,
  type SearchCandidate,
} from '../shared/searchQuery.js'
import {
  countDocumentCharacters,
  documentPlainText,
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
  links: string[]
}

interface JournalIndexEntry extends Omit<JournalRecord, 'content'> {
  characters: number
  searchText: string
  links: string[]
}

interface KnowledgeIndexFile {
  schemaVersion: 4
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
  schemaVersion: 4,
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
      // Every top-level block gets a stable id the first time it is saved, so
      // another document can reference it without the user doing anything.
      assignMissingBlockIds(validated.content)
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
        sourceUrl: validated.sourceUrl === undefined ? current?.sourceUrl ?? null : validated.sourceUrl,
        vaultPath: validated.vaultPath === undefined ? current?.vaultPath ?? null : validated.vaultPath,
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
      assignMissingBlockIds(validated.content)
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
        vaultPath: validated.vaultPath === undefined ? current?.vaultPath ?? null : validated.vaultPath,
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

  /** Records the Markdown-vault path without counting as a content edit. */
  setVaultPath(kind: RecordKind, id: string, vaultPath: string | null): Promise<void> {
    return this.enqueue(async () => {
      const index = await this.readIndex()
      const collection = kind === 'document' ? index.documents : index.journalEntries
      const current = collection[id]
      if (!current || current.deletedAt !== null) return
      if ((current.vaultPath ?? null) === vaultPath) return
      collection[id] = { ...current, vaultPath }
      const body = await this.tryReadBody(kind, id)
      if (body) {
        body.vaultPath = vaultPath
        await this.writeBody(kind, body)
      }
      await this.writeIndex(index)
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
   * Ranked search over titles, tags and bodies.
   *
   * The body text lives in the index, so this never opens a record file.
   * Filtering and scoring live in `shared/searchQuery.ts`, which the browser
   * fallback reuses, so the preview and the app agree on order.
   */
  search(query: string, limit = 40): Promise<SearchHit[]> {
    return this.enqueue(async () => {
      const parsed = parseSearchQuery(query)
      if (isEmptySearchQuery(parsed)) return []
      const index = await this.readIndex()
      const categories = new Map<string, string>()
      for (const category of Object.values(index.categories)) {
        if (category.deletedAt === null) categories.set(category.id, category.name)
      }

      const hits: SearchHit[] = []
      const collect = <T extends DocumentIndexEntry | JournalIndexEntry>(
        kind: RecordKind,
        entries: Record<string, T>,
      ): void => {
        for (const entry of Object.values(entries)) {
          if (entry.deletedAt !== null) continue
          const candidate: SearchCandidate = {
            id: entry.id,
            kind,
            title: entry.title,
            tags: kind === 'document' ? (entry as DocumentIndexEntry).tags : [],
            categoryId: entry.categoryId,
            favorite: kind === 'document' && (entry as DocumentIndexEntry).favorite,
            updatedAt: entry.updatedAt,
            searchText: entry.searchText,
          }
          const scored = scoreSearchCandidate(candidate, parsed, categories)
          if (!scored) continue
          hits.push({
            id: entry.id,
            kind,
            title: entry.title,
            snippet: scored.snippet,
            matchedTitle: scored.matchedTitle,
            updatedAt: entry.updatedAt,
            score: scored.score,
            match: scored.match,
            highlights: scored.highlights,
          })
        }
      }
      collect('document', index.documents)
      collect('journal', index.journalEntries)
      return hits
        .sort((a, b) => (b.score ?? 0) - (a.score ?? 0) || b.updatedAt.localeCompare(a.updatedAt))
        .slice(0, Math.max(1, Math.min(200, limit)))
    })
  }

  /* ------------------------------------------------------------- backlinks */

  /**
   * Records that point at `(kind, id)`.
   *
   * Written internal links come from the index; the journal↔document pair is
   * reported as `promoted` so the panel can show why the two are related.
   */
  backlinks(kind: RecordKind, id: string): Promise<BacklinkHit[]> {
    return this.enqueue(async () => {
      const index = await this.readIndex()
      const found = new Map<string, BacklinkHit>()
      const add = (record: BacklinkHit): void => {
        const key = `${record.kind}:${record.id}`
        const existing = found.get(key)
        // An explicit journal↔document pair is a stronger statement than a
        // written mention, so it wins when both exist.
        if (!existing || (record.relation === 'promoted' && existing.relation === 'mention')) {
          found.set(key, record)
        }
      }

      for (const entry of Object.values(index.documents)) {
        if (entry.deletedAt !== null) continue
        if (entry.links.includes(id)) {
          add({ id: entry.id, kind: 'document', title: entry.title, updatedAt: entry.updatedAt, relation: 'mention' })
        }
        if (kind === 'journal' && entry.sourceJournalId === id) {
          add({ id: entry.id, kind: 'document', title: entry.title, updatedAt: entry.updatedAt, relation: 'promoted' })
        }
      }
      for (const entry of Object.values(index.journalEntries)) {
        if (entry.deletedAt !== null) continue
        if (entry.links.includes(id)) {
          add({ id: entry.id, kind: 'journal', title: entry.title, updatedAt: entry.updatedAt, relation: 'mention' })
        }
        if (kind === 'document' && entry.documentId === id) {
          add({ id: entry.id, kind: 'journal', title: entry.title, updatedAt: entry.updatedAt, relation: 'promoted' })
        }
      }
      return [...found.values()].sort((a, b) => b.updatedAt.localeCompare(a.updatedAt))
    })
  }

  /**
   * Text for the embedding indexer.
   *
   * Reads only the index (metadata plus search text), so a full re-index never
   * opens thousands of body files.
   */
  listSearchCorpus(): Promise<SearchCorpusEntry[]> {
    return this.enqueue(async () => {
      const index = await this.readIndex()
      const corpus: SearchCorpusEntry[] = []
      for (const entry of Object.values(index.documents)) {
        if (entry.deletedAt !== null) continue
        corpus.push({
          id: entry.id,
          kind: 'document',
          title: entry.title,
          tags: [...entry.tags],
          categoryId: entry.categoryId,
          updatedAt: entry.updatedAt,
          searchText: entry.searchText,
        })
      }
      for (const entry of Object.values(index.journalEntries)) {
        if (entry.deletedAt !== null) continue
        corpus.push({
          id: entry.id,
          kind: 'journal',
          title: entry.title,
          tags: [],
          categoryId: entry.categoryId,
          updatedAt: entry.updatedAt,
          searchText: entry.searchText,
        })
      }
      return corpus
    })
  }

  /** Top-level blocks that can be referenced from another document. */
  listBlocks(kind: RecordKind, id: string): Promise<DocumentBlockList | null> {
    return this.enqueue(async () => {
      const index = await this.readIndex()
      const entry = kind === 'document' ? index.documents[id] : index.journalEntries[id]
      if (!entry || entry.deletedAt !== null) return null
      const body = await this.tryReadBody(kind, id)
      if (!body) return { kind, id, title: entry.title, blocks: [] }
      // Old records were backfilled during the v4 migration; this is a safety
      // net for a body restored from an unrelated backup.
      if (assignMissingBlockIds(body.content)) await this.writeBody(kind, body)
      const blocks = body.content.content.flatMap((node) => {
        const blockId = node.attrs?.[BLOCK_ID_ATTRIBUTE]
        if (typeof blockId !== 'string' || !blockId) return []
        const text = documentPlainText({ type: 'doc', content: [node] }).slice(0, 120)
        return [{
          blockId,
          type: node.type,
          ...(node.type === 'heading' ? { level: Number(node.attrs?.level ?? 1) } : {}),
          text: text || `[${node.type}]`,
        }]
      })
      return { kind, id, title: entry.title, blocks }
    })
  }

  /* ---------------------------------------------------------------- tasks */

  /**
   * Every checkbox item across the library, for the tasks view.
   *
   * Reads each record body once; a few hundred local records scan in well
   * under a second and the view only loads when opened. Unfinished items
   * first, then by which record changed most recently.
   */
  async listTasks(): Promise<TaskItemHit[]> {
    const [documents, journals] = await Promise.all([this.list(), this.listJournals()])
    const hits: TaskItemHit[] = []
    for (const summary of documents) {
      const record = await this.get(summary.id)
      if (record) hits.push(...recordTaskHits('document', record))
    }
    for (const summary of journals) {
      const record = await this.getJournal(summary.id)
      if (record) hits.push(...recordTaskHits('journal', record))
    }
    return hits.sort((a, b) =>
      Number(a.checked) - Number(b.checked) || b.updatedAt.localeCompare(a.updatedAt))
  }

  /**
   * Flips one checkbox found by the tasks scan and returns the updated hit.
   *
   * A stale path (the record changed since the scan) or a deleted record
   * returns null; the view then refreshes rather than writing to the wrong
   * node. A single save also bumps the record's own history, which is correct:
   * ticking a box is an edit like any other.
   */
  async toggleTask(
    kind: RecordKind,
    id: string,
    path: readonly number[],
    checked: boolean,
  ): Promise<TaskItemHit | null> {
    const record = kind === 'document' ? await this.get(id) : await this.getJournal(id)
    if (!record) return null
    const applied = applyTaskCheck(record.content, path, checked)
    if (!applied) return null
    const payload = taskSavePayload(record, kind)
    const receipt = kind === 'document'
      ? await this.save(payload as DocumentSavePayload)
      : await this.saveJournal(payload as JournalSavePayload)
    return {
      kind,
      id,
      title: record.title,
      blockId: applied.blockId,
      path: [...path],
      text: applied.text,
      checked: applied.checked,
      updatedAt: receipt.savedAt,
    }
  }

  /* ----------------------------------------------------------- attachments */

  /**
   * Where every `shizhi-attachment://` URL in the library is referenced.
   *
   * Used by the attachment library to decorate each stored file with its
   * reference count and to find orphans. Covers image and attachment nodes
   * plus external-link marks, the three places an attachment URL can appear.
   */
  async collectAttachmentUsage(): Promise<Map<string, Array<{ kind: RecordKind; id: string; title: string }>>> {
    const [documents, journals] = await Promise.all([this.list(), this.listJournals()])
    const usage = new Map<string, Array<{ kind: RecordKind; id: string; title: string }>>()
    const record = (url: string, kind: RecordKind, id: string, title: string): void => {
      const refs = usage.get(url) ?? []
      if (!refs.some((ref) => ref.id === id && ref.kind === kind)) refs.push({ kind, id, title })
      usage.set(url, refs)
    }
    for (const summary of documents) {
      const body = await this.get(summary.id)
      if (!body) continue
      for (const url of collectAttachmentUrls(body.content)) record(url, 'document', body.id, body.title)
    }
    for (const summary of journals) {
      const body = await this.getJournal(summary.id)
      if (!body) continue
      for (const url of collectAttachmentUrls(body.content)) record(url, 'journal', body.id, body.title)
    }
    return usage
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

  /* ------------------------------------------------------------------ sync */

  /** Version/deletion metadata for one record, without opening its body. */
  getSyncMeta(kind: RecordKind, id: string): Promise<SyncRecordMeta | null> {
    return this.enqueue(async () => {
      const index = await this.readIndex()
      const entry = kind === 'document' ? index.documents[id] : index.journalEntries[id]
      if (!entry) return null
      return { version: entry.version, updatedAt: entry.updatedAt, deletedAt: entry.deletedAt }
    })
  }

  /**
   * Everything folder sync pushes: live bodies plus tombstones.
   *
   * Tombstones are metadata-only; the body of a trashed record is irrelevant
   * to another device, which only needs to know the deletion happened.
   */
  exportSyncSnapshot(): Promise<{
    documents: DocumentRecord[]
    journals: JournalRecord[]
    categories: CategoryRecord[]
    tombstones: Array<{ kind: RecordKind; id: string; deletedAt: string; version: number }>
  }> {
    return this.enqueue(async () => {
      const index = await this.readIndex()
      const documents: DocumentRecord[] = []
      const journals: JournalRecord[] = []
      const tombstones: Array<{ kind: RecordKind; id: string; deletedAt: string; version: number }> = []
      for (const entry of Object.values(index.documents)) {
        if (entry.deletedAt !== null) {
          tombstones.push({ kind: 'document', id: entry.id, deletedAt: entry.deletedAt, version: entry.version })
          continue
        }
        const body = await this.tryReadBody('document', entry.id)
        if (body) documents.push(body)
      }
      for (const entry of Object.values(index.journalEntries)) {
        if (entry.deletedAt !== null) {
          tombstones.push({ kind: 'journal', id: entry.id, deletedAt: entry.deletedAt, version: entry.version })
          continue
        }
        const body = await this.tryReadBody('journal', entry.id)
        if (body) journals.push(body)
      }
      return {
        documents,
        journals,
        categories: Object.values(index.categories).filter((category) => category.deletedAt === null),
        tombstones,
      }
    })
  }

  /**
   * Writes a record received from another device.
   *
   * Versions are monotonic per library, not globally: the incoming record's
   * `version` only orders edits, so the next local version is one above both
   * sides. `updatedAt` keeps the edit time, which is what other peers compare.
   */
  applySyncedRecord(kind: RecordKind, record: DocumentRecord | JournalRecord): Promise<void> {
    return this.enqueue(async () => {
      assignMissingBlockIds(record.content)
      const index = await this.readIndex()
      const collection = kind === 'document' ? index.documents : index.journalEntries
      const current = collection[record.id]
      const next = {
        ...record,
        revision: Math.max(record.revision, current?.revision ?? 0) + 1,
        version: Math.max(record.version, current?.version ?? 0) + 1,
        deletedAt: null,
      } as DocumentRecord | JournalRecord
      await this.writeBody(kind, next)
      collection[record.id] = toIndexEntry(next) as DocumentIndexEntry | JournalIndexEntry
      await this.writeIndex(index)
    })
  }

  /** Marks a record deleted because another device deleted it. */
  applySyncedTombstone(kind: RecordKind, id: string, deletedAt: string): Promise<boolean> {
    return this.enqueue(async () => {
      const index = await this.readIndex()
      const collection = kind === 'document' ? index.documents : index.journalEntries
      const current = collection[id]
      if (!current || current.deletedAt !== null) return false
      // A local edit newer than the remote deletion is kept; the push side
      // will send it back, which is how a device wins against a stale delete.
      if (current.updatedAt > deletedAt) return false
      collection[id] = {
        ...current,
        version: current.version + 1,
        updatedAt: deletedAt,
        deletedAt,
      }
      const body = await this.tryReadBody(kind, id)
      if (body) {
        body.version = collection[id]!.version
        body.updatedAt = deletedAt
        body.deletedAt = deletedAt
        await this.writeBody(kind, body)
      }
      await this.writeIndex(index)
      return true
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
    if (parsed.schemaVersion === 3) {
      // v4 adds internal-link ids and stable block ids. The bodies are read once
      // here so an existing library can be linked and block-referenced without
      // being edited first.
      const legacy = validateIndexFile(parsed)
      await this.copyLegacyFile(3)
      return this.upgradeV3Index(legacy)
    }
    if (parsed.schemaVersion !== 4) {
      throw new Error(`Unsupported shizhi database schema: ${String(parsed.schemaVersion)}`)
    }
    return validateIndexFile(parsed)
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

  /**
   * Keeps a copy of the v3 index before writing v4.
   *
   * A copy rather than a rename: if the v4 write fails, the original stays in
   * place and the next launch can retry instead of finding no index at all.
   */
  private async copyLegacyFile(version: 3): Promise<void> {
    try {
      await copyFile(this.databasePath, `${this.databasePath}.v${version}.bak`)
    } catch {
      // The backup is a safety net, not a precondition for upgrading.
    }
  }

  private async upgradeV3Index(legacy: KnowledgeIndexFile): Promise<KnowledgeIndexFile> {
    const index = EMPTY_INDEX()
    for (const [id, category] of Object.entries(legacy.categories)) index.categories[id] = category

    for (const entry of Object.values(legacy.documents)) {
      const body = await this.tryReadBody('document', entry.id)
      if (!body) {
        // The index outlived its body; keep the entry rather than deleting a
        // record the user may still expect to see.
        index.documents[entry.id] = { ...entry, links: [...entry.links] }
        continue
      }
      if (assignMissingBlockIds(body.content)) await this.writeBody('document', body)
      index.documents[entry.id] = toIndexEntry(body) as DocumentIndexEntry
    }
    for (const entry of Object.values(legacy.journalEntries)) {
      const body = await this.tryReadBody('journal', entry.id)
      if (!body) {
        index.journalEntries[entry.id] = { ...entry, links: [...entry.links] }
        continue
      }
      if (assignMissingBlockIds(body.content)) await this.writeBody('journal', body)
      index.journalEntries[entry.id] = toIndexEntry(body) as JournalIndexEntry
    }

    await this.writeIndex(index)
    return index
  }

  private async writeMigratedBodies(database: KnowledgeDatabaseV2): Promise<KnowledgeIndexFile> {
    const index = EMPTY_INDEX()
    for (const record of Object.values(database.documents)) {
      assignMissingBlockIds(record.content)
      await this.writeBody('document', record)
      index.documents[record.id] = toIndexEntry(record) as DocumentIndexEntry
    }
    for (const category of Object.values(database.categories)) {
      index.categories[category.id] = category
    }
    for (const record of Object.values(database.journalEntries)) {
      assignMissingBlockIds(record.content)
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
    links: extractWikiLinks(content),
  } as DocumentIndexEntry | JournalIndexEntry
}

function toSummary<T extends DocumentIndexEntry | JournalIndexEntry>(entry: T): DocumentSummary | JournalSummary {
  const { searchText, links, ...rest } = entry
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
      ...(value.sourceUrl === undefined ? {} : { sourceUrl: value.sourceUrl }),
      ...(value.vaultPath === undefined ? {} : { vaultPath: value.vaultPath }),
    })
    return {
      ...payload,
      content: payload.content,
      sourceJournalId: payload.sourceJournalId ?? null,
      sourceUrl: payload.sourceUrl ?? null,
      vaultPath: payload.vaultPath ?? null,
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
      ...(value.vaultPath === undefined ? {} : { vaultPath: value.vaultPath }),
    })
    return {
      ...payload,
      content: payload.content,
      documentId: payload.documentId ?? null,
      vaultPath: payload.vaultPath ?? null,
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
      sourceUrl: payload.sourceUrl ?? null,
      vaultPath: payload.vaultPath ?? null,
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

function validateIndexFile(value: Record<string, unknown>): KnowledgeIndexFile {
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
  const links = Array.isArray(value.links)
    ? [...new Set(value.links.filter((link): link is string => typeof link === 'string' && link.length > 0))]
    : []
  const metadata: Record<string, unknown> = { ...value, characters, searchText, links }
  if (metadata.sourceUrl !== undefined && metadata.sourceUrl !== null && typeof metadata.sourceUrl !== 'string') {
    delete metadata.sourceUrl
  }
  if (metadata.vaultPath !== undefined && metadata.vaultPath !== null && typeof metadata.vaultPath !== 'string') {
    delete metadata.vaultPath
  }
  delete metadata.content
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

/** Every attachment URL referenced by one body, in document order. */
function collectAttachmentUrls(content: TiptapDocument): string[] {
  const urls = new Set<string>()
  const visit = (node: TiptapNode): void => {
    // Image nodes carry the url as `src`, attachment nodes as `url`.
    for (const candidate of [node.attrs?.url, node.attrs?.src]) {
      if (typeof candidate === 'string' && candidate.startsWith('shizhi-attachment://')) urls.add(candidate)
    }
    if (Array.isArray(node.marks)) {
      for (const mark of node.marks) {
        const href = mark.attrs?.href
        if (typeof href === 'string' && href.startsWith('shizhi-attachment://')) urls.add(href)
      }
    }
    node.content?.forEach(visit)
  }
  content.content.forEach(visit)
  return [...urls]
}
