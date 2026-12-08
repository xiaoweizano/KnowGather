import { Extension, type Editor } from '@tiptap/core'
import { Plugin, TextSelection } from '@tiptap/pm/state'

export const CODE_BLOCK_TAB_SIZE = 4

/** IME candidate confirmation can arrive as Tab with isComposing or legacy keyCode 229. */
export function isImeCompositionEvent(event: Pick<KeyboardEvent, 'isComposing' | 'keyCode'>): boolean {
  return event.isComposing || event.keyCode === 229
}

interface TextEdit {
  from: number
  to: number
  insert: string
}

export interface CodeIndentResult {
  text: string
  from: number
  to: number
}

/** Indent every touched line; an end position at the next line start excludes that line. */
export function transformCodeIndent(
  text: string,
  from: number,
  to: number,
  direction: 1 | -1,
  tabSize = CODE_BLOCK_TAB_SIZE,
): CodeIndentResult {
  const safeFrom = Math.max(0, Math.min(text.length, Math.min(from, to)))
  const safeTo = Math.max(safeFrom, Math.min(text.length, Math.max(from, to)))
  const indent = ' '.repeat(tabSize)

  if (safeFrom === safeTo) {
    if (direction === 1) {
      const next = text.slice(0, safeFrom) + indent + text.slice(safeTo)
      return { text: next, from: safeFrom + indent.length, to: safeFrom + indent.length }
    }

    const lineStart = text.lastIndexOf('\n', safeFrom - 1) + 1
    const line = text.slice(lineStart)
    const removeLength = line.startsWith('\t')
      ? 1
      : Math.min(tabSize, line.match(/^ */)?.[0].length ?? 0)
    if (!removeLength) return { text, from: safeFrom, to: safeTo }
    const edit = { from: lineStart, to: lineStart + removeLength, insert: '' }
    const next = applyEdits(text, [edit])
    const cursor = mapPosition(safeFrom, [edit], 1)
    return { text: next, from: cursor, to: cursor }
  }

  const firstLineStart = text.lastIndexOf('\n', safeFrom - 1) + 1
  const lastLineStart = text.lastIndexOf(
    '\n',
    text[safeTo - 1] === '\n' ? safeTo - 2 : safeTo - 1,
  ) + 1
  const lineStarts = [firstLineStart]
  let searchFrom = firstLineStart
  while (true) {
    const newline = text.indexOf('\n', searchFrom)
    if (newline < 0 || newline + 1 > lastLineStart) break
    lineStarts.push(newline + 1)
    searchFrom = newline + 1
  }

  const edits: TextEdit[] = []
  for (const lineStart of lineStarts) {
    if (direction === 1) {
      edits.push({ from: lineStart, to: lineStart, insert: indent })
      continue
    }

    const line = text.slice(lineStart)
    const removeLength = line.startsWith('\t')
      ? 1
      : Math.min(tabSize, line.match(/^ */)?.[0].length ?? 0)
    if (removeLength) edits.push({ from: lineStart, to: lineStart + removeLength, insert: '' })
  }

  if (!edits.length) return { text, from, to }
  return {
    text: applyEdits(text, edits),
    from: mapPosition(from, edits, 1),
    to: mapPosition(to, edits, 1),
  }
}

function applyEdits(text: string, edits: TextEdit[]): string {
  let result = text
  for (const edit of [...edits].sort((a, b) => b.from - a.from)) {
    result = result.slice(0, edit.from) + edit.insert + result.slice(edit.to)
  }
  return result
}

function mapPosition(position: number, edits: TextEdit[], assoc: 1 | -1): number {
  let offset = 0
  for (const edit of [...edits].sort((a, b) => a.from - b.from)) {
    if (position < edit.from || (position === edit.from && assoc < 0)) break
    if (position <= edit.to) return edit.from + offset + (assoc > 0 ? edit.insert.length : 0)
    offset += edit.insert.length - (edit.to - edit.from)
  }
  return position + offset
}

function handleCodeBlockIndent(editor: Editor, direction: 1 | -1): boolean {
  const { state } = editor
  const { selection } = state
  const { $from, $to } = selection
  if ($from.parent.type.name !== 'codeBlock' || $from.parent !== $to.parent) return false

  const contentStart = $from.start()
  const text = $from.parent.textContent
  const result = transformCodeIndent(
    text,
    selection.from - contentStart,
    selection.to - contentStart,
    direction,
  )
  if (result.text === text) return true

  const transaction = state.tr.insertText(result.text, contentStart, contentStart + text.length)
  const forward = selection.anchor <= selection.head
  transaction.setSelection(TextSelection.create(
    transaction.doc,
    contentStart + (forward ? result.from : result.to),
    contentStart + (forward ? result.to : result.from),
  ))
  editor.view.dispatch(transaction)
  return true
}

/** Indentation is a single document transaction and therefore one undo step. */
export const CodeBlockIndent = Extension.create({
  name: 'codeBlockIndent',
  priority: 110,

  addProseMirrorPlugins() {
    return [
      new Plugin({
        props: {
          handleKeyDown: (_view, event) => {
            if (event.key !== 'Tab' || isImeCompositionEvent(event)) return false
            return handleCodeBlockIndent(this.editor, event.shiftKey ? -1 : 1)
          },
        },
      }),
    ]
  },
})
