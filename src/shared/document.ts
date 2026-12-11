export type TiptapMark = {
  type: string
  attrs?: Record<string, unknown>
}

export type TiptapNode = {
  type: string
  attrs?: Record<string, unknown> | null
  content?: TiptapNode[]
  marks?: TiptapMark[]
  text?: string
}

export type TiptapDocument = {
  type: 'doc'
  content: TiptapNode[]
}

export interface DocumentRecord {
  id: string
  title: string
  categoryId: string | null
  tags: string[]
  favorite: boolean
  content: TiptapDocument
  revision: number
  version: number
  createdAt: string
  updatedAt: string
  deletedAt: string | null
  /** Journal this document was promoted from, if any. Absent on old records. */
  sourceJournalId?: string | null
  /** Original page for a clipped link, when this document came from one. */
  sourceUrl?: string | null
  /** Relative path inside the user's Markdown vault, once exported there. */
  vaultPath?: string | null
}

/**
 * A document without its body.
 *
 * Lists, the sidebar and search results only need metadata, and sending every
 * body over IPC on each list is what made a thousand documents feel slow. The
 * body is fetched per record when it is actually opened.
 */
export type DocumentSummary = Omit<DocumentRecord, 'content'> & {
  /** Non-whitespace character count, computed when the record is written. */
  characters: number
  /** First readable characters of the body, for list previews. */
  excerpt?: string
}

export interface DocumentSavePayload {
  id: string
  title: string
  categoryId: string | null
  tags: string[]
  favorite: boolean
  content: TiptapDocument
  revision: number
  version: number
  /**
   * Backdating hint used only when the document is first created: imported
   * files carry the date they were written on. Ignored for existing records.
   */
  createdAt?: string
  sourceJournalId?: string | null
  sourceUrl?: string | null
  vaultPath?: string | null
  /** Renderer hint: this save was user-initiated, so it counts on the heatmap. */
  manual?: boolean
}

export interface CategoryRecord {
  id: string
  name: string
  /**
   * Manual position in the tree, ascending. Records written before ordering
   * existed carry no value and fall back to creation order.
   */
  order?: number
  createdAt: string
  updatedAt: string
  deletedAt: string | null
}

export interface CategorySavePayload {
  id?: string
  name: string
  order?: number
}

export interface JournalRecord {
  id: string
  title: string
  content: TiptapDocument
  categoryId: string | null
  revision: number
  version: number
  createdAt: string
  updatedAt: string
  deletedAt: string | null
  /** Library document this journal was synced to, if any. Absent on old records. */
  documentId?: string | null
  /** Relative path inside the user's Markdown vault, once exported there. */
  vaultPath?: string | null
}

/** A journal entry without its body; see `DocumentSummary`. */
export type JournalSummary = Omit<JournalRecord, 'content'> & {
  characters: number
  excerpt?: string
}

export type RecordKind = 'document' | 'journal'

/** One metadata snapshot in a record's version history. */
export interface RevisionSummary {
  version: number
  /** When this version was superseded (written). */
  savedAt: string
  title: string
  characters: number
}

/** What a full-text search returns; enough to render and open the hit. */
export interface SearchHit {
  id: string
  kind: RecordKind
  title: string
  /** Context around the first match; empty when only the title matched. */
  snippet: string
  matchedTitle: boolean
  updatedAt: string
  /** Relevance; higher first. Absent on hits from older renderers. */
  score?: number
  /** Where the query hit, so the list can label the result. */
  match?: 'title' | 'tag' | 'body' | 'filter'
  /** Match ranges relative to `snippet`, for safe highlighting. */
  highlights?: Array<{ start: number; end: number }>
}

/** One record that links to the open one. */
export interface BacklinkHit {
  id: string
  kind: RecordKind
  title: string
  updatedAt: string
  /** `mention` is a written internal link; `promoted` is the journal↔document pair. */
  relation: 'mention' | 'promoted'
}

/** A named search shown under the sidebar search box. */
export interface SavedSearchView {
  id: string
  name: string
  query: string
  createdAt: string
}

/** Index text for one record, used to build or refresh embedding vectors. */
export interface SearchCorpusEntry {
  id: string
  kind: RecordKind
  title: string
  tags: string[]
  categoryId: string | null
  updatedAt: string
  searchText: string
}

/** One semantic search result, already ranked by cosine similarity. */
export interface SemanticHit {
  id: string
  kind: RecordKind
  title: string
  snippet: string
  /** Cosine similarity, 0..1 for normalized vectors. */
  score: number
  updatedAt: string
}

