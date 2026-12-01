import { describe, expect, it } from 'vitest'
import {
  highlightRanges,
  highlightSegments,
  isEmptySearchQuery,
  parseSearchQuery,
  scoreSearchCandidate,
  type SearchCandidate,
} from '../src/shared/searchQuery'

function candidate(overrides: Partial<SearchCandidate> = {}): SearchCandidate {
  return {
    id: 'doc-1',
    kind: 'document',
    title: '每周工作周报',
    tags: ['工作', '周报'],
    categoryId: 'cat-work',
    favorite: true,
    updatedAt: '2026-05-20T09:00:00.000Z',
    searchText: '本周完成了付款流程的重构，下周继续优化。',
    ...overrides,
  }
}

const categories = new Map([['cat-work', '工作']])

describe('parseSearchQuery', () => {
  it('separates keywords, phrases and operators', () => {
    const parsed = parseSearchQuery('tag:工作 is:favorite kind:journal before:2026-06-01 after:2026-01-01 "精确 短语" 付款')
    expect(parsed.tags).toEqual(['工作'])
    expect(parsed.favoritesOnly).toBe(true)
    expect(parsed.kinds).toEqual(['journal'])
    expect(parsed.before).toBe('2026-06-01')
    expect(parsed.after).toBe('2026-01-01')
    expect(parsed.phrases).toEqual(['精确 短语'])
    expect(parsed.keywords).toEqual(['付款'])
    expect(parsed.terms).toEqual(['付款', '精确 短语'])
    expect(isEmptySearchQuery(parsed)).toBe(false)
  })

  it('keeps unknown or malformed operators as keywords', () => {
    const parsed = parseSearchQuery('color:blue before:not-a-date is:whatever')
    expect(parsed.keywords).toEqual(['color:blue', 'before:not-a-date', 'is:whatever'])
    expect(parsed.before).toBeUndefined()
  })

  it('treats a lone filter as a non-empty query', () => {
    const parsed = parseSearchQuery('is:favorite')
    expect(parsed.favoritesOnly).toBe(true)
    expect(parsed.terms).toEqual([])
    expect(isEmptySearchQuery(parsed)).toBe(false)
  })
})

describe('scoreSearchCandidate', () => {
  it('filters by tag, kind, favorite and category name', () => {
    const parsed = parseSearchQuery('tag:工作 kind:document is:favorite category:工作 before:2026-06-01 after:2026-05-01')
    expect(scoreSearchCandidate(candidate(), parsed, categories)).not.toBeNull()
    expect(scoreSearchCandidate(candidate({ favorite: false }), parsed, categories)).toBeNull()
    expect(scoreSearchCandidate(candidate({ kind: 'journal' }), parsed, categories)).toBeNull()
    expect(scoreSearchCandidate(candidate({ tags: ['生活'] }), parsed, categories)).toBeNull()
    expect(scoreSearchCandidate(candidate({ updatedAt: '2026-07-01T00:00:00.000Z' }), parsed, categories)).toBeNull()
  })

  it('requires every keyword to appear somewhere', () => {
    const parsed = parseSearchQuery('付款 不存在的词')
    expect(scoreSearchCandidate(candidate(), parsed, categories)).toBeNull()
  })

  it('ranks a title hit above a tag hit above a body hit', () => {
    const parsed = parseSearchQuery('周报')
    const titleHit = scoreSearchCandidate(candidate(), parsed, categories)
    const tagHit = scoreSearchCandidate(candidate({ title: '五月记录' }), parsed, categories)
    const bodyHit = scoreSearchCandidate(candidate({ title: '五月记录', tags: [], searchText: '周报写完了' }), parsed, categories)
    expect(titleHit!.score).toBeGreaterThan(tagHit!.score)
    expect(tagHit!.score).toBeGreaterThan(bodyHit!.score)
    expect(titleHit!.match).toBe('title')
    expect(bodyHit!.match).toBe('body')
  })

  it('returns a body snippet with highlight ranges', () => {
    const parsed = parseSearchQuery('付款')
    const scored = scoreSearchCandidate(candidate(), parsed, categories)!
    expect(scored.snippet).toContain('付款')
    expect(scored.highlights.length).toBeGreaterThan(0)
    const [range] = scored.highlights
    expect(scored.snippet.slice(range!.start, range!.end)).toBe('付款')
  })

  it('matches filter-only queries without terms', () => {
    const parsed = parseSearchQuery('is:favorite')
    const scored = scoreSearchCandidate(candidate(), parsed, categories)!
    expect(scored.match).toBe('filter')
    expect(scored.score).toBe(0)
    expect(scored.snippet).toBe('')
  })
})

describe('highlight helpers', () => {
  it('merges overlapping ranges and ignores case', () => {
    expect(highlightRanges('Alpha beta ALPHA', ['alpha', 'alph'])).toEqual([
      { start: 0, end: 5 },
      { start: 11, end: 16 },
    ])
  })

  it('splits text into marked and unmarked runs', () => {
    expect(highlightSegments('a关键b', ['关键'])).toEqual([
      { text: 'a', mark: false },
      { text: '关键', mark: true },
      { text: 'b', mark: false },
    ])
  })

  it('returns a single unmarked run when nothing matches', () => {
    expect(highlightSegments('abc', ['zzz'])).toEqual([{ text: 'abc', mark: false }])
    expect(highlightSegments('', ['a'])).toEqual([])
  })
})