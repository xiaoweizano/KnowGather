import { Node, mergeAttributes } from '@tiptap/core'
import { Plugin } from '@tiptap/pm/state'

export interface WikiLinkTarget {
  id: string
  kind: 'document' | 'journal'
}

export interface WikiLinkOptions {
  /** Called when the user clicks a link; the page decides how to navigate. */
  onOpen?: (target: WikiLinkTarget) => void
}

declare module '@tiptap/core' {
  interface Commands<ReturnType> {
    wikiLink: {
      insertWikiLink: (attrs: { targetId: string; label: string; kind?: 'document' | 'journal' }) => ReturnType
    }
  }
}

/**
 * An internal `[[link]]` target.
 *
 * An inline atom rather than a mark: it renders as a self-contained chip, never
 * navigates the webview itself (the click is handed to the page through an
 * option), and survives a load/save round-trip with only its own attributes.
 */
export const WikiLink = Node.create<WikiLinkOptions>({
  name: 'wikiLink',
  inline: true,
  group: 'inline',
  atom: true,
  selectable: true,

  addOptions() {
    return { onOpen: undefined }
  },

  addAttributes() {
    return {
      targetId: {
        default: null,
        parseHTML: (element) => element.getAttribute('data-doc-id'),
        renderHTML: (attributes) =>
          typeof attributes.targetId === 'string' && attributes.targetId
            ? { 'data-doc-id': attributes.targetId }
            : {},
      },
      kind: {
        default: 'document',
        parseHTML: (element) => (element.getAttribute('data-doc-kind') === 'journal' ? 'journal' : 'document'),
        renderHTML: (attributes) => ({ 'data-doc-kind': attributes.kind === 'journal' ? 'journal' : 'document' }),
      },
      label: {
        default: '',
        parseHTML: (element) => element.getAttribute('data-doc-title') ?? element.textContent ?? '',
        renderHTML: (attributes) =>
          typeof attributes.label === 'string' && attributes.label
            ? { 'data-doc-title': attributes.label }
            : {},
      },
    }
  },

  parseHTML() {
    return [{ tag: 'a[data-doc-id]' }]
  },

  renderHTML({ node, HTMLAttributes }) {
    const label = typeof node.attrs.label === 'string' && node.attrs.label ? node.attrs.label : '未命名'
    return [
      'a',
      mergeAttributes(HTMLAttributes, { class: 'shizhi-wikilink', href: '#' }),
      label,
    ]
  },

  addCommands() {
    return {
      insertWikiLink:
        (attrs) =>
        ({ commands }) =>
          commands.insertContent({
            type: this.name,
            attrs: { kind: 'document', ...attrs },
          }),
    }
  },

  addProseMirrorPlugins() {
    return [
      new Plugin({
        props: {
          handleClick: (_view, _pos, event) => {
            if ((event as MouseEvent).button !== 0) return false
            const target = (event.target as HTMLElement | null)?.closest?.('[data-doc-id]')
            const id = target?.getAttribute('data-doc-id')
            if (!id || !this.options.onOpen) return false
            this.options.onOpen({
              id,
              kind: target?.getAttribute('data-doc-kind') === 'journal' ? 'journal' : 'document',
            })
            return true
          },
        },
      }),
    ]
  },
})