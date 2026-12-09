import { Extension } from '@tiptap/core'
import { TextSelection } from '@tiptap/pm/state'

/**
 * Reuse the trailing paragraph when Enter exits an empty final top-level list item.
 * The default list keymap lifts the item by creating another paragraph, even when
 * TrailingNode has already kept one after the list.
 */
export const ListKeyboard = Extension.create({
  name: 'listKeyboard',
  priority: 1000,

  addKeyboardShortcuts() {
    return {
      Enter: ({ editor }) => {
        const { state, view } = editor
        const { selection } = state
        const { $from } = selection

        if (!selection.empty || $from.parent.type.name !== 'paragraph' || $from.parent.content.size !== 0) {
          return false
        }

        const listItemDepth = $from.depth - 1
        const listDepth = listItemDepth - 1

        if (listDepth !== 1 || $from.node(listItemDepth).type.name !== 'listItem') {
          return false
        }

        const list = $from.node(listDepth)
        const listItem = $from.node(listItemDepth)
        const listItemIndex = $from.index(listDepth)
        const listIndex = $from.index(0)
        const nextBlock = listIndex + 1 < state.doc.childCount ? state.doc.child(listIndex + 1) : null

        if (
          !['bulletList', 'orderedList'].includes(list.type.name) ||
          list.childCount < 2 ||
          listItemIndex !== list.childCount - 1 ||
          listItem.childCount !== 1 ||
          !nextBlock ||
          nextBlock.type.name !== 'paragraph' ||
          nextBlock.content.size !== 0
        ) {
          return false
        }

        const itemStart = $from.before(listItemDepth)
        const nextParagraphContentStart = $from.after(listDepth) + 1
        const tr = state.tr.delete(itemStart, itemStart + listItem.nodeSize)
        const selectionPosition = tr.mapping.map(nextParagraphContentStart)

        tr.setSelection(TextSelection.near(tr.doc.resolve(selectionPosition), 1)).scrollIntoView()
        view.dispatch(tr)
        return true
      },
    }
  },
})
