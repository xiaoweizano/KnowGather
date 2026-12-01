import type { TiptapDocument, TiptapNode } from './document.js'

/**
 * Stable ids for referencing a block from another document.
 *
 * Ids live in node attrs (`blockId`), so they survive saving and never appear
 * in the searchable text. The repository assigns them on save and during the
 * v3→v4 migration, which is what lets a block be linked before the source
 * document has been edited again after upgrading.
 */
export const BLOCK_ID_ATTRIBUTE = 'blockId'

export const BLOCK_ID_NODE_TYPES = [
  'paragraph',
  'heading',
  'blockquote',
  'bulletList',
  'orderedList',
  'taskList',
  'codeBlock',
  'table',
  'image',
  'attachment',
  'mathBlock',
  'diagramBlock',
  'calloutBlock',
  'toggleBlock',
  'columnsBlock',
] as const

const assignable = new Set<string>(BLOCK_ID_NODE_TYPES)
const BLOCK_ID_PATTERN = /^[A-Za-z0-9_-]{6,40}$/

export function isValidBlockId(value: unknown): value is string {
  return typeof value === 'string' && BLOCK_ID_PATTERN.test(value)
}

export function createBlockId(): string {
  const uuid = globalThis.crypto?.randomUUID?.()
  if (uuid) return `b${uuid.replace(/-/g, '').slice(0, 16)}`
  // A checkout without WebCrypto only needs uniqueness within one document.
  return `b${Math.random().toString(36).slice(2, 10)}${Date.now().toString(36).slice(-6)}`
}

/**
 * Fills missing ids and replaces duplicates on top-level blocks.
 *
 * Mutates `content` (callers treat validated content as their own copy) and
 * reports whether anything changed, so the repository can skip a body rewrite
 * when the ids are already in place.
 */
export function assignMissingBlockIds(content: TiptapDocument): boolean {
  const seen = new Set<string>()
  let changed = false
  for (const node of content.content) {
    if (!assignable.has(node.type)) continue
    const current = node.attrs?.[BLOCK_ID_ATTRIBUTE]
    if (isValidBlockId(current) && !seen.has(current)) {
      seen.add(current)
      continue
    }
    const next = createBlockId()
    seen.add(next)
    node.attrs = { ...(node.attrs ?? {}), [BLOCK_ID_ATTRIBUTE]: next }
    changed = true
  }
  return changed
}

/** Every valid top-level block id in the document, in document order. */
export function collectBlockIds(content: TiptapDocument): string[] {
  const ids: string[] = []
  for (const node of content.content) {
    const id = node.attrs?.[BLOCK_ID_ATTRIBUTE]
    if (isValidBlockId(id)) ids.push(id)
  }
  return ids
}

/** First top-level block carrying `blockId`, or null. */
export function findBlockById(content: TiptapDocument, blockId: string): TiptapNode | null {
  return content.content.find((node) => node.attrs?.[BLOCK_ID_ATTRIBUTE] === blockId) ?? null
}