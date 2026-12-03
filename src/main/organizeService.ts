/**
 * The nightly auto-organize pass.
 *
 * Once a day (or on demand) it collects what changed today, asks the configured
 * model for a short digest — highlights, tag suggestions for today's documents,
 * and a few stale documents worth revisiting — and writes the result as one
 * library document titled `自动整理 · YYYY-MM-DD`. Re-running the same day
 * updates that document instead of piling up copies.
 *
 * The prompt and reply parsing are pure functions so the pass can be tested
 * without a model: `parseOrganizeReply` accepts a JSON object with or without a
 * code fence, because that is how models actually answer.
 */
import { randomUUID } from 'node:crypto'
import type { AiProviderConfig } from '../shared/ai.js'
import type { DocumentSummary, JournalSummary, TiptapDocument, TiptapNode } from '../shared/document.js'
import { localDayKey } from '../shared/settings.js'
import { streamAiChat, type AiFetch } from './aiClient.js'
import type { AtomicDocumentRepository } from './documentRepository.js'
import { tm } from './locale.js'

export interface OrganizeEntry {
  kind: 'document' | 'journal'
  title: string
  excerpt: string
}

export interface OrganizeReport {
  highlights: string[]
  tagSuggestions: Array<{ title: string; tags: string[] }>
  review: Array<{ title: string; reason: string }>
}export type OrganizeOutcome =
  | { status: 'written'; title: string }
  | { status: 'idle' }
  | { status: 'error'; message: string }

/** Documents untouched for this many days become revisit candidates. */
const STALE_DAYS = 30
const STALE_CANDIDATES = 8

export function buildOrganizePrompt(
  entries: readonly OrganizeEntry[],
  tagVocabulary: readonly string[],
  stale: readonly OrganizeEntry[],
  dayKey: string,
): string {
  const lines: string[] = [
    'You are tidying a personal knowledge base at the end of the day.',
    `Today is ${dayKey}.`,
    'Reply with ONLY a JSON object — no prose, no code fence — shaped like:',
    '{"highlights": ["..."], "tagSuggestions": [{"title": "...", "tags": ["..."]}], "review": [{"title": "...", "reason": "..."}]}',
    'highlights: at most 5 short bullets summarizing the entries below, in the same language they are written in.',
    'tagSuggestions: for each document entry below, 1-3 short tags; reuse the existing vocabulary when one fits.',
    'review: at most 3 stale documents worth revisiting, each with a one-line reason in their language.',
    '',
    'Entries from today:',
  ]
  for (const entry of entries) {
    lines.push(`- [${entry.kind}] ${entry.title}: ${entry.excerpt || '(no text)'}`)
  }
  if (tagVocabulary.length) lines.push('', `Existing tags: ${tagVocabulary.join(', ')}`)
  if (stale.length) {
    lines.push('', `Stale documents (untouched for ${STALE_DAYS}+ days):`)
    for (const entry of stale) lines.push(`- ${entry.title}: ${entry.excerpt || '(no text)'}`)
  }
  return lines.join('\n')
}

/** Parses the model's reply; null when nothing usable came back. */
export function parseOrganizeReply(text: string): OrganizeReport | null {
  const stripped = text.replace(/```(?:json)?\s*([\s\S]*?)```/g, '$1').trim()
  const start = stripped.indexOf('{')
  const end = stripped.lastIndexOf('}')
  if (start < 0 || end <= start) return null
  let parsed: unknown
  try {
    parsed = JSON.parse(stripped.slice(start, end + 1))
  } catch {
    return null
  }
  if (typeof parsed !== 'object' || parsed === null) return null
  const record = parsed as Record<string, unknown>
  const highlights = stringList(record.highlights).slice(0, 5)
  const tagSuggestions = record.tagSuggestions
    ? pairList(record.tagSuggestions).slice(0, 20)
    : []
  const review = record.review
    ? reviewList(record.review).slice(0, 3)
    : []
  if (!highlights.length && !tagSuggestions.length && !review.length) return null
  return { highlights, tagSuggestions, review }
}

/** Builds the digest document body; empty sections are omitted. */
export function renderOrganizeDocument(report: OrganizeReport, dayKey: string): TiptapDocument {
  const content: TiptapNode[] = []
  const section = (heading: string, items: readonly string[]): void => {
    if (!items.length) return
    content.push({
      type: 'heading',
      attrs: { level: 2 },
      content: [{ type: 'text', text: heading }],
    })
    content.push({
      type: 'bulletList',
      content: items.map((text) => ({
        type: 'listItem',
        content: [{ type: 'paragraph', content: [{ type: 'text', text }] }],
      })),
    })
  }
  section(tm('organizeHighlights'), report.highlights)
  section(
    tm('organizeTagSuggestions'),
    report.tagSuggestions.map((suggestion) => `${suggestion.title} — ${suggestion.tags.join('、')}`),
  )
  section(
    tm('organizeReview'),
    report.review.map((item) => `${item.title} — ${item.reason}`),
  )
  if (!content.length) content.push({ type: 'paragraph' })
  return { type: 'doc', content }
}

