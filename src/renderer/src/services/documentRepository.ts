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
} from '../../../shared/document'
import { countDocumentCharacters, documentPlainText, searchSnippet } from '../../../shared/documentText'

export interface DocumentRepository {
  list(): Promise<DocumentSummary[]>
  get(id: string): Promise<DocumentRecord | null>
  save(payload: DocumentSavePayload): Promise<SaveReceipt>
  remove(id: string): Promise<void>
  listDeleted(): Promise<DocumentSummary[]>
}

export interface KnowledgeRepository extends DocumentRepository {
  listCategories(): Promise<CategoryRecord[]>
  saveCategory(payload: CategorySavePayload): Promise<CategoryRecord>
  removeCategory(id: string): Promise<void>
  reorderCategories(ids: string[]): Promise<CategoryRecord[]>
  listJournals(): Promise<JournalSummary[]>
  getJournal(id: string): Promise<JournalRecord | null>
  saveJournal(payload: JournalSavePayload): Promise<SaveReceipt>
  removeJournal(id: string): Promise<void>
  listDeletedJournals(): Promise<JournalSummary[]>
  restore(kind: RecordKind, id: string): Promise<boolean>
  purge(kind: RecordKind, id: string): Promise<void>
  listRevisions(kind: RecordKind, id: string): Promise<RevisionSummary[]>
  getRevision(kind: RecordKind, id: string, version: number): Promise<TiptapDocument | null>
  search(query: string, limit?: number): Promise<SearchHit[]>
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

const STORAGE_KEY = 'shizhi.knowledge.v2'
const LEGACY_STORAGE_KEY = 'shizhi.documents.v1'

const EMPTY_DATABASE = (): KnowledgeDatabaseV2 => ({
  schemaVersion: 2,
  documents: {},
  categories: {},
  journalEntries: {},
})

export class BrowserDocumentRepository implements KnowledgeRepository {
  constructor(private readonly storage: Storage = window.localStorage) {}

  async list(): Promise<DocumentSummary[]> {
    return activeRecords(this.readDatabase().documents).map(toDocumentSummary).sort((a, b) => b.updatedAt.localeCompare(a.updatedAt))
  }

  async listDeleted(): Promise<DocumentSummary[]> {
    const database = this.readDatabase()
    return Object.values(database.documents)
      .filter((record) => record.deletedAt !== null)
      .map((record) => toDocumentSummary(clone(record)))
      .sort((a, b) => String(b.deletedAt).localeCompare(String(a.deletedAt)))
  }

  async get(id: string): Promise<DocumentRecord | null> {
    const record = this.readDatabase().documents[id]
    return record?.deletedAt === null ? clone(record) : null
  }

  async save(payload: DocumentSavePayload): Promise<SaveReceipt> {
    const database = this.readDatabase()
    const current = database.documents[payload.id]
    // A tombstoned record never accepts a save, mirroring the main process.
    if (current && current.deletedAt !== null) {
      return { revision: current.revision, version: current.version, savedAt: current.updatedAt, created: false }
    }
    if (current && current.revision > payload.revision) {
      return { revision: current.revision, version: current.version, savedAt: current.updatedAt, created: false }
    }
    const now = new Date().toISOString()
    // Backdating only applies on creation; later edits move to the present.
    const backdated = !current && isPastTimestamp(payload.createdAt, now) ? payload.createdAt : null
    const record: DocumentRecord = {
      id: payload.id,
      title: payload.title.trim() || '无标题文档',
      categoryId: payload.categoryId,
      tags: [...payload.tags],
      favorite: payload.favorite,
      content: clone(payload.content),
      revision: payload.revision,
      version: Math.max(payload.version, (current?.version ?? 0) + 1),
      createdAt: current?.createdAt ?? backdated ?? now,
      updatedAt: backdated ?? now,
      deletedAt: null,
      sourceJournalId: payload.sourceJournalId ?? current?.sourceJournalId ?? null,
    }
    database.documents[record.id] = record
    this.writeDatabase(database)
    return { revision: record.revision, version: record.version, savedAt: record.updatedAt, created: !current }
  }

  async remove(id: string): Promise<void> {
    const database = this.readDatabase()
    const current = database.documents[id]
    if (!current || current.deletedAt !== null) return
    const now = new Date().toISOString()
    database.documents[id] = {
      ...current,
      version: current.version + 1,
      updatedAt: now,
      deletedAt: now,
    }
    this.writeDatabase(database)
  }

  async listCategories(): Promise<CategoryRecord[]> {
    return activeRecords(this.readDatabase().categories).sort(compareCategories)
  }

  async saveCategory(payload: CategorySavePayload): Promise<CategoryRecord> {
    const name = payload.name.trim()
    if (!name) throw new TypeError('Category name must not be empty')
    if (name.length > 80) throw new TypeError('Category name must not exceed 80 characters')
    const database = this.readDatabase()
    const id = payload.id ?? crypto.randomUUID()
    const current = database.categories[id]
    const now = new Date().toISOString()
    const record: CategoryRecord = {
      id,
      name,
      order: payload.order ?? current?.order ?? nextCategoryOrder(database.categories),
      createdAt: current?.createdAt ?? now,
      updatedAt: now,
      deletedAt: null,
    }
    database.categories[id] = record
    this.writeDatabase(database)
    return clone(record)
  }