/** One referenceable top-level block. */
export interface DocumentBlockSummary {
  blockId: string
  type: string
  /** Heading level, when the block is a heading. */
  level?: number
  /** Plain text, trimmed and shortened for a picker. */
  text: string
}

/** Blocks of one record, for the block-reference picker. */
export interface DocumentBlockList {
  kind: RecordKind
  id: string
  title: string
  blocks: DocumentBlockSummary[]
}

/** One checkbox item found across the library, for the tasks view. */
export interface TaskItemHit {
  kind: RecordKind
  id: string
  title: string
  /** The owning `taskList` block's stable id, for scrolling to it when opened. */
  blockId: string
  /** Index path from the document root to the item node; a toggle re-walks it. */
  path: number[]
  text: string
  checked: boolean
  updatedAt: string
}

/** Minimal metadata the folder-sync merge needs for one record. */
export interface SyncRecordMeta {
  version: number
  updatedAt: string
  deletedAt: string | null
}

export interface JournalSavePayload {
  id: string
  title: string
  content: TiptapDocument
  categoryId: string | null
  revision: number
  version: number
  /**
   * Backdating hint used only when the journal is first created: an imported
   * file carries the day it was written on. Ignored for existing records.
   */
  createdAt?: string
  documentId?: string | null
  vaultPath?: string | null
  /** Renderer hint: this save was user-initiated, so it counts on the heatmap. */
  manual?: boolean
}

export interface SaveReceipt {
  revision: number
  version: number
  /** When the record was actually written; equals an import's backdated time. */
  savedAt: string
  /** True when this save created the record rather than updating it. */
  created?: boolean
}

export interface AttachmentReference {
  id: string
  name: string
  mimeType: string
  size: number
  url: `shizhi-attachment://${string}`
}

/** One stored attachment file, for the attachment library. */
export interface AttachmentInventoryItem {
  url: string
  mimeType: string
  /** Bytes on disk. */
  size: number
  modifiedAt: string
  /** Records that reference this file; empty means the file is orphaned. */
  usedBy: Array<{ kind: RecordKind; id: string; title: string }>
}

export const EMPTY_DOCUMENT: TiptapDocument = {
  type: 'doc',
  content: [{ type: 'paragraph' }],
}

export function cloneDocumentJson(content: TiptapDocument): TiptapDocument {
  return JSON.parse(JSON.stringify(content)) as TiptapDocument
}

export function normalizeDocumentJson(input: unknown): TiptapDocument {
  if (!isTiptapDocument(input)) {
    throw new TypeError('Invalid Tiptap document JSON')
  }
  return cloneDocumentJson(input)
}

export function createDocumentRecord(input: {
  id: string
  title: string
  categoryId?: string | null
  content: TiptapDocument
  tags?: string[]
  favorite?: boolean
  now?: string
  sourceJournalId?: string | null
  sourceUrl?: string | null
  vaultPath?: string | null
}): DocumentRecord {
  const now = input.now ?? new Date().toISOString()
  return {
    id: input.id,
    title: input.title.trim() || '无标题文档',
    categoryId: input.categoryId ?? null,
    tags: input.tags ? [...input.tags] : [],
    favorite: input.favorite ?? false,
    content: normalizeDocumentJson(input.content),
    revision: 0,
    version: 1,
    createdAt: now,
    updatedAt: now,
    deletedAt: null,
    sourceJournalId: input.sourceJournalId ?? null,
    sourceUrl: input.sourceUrl ?? null,
    vaultPath: input.vaultPath ?? null,
  }
}

export function isTiptapDocument(value: unknown): value is TiptapDocument {
  if (!isRecord(value) || value.type !== 'doc' || !Array.isArray(value.content)) return false
  return value.content.every(isTiptapNode)
}

export function isTiptapNode(value: unknown): value is TiptapNode {
  if (!isRecord(value) || typeof value.type !== 'string' || value.type.trim().length === 0) return false
  if ('text' in value && value.text !== undefined && typeof value.text !== 'string') return false
  if ('attrs' in value && value.attrs !== undefined && value.attrs !== null && !isRecord(value.attrs)) return false
  if ('content' in value && value.content !== undefined) {
    if (!Array.isArray(value.content) || !value.content.every(isTiptapNode)) return false
  }
  if ('marks' in value && value.marks !== undefined) {
    if (!Array.isArray(value.marks) || !value.marks.every(isTiptapMark)) return false
  }
  return true
}

function isTiptapMark(value: unknown): value is TiptapMark {
  if (!isRecord(value) || typeof value.type !== 'string' || value.type.trim().length === 0) return false
  return !('attrs' in value) || value.attrs === undefined || isRecord(value.attrs)
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}
