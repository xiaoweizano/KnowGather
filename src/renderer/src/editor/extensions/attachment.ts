import { mergeAttributes, Node } from '@tiptap/core'
import type { AttachmentReference } from '@shared/document'

function readAttr(attributes: Record<string, unknown>, key: string): string {
  return typeof attributes[key] === 'string' ? attributes[key] : ''
}

/** Typed Characters Per Second. */
export const Attachment = Node.create({
  name: 'attachment',
  group: 'block',
  atom: true,
  draggable: true,
  selectable: true,
  addAttributes() {
    return {
      id: { default: null },
      name: { default: '附件' },
      mimeType: { default: 'application/octet-stream' },
      size: { default: 0 },
      url: { default: '' },
    }
  },
  parseHTML() {
    return [{ tag: 'a[data-attachment-id]' }]
  },
  renderHTML({ HTMLAttributes }) {
    const attributes = HTMLAttributes as Record<string, unknown>
    const name = readAttr(attributes, 'name') || '附件'
    const href = readAttr(attributes, 'url')
    const size = typeof attributes.size === 'number' ? formatFileSize(attributes.size) : ''
    return [
      'a',
      mergeAttributes(attributes, {
        class: 'shizhi-attachment-card',
        'data-attachment-id': readAttr(attributes, 'id'),
        href,
        target: '_blank',
        rel: 'noopener noreferrer',
        download: name,
      }),
      name,
      size ? ` · ${size}` : '',
    ]
  },
  /**
   * The card is a link, but a plain `href` to `shizhi-attachment://` cannot be
   * opened by the renderer. Clicks are intercepted and routed through the
   * preload bridge, which hands the stored file to the OS.
   */
  addNodeView() {
    return ({ node, HTMLAttributes }) => {
      const attributes = node.attrs as Record<string, unknown>
      const name = readAttr(attributes, 'name') || '附件'
      const size = typeof attributes.size === 'number' ? formatFileSize(attributes.size) : ''
      const anchor = document.createElement('a')
      anchor.className = 'shizhi-attachment-card'
      anchor.setAttribute('data-attachment-id', readAttr(attributes, 'id'))
      anchor.href = readAttr(attributes, 'url')
      anchor.title = name
      anchor.setAttribute('rel', 'noopener noreferrer')
      anchor.textContent = size ? `${name} · ${size}` : name
      const status = document.createElement('span')
      status.className = 'shizhi-attachment-status'
      anchor.append(status)

      anchor.addEventListener('click', (event) => {
        // A click with a modifier is still an open: the OS is the only target
        // that can act on a stored attachment.
        event.preventDefault()
        const url = readAttr(attributes, 'url')
        if (!url) return
        // Reached lazily so importing the schema stays free of the service
        // layer: the editor is constructed in Node during tests, where the
        // renderer bridge does not exist.
        void import('../../services/api').then(({ getShizhiApi }) => {
          const api = getShizhiApi()
          if (typeof api.attachments.open !== 'function') return
          status.textContent = '打开中…'
          return api.attachments.open(url)
            .then(() => { status.textContent = '' })
            .catch(() => { status.textContent = '无法打开' })
        }).catch(() => undefined)
      })

      return { dom: anchor }
    }
  },
})

export function attachmentReferenceFromAttrs(attributes: Record<string, unknown>): AttachmentReference | null {
  const id = readAttr(attributes, 'id')
  const name = readAttr(attributes, 'name')
  const mimeType = readAttr(attributes, 'mimeType')
  const url = readAttr(attributes, 'url')
  const size = typeof attributes.size === 'number' ? attributes.size : Number(attributes.size)
  if (!id || !name || !url.startsWith('shizhi-attachment://') || !Number.isFinite(size)) return null
  return {
    id,
    name,
    mimeType: mimeType || 'application/octet-stream',
    size,
    url: url as AttachmentReference['url'],
  }
}

export function formatFileSize(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(bytes < 10 * 1024 ? 1 : 0)} KB`
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`
}
