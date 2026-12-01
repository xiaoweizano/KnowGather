import { Node, mergeAttributes } from '@tiptap/core'
import { Plugin } from '@tiptap/pm/state'

export interface BlockReferenceTarget {
  docId: string
  blockId: string
}

export interface BlockReferenceOptions {
  /** Jumps to the referenced block; the page decides how. */
  onOpen?: (target: BlockReferenceTarget) => void
}

declare module '@tiptap/core' {
  interface Commands<ReturnType> {
    blockReference: {
      insertBlockReference: (attrs: {
        docId: string
        blockId: string
        label: string
      }) => ReturnType
    }
  }
}

/**
 * An inline pointer to one block of another record.
 *
 * The label is stored with the reference so the chip still reads sensibly if
 * the source block is later deleted; the block id is what navigation uses.
 */
export const BlockReference = Node.create<BlockReferenceOptions>({
  name: 'blockReference',
  inline: true,
  group: 'inline',
  atom: true,
  selectable: true,

  addOptions() {
    return { onOpen: undefined }
  },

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
          typeof attributes.blockId === 'string' && attributes.blockId
            ? { 'data-block-id': attributes.blockId }
            : {},
      },
      label: {
        default: '',
        parseHTML: (element) => element.getAttribute('data-block-label') ?? element.textContent ?? '',
        renderHTML: (attributes) =>
          typeof attributes.label === 'string' && attributes.label
            ? { 'data-block-label': attributes.label }
            : {},
      },
    }
  },

  parseHTML() {
    return [{ tag: 'a[data-block-doc]' }]
  },

  renderHTML({ node, HTMLAttributes }) {
    const label = typeof node.attrs.label === 'string' && node.attrs.label ? node.attrs.label : '块引用'
    return ['a', mergeAttributes(HTMLAttributes, { class: 'shizhi-block-ref', href: '#' }), `↗ ${label}`]
  },

  addCommands() {
    return {
      insertBlockReference:
        (attrs) =>
        ({ commands }) =>
          commands.insertContent({ type: this.name, attrs }),
    }
  },

  addProseMirrorPlugins() {
    return [
      new Plugin({
        props: {
          handleClick: (_view, _pos, event) => {
            if ((event as MouseEvent).button !== 0) return false
            const target = (event.target as HTMLElement | null)?.closest?.('[data-block-doc]')
            const docId = target?.getAttribute('data-block-doc')
            const blockId = target?.getAttribute('data-block-id')
            if (!docId || !blockId || !this.options.onOpen) return false
            this.options.onOpen({ docId, blockId })
            return true
          },
        },
      }),
    ]
  },
})