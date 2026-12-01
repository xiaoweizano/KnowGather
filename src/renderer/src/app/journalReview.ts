import type { JournalSummary, TiptapDocument } from '../../../shared/document'
import { localDayKey } from '../../../shared/settings'

export type ReviewPeriod = 'week' | 'month' | 'year'

export interface ReviewRange {
  /** Inclusive local `YYYY-MM-DD` bounds. */
  from: string
  to: string
  label: string
}

export interface ReviewStats {
  entries: number
  characters: number
  activeDays: number
  bestStreak: number
  topCategories: Array<{ name: string; count: number }>
}

export interface JournalReview {
  title: string
  content: TiptapDocument
  stats: ReviewStats
}

export interface ReviewEntry {
  id: string
  title: string
  createdAt: string
  characters?: number
  categoryId?: string | null
}

/** Calendar week (Mon–Sun), month or year containing `now`. */
export function reviewRange(period: ReviewPeriod, now = new Date()): ReviewRange {
  const start = new Date(now.getFullYear(), now.getMonth(), now.getDate())
  if (period === 'week') {
    const offset = (start.getDay() + 6) % 7
    start.setDate(start.getDate() - offset)
    const end = new Date(start)
    end.setDate(start.getDate() + 6)
    return { from: localDayKey(start), to: localDayKey(end), label: `${localDayKey(start)} – ${localDayKey(end)}` }
  }
  if (period === 'month') {
    const begin = new Date(now.getFullYear(), now.getMonth(), 1)
    const end = new Date(now.getFullYear(), now.getMonth() + 1, 0)
    return {
      from: localDayKey(begin),
      to: localDayKey(end),
      label: `${now.getFullYear()} 年 ${now.getMonth() + 1} 月`,
    }
  }
  return {
    from: `${now.getFullYear()}-01-01`,
    to: `${now.getFullYear()}-12-31`,
    label: `${now.getFullYear()} 年`,
  }
}

export function buildJournalReview(
  entries: readonly (JournalSummary | ReviewEntry)[],
  period: ReviewPeriod,
  options: { now?: Date; categoryNames?: ReadonlyMap<string, string> } = {},
): JournalReview {
  const now = options.now ?? new Date()
  const range = reviewRange(period, now)
  const inRange = entries
    .map((entry) => ({ entry, day: localDayKey(new Date(entry.createdAt)) }))
    .filter(({ day }) => day >= range.from && day <= range.to)
    .sort((left, right) => left.day.localeCompare(right.day))

  const days = new Set(inRange.map(({ day }) => day))
  const characters = inRange.reduce((total, { entry }) => total + (entry.characters ?? 0), 0)
  const categoryCounts = new Map<string, number>()
  for (const { entry } of inRange) {
    if (!entry.categoryId) continue
    categoryCounts.set(entry.categoryId, (categoryCounts.get(entry.categoryId) ?? 0) + 1)
  }
  const topCategories = [...categoryCounts.entries()]
    .map(([id, count]) => ({ name: options.categoryNames?.get(id) ?? '未分类', count }))
    .sort((left, right) => right.count - left.count)
    .slice(0, 3)

  const stats: ReviewStats = {
    entries: inRange.length,
    characters,
    activeDays: days.size,
    bestStreak: longestRun([...days].sort()),
    topCategories,
  }

  const title = `${range.label}回顾`
  return {
    title,
    stats,
    content: buildDocument(title, range, stats, inRange, options.categoryNames),
  }
}

function longestRun(days: readonly string[]): number {
  let best = 0
  let run = 0
  let previous: Date | null = null
  for (const day of days) {
    const current = new Date(`${day}T12:00:00`)
    if (previous && current.getTime() - previous.getTime() === 86_400_000) run += 1
    else run = 1
    best = Math.max(best, run)
    previous = current
  }
  return best
}

function buildDocument(
  title: string,
  range: ReviewRange,
  stats: ReviewStats,
  entries: readonly { entry: JournalSummary | ReviewEntry; day: string }[],
  categoryNames?: ReadonlyMap<string, string>,
): TiptapDocument {
  const paragraph = (text: string): { type: string; content: Array<{ type: string; text: string }> } => ({
    type: 'paragraph',
    content: text ? [{ type: 'text', text }] : [],
  })
  const bullet = (text: string) => ({
    type: 'listItem',
    content: [paragraph(text)],
  })

  const statLines = [
    `共 ${stats.entries} 条记录，${stats.characters} 字。`,
    `活跃 ${stats.activeDays} 天，最长连续 ${stats.bestStreak} 天。`,
    ...(stats.topCategories.length
      ? [`常写分类：${stats.topCategories.map((item) => `${item.name}（${item.count}）`).join('、')}。`]
      : []),
  ]

  const recent = entries.slice(-20).reverse().map(({ entry, day }) => {
    const category = entry.categoryId ? categoryNames?.get(entry.categoryId) : undefined
    const label = `${day.slice(5)} · ${entry.title || '无标题'}${category ? `（${category}）` : ''}`
    return bullet(label)
  })

  const content: TiptapDocument['content'] = [
    { type: 'heading', attrs: { level: 1 }, content: [{ type: 'text', text: `${title}（${range.label}）` }] },
    paragraph('这段时间的记录汇总：'),
    { type: 'bulletList', content: statLines.map(bullet) },
  ]
  if (recent.length) {
    content.push(
      { type: 'heading', attrs: { level: 2 }, content: [{ type: 'text', text: '这段时间的记录' }] },
      { type: 'bulletList', content: recent },
    )
  }
  content.push(paragraph('回头看看，哪些值得沉淀到知识库？'))
  return { type: 'doc', content }
}