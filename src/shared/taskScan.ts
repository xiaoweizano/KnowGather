import type { DocumentRecord, DocumentSavePayload, JournalRecord, JournalSavePayload, RecordKind, TaskItemHit, TiptapDocument, TiptapNode } from './document.js'

/**
 * Checkbox extraction for the tasks view.
 *
 * Walks a Tiptap body and flattens every `taskItem` into a flat row: the
 * owning `taskList` block's stable id (so opening the record can scroll to it),
 * the index path from the document root to the item node (so a later toggle
 * can find the very same node again), its readable text and its checked state.
 */

export interface ScannedTaskItem {
  blockId: string
  path: number[]
  text: string
  checked: boolean
}

export function scanTaskItems(content: TiptapDocument): ScannedTaskItem[] {
  const items: ScannedTaskItem[] = []
  content.content.forEach((block, blockIndex) => {
    if (block.type !== 'taskList') return
    block.content?.forEach((item, itemIndex) => {
      if (item.type !== 'taskItem') return
      items.push({
        blockId: typeof block.attrs?.blockId === 'string' ? block.attrs.blockId : '',
        path: [blockIndex, itemIndex],
        text: nodeInlineText(item),
        checked: item.attrs?.checked === true,
      })
    })
  })
  return items
}

/**
 * Writes `checked` onto the taskItem addressed by `path` and returns the body.
 *
 * The path is verified step by step: a stale path (the record changed since the
 * scan) returns null instead of writing to the wrong node. Mutates `content`.
 */
export function applyTaskCheck(
  content: TiptapDocument,
  path: readonly number[],
  checked: boolean,
): ScannedTaskItem | null {
  const [blockIndex, itemIndex] = path
  if (blockIndex === undefined || itemIndex === undefined) return null
  const block = content.content[blockIndex]
  if (block?.type !== 'taskList') return null
  const item = block.content?.[itemIndex]
  if (item?.type !== 'taskItem') return null
  item.attrs = { ...(item.attrs ?? {}), checked }
  return {
    blockId: typeof block.attrs?.blockId === 'string' ? block.attrs.blockId : '',
    path: [blockIndex, itemIndex],
    text: nodeInlineText(item),
    checked,
  }
}

function nodeInlineText(node: TiptapNode): string {
  const parts: string[] = []
  const visit = (current: TiptapNode): void => {
    if (typeof current.text === 'string') parts.push(current.text)
    current.content?.forEach(visit)
  }
  node.content?.forEach(visit)
  return parts.join(' ').replace(/\s+/g, ' ').trim()
}

/** One record's checkboxes as task-view rows. */
export function recordTaskHits(
  kind: RecordKind,
  record: { id: string; title: string; content: TiptapDocument; updatedAt: string },
): TaskItemHit[] {
  return scanTaskItems(record.content).map((item) => ({
    kind,
    id: record.id,
    title: record.title,
    blockId: item.blockId,
    path: item.path,
    text: item.text,
    checked: item.checked,
    updatedAt: record.updatedAt,
  }))
}

/**
 * Re-save payload for a record whose body is the only thing that changed.
 *
 * The tasks toggle edits a checkbox directly in the stored body, so the rest
 * of the record is passed through untouched and the save machinery treats it
 * as a normal edit (history entry included).
 */
export function taskSavePayload(
  record: DocumentRecord | JournalRecord,
  kind: RecordKind,
): DocumentSavePayload | JournalSavePayload {
  if (kind === 'document') {
    const document = record as DocumentRecord
    return {
      id: document.id,
      title: document.title,
      categoryId: document.categoryId,
      tags: document.tags,
      favorite: document.favorite,
      content: document.content,
      revision: document.revision,
      version: document.version,
    }
  }
  const journal = record as JournalRecord
  return {
    id: journal.id,
    title: journal.title,
    content: journal.content,
    categoryId: journal.categoryId,
    revision: journal.revision,
    version: journal.version,
  }
}