/**
 * Runs one pass and writes the digest document.
 *
 * `idle` means there was nothing from today to organize — no model call is
 * spent on an empty day. An existing digest for the same day is updated in
 * place, so re-running never duplicates.
 */
export async function runOrganizePass(
  repository: AtomicDocumentRepository,
  config: AiProviderConfig,
  now = new Date(),
  fetchImpl?: AiFetch,
): Promise<OrganizeOutcome> {
  const [documents, journals] = await Promise.all([repository.list(), repository.listJournals()])
  const dayKey = localDayKey(now)
  const dayStart = new Date(now.getFullYear(), now.getMonth(), now.getDate()).toISOString()
  const todayDocuments = documents.filter((entry) => entry.updatedAt >= dayStart)
  const todayJournals = journals.filter((entry) => entry.updatedAt >= dayStart)
  const entries: OrganizeEntry[] = [
    ...todayDocuments.map((entry) => ({ kind: 'document' as const, title: entry.title, excerpt: entry.excerpt ?? '' })),
    ...todayJournals.map((entry) => ({ kind: 'journal' as const, title: entry.title, excerpt: entry.excerpt ?? '' })),
  ]
  if (!entries.length) return { status: 'idle' }

  const tagVocabulary = [...new Set(documents.flatMap((entry) => entry.tags))]
  const staleCutoff = new Date(now.getTime() - STALE_DAYS * 24 * 60 * 60_000).toISOString()
  const stale: OrganizeEntry[] = documents
    .filter((entry) => entry.updatedAt < staleCutoff)
    .sort((a, b) => a.updatedAt.localeCompare(b.updatedAt))
    .slice(0, STALE_CANDIDATES)
    .map((entry) => ({ kind: 'document' as const, title: entry.title, excerpt: entry.excerpt ?? '' }))

  const result = await streamAiChat({
    config,
    request: {
      requestId: randomUUID(),
      messages: [{ role: 'user', blocks: [{ type: 'text', text: buildOrganizePrompt(entries, tagVocabulary, stale, dayKey) }] }],
    },
    emit: () => undefined,
    ...(fetchImpl ? { fetchImpl } : {}),
  })
  if (result.error) return { status: 'error', message: result.error }
  const report = parseOrganizeReply(result.text)
  if (!report) return { status: 'error', message: 'The reply was not a usable JSON object' }

  const title = `${tm('organizeDocTitle')} · ${dayKey}`
  const existing = documents.find((entry) => entry.title === title)
  await repository.save({
    id: existing?.id ?? randomUUID(),
    title,
    categoryId: existing?.categoryId ?? null,
    tags: existing?.tags?.length ? existing.tags : ['auto-organize'],
    favorite: existing?.favorite ?? false,
    content: renderOrganizeDocument(report, dayKey),
    revision: existing?.revision ?? 0,
    version: existing?.version ?? 1,
  })
  return { status: 'written', title }
}

function stringList(value: unknown): string[] {
  if (!Array.isArray(value)) return []
  return value.filter((item): item is string => typeof item === 'string' && item.trim().length > 0)
}

function pairList(value: unknown): Array<{ title: string; tags: string[] }> {
  if (!Array.isArray(value)) return []
  const out: Array<{ title: string; tags: string[] }> = []
  for (const item of value) {
    if (typeof item !== 'object' || item === null) continue
    const record = item as Record<string, unknown>
    if (typeof record.title !== 'string' || !record.title.trim()) continue
    const tags = Array.isArray(record.tags)
      ? record.tags.filter((tag): tag is string => typeof tag === 'string' && tag.trim().length > 0).slice(0, 6)
      : []
    if (!tags.length) continue
    out.push({ title: record.title.trim(), tags })
  }
  return out
}

/** Review entries shape their text as `reason` rather than a tag list. */
function reviewList(value: unknown): Array<{ title: string; reason: string }> {
  if (!Array.isArray(value)) return []
  const out: Array<{ title: string; reason: string }> = []
  for (const item of value) {
    if (typeof item !== 'object' || item === null) continue
    const record = item as Record<string, unknown>
    if (typeof record.title !== 'string' || !record.title.trim()) continue
    if (typeof record.reason !== 'string' || !record.reason.trim()) continue
    out.push({ title: record.title.trim(), reason: record.reason.trim() })
  }
  return out
}
