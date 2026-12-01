import type { ClippedPage } from '../shared/api.js'
import { htmlToText } from './tools/web.js'
import { fetchPublic } from './tools/web.js'

const MAX_BODY_BYTES = 2 * 1024 * 1024

/**
 * Fetches a public page and reduces it to a readable article body.
 *
 * Regex-based on purpose: the result is untrusted markup that the renderer
 * sanitizes again with DOMPurify before it reaches the editor. Doing this in
 * the main process keeps the SSRF/redirect guard in `fetchPublic` the single
 * gate for outbound requests.
 */
export async function clipUrl(rawUrl: string): Promise<ClippedPage> {
  const response = await fetchPublic(rawUrl)
  const contentType = response.headers.get('content-type') ?? ''
  if (!/html|xml/i.test(contentType)) {
    throw new Error(`该地址不是网页（${contentType || '未知类型'}）`)
  }
  const buffer = Buffer.from(await response.arrayBuffer())
  if (buffer.byteLength > MAX_BODY_BYTES) throw new Error('网页内容过大，无法剪藏')
  const source = buffer.toString('utf8')
  const base = response.url || rawUrl

  const title = extractTitle(source) || new URL(base).hostname
  const warnings: string[] = []
  let body = firstMatch(source, /<article\b[\s\S]*?<\/article>/i)
    ?? firstMatch(source, /<main\b[\s\S]*?<\/main>/i)
    ?? firstMatch(source, /<body\b[\s\S]*?<\/body>/i)
    ?? source

  body = body
    .replace(/<(script|style|noscript|iframe|object|embed|svg|template|form|nav|header|footer|aside)\b[\s\S]*?<\/\1>/gi, ' ')
    .replace(/<!--[\s\S]*?-->/g, ' ')

  const imagesRemoved = /<img\b/i.test(body)
  body = body.replace(/<img\b[^>]*>/gi, '')
  if (imagesRemoved) warnings.push('远程图片已省略')

  body = absolutize(body, base)

  if (!htmlToText(body).trim()) throw new Error('网页没有可读正文')
  return { url: base, title: title.slice(0, 200), html: body, warnings }
}

function extractTitle(source: string): string {
  const title = firstMatch(source, /<title\b[^>]*>([\s\S]*?)<\/title>/i)
  if (title) return decodeEntities(htmlToText(title)).trim()
  const heading = firstMatch(source, /<h1\b[^>]*>([\s\S]*?)<\/h1>/i)
  return heading ? decodeEntities(htmlToText(heading)).trim() : ''
}

/** Rewrites relative href/src values against the page URL; drops other schemes. */
function absolutize(html: string, base: string): string {
  return html.replace(/\b(href|src)=("|')([^"']*)\2/gi, (match, attribute: string, quote: string, value: string) => {
    const trimmed = value.trim()
    if (!trimmed || trimmed.startsWith('#')) return match
    try {
      const resolved = new URL(trimmed, base)
      if (resolved.protocol !== 'http:' && resolved.protocol !== 'https:') return ''
      return `${attribute}=${quote}${resolved.toString()}${quote}`
    } catch {
      return ''
    }
  })
}

function firstMatch(value: string, pattern: RegExp): string | null {
  return pattern.exec(value)?.[0] ?? null
}

function decodeEntities(value: string): string {
  return value
    .replace(/&nbsp;/g, ' ')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/&amp;/g, '&')
}