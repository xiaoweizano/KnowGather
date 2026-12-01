import type { TiptapDocument, TiptapMark, TiptapNode } from './document.js'

/**
 * Renders a document as Markdown for the assistant's tools.
 *
 * Deliberately separate from the editor's `documentToMarkdown`: that one lives
 * in the renderer and resolves UI strings through i18n, which the main process
 * must not import. This version is dependency-free and always emits fixed
 * labels — the model reads English placeholders fine, and the output is also
 * what gets written to files when the assistant exports something.
 */
type FootnoteContext = ReadonlyMap<string, { number: number; text: string }>

export function documentToPlainMarkdown(document: TiptapDocument): string {
  const footnotes = new Map<string, { number: number; text: string }>()
  const collect = (node: TiptapNode): void => {
    if (node.type === 'footnote') {
      const id = typeof node.attrs?.id === 'string' ? node.attrs.id : ''
      if (id && !footnotes.has(id)) {
        footnotes.set(id, {
          number: footnotes.size + 1,
          text: typeof node.attrs?.text === 'string' ? node.attrs.text : '',
        })
      }
    }
    node.content?.forEach(collect)
  }
  document.content.forEach(collect)

  const body = document.content
    .map((node) => renderBlock(node, 0, footnotes))
    .join('')
    .replace(/\n{3,}/g, '\n\n')
    .trim()
  if (!footnotes.size) return body
  const definitions = [...footnotes.values()]
    .map((footnote) => `[^${footnote.number}]: ${footnote.text}`)
    .join('\n')
  return `${body}\n\n${definitions}`.trim()
}

/** First `limit` characters of readable text, for list previews. */
export function documentExcerpt(document: TiptapDocument, limit = 120): string {
  const parts: string[] = []
  const visit = (node: TiptapNode): void => {
    if (typeof node.text === 'string') parts.push(node.text)
    node.content?.forEach(visit)
  }
  document.content.forEach(visit)
  const text = parts.join(' ').replace(/\s+/g, ' ').trim()
  return text.length > limit ? `${text.slice(0, limit)}…` : text
}

/**
 * Plain text of the whole document, one space between blocks.
 *
 * Used for full-text search and for the character count stored with every
 * summary, so both agree on what "the text" of a document is.
 */
export function documentPlainText(document: TiptapDocument): string {
  const parts: string[] = []
  const visit = (node: TiptapNode): void => {
    if (typeof node.text === 'string') parts.push(node.text)
    node.content?.forEach(visit)
  }
  document.content.forEach(visit)
  return parts.join(' ').replace(/\s+/g, ' ').trim()
}

/** Non-whitespace character count, matching what the editor status bar shows. */
export function countDocumentCharacters(content: TiptapDocument | undefined): number {
  if (!content) return 0
  let count = 0
  const visit = (node: TiptapNode): void => {
    if (typeof node.text === 'string') count += Array.from(node.text.replace(/\s/g, '')).length
    node.content?.forEach(visit)
  }
  visit(content)
  return count
}

/**
 * Characters of a record that may or may not carry its body.
 *
 * Lists hand out summaries with a precomputed count; a full record falls back
 * to walking its content.
 */
export function recordCharacters(record: { content?: TiptapDocument; characters?: number }): number {
  return typeof record.characters === 'number' ? record.characters : countDocumentCharacters(record.content)
}

