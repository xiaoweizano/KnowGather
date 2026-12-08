import { Extension, type Editor } from '@tiptap/core'
import { TextSelection } from '@tiptap/pm/state'

/**
 * Small navigation affordances that make code blocks behave like a block in a
 * document rather than a keyboard trap at their edges.
 */
export const CodeBlockNavigation = Extension.create({
  name: 'codeBlockNavigation',
  priority: 120,

  addKeyboardShortcuts() {
    return {
      Enter: ({ editor }) => exitCodeBlockAfterBlankLines(editor),
      ArrowDown: ({ editor }) => exitCodeBlockAtEnd(editor),
      ArrowUp: ({ editor }) => createParagraphBeforeFirstCodeBlock(editor),
    }
  },
})

function exitCodeBlockAfterBlankLines(editor: Editor): boolean {
  const { state, view } = editor
  const { selection } = state
  const { $from, empty } = selection
  if (!empty || $from.parent.type.name !== 'codeBlock') return false

  const text = $from.parent.textContent
  if ($from.parentOffset !== text.length || !text.endsWith('\n\n')) return false

  const paragraph = state.schema.nodes.paragraph
  if (!paragraph) return false

  const contentEnd = $from.end()
  const blockEnd = $from.after()
  const insertAt = blockEnd - 2
  const nextBlock = state.doc.nodeAt(blockEnd)
  const transaction = state.tr.delete(contentEnd - 2, contentEnd)

  // StarterKit's TrailingNode extension may already have created the paragraph
  // after this code block. Reuse it instead of inserting a second empty one.
  if (!nextBlock || nextBlock.type !== paragraph) {
    transaction.insert(insertAt, paragraph.create())
  }

  transaction.setSelection(TextSelection.create(transaction.doc, insertAt + 1))

  view.dispatch(transaction)
  return true
}

function exitCodeBlockAtEnd(editor: Editor): boolean {
  const { state, view } = editor
  const { $from, empty } = state.selection
  if (!empty || $from.parent.type.name !== 'codeBlock' || $from.parentOffset !== $from.parent.content.size) {
    return false
  }

  const blockEnd = $from.after()
  const nextBlock = state.doc.nodeAt(blockEnd)
  if (nextBlock?.isTextblock) {
    view.dispatch(state.tr.setSelection(TextSelection.create(state.doc, blockEnd + 1)))
    return true
  }
  if (nextBlock) return false

  const paragraph = state.schema.nodes.paragraph
  if (!paragraph) return false
  const transaction = state.tr.insert(blockEnd, paragraph.create())
  transaction.setSelection(TextSelection.create(transaction.doc, blockEnd + 1))
  view.dispatch(transaction)
  return true
}

function createParagraphBeforeFirstCodeBlock(editor: Editor): boolean {
  const { state, view } = editor
  const { $from, empty } = state.selection
  if (!empty || $from.parent.type.name !== 'codeBlock' || $from.parentOffset !== 0 || $from.before() !== 0) {
    return false
  }

  const paragraph = state.schema.nodes.paragraph
  if (!paragraph) return false
  const transaction = state.tr.insert(0, paragraph.create())
  transaction.setSelection(TextSelection.create(transaction.doc, 1))
  view.dispatch(transaction)
  return true
}
