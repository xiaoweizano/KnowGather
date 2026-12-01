import { Node, mergeAttributes } from '@tiptap/core'

declare module '@tiptap/core' {
  interface Commands<ReturnType> {
    blockEmbed: {
      insertBlockEmbed: (attrs: {
        docId: string
        blockId: string
        label: string
        snapshot: string
      }) => ReturnType
    }
  }
}

/**
 * A read-only snapshot of a block from another record.
 *
 * A static snapshot rather than a live render: the editor never loads another
 * document's ProseMirror tree, and the user can re-insert to refresh. That
 * keeps cross-document embedding out of the save path and out of sync.
 */
export const BlockEmbed = Node.create({
  name: 'blockEmbed',
  group: 'block',
  atom: true,
  selectable: true,
  draggable: true,

  addAttributes() {
    return {
      docId: {
        default: null,
        parseHTML: (element) => element.getAttribute('data-block-doc'),
        renderHTML: (attributes) =>
          typeof attributes.docId === 'string' && attributes.docId ? { 'data-block-doc': attributes.docId } : {},
      },
      blockId: {
        default: null,
        parseHTML: (element) => element.getAttribute('data-block-id'),
        renderHTML: (attributes) =>
          typeof attributes.blockId === 'string' && attributes.blockId ? { 'data-block-id': attributes.blockId } : {},
      },
      label: { default: '' },
      snapshot: {
        default: '',
        parseHTML: (element) => element.textContent ?? '',
      },
    }
  },

  parseHTML() {
    return [{ tag: 'div[data-block-embed]' }]
  },

  renderHTML({ node, HTMLAttributes }) {
    const embed = `${String(node.attrs.docId ?? '')}:${String(node.attrs.blockId ?? '')}`
    const label = typeof node.attrs.label === 'string' ? node.attrs.label : ''
    const snapshot = typeof node.attrs.snapshot === 'string' ? node.attrs.snapshot : ''
    return [
      'div',
      mergeAttributes(HTMLAttributes, {
        'data-block-embed': embed,
        'data-block-doc': String(node.attrs.docId ?? ''),
        'data-block-id': String(node.attrs.blockId ?? ''),
        class: 'shizhi-block-embed',
      }),
      ['p', {}, [`${label ? `${label}：` : ''}${snapshot}`]],
    ]
  },

  addCommands() {
    return {
      insertBlockEmbed:
        (attrs) =>
        ({ commands }) =>
          commands.insertContent({ type: this.name, attrs }),
    }
  },
})