/** First headline of a Markdown body, for titles; '' when there is none. */
export function firstMarkdownHeading(markdown: string): string {
  for (const line of markdown.split('\n')) {
    const heading = /^\s{0,3}#{1,6}\s+(.*)$/.exec(line)
    if (heading) return heading[1]!.replace(/[*_`~]/g, '').trim()
  }
  return ''
}

/**
 * Context around the first match of `query`, or null when it does not occur.
 *
 * Matching is a plain case-insensitive substring search rather than a token
 * index: with CJK text a whitespace tokenizer would never match a phrase, and
 * an in-memory scan of a few thousand documents is still instant.
 */
export function searchSnippet(text: string, query: string, radius = 60): string | null {
  const needle = query.trim().toLocaleLowerCase('zh-CN')
  if (!needle) return null
  const index = text.toLocaleLowerCase('zh-CN').indexOf(needle)
  if (index < 0) return null
  const start = Math.max(0, index - radius)
  const end = Math.min(text.length, index + needle.length + radius)
  return `${start > 0 ? '…' : ''}${text.slice(start, end)}${end < text.length ? '…' : ''}`
}

function renderBlock(node: TiptapNode, depth = 0, footnotes?: FootnoteContext): string {
  switch (node.type) {
    case 'paragraph':
      return `${renderInline(node.content ?? [], footnotes)}\n\n`
    case 'heading': {
      const level = Math.min(6, Math.max(1, Number(node.attrs?.level ?? 1)))
      return `${'#'.repeat(level)} ${renderInline(node.content ?? [], footnotes)}\n\n`
    }
    case 'blockquote':
      return `${renderChildren(node.content ?? [], depth, footnotes)
        .trim()
        .split('\n')
        .map((line) => `> ${line}`)
        .join('\n')}\n\n`
    case 'bulletList':
      return `${renderList(node, depth, false, footnotes)}\n`
    case 'orderedList':
      return `${renderList(node, depth, true, footnotes)}\n`
    case 'taskList':
      return `${renderTaskList(node, depth, footnotes)}\n`
    case 'codeBlock': {
      const language = typeof node.attrs?.language === 'string' ? node.attrs.language : ''
      return `\`\`\`${language}\n${node.content?.map((child) => child.text ?? '').join('') ?? ''}\n\`\`\`\n\n`
    }
    case 'horizontalRule':
      return '---\n\n'
    case 'image': {
      const src = String(node.attrs?.src ?? '')
      const alt = String(node.attrs?.alt ?? 'image')
      return src ? `![${alt}](${src})\n\n` : ''
    }
    case 'attachment': {
      const name = String(node.attrs?.name ?? 'attachment')
      const url = String(node.attrs?.url ?? '')
      return url ? `[attachment: ${name}](${url})\n\n` : `${name}\n\n`
    }
    case 'blockEmbed': {
      const snapshot = typeof node.attrs?.snapshot === 'string' ? node.attrs.snapshot : ''
      return snapshot ? `> ${snapshot}\n\n` : ''
    }
    case 'table':
      return `${renderTable(node, footnotes)}\n\n`
    case 'hardBreak':
      return '  \n'
    case 'text':
      return node.text ?? ''
    default:
      // Rich blocks (callouts, toggles, columns) have no Markdown spelling of
      // their own; their contents are what matters to the model.
      return node.content ? renderChildren(node.content, depth, footnotes) : ''
  }
}

function renderChildren(nodes: readonly TiptapNode[], depth: number, footnotes?: FootnoteContext): string {
  return nodes.map((node) => renderBlock(node, depth, footnotes)).join('')
}

function renderInline(nodes: readonly TiptapNode[], footnotes?: FootnoteContext): string {
  return nodes.map((node) => {
    // Internal links have no standard Markdown spelling; `[[label]]` is the
    // convention every Markdown producer and reader in this space understands.
    if (node.type === 'wikiLink' || node.type === 'blockReference') {
      const label = typeof node.attrs?.label === 'string' && node.attrs.label
        ? node.attrs.label
        : 'link'
      return `[[${label}]]`
    }
    if (node.type === 'footnote') {
      const id = typeof node.attrs?.id === 'string' ? node.attrs.id : ''
      const number = footnotes?.get(id)?.number
      return number ? `[^${number}]` : ''
    }
    return applyMarks(node.text ?? '', node.marks ?? [])
  }).join('')
}

function applyMarks(text: string, marks: readonly TiptapMark[]): string {
  let result = text
  for (const mark of marks) {
    if (mark.type === 'bold') result = `**${result}**`
    else if (mark.type === 'italic') result = `*${result}*`
    else if (mark.type === 'strike') result = `~~${result}~~`
    else if (mark.type === 'code') result = `\`${result}\``
    else if (mark.type === 'link' && typeof mark.attrs?.href === 'string') {
      result = `[${result}](${mark.attrs.href})`
    }
  }
  return result
}

function renderList(node: TiptapNode, depth: number, ordered: boolean, footnotes?: FootnoteContext): string {
  const indent = '  '.repeat(depth)
  return (node.content ?? []).map((item, index) => {
    const marker = ordered ? `${index + 1}.` : '-'
    const body = renderChildren(item.content ?? [], depth + 1, footnotes).trim()
    return `${indent}${marker} ${body.replace(/\n/g, `\n${indent}  `)}`
  }).join('\n')
}

function renderTaskList(node: TiptapNode, depth: number, footnotes?: FootnoteContext): string {
  const indent = '  '.repeat(depth)
  return (node.content ?? []).map((item) => {
    const checked = item.attrs?.checked === true ? 'x' : ' '
    const body = renderChildren(item.content ?? [], depth + 1, footnotes).trim()
    return `${indent}- [${checked}] ${body.replace(/\n/g, `\n${indent}  `)}`
  }).join('\n')
}

function renderTable(node: TiptapNode, footnotes?: FootnoteContext): string {
  const rows = (node.content ?? []).map((row) =>
    (row.content ?? []).map((cell) => renderChildren(cell.content ?? [], 0, footnotes).trim().replace(/\n+/g, '<br>').replace(/\|/g, '\\|')),
  )
  if (rows.length === 0) return ''
  const columnCount = Math.max(...rows.map((row) => row.length), 3)
  return rows.map((row, index) => {
    const padded = [...row, ...Array(Math.max(0, columnCount - row.length)).fill('')]
    const output = `| ${padded.join(' | ')} |`
    return index === 0 ? `${output}\n| ${Array(columnCount).fill('---').join(' | ')} |` : output
  }).join('\n')
}
