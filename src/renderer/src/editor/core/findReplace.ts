import type { Editor } from '@tiptap/core'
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
  /** Position of the containing text block; prevents matches crossing paragraphs/cells. */
  block?: number
}

/**
 * Collects text runs with their document positions.
 *
 * Positions follow ProseMirror's own numbering: the document starts at 0 and a
 * text run beginning at `from` occupies `text.length` characters. The block key
 * keeps mark-split inline runs together while keeping separate text blocks apart.
 */
export function collectTextSegments(doc: ProseMirrorNode): TextSegment[] {
  const segments: TextSegment[] = []
  doc.descendants((node, pos) => {
    if (!node.isText || !node.text) return
    const resolved = doc.resolve(pos)
    segments.push({
      from: pos,
      to: pos + node.text.length,
      text: node.text,
      block: resolved.depth ? resolved.before(resolved.depth) : 0,
    })
  })
  return segments
}

/**
 * Finds every non-overlapping match in document order. Text is concatenated
 * within each block only, so a phrase can cross mark boundaries but not blocks.
 */
export function findMatches(segments: readonly TextSegment[], options: FindOptions): FindMatch[] {
  const query = options.query
  if (!query) return []

  // Keep text runs together only when they belong to the same text block.
  // This allows matches across bold/italic boundaries but never across a
  // paragraph, list item, or table cell boundary.
  const groups = new Map<number | undefined, TextSegment[]>()
  for (const segment of segments) {
    const group = groups.get(segment.block) ?? []
    group.push(segment)
    groups.set(segment.block, group)
  }

  return [...groups.values()].flatMap((group) => findMatchesInGroup(group, query, options))
}

function findMatchesInGroup(segments: readonly TextSegment[], needle: string, options: FindOptions): FindMatch[] {
  const haystack = segments.map((segment) => segment.text).join('')
  const compare = options.caseSensitive ? haystack : haystack.toLocaleLowerCase('zh-CN')
  const target = options.caseSensitive ? needle : needle.toLocaleLowerCase('zh-CN')
  if (!target) return []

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

/** Applies all replacements in one editor transaction, so one undo restores the original text. */
export function replaceMatches(editor: Editor, matches: readonly FindMatch[], replacement: string): boolean {
  if (editor.isDestroyed || !matches.length) return false
  const chain = editor.chain()
  let applied = 0
  for (const match of replacementSteps(matches)) {
    if (match.from < 0 || match.to > editor.state.doc.content.size || match.from >= match.to) continue
    if (replacement.length === 0) {
      chain.deleteRange({ from: match.from, to: match.to })
    } else {
      // Replacement is literal text, not HTML to be parsed by Tiptap.
      chain.insertContentAt(
        { from: match.from, to: match.to },
        { type: 'text', text: replacement },
      )
    }
    applied += 1
  }
  return applied > 0 && chain.run()
}

/** Latin/digit word boundaries; CJK phrases remain searchable without artificial spaces. */
function isWordBounded(text: string, from: number, to: number): boolean {
  const before = from > 0 ? text[from - 1]! : ''
  const after = to < text.length ? text[to]! : ''
  return !isWordChar(before) && !isWordChar(after)
}

function isWordChar(char: string): boolean {
  if (!/[\p{L}\p{N}_]/u.test(char)) return false
  return !/[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Hangul}]/u.test(char)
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