  async reorderCategories(ids: string[]): Promise<CategoryRecord[]> {
    const database = this.readDatabase()
    const now = new Date().toISOString()
    const seen = new Set<string>()
    let position = 0
    for (const id of ids) {
      const current = database.categories[id]
      if (!current || current.deletedAt !== null || seen.has(id)) continue
      seen.add(id)
      database.categories[id] = { ...current, order: position, updatedAt: now }
      position += 1
    }
    this.writeDatabase(database)
    return activeRecords(database.categories).sort(compareCategories)
  }

  async removeCategory(id: string): Promise<void> {
    const database = this.readDatabase()
    const current = database.categories[id]
    if (!current || current.deletedAt !== null) return
    const now = new Date().toISOString()
    database.categories[id] = { ...current, updatedAt: now, deletedAt: now }
    for (const document of Object.values(database.documents)) {
      if (document.categoryId === id && document.deletedAt === null) {
        document.categoryId = null
        document.version += 1
        document.updatedAt = now
      }
    }
    for (const journal of Object.values(database.journalEntries)) {
      if (journal.categoryId === id && journal.deletedAt === null) {
        journal.categoryId = null
        journal.version += 1
        journal.updatedAt = now
      }
    }
    this.writeDatabase(database)
  }

  async listJournals(): Promise<JournalSummary[]> {
    return activeRecords(this.readDatabase().journalEntries).map(toJournalSummary).sort((a, b) => b.updatedAt.localeCompare(a.updatedAt))
  }

  async listDeletedJournals(): Promise<JournalSummary[]> {
    const database = this.readDatabase()
    return Object.values(database.journalEntries)
      .filter((record) => record.deletedAt !== null)
      .map((record) => toJournalSummary(clone(record)))
      .sort((a, b) => String(b.deletedAt).localeCompare(String(a.deletedAt)))
  }

  async getJournal(id: string): Promise<JournalRecord | null> {
    const record = this.readDatabase().journalEntries[id]
    return record?.deletedAt === null ? clone(record) : null
  }

  async saveJournal(payload: JournalSavePayload): Promise<SaveReceipt> {
    const database = this.readDatabase()
    const current = database.journalEntries[payload.id]
    // A tombstoned entry never accepts a save, mirroring the main process.
    if (current && current.deletedAt !== null) {
      return { revision: current.revision, version: current.version, savedAt: current.updatedAt, created: false }
    }
    if (current && current.revision > payload.revision) {
      return { revision: current.revision, version: current.version, savedAt: current.updatedAt, created: false }
    }
    const now = new Date().toISOString()
    // Same rule as documents: the first save may carry the day the entry was
    // written on; later edits move to the present.
    const backdated = !current && isPastTimestamp(payload.createdAt, now) ? payload.createdAt : null
    const record: JournalRecord = {
      id: payload.id,
      title: payload.title.trim() || '无标题日志',
      content: clone(payload.content),
      categoryId: payload.categoryId,
      revision: payload.revision,
      version: Math.max(payload.version, (current?.version ?? 0) + 1),
      createdAt: current?.createdAt ?? backdated ?? now,
      updatedAt: backdated ?? now,
      deletedAt: null,
      documentId: payload.documentId ?? current?.documentId ?? null,
    }
    database.journalEntries[record.id] = record
    this.writeDatabase(database)
    return { revision: record.revision, version: record.version, savedAt: record.updatedAt, created: !current }
  }

  async removeJournal(id: string): Promise<void> {
    const database = this.readDatabase()
    const current = database.journalEntries[id]
    if (!current || current.deletedAt !== null) return
    const now = new Date().toISOString()
    database.journalEntries[id] = {
      ...current,
      version: current.version + 1,
      updatedAt: now,
      deletedAt: now,
    }
    this.writeDatabase(database)
  }

  async restore(kind: RecordKind, id: string): Promise<boolean> {
    const database = this.readDatabase()
    const collection = kind === 'document' ? database.documents : database.journalEntries
    const current = collection[id]
    if (!current || current.deletedAt === null) return false
    const now = new Date().toISOString()
    collection[id] = { ...current, version: current.version + 1, updatedAt: now, deletedAt: null }
    this.writeDatabase(database)
    return true
  }

  async purge(kind: RecordKind, id: string): Promise<void> {
    const database = this.readDatabase()
    const collection = kind === 'document' ? database.documents : database.journalEntries
    const current = collection[id]
    if (!current || current.deletedAt === null) return
    delete collection[id]
    this.writeDatabase(database)
  }

  /** Browser mode keeps no history; the version list is always empty. */
  async listRevisions(_kind: RecordKind, _id: string): Promise<RevisionSummary[]> {
    return []
  }

