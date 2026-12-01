import { Node, mergeAttributes } from '@tiptap/core'
import { Plugin, PluginKey } from '@tiptap/pm/state'
import { createBlockId } from '@shared/blockIds'

export interface FootnoteOptions {
  /** Opens the editor for a footnote's text. */
  onEdit?: (footnote: { id: string; text: string; number: number }) => void
}

declare module '@tiptap/core' {
  interface Commands<ReturnType> {
    footnote: {
      insertFootnote: (attrs?: { id?: string; text?: string }) => ReturnType
      updateFootnote: (id: string, text: string) => ReturnType
    }
  }
}

const footnoteKey = new PluginKey('shizhiFootnote')

/**
 * An inline footnote marker.
 *
 * The visible number is stored on the node and refreshed by a small plugin
 * whenever the document changes, so it also survives an export that never
 * opened the editor.
 */
export const Footnote = Node.create<FootnoteOptions>({
  name: 'footnote',
  inline: true,
  group: 'inline',
  atom: true,
  selectable: true,

  addOptions() {
    return { onEdit: undefined }
  },

  addAttributes() {
    return {
      id: { default: null },
      text: { default: '' },
      number: { default: 0 },
    }
  },

  parseHTML() {
    return [{ tag: 'sup[data-footnote-id]' }]
  },

  renderHTML({ node, HTMLAttributes }) {
    const number = Number(node.attrs.number) || 0
    const text = typeof node.attrs.text === 'string' ? node.attrs.text : ''
    return [
      'sup',
      mergeAttributes(HTMLAttributes, {
        'data-footnote-id': String(node.attrs.id ?? ''),
        class: 'shizhi-footnote',
        title: text,
      }),
      number ? `[${number}]` : '[*]',
    ]
  },

  addCommands() {
    return {
      insertFootnote:
        (attrs = {}) =>
        ({ commands }) =>
          commands.insertContent({
            type: this.name,
            attrs: {
              id: attrs.id ?? createBlockId(),
              text: attrs.text ?? '',
              number: 0,
            },
          }),
      updateFootnote:
        (id, text) =>
        ({ tr, state, dispatch }) => {
          let changed = false
          state.doc.descendants((node, pos) => {
            if (node.type.name !== this.name || node.attrs.id !== id) return
            changed = true
            if (dispatch) tr.setNodeMarkup(pos, undefined, { ...node.attrs, text })
            return false
          })
          return changed
        },
    }
  },

  addProseMirrorPlugins() {
    return [
      new Plugin({
        key: footnoteKey,
        props: {
          handleClick: (_view, _pos, event) => {
            const sup = (event.target as HTMLElement | null)?.closest?.('[data-footnote-id]')
            const id = sup?.getAttribute('data-footnote-id')
            if (!id || !this.options.onEdit) return false
            const node = findFootnote(this.editor.state.doc, id)
            if (!node) return false
            this.options.onEdit({
              id,
              text: String(node.attrs.text ?? ''),
              number: Number(node.attrs.number) || 0,
            })
            return true
          },
        },
        appendTransaction: (transactions, _oldState, state) => {
          if (!transactions.some((transaction) => transaction.docChanged)) return null
          let index = 0
          const fixes: Array<{ pos: number; attrs: Record<string, unknown> }> = []
          state.doc.descendants((node, pos) => {
            if (node.type.name !== 'footnote') return
            index += 1
            if (node.attrs.number !== index) {
              fixes.push({ pos, attrs: { ...node.attrs, number: index } })
            }
          })
          if (!fixes.length) return null
          const tr = state.tr
          for (const fix of fixes) tr.setNodeMarkup(fix.pos, undefined, fix.attrs)
          tr.setMeta('addToHistory', false)
          return tr
        },
      }),
    ]
  },
})

function findFootnote(doc: import('@tiptap/pm/model').Node, id: string): import('@tiptap/pm/model').Node | null {
  let found: import('@tiptap/pm/model').Node | null = null
  doc.descendants((node) => {
    if (found) return false
    if (node.type.name === 'footnote' && node.attrs.id === id) {
      found = node
      return false
    }
    return true
  })
  return found
}