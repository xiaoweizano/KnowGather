import type { RecordKind } from './document.js'
import { searchSnippet } from './documentText.js'

/**
 * Query syntax and scoring shared by the main-process repository and the
 * browser fallback, so a search in the preview and one in the app rank the
 * same results the same way.
 *
 * Supported operators (case-insensitive): `tag:`, `category:`, `is:favorite`,
 * `kind:document|journal`, `before:YYYY-MM-DD`, `after:YYYY-MM-DD`, and
 * double-quoted `"exact phrase"`. Anything else is a plain keyword. Every
 * keyword, phrase and filter must match (AND); results are ranked by where the
 * terms hit (title > tag > body).
 */

export interface ParsedSearchQuery {
  keywords: string[]
  phrases: string[]
  tags: string[]
  categories: string[]
  favoritesOnly: boolean
  kinds: RecordKind[]
  /** Inclusive `YYYY-MM-DD` bounds on the record's updated date. */
  before?: string
  after?: string
  /** Keywords and phrases, in the order written; used for snippets. */
  terms: string[]
}

export interface SearchCandidate {
  id: string
  kind: RecordKind
  title: string
  tags: string[]
  categoryId: string | null
  favorite: boolean
  updatedAt: string
  searchText: string
}

export type SearchMatchField = 'title' | 'tag' | 'body' | 'filter'

export interface SearchScore {
  score: number
  matchedTitle: boolean
  snippet: string
  match: SearchMatchField
  highlights: HighlightRange[]
}

export interface HighlightRange {
  start: number
  end: number
}

interface RawToken {
  text: string
  quoted: boolean
}

const OPERATOR = /^([a-z]+):(.*)$/i
const DATE = /^\d{4}-\d{2}-\d{2}$/

export function parseSearchQuery(raw: string): ParsedSearchQuery {
  const parsed: ParsedSearchQuery = {
    keywords: [],
    phrases: [],
    tags: [],
    categories: [],
    favoritesOnly: false,
    kinds: [],
    terms: [],
  }

  for (const token of tokenize(raw)) {
    const text = token.text.trim()
    if (!text) continue
    const operator = token.quoted || text.includes(':') ? OPERATOR.exec(text) : null
    const key = operator?.[1]?.toLocaleLowerCase('en-US') ?? ''
    const value = operator?.[2]?.trim() ?? ''

    if (operator && value) {
      if (key === 'tag') {
        pushUnique(parsed.tags, value)
        continue
      }
      if (key === 'category') {
        pushUnique(parsed.categories, value)
        continue
      }
      if (key === 'before' || key === 'after') {
        if (DATE.test(value)) {
          parsed[key] = value
          continue
        }
      }
      if (key === 'kind') {
        const kind = value.toLocaleLowerCase('en-US')
        if (kind === 'document' || kind === 'journal') {
          pushUnique(parsed.kinds, kind)
          continue
        }
      }
      if (key === 'is') {
        const flag = value.toLocaleLowerCase('en-US')
        if (flag === 'favorite' || flag === 'starred') {
          parsed.favoritesOnly = true
          continue
        }
        if (flag === 'document' || flag === 'journal') {
          pushUnique(parsed.kinds, flag)
          continue
        }
      }
    }

    if (token.quoted) parsed.phrases.push(text)
    else parsed.keywords.push(text)
  }

  parsed.terms = [...parsed.keywords, ...parsed.phrases]
  return parsed
}

/** True when the query carries no terms or filters and will match nothing. */
export function isEmptySearchQuery(parsed: ParsedSearchQuery): boolean {
  return parsed.terms.length === 0
    && parsed.tags.length === 0
    && parsed.categories.length === 0
    && parsed.kinds.length === 0
    && !parsed.favoritesOnly
    && !parsed.before
    && !parsed.after
}

/**
 * Applies filters and ranks one candidate.
 *
 * `categories` maps category id → display name, so `category:工作` and
 * `category:<id>` both work.
 */
