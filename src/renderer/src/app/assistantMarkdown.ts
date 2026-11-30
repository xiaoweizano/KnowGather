import DOMPurify from 'dompurify'

/**
 * Renders an assistant reply (Markdown) as HTML for the transcript.
 *
 * The transcript used to show raw Markdown in a `pre-wrap` paragraph, so every
 * `**`, list dash and table pipe reached the reader verbatim. Tiptap cannot
 * help here — the transcript has no editor instance — so this is a small,
 * deliberate subset: headings, paragraphs, lists, quotes, fenced code, rules,
 * tables and the common inline marks.
 *
 * Everything is emitted from escaped text and then run through DOMPurify with
 * the clipboard allowlist, so a reply containing HTML is shown as text rather
 * than injected into the page.
 */

const SAFE_TAGS = ['p', 'br', 'h1', 'h2', 'h3', 'h4', 'h5', 'h6', 'ul', 'ol', 'li', 'blockquote', 'pre', 'code',
  'strong', 'em', 'del', 'a', 'hr', 'table', 'thead', 'tbody', 'tr', 'th', 'td'] as const
const SAFE_ATTRS = ['href', 'title'] as const
const SAFE_URI = /^(?:https?|mailto):/i

export function renderAssistantMarkdown(markdown: string): string {
  const html = render(markdown)
  if (!DOMPurify.isSupported) return html
  return String(DOMPurify.sanitize(html, {
    ALLOWED_TAGS: [...SAFE_TAGS],
    ALLOWED_ATTR: [...SAFE_ATTRS],
    ALLOW_DATA_ATTR: false,
    ALLOWED_URI_REGEXP: SAFE_URI,
    FORBID_TAGS: ['style', 'script', 'iframe', 'form', 'input'],
  }))
}

function render(markdown: string): string {
  const lines = markdown.replace(/\r\n?/g, '\n').split('\n')
  const output: string[] = []
  let index = 0

  while (index < lines.length) {
    const line = lines[index]!
    if (!line.trim()) {
      index += 1
      continue
    }

    const fence = /^\s*(`{3,}|~{3,})\s*([\w+-]*)\s*$/.exec(line)
    if (fence) {
      const marker = fence[1]!
      const language = fence[2] ?? ''
      const code: string[] = []
      index += 1
      while (index < lines.length && !lines[index]!.trim().startsWith(marker)) {
        code.push(lines[index]!)
        index += 1
      }
      index += 1
      const languageAttr = language ? ` data-language="${escapeHtml(language)}"` : ''
      output.push(`<pre class="md-code"><code${languageAttr}>${escapeHtml(code.join('\n'))}</code></pre>`)
      continue
    }

    const heading = /^(#{1,6})\s+(.*)$/.exec(line)
    if (heading) {
      const level = Math.min(6, heading[1]!.length)
      output.push(`<h${level}>${inline(heading[2]!)}</h${level}>`)
      index += 1
      continue
    }

    if (/^\s*(?:[-*_]\s*){3,}$/.test(line)) {
      output.push('<hr />')
      index += 1
      continue
    }

    const table = parseTable(lines, index)
    if (table) {
      output.push(table.html)
      index = table.next
      continue
    }

    if (/^\s*>/.test(line)) {
      const quoted: string[] = []
      while (index < lines.length && /^\s*>/.test(lines[index]!)) {
        quoted.push(lines[index]!.replace(/^\s*>\s?/, ''))
        index += 1
      }
      output.push(`<blockquote>${quoted.map((entry) => `<p>${inline(entry)}</p>`).join('')}</blockquote>`)
      continue
    }

    if (/^\s*[-*+]\s+/.test(line) || /^\s*\d+[.)]\s+/.test(line)) {
      const ordered = /^\s*\d+[.)]\s+/.test(line)
      const items: string[] = []
      while (index < lines.length) {
        const current = lines[index]!
        const match = ordered ? /^\s*\d+[.)]\s+(.*)$/.exec(current) : /^\s*[-*+]\s+(.*)$/.exec(current)
        if (!match) break
        items.push(`<li>${inline(match[1]!)}</li>`)
        index += 1
      }
      output.push(`<${ordered ? 'ol' : 'ul'}>${items.join('')}</${ordered ? 'ol' : 'ul'}>`)
      continue
    }

    const paragraph: string[] = []
    while (index < lines.length && lines[index]!.trim() && !startsBlock(lines[index]!)) {
      paragraph.push(lines[index]!)
      index += 1
    }
    output.push(`<p>${paragraph.map(inline).join('<br />')}</p>`)
  }

  return output.join('')
}

function startsBlock(line: string): boolean {
  return /^\s*(?:#{1,6}\s|>|[-*+]\s|\d+[.)]\s|(`{3,}|~{3,})|\|)/.test(line)
}

/**
 * A pipe table with a `---` separator row, the shape models actually emit.
 * @returns null when the lines at `start` are not a table.
 */
function parseTable(lines: readonly string[], start: number): { html: string; next: number } | null {
  const row = (line: string): string[] | null => {
    if (!line.includes('|')) return null
    return line.trim().replace(/^\||\|$/g, '').split('|').map((cell) => cell.trim())
  }
  const header = row(lines[start] ?? '')
  if (!header) return null
  const separator = lines[start + 1] ?? ''
  if (!/^\s*\|?\s*:?-{2,}/.test(separator)) return null
  const alignments = (row(separator) ?? []).map((cell) => {
    const left = cell.startsWith(':')
    const right = cell.endsWith(':')
    return left && right ? 'center' : right ? 'right' : left ? 'left' : ''
  })
  const alignAttr = (position: number): string => {
    const align = alignments[position]
    return align ? ` style="text-align:${align}"` : ''
  }
  const head = `<thead><tr>${header
    .map((value, position) => `<th${alignAttr(position)}>${inline(value)}</th>`)
    .join('')}</tr></thead>`
  const body: string[] = []
  let index = start + 2
  while (index < lines.length) {
    const cells = row(lines[index]!)
    if (!cells) break
    body.push(`<tr>${cells.map((value, position) => `<td${alignAttr(position)}>${inline(value)}</td>`).join('')}</tr>`)
    index += 1
  }
  return { html: `<table>${head}<tbody>${body.join('')}</tbody></table>`, next: index }
}

/**
 * Inline marks in one pass.
 *
 * A single alternation is used instead of sequential replacements: doing code
 * spans first with a placeholder would nest one escape trick inside another,
 * and the ordering is exactly what the alternation encodes — code beats
 * emphasis, links beat bare emphasis inside their label.
 */
const INLINE =
  /`([^`\n]+)`|\[([^\]\n]+)\]\((https?:\/\/[^\s)]+)\)|\*\*([^*\n]+)\*\*|~~([^~\n]+)~~|(^|[^*\n])\*([^*\n]+)\*/g

function inline(text: string): string {
  return escapeHtml(text).replace(
    INLINE,
    (
      match: string,
      code?: string,
      label?: string,
      href?: string,
      strong?: string,
      strike?: string,
      leading?: string,
      em?: string,
    ) => {
      if (code !== undefined) return `<code>${code}</code>`
      if (label !== undefined && href !== undefined) {
        return `<a href="${href.replace(/"/g, '&quot;')}" target="_blank" rel="noopener noreferrer">${label}</a>`
      }
      if (strong !== undefined) return `<strong>${strong}</strong>`
      if (strike !== undefined) return `<del>${strike}</del>`
      if (em !== undefined) return `${leading ?? ''}<em>${em}</em>`
      return match
    },
  )
}

function escapeHtml(value: string): string {
  return value
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
}
