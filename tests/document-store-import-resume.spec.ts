import { beforeEach, describe, expect, it, vi } from 'vitest'
import { createPinia, setActivePinia } from 'pinia'

// The store parses imported HTML through Tiptap, which needs a DOM. The node
// test environment has none, so stub the parser; the store wiring (offsets,
// accumulation, journal writes) is what these tests exercise.
vi.mock('../src/renderer/src/services/importService', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../src/renderer/src/services/importService')>()
  return {
    ...actual,
    htmlToDocument: (html: string) => ({
      document: {
        type: 'doc',
        content: [{ type: 'paragraph', content: [{ type: 'text', text: html.replace(/<[^>]+>/g, '') }] }],
      },
      embeddedImages: [],
    }),
  }
})

interface JournalPayload { id: string; title: string; revision: number; version: number; savedAt: string }

function installWindow(
  pickResults: Array<Record<string, unknown>>,
  failures: string[] = [],
) {
  const saved: JournalPayload[] = []
  const requests: Array<Record<string, unknown>> = []
  let pickIndex = 0
  const api = {
    platform: 'win32',
    documents: { list: async () => [], get: async () => null, save: async () => { throw new Error('not used') }, remove: async () => undefined },
    categories: { list: async () => [], save: async () => { throw new Error('not used') }, remove: async () => undefined },
    journals: {
      list: async () => [],
      get: async () => null,
      save: async (payload: Record<string, unknown>) => {
        if (failures.includes(payload.title as string)) throw new Error('save failed')
        const receipt = { revision: 1, version: 1, savedAt: '2026-12-11T08:00:00.000Z' }
        saved.push({ ...(payload as object), ...receipt } as JournalPayload)
        return receipt
      },
      remove: async () => undefined,
    },
    attachments: { pickImages: async () => [], pickFiles: async () => [] },
    imports: {
      pick: async (request: Record<string, unknown>) => {
        requests.push(request)
        const result = pickResults[pickIndex]
        pickIndex += 1
        return { canceled: false, ...result }
      },
    },
    activity: { list: async () => ({ days: {}, seeded: true }) },
    window: { setCloseGuard: async () => undefined, onCloseRequested: () => () => undefined },
  }
  const storage = new Map<string, string>()
  ;(globalThis as { window?: unknown }).window = {
    shizhi: api,
    localStorage: {
      getItem: (key: string) => storage.get(key) ?? null,
      setItem: (key: string, value: string) => storage.set(key, value),
      removeItem: (key: string) => storage.delete(key),
      clear: () => storage.clear(),
    },
  }
  return { saved, requests }
}

function previewBatch(
  offsetBase: number,
  count: number,
  processed: number,
  total: number,
  failures: Array<{ sourceLabel: string; reason: string }> = [],
  skipped: Array<{ sourceLabel: string; reason: string; code?: string; params?: Record<string, string | number> }> = [],
) {
  return {
    documents: Array.from({ length: count }, (_, index) => ({
      title: `day-${offsetBase + index}`,
      html: `<p>第 ${offsetBase + index} 篇</p>`,
      format: 'text',
      sourceLabel: `day-${offsetBase + index}.txt`,
      date: null,
      warnings: [],
    })),
    failures,
    skipped,
    total,
    processed,
    source: { path: 'C:/历史日志.zip', kind: 'archive' },
  }
}

beforeEach(() => {
  vi.resetModules()
  setActivePinia(createPinia())
})

