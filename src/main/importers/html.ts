import { htmlToText } from '../tools/web.js'

/**
 * Turns a saved `.html` file into an importable body.
 *
 * The markup is intentionally passed through mostly intact; the renderer's
 * DOMPurify pass is the security boundary. Only navigation/script chrome that
 * would pollute the document is removed here.
 */
export function convertHtmlText(source: string): { title: string; html: string; warnings: string[] } {
  const title = extractTitle(source)
  const body = firstMatch(source, /<body\b[\s\S]*?<\/body>/i)
    ?? firstMatch(source, /<html\b[\s\S]*?<\/html>/i)
    ?? source
  let html = body
    .replace(/<(script|style|noscript|iframe|object|embed|svg|template|nav|footer|aside)\b[\s\S]*?<\/\1>/gi, ' ')
    .replace(/<!--[\s\S]*?-->/g, ' ')
  const hadImages = /<img\b/i.test(html)
  // Remote images cannot load under the app's CSP; dropping them is honest
  // about what the imported document will look like.
  html = html.replace(/<img\b[^>]*>/gi, '')
  if (!htmlToText(html).trim()) throw new Error('HTML 文件没有可读正文')
  return {
    title,
    html,
    warnings: hadImages ? ['远程图片已省略'] : [],
  }
}

function extractTitle(source: string): string {
  const title = firstMatch(source, /<title\b[^>]*>([\s\S]*?)<\/title>/i)
  if (!title) return ''
  return htmlToText(title).trim()
}

function firstMatch(value: string, pattern: RegExp): string | null {
  return pattern.exec(value)?.[0] ?? null
}