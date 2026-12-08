import { describe, expect, it } from 'vitest'
import type { TiptapDocument } from '@shared/document'
import { documentToMarkdown } from '../src/renderer/src/editor/core/markdown'

function exportTable(rows: string[][]): string {
  const document = {
    type: 'doc',
    content: [{
      type: 'table',
      content: rows.map((cells) => ({
        type: 'tableRow',
        content: cells.map((text) => ({
          type: 'tableCell',
          content: [{ type: 'paragraph', content: [{ type: 'text', text }] }],
        })),
      })),
    }],
  } as unknown as TiptapDocument
  return documentToMarkdown(document)
}

describe('Markdown table export', () => {
  it('preserves a single-column table without adding extra columns', () => {
    expect(exportTable([['名称'], ['拾知']])).toBe('| 名称 |\n| --- |\n| 拾知 |\n')
  })

  it('preserves a two-column table without adding a third column', () => {
    expect(exportTable([['名称', '数量'], ['苹果', '3']]))
      .toBe('| 名称 | 数量 |\n| --- | --- |\n| 苹果 | 3 |\n')
  })

  it('pads shorter rows to the widest row, not an arbitrary minimum', () => {
    expect(exportTable([['名称', '数量', '备注'], ['苹果']]))
      .toBe('| 名称 | 数量 | 备注 |\n| --- | --- | --- |\n| 苹果 |  |  |\n')
  })
})
