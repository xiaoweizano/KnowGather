import { describe, expect, it } from 'vitest'
import type { TiptapDocument } from '@shared/document'
import { documentToMarkdown } from '../src/renderer/src/editor/core/markdown'

describe('Markdown link export', () => {
  it('escapes parentheses in link destinations', () => {
    const document = {
      type: 'doc',
      content: [{
        type: 'paragraph',
        content: [{
          type: 'text',
          text: '设计稿',
          marks: [{ type: 'link', attrs: { href: 'https://example.com/path_(draft)' } }],
        }],
      }],
    } as unknown as TiptapDocument

    expect(documentToMarkdown(document))
      .toBe('[设计稿](https://example.com/path_\\(draft\\))\n')
  })

  it('escapes backslashes in link destinations', () => {
    const document = {
      type: 'doc',
      content: [{
        type: 'paragraph',
        content: [{
          type: 'text',
          text: '文档',
          marks: [{ type: 'link', attrs: { href: 'https://example.com/a\\b' } }],
        }],
      }],
    } as unknown as TiptapDocument

    expect(documentToMarkdown(document))
      .toBe('[文档](https://example.com/a\\\\b)\n')
  })

  it('preserves hard breaks inside paragraphs', () => {
    const document = {
      type: 'doc',
      content: [{
        type: 'paragraph',
        content: [
          { type: 'text', text: '第一行' },
          { type: 'hardBreak' },
          { type: 'text', text: '第二行' },
        ],
      }],
    } as unknown as TiptapDocument

    expect(documentToMarkdown(document)).toBe('第一行  \n第二行\n')
  })
})