describe('document store import resume', () => {
  it('continues from the consumed offset and accumulates the outcome', async () => {
    const { requests, saved } = installWindow([
      previewBatch(0, 2, 2, 5),
      previewBatch(2, 3, 3, 5),
    ])
    const { useDocumentStore } = await import('../src/renderer/src/stores/document')
    const store = useDocumentStore()

    const first = await store.importDocuments({ mode: 'archive', categoryId: null, merge: false })
    expect(first.created).toBe(2)
    expect(first.total).toBe(5)
    expect(first.consumed).toBe(2)
    expect(first.resume).toEqual({ path: 'C:/历史日志.zip', kind: 'archive' })
    expect(requests[0]).toEqual({ mode: 'archive' })

    const second = await store.continueImport(first, { categoryId: null })
    expect(second.created).toBe(5)
    expect(second.consumed).toBe(5)
    expect(second.resume).toEqual({ path: 'C:/历史日志.zip', kind: 'archive' })
    // The follow-up re-reads the same source, skipping the consumed files.
    expect(requests[1]).toEqual({
      mode: 'archive',
      resume: { path: 'C:/历史日志.zip', kind: 'archive' },
      offset: 2,
    })
    // The original outcome is untouched (dialog replaces it wholesale).
    expect(first.created).toBe(2)
    // Both batches together persist five journal entries.
    expect(saved).toHaveLength(5)
  })

  it('merges preview failures into the outcome', async () => {
    installWindow([previewBatch(0, 3, 3, 3, [{ sourceLabel: 'x.txt', reason: 'r' }])])
    const { useDocumentStore } = await import('../src/renderer/src/stores/document')
    const store = useDocumentStore()

    const outcome = await store.importDocuments({ mode: 'archive', categoryId: null, merge: false })
    expect(outcome.total).toBe(3)
    expect(outcome.consumed).toBe(3)
    // Dialog decides via remaining > 0; the store only exposes the numbers.
    expect(outcome.created).toBe(3)
    // Preview-reported failures land in the outcome untouched.
    expect(outcome.failed).toContainEqual(expect.objectContaining({ sourceLabel: 'x.txt', reason: 'r' }))
  })

  it('marks merge imports as non-resumable even when the merge is refused', async () => {
    // No documents in the library, so nothing is open to merge into.
    installWindow([previewBatch(0, 2, 2, 2)])
    const { useDocumentStore } = await import('../src/renderer/src/stores/document')
    const store = useDocumentStore()
    await store.initialize()

    const outcome = await store.importDocuments({ mode: 'archive', categoryId: null, merge: true })

    // Without an open document the merge is refused; it must still be
    // non-resumable so the dialog cannot offer to resume it as journals.
    expect(outcome.created).toBe(0)
    expect(outcome.resume).toBeNull()
    expect(outcome.failed).toContainEqual(
      expect.objectContaining({ code: 'mergeNoDocument' }),
    )
    store.dispose()
  })

  it('dedupes repeated truncation skips and clears them once fully consumed', async () => {
    const truncation = {
      sourceLabel: 'C:/历史日志.zip',
      reason: '超过单次导入上限（2 个文件）',
      code: 'tooManyFiles',
      params: { count: 2 },
    }
    const { saved } = installWindow([
      previewBatch(0, 2, 2, 5, [], [truncation]),
      previewBatch(2, 2, 2, 5, [], [truncation]),
      previewBatch(4, 1, 1, 5, [], [truncation]),
    ])
    const { useDocumentStore } = await import('../src/renderer/src/stores/document')
    const store = useDocumentStore()

    const first = await store.importDocuments({ mode: 'archive', categoryId: null, merge: false })
    // Still mid-source: the truncation notice is shown, once.
    expect(first.consumed).toBeLessThan(first.total!)
    expect(first.skipped.filter((entry) => entry.code === 'tooManyFiles')).toHaveLength(1)

    const second = await store.continueImport(first, { categoryId: null })
    expect(second.consumed).toBeLessThan(second.total!)
    // The second batch re-reports the same cap; the notice must not duplicate.
    expect(second.skipped).toHaveLength(1)

    const third = await store.continueImport(second, { categoryId: null })
    expect(third.consumed).toBe(5)
    // Fully consumed: the "batch was truncated" notice no longer applies.
    expect(third.skipped).toEqual([])
    expect(saved).toHaveLength(5)
  })
})
