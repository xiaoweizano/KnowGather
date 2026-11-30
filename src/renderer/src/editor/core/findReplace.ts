import type { Node as ProseMirrorNode } from '@tiptap/pm/model'

/**
 * Find and replace over the editor document.
 *
 * Kept free of ProseMirror state so the matching rules are unit-testable: the
 * view layer supplies a plain document and the search options, and receives
 * ranges it can turn into selections or transactions.
 *
 * Matching is a literal, case-insensitive substring search. That is deliberate:
 * a regex box invites catastrophic patterns on user input, and CJK text has no
 * word boundaries for a smarter matcher to use anyway.
 */

export interface FindOptions {
  query: string
  caseSensitive?: boolean
  wholeWord?: boolean
}

/** Ranges are `[from, to)` positions in the ProseMirror document. */
export interface FindMatch {
  from: number
  to: number
}

/** Text and position of every text run, used to search and to highlight. */
export interface TextSegment {
  from: number
  to: number
  text: string
}

/**
 * Collects text runs with their document positions.
 *
 * Positions follow ProseMirror's own numbering: the document starts at 0 and a
 * text run beginning at `from` occupies `text.length` characters. A match
 * spanning a mark boundary yields several segments; the caller merges their
 * ranges, which is why a match is reported as one `[from, to)` pair even
 * though it may cover more than one run.
 */
export function collectTextSegments(doc: ProseMirrorNode): TextSegment[] {
  const segments: TextSegment[] = []
  doc.descendants((node, pos) => {
    if (!node.isText || !node.text) return
    segments.push({ from: pos, to: pos + node.text.length, text: node.text })
  })
  return segments
}

/**
 * Finds every non-overlapping match in the order they appear.
 *
 * Matching happens over one concatenated string so a phrase broken by markup
 * (`**bo**ld` laid out as two runs) still matches; each hit is then mapped back
 * to the runs it covers.
 */
export function findMatches(segments: readonly TextSegment[], options: FindOptions): FindMatch[] {
  const query = options.query
  if (!query) return []
  const haystack = segments.map((segment) => segment.text).join('')
  const needle = query
  const compare = options.caseSensitive
    ? haystack
    : haystack.toLocaleLowerCase('zh-CN')
  const target = options.caseSensitive ? needle : needle.toLocaleLowerCase('zh-CN')

  // Build a flat index → segment offset table once; a per-character map would
  // be simpler but allocates one entry per character of the document.
  const offsets: number[] = []
  let running = 0
  for (const segment of segments) {
    offsets.push(running)
    running += segment.text.length
  }

  const matches: FindMatch[] = []
  let index = compare.indexOf(target)
  while (index >= 0) {
    const end = index + target.length
    if (!options.wholeWord || isWordBounded(compare, index, end)) {
      matches.push({
        from: positionAt(segments, offsets, index),
        to: positionAt(segments, offsets, end, true),
      })
    }
    index = compare.indexOf(target, end)
  }
  return matches
}

/** True when the match is not flanked by letters/digits (CJK counts as word). */function isWordBounded(text: string, from: number, to: number): boolean {
  const before = from > 0 ? text[from - 1]! : ''
  const after = to < text.length ? text[to]! : ''
  return !isWordChar(before) && !isWordChar(after)
}

function isWordChar(char: string): boolean {
  return /[\p{L}\p{N}_]/u.test(char)
}

/**
 * Maps a character offset in the concatenated text back to a document
 * position. `isEnd` makes an offset that lands on the start of the next run
 * resolve to the end of the previous one, which is what a range needs.
 */
function positionAt(segments: readonly TextSegment[], offsets: readonly number[], index: number, isEnd = false): number {
  for (let position = 0; position < segments.length; position += 1) {
    const segment = segments[position]!
    const start = offsets[position]!
    const end = start + segment.text.length
    if (index < end || (isEnd && index === end)) {
      return segment.from + (index - start)
    }
  }
  // Past the end of the last run: clamp so a trailing match stays valid.
  const last = segments[segments.length - 1]
  return last ? last.to : 0
}

/** Replacement ranges in the order they must be applied: last one first. */
export function replacementSteps(matches: readonly FindMatch[]): FindMatch[] {
  return [...matches].reverse()
}