  async getRevision(_kind: RecordKind, _id: string, _version: number): Promise<TiptapDocument | null> {
    return null
  }

  async search(query: string, limit = 40): Promise<SearchHit[]> {
    const needle = query.trim().toLocaleLowerCase('zh-CN')
    if (!needle) return []
    const database = this.readDatabase()
    const hits: SearchHit[] = []
    for (const document of Object.values(database.documents)) {
      if (document.deletedAt !== null) continue
      const text = documentPlainText(document.content)
      const matchedTitle = document.title.toLocaleLowerCase('zh-CN').includes(needle)
        || document.tags.some((tag) => tag.toLocaleLowerCase('zh-CN').includes(needle))
      const snippet = searchSnippet(text, needle)
      if (!matchedTitle && snippet === null) continue
      hits.push({
        id: document.id,
        kind: 'document',
        title: document.title,
        snippet: snippet ?? '',
        matchedTitle,
        updatedAt: document.updatedAt,
      })
    }
    for (const journal of Object.values(database.journalEntries)) {
      if (journal.deletedAt !== null) continue
      const text = documentPlainText(journal.content)
      const matchedTitle = journal.title.toLocaleLowerCase('zh-CN').includes(needle)
      const snippet = searchSnippet(text, needle)
      if (!matchedTitle && snippet === null) continue
      hits.push({
        id: journal.id,
        kind: 'journal',
        title: journal.title,
        snippet: snippet ?? '',
        matchedTitle,
        updatedAt: journal.updatedAt,
      })
    }
    return hits.sort((a, b) => b.updatedAt.localeCompare(a.updatedAt)).slice(0, Math.max(1, limit))
  }

  private readDatabase(): KnowledgeDatabaseV2 {
    const raw = this.storage.getItem(STORAGE_KEY)
    if (!raw) return this.readLegacyDatabase()
    let parsed: unknown
    try {
      parsed = JSON.parse(raw)
    } catch (error) {
      throw new Error(`Invalid knowledge database JSON: ${error instanceof Error ? error.message : String(error)}`)
    }
    if (!isRecord(parsed) || parsed.schemaVersion !== 2) {
      throw new Error('Invalid or unsupported knowledge database')
    }
    if (!isRecord(parsed.documents) || !isRecord(parsed.categories) || !isRecord(parsed.journalEntries)) {
      throw new Error('Invalid knowledge database collections')
    }
    const database = parsed as unknown as KnowledgeDatabaseV2
    // The main process coerces missing link fields to null on read; mirror that
    // so both backends hand the renderer the same shape.
    for (const document of Object.values(database.documents)) {
      if (document.sourceJournalId === undefined) document.sourceJournalId = null
    }
    for (const journal of Object.values(database.journalEntries)) {
      if (journal.documentId === undefined) journal.documentId = null
    }
    return database
  }

  private readLegacyDatabase(): KnowledgeDatabaseV2 {
    const raw = this.storage.getItem(LEGACY_STORAGE_KEY)
    if (!raw) return EMPTY_DATABASE()
    let parsed: unknown
    try {
      parsed = JSON.parse(raw)
    } catch (error) {
      throw new Error(`Invalid legacy document database JSON: ${error instanceof Error ? error.message : String(error)}`)
    }
    if (!Array.isArray(parsed)) throw new Error('Invalid legacy document database')
    const database = EMPTY_DATABASE()
    for (const value of parsed) {
      if (!isDocumentRecord(value)) continue
      database.documents[value.id] = { ...value, categoryId: value.categoryId ?? null }
    }
    this.writeDatabase(database)
    return database
  }

  private writeDatabase(database: KnowledgeDatabaseV2): void {
    this.storage.setItem(STORAGE_KEY, JSON.stringify(database))
  }
}

function activeRecords<T extends { id: string; deletedAt: string | null }>(records: Record<string, T>): T[] {
  return Object.values(records).filter((record) => record.deletedAt === null).map(clone)
}

function toDocumentSummary(record: DocumentRecord): DocumentSummary {
  const { content, ...metadata } = record
  return {
    ...metadata,
    characters: countDocumentCharacters(content),
    excerpt: documentPlainText(content).slice(0, 120),
  }
}

function toJournalSummary(record: JournalRecord): JournalSummary {
  const { content, ...metadata } = record
  return {
    ...metadata,
    characters: countDocumentCharacters(content),
    excerpt: documentPlainText(content).slice(0, 120),
  }
}

function compareCategories(left: CategoryRecord, right: CategoryRecord): number {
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

function isDocumentRecord(value: unknown): value is DocumentRecord {
  if (!isRecord(value)) return false
  return typeof value.id === 'string' && typeof value.title === 'string' && Array.isArray(value.tags)
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

/** Future timestamps are ignored rather than rejected: the clock may be off. */
function isPastTimestamp(value: string | undefined, now: string): value is string {
  if (!value) return false
  const time = Date.parse(value)
  return Number.isFinite(time) && time <= Date.parse(now)
}

function clone<T>(value: T): T {
  return structuredClone(value)
}
