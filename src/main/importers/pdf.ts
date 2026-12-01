import { existsSync } from 'node:fs'
import path from 'node:path'
import { pathToFileURL } from 'node:url'
import { inferImportDate } from './dateInference.js'
import { ImportError, type ImportedDocument } from './importer.js'
import { guessTitleFromContent, plainTextToHtml } from './textFormats.js'

/**
 * PDF text-layer import.
 *
 * PDFs without a text layer (scans) are reported as such instead of producing
 * an empty document. `pdfjs-dist` runs through its legacy Node build with no
 * worker and no font rendering; cmaps and standard fonts are pointed at the
 * package directory so CJK PDFs that rely on them still extract.
 */

const MAX_PAGES = 500
const MAX_TEXT_CHARS = 2_000_000
const LINE_TOLERANCE = 3
const SPACE_GAP = 2

interface PdfTextItem {
  str?: string
  transform?: number[]
  width?: number
}

interface PdfPage {
  getTextContent(): Promise<{ items: PdfTextItem[] }>
}

interface PdfDocument {
  numPages: number
  getPage(page: number): Promise<PdfPage>
  destroy?(): Promise<void>
}

type PdfModule = {
  getDocument(options: Record<string, unknown>): {
    promise: Promise<PdfDocument>
    destroy?(): Promise<void>
  }
}

export async function convertPdfFile(
  label: string,
  displayName: string,
  bytes: Buffer,
  datePath = label,
  modifiedAt: Date | null = null,
): Promise<ImportedDocument> {
  const extracted = await extractPdfText(bytes)
  const text = extracted.text.trim()
  if (!text) {
    throw new ImportError('PDF 没有可提取的文字层（可能是扫描件）', 'pdfNoTextLayer')
  }
  const date = inferImportDate(datePath, modifiedAt)
  const title = guessTitleFromContent(text, displayName)
  return {
    title: date && /^\d{1,8}$/.test(title.trim()) ? date : title,
    html: plainTextToHtml(text),
    format: 'pdf',
    sourceLabel: label,
    date,
    warnings: extracted.warnings,
  }
}

export async function extractPdfText(bytes: Buffer): Promise<{ text: string; warnings: string[] }> {
  const pdfjs = await loadPdfjs()
  const assets = pdfAssetDirectory()
  const task = pdfjs.getDocument({
    data: new Uint8Array(bytes),
    useSystemFonts: true,
    disableFontFace: true,
    isEvalSupported: false,
    cMapPacked: true,
    ...(assets
      ? {
          cMapUrl: pathToFileURL(path.join(assets, 'cmaps') + path.sep).href,
          standardFontDataUrl: pathToFileURL(path.join(assets, 'standard_fonts') + path.sep).href,
        }
      : {}),
  })
  const document = await task.promise

  const warnings: string[] = []
  const pageCount = Math.min(document.numPages, MAX_PAGES)
  if (document.numPages > MAX_PAGES) warnings.push(`文档较长，只导入了前 ${MAX_PAGES} 页`)

  const pages: string[] = []
  try {
    for (let pageNumber = 1; pageNumber <= pageCount; pageNumber += 1) {
      const page = await document.getPage(pageNumber)
      const content = await page.getTextContent()
      pages.push(joinPageText(content.items))
    }
  } finally {
    await document.destroy?.().catch(() => undefined)
    await task.destroy?.().catch(() => undefined)
  }

  let text = pages.filter(Boolean).join('\n\n')
  if (text.length > MAX_TEXT_CHARS) {
    text = text.slice(0, MAX_TEXT_CHARS)
    warnings.push('文本过多，已截断')
  }
  return { text, warnings }
}

/** Groups text items into lines by their y coordinate, then left-to-right. */
export function joinPageText(items: readonly PdfTextItem[]): string {
  const pieces = items
    .filter((item) => typeof item.str === 'string' && item.str.trim())
    .map((item) => {
      const transform = item.transform ?? []
      return {
        text: item.str as string,
        x: Number(transform[4] ?? 0),
        y: Number(transform[5] ?? 0),
        width: Number(item.width ?? 0),
      }
    })
    .sort((left, right) => (Math.abs(right.y - left.y) > LINE_TOLERANCE ? right.y - left.y : left.x - right.x))

  const lines: string[] = []
  let current = ''
  let currentY: number | null = null
  let endX = 0
  for (const piece of pieces) {
    if (currentY === null || Math.abs(piece.y - currentY) > LINE_TOLERANCE) {
      if (current) lines.push(current.trimEnd())
      current = piece.text
      currentY = piece.y
    } else {
      if (piece.x - endX > SPACE_GAP) current += ' '
      current += piece.text
    }
    endX = piece.x + piece.width
  }
  if (current) lines.push(current.trimEnd())
  return lines.join('\n').replace(/[ \t]+\n/g, '\n')
}

/**
 * Locates the installed pdfjs package.
 *
 * Development runs from the repository root, while a packaged app keeps
 * production dependencies beside (or unpacked from) app.asar.
 */
function pdfAssetDirectory(): string | null {
  const candidates = [
    path.join(process.cwd(), 'node_modules', 'pdfjs-dist'),
    path.join(path.dirname(process.execPath), 'resources', 'app.asar.unpacked', 'node_modules', 'pdfjs-dist'),
    path.join(path.dirname(process.execPath), 'resources', 'app.asar', 'node_modules', 'pdfjs-dist'),
  ]
  return candidates.find((candidate) => existsSync(path.join(candidate, 'cmaps'))) ?? null
}

/**
 * Loads the ESM-only pdfjs build.
 *
 * The bare specifier is tried first (dev, and a packaged app whose module
 * resolver understands asar). The unpacked fallback covers Electron builds
 * where a dynamic `import()` cannot read the file from inside app.asar.
 */
async function loadPdfjs(): Promise<PdfModule> {
  try {
    return await import('pdfjs-dist/legacy/build/pdf.mjs') as unknown as PdfModule
  } catch (error) {
    const assets = pdfAssetDirectory()
    const candidates = [
      ...(assets ? [path.join(assets, 'legacy', 'build', 'pdf.mjs')] : []),
      path.join(process.cwd(), 'node_modules', 'pdfjs-dist', 'legacy', 'build', 'pdf.mjs'),
    ]
    for (const candidate of candidates) {
      if (!existsSync(candidate)) continue
      return await import(pathToFileURL(candidate).href) as unknown as PdfModule
    }
    throw error
  }
}