export function scoreSearchCandidate(
  candidate: SearchCandidate,
  parsed: ParsedSearchQuery,
  categories?: ReadonlyMap<string, string>,
): SearchScore | null {
  const lowerTitle = candidate.title.toLocaleLowerCase('zh-CN')
  const lowerTags = candidate.tags.map((tag) => tag.toLocaleLowerCase('zh-CN'))
  const categoryName = candidate.categoryId ? categories?.get(candidate.categoryId) ?? '' : ''
  const lowerCategoryName = categoryName.toLocaleLowerCase('zh-CN')
  const updatedDay = candidate.updatedAt.slice(0, 10)

  if (parsed.kinds.length && !parsed.kinds.includes(candidate.kind)) return null
  if (parsed.favoritesOnly && !candidate.favorite) return null
  if (parsed.before && updatedDay > parsed.before) return null
  if (parsed.after && updatedDay < parsed.after) return null
  for (const tag of parsed.tags) {
    const needle = tag.toLocaleLowerCase('zh-CN')
    if (!lowerTags.some((candidateTag) => candidateTag === needle)) return null
  }
  for (const category of parsed.categories) {
    const needle = category.toLocaleLowerCase('zh-CN')
    const matchesId = candidate.categoryId !== null && candidate.categoryId.toLocaleLowerCase('zh-CN') === needle
    if (!matchesId && lowerCategoryName !== needle) return null
  }

  const lowerText = candidate.searchText.toLocaleLowerCase('zh-CN')
  let score = 0
  let matchedTitle = false
  let matchedTag = false
  let matchedBody = false
  const bodyNeedles: string[] = []

  for (const rawTerm of parsed.terms) {
    const term = rawTerm.toLocaleLowerCase('zh-CN')
    if (!term) continue
    let found = false

    if (lowerTitle === term) {
      score += 90
      found = true
      matchedTitle = true
    } else if (lowerTitle.includes(term)) {
      score += 30
      found = true
      matchedTitle = true
    }

    if (lowerTags.includes(term)) {
      score += 24
      found = true
      matchedTag = true
    } else if (lowerTags.some((candidateTag) => candidateTag.includes(term))) {
      score += 12
      found = true
      matchedTag = true
    }

    const occurrences = countOccurrences(lowerText, term)
    if (occurrences > 0) {
      score += 5 + Math.min(occurrences - 1, 10)
      found = true
      matchedBody = true
      bodyNeedles.push(rawTerm)
    }

    if (!found) return null
  }

  const snippet = bodyNeedles.length
    ? searchSnippet(candidate.searchText, bodyNeedles[0]!, 60) ?? ''
    : ''

  return {
    score,
    matchedTitle,
    snippet,
    match: matchedTitle ? 'title' : matchedTag ? 'tag' : matchedBody ? 'body' : 'filter',
    highlights: snippet ? highlightRanges(snippet, bodyNeedles) : [],
  }
}

/** Non-overlapping match ranges, merged when terms overlap. */
export function highlightRanges(text: string, terms: readonly string[]): HighlightRange[] {
  const lower = text.toLocaleLowerCase('zh-CN')
  const ranges: HighlightRange[] = []
  const ordered = [...terms]
    .map((term) => term.trim().toLocaleLowerCase('zh-CN'))
    .filter(Boolean)
    .sort((left, right) => right.length - left.length)

  for (const needle of ordered) {
    let index = lower.indexOf(needle)
    while (index >= 0) {
      ranges.push({ start: index, end: index + needle.length })
      index = lower.indexOf(needle, index + Math.max(1, needle.length))
    }
  }

  ranges.sort((left, right) => left.start - right.start || right.end - left.end)
  const merged: HighlightRange[] = []
  for (const range of ranges) {
    const last = merged[merged.length - 1]
    if (last && range.start <= last.end) {
      last.end = Math.max(last.end, range.end)
    } else {
      merged.push({ ...range })
    }
  }
  return merged
}

export interface HighlightSegment {
  text: string
  mark: boolean
}

/** Splits text into marked/unmarked runs for template rendering. */
export function highlightSegments(text: string, terms: readonly string[]): HighlightSegment[] {
  const ranges = highlightRanges(text, terms)
  if (!ranges.length) return text ? [{ text, mark: false }] : []
  const segments: HighlightSegment[] = []
  let cursor = 0
  for (const range of ranges) {
    if (range.start > cursor) segments.push({ text: text.slice(cursor, range.start), mark: false })
    segments.push({ text: text.slice(range.start, range.end), mark: true })
    cursor = range.end
  }
  if (cursor < text.length) segments.push({ text: text.slice(cursor), mark: false })
  return segments
}

function tokenize(raw: string): RawToken[] {
  const tokens: RawToken[] = []
  let buffer = ''
  let quoted = false
  let inQuote = false

  const flush = (): void => {
    if (!buffer) return
    tokens.push({ text: buffer, quoted })
    buffer = ''
    quoted = false
  }

  for (const character of raw) {
    if (character === '"') {
      inQuote = !inQuote
      quoted = true
      continue
    }
    if (!inQuote && /\s/.test(character)) {
      flush()
      continue
    }
    buffer += character
  }
  flush()
  return tokens
}

function pushUnique<T>(list: T[], value: T): void {
  if (!list.includes(value)) list.push(value)
}

function countOccurrences(haystack: string, needle: string): number {
  if (!needle) return 0
  let count = 0
  let index = haystack.indexOf(needle)
  while (index >= 0) {
    count += 1
    index = haystack.indexOf(needle, index + Math.max(1, needle.length))
  }
  return count
}