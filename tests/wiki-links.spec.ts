import { describe, expect, it } from 'vitest'
import type { TiptapDocument } from '../src/shared/document'
import { assignMissingBlockIds, collectBlockIds } from '../src/shared/blockIds'
import { extractWikiLinkTargets, extractWikiLinks } from '../src/shared/wikiLinks'
import { detectWikiLinkTrigger, filterWikiTargets } from '../src/renderer/src/editor/core/wikiLinkMenuModel'

function link(id: string, kind: 'document' | 'journal' = 'document') {
  return { type: 'wikiLink', attrs: { targetId: id, kind, label: id } }
}

describe('internal links', () => {
  it('extracts distinct targets in document order', () => {
    const content: TiptapDocument = {
      type: 'doc',
      content: [
        { type: 'paragraph', content: [{ type: 'text', text: 'see ' }, link('a'), link('b')] },
        { type: 'blockquote', content: [{ type: 'paragraph', content: [link('a'), link('c', 'journal')] }] },
      ],
    }
    expect(extractWikiLinkTargets(content)).toEqual([
      { id: 'a', kind: 'document' },
      { id: 'b', kind: 'document' },
      { id: 'c', kind: 'journal' },
    ])
    expect(extractWikiLinks(content)).toEqual(['a', 'b', 'c'])
  })

  it('ignores malformed links and counts block references as document links', () => {
    const content: TiptapDocument = {
      type: 'doc',
      content: [
        { type: 'paragraph', content: [link(''), { type: 'wikiLink', attrs: {} }] },
        { type: 'paragraph', content: [{ type: 'blockReference', attrs: { docId: 'doc-x', blockId: 'b1' } }] },
      ],
    }
    expect(extractWikiLinks(content)).toEqual(['doc-x'])
  })
})

describe('wiki link picker', () => {
  it('opens only for a fresh [[ before the caret', () => {
    expect(detectWikiLinkTrigger('see [[付', 7)).toEqual({ start: 4, query: '付' })
    expect(detectWikiLinkTrigger('see [[[[', 8)).toBeNull()
    expect(detectWikiLinkTrigger('see [[done]]', 12)).toBeNull()
    expect(detectWikiLinkTrigger('plain', 5)).toBeNull()
  })

  it('filters by title and keeps the newest first', () => {
    const targets = [
      { id: 'a', kind: 'document' as const, title: '会议记录', updatedAt: '2026-01-01T00:00:00.000Z' },
      { id: 'b', kind: 'journal' as const, title: '日常记录', updatedAt: '2026-02-01T00:00:00.000Z' },
      { id: 'c', kind: 'document' as const, title: '项目计划', updatedAt: '2026-03-01T00:00:00.000Z' },
    ]
    expect(filterWikiTargets(targets, '记录').map((target) => target.id)).toEqual(['b', 'a'])
    expect(filterWikiTargets(targets, '').map((target) => target.id)).toEqual(['c', 'b', 'a'])
  })
})

describe('block ids', () => {
  it('assigns ids to top-level assignable blocks and reports the change', () => {
    const content: TiptapDocument = {
      type: 'doc',
      content: [
        { type: 'paragraph' },
        { type: 'heading', attrs: { level: 2 } },
        { type: 'horizontalRule' },
      ],
    }
    expect(assignMissingBlockIds(content)).toBe(true)
    const ids = collectBlockIds(content)
    expect(ids).toHaveLength(2)
    expect(new Set(ids).size).toBe(2)
    expect(content.content[2]!.attrs ?? {}).not.toHaveProperty('blockId')
    // Second run is a no-op, so saving does not rewrite ids on every save.
    expect(assignMissingBlockIds(content)).toBe(false)
  })

  it('keeps valid ids stable and replaces duplicates', () => {
    const content: TiptapDocument = {
      type: 'doc',
      content: [
        { type: 'paragraph', attrs: { blockId: 'b_keep1234' }, content: [{ type: 'text', text: 'one' }] },
        { type: 'paragraph', attrs: { blockId: 'b_keep1234' }, content: [{ type: 'text', text: 'two' }] },
      ],
    }
    expect(assignMissingBlockIds(content)).toBe(true)
    expect(content.content[0]!.attrs?.blockId).toBe('b_keep1234')
    expect(content.content[1]!.attrs?.blockId).not.toBe('b_keep1234')
  })
})