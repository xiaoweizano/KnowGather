export interface WikiLinkTrigger {
  /** Offset of the first `[` in the editor's parent text. */
  start: number
  query: string
}

export interface WikiTarget {
  id: string
  kind: 'document' | 'journal'
  title: string
  updatedAt: string
}

/**
 * Detects `[[partial title` immediately before the caret.
 *
 * Only the text of the current parent block is searched: an internal link is
 * typed inside one paragraph, and matching across blocks would open the menu
 * when a document legitimately contains `[[` earlier.
 */
export function detectWikiLinkTrigger(
  textBeforeCaret: string,
  caretPosition: number,
  options: { composing?: boolean } = {},
): WikiLinkTrigger | null {
  if (options.composing) return null
  const open = textBeforeCaret.lastIndexOf('[[')
  if (open < 0) return null
  if (open > 0 && textBeforeCaret[open - 1] === '[') return null
  const query = textBeforeCaret.slice(open + 2)
  if (/[[\]\n]/.test(query)) return null
  if (query.length > 80) return null
  return { start: caretPosition - query.length - 2, query }
}

export function filterWikiTargets(targets: readonly WikiTarget[], query: string, limit = 8): WikiTarget[] {
  const needle = query.trim().toLocaleLowerCase('zh-CN')
  const matches = needle
    ? targets.filter((target) => target.title.toLocaleLowerCase('zh-CN').includes(needle))
    : [...targets]
  return matches
    .sort((left, right) => right.updatedAt.localeCompare(left.updatedAt))
    .slice(0, Math.max(1, limit))
}