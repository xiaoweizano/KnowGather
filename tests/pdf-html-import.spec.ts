import { describe, expect, it } from 'vitest'
import { convertHtmlText } from '../src/main/importers/html'
import { convertPdfFile, joinPageText } from '../src/main/importers/pdf'

/** Smallest useful one-page PDF with a single Helvetica text run. */
function makePdf(text: string): Buffer {
  const escaped = text.replace(/[()\\]/g, (character) => `\\${character}`)
  const stream = `BT\n/F1 24 Tf\n72 720 Td\n(${escaped}) Tj\nET`
  const objects = [
    '<< /Type /Catalog /Pages 2 0 R >>',
    '<< /Type /Pages /Kids [3 0 R] /Count 1 >>',
    '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Contents 4 0 R /Resources << /Font << /F1 5 0 R >> >> >>',
    `<< /Length ${Buffer.byteLength(stream)} >>\nstream\n${stream}\nendstream`,
    '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>',
  ]
  let output = '%PDF-1.4\n'
  const offsets: number[] = []
  objects.forEach((body, index) => {
    offsets.push(Buffer.byteLength(output))
    output += `${index + 1} 0 obj\n${body}\nendobj\n`
  })
  const xref = Buffer.byteLength(output)
  output += `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n`
  for (const offset of offsets) output += `${String(offset).padStart(10, '0')} 00000 n \n`
  output += `trailer\n<< /Size ${objects.length + 1} /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF\n`
  return Buffer.from(output, 'latin1')
}

describe('PDF text assembly', () => {
  it('groups items into lines by y and inserts spaces at wide gaps', () => {
    const text = joinPageText([
      { str: 'world', transform: [1, 0, 0, 1, 70, 700], width: 40 },
      { str: 'Hello', transform: [1, 0, 0, 1, 10, 700], width: 50 },
      { str: 'second line', transform: [1, 0, 0, 1, 10, 680], width: 90 },
    ])
    expect(text).toBe('Hello world\nsecond line')
  })

  it('extracts the text layer from a real PDF', async () => {
    const document = await convertPdfFile(
      'Hello.pdf',
      'Hello',
      makePdf('Hello PDF'),
      '2024-05/Hello.pdf',
      new Date('2024-05-20T00:00:00Z'),
    )
    expect(document.format).toBe('pdf')
    expect(document.date).toBe('2024-05-20')
    expect(document.html).toContain('Hello PDF')
  })
})

describe('HTML import', () => {
  it('keeps the body, drops scripts and remote images, and reads the title', () => {
    const conversion = convertHtmlText(`
      <html><head><title>示例文章</title><script>alert(1)</script></head>
      <body><nav>导航</nav><article><h1>标题</h1><p>正文 <img src="https://example.com/a.png"> 内容</p></article></body></html>
    `)
    expect(conversion.title).toBe('示例文章')
    expect(conversion.html).toContain('<p>正文')
    expect(conversion.html).not.toContain('<script')
    expect(conversion.html).not.toContain('<img')
    expect(conversion.warnings).toContain('远程图片已省略')
  })

  it('rejects a page with no readable text', () => {
    expect(() => convertHtmlText('<html><body><script>x</script></body></html>')).toThrow()
  })
})