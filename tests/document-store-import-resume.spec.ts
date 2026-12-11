import { beforeEach, describe, expect, it, vi } from 'vitest'
import { createPinia, setActivePinia } from 'pinia'
import { createDocumentRecord, EMPTY_DOCUMENT } from '../src/shared/document'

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
  options: { withDocument?: boolean } = {},
) {
  const saved: JournalPayload[] = []
  const requests: Array<Record<string, unknown>> = []
  let pickIndex = 0
  const document = options.withDocument
    ? createDocumentRecord({
        id: 'doc-merge-target',
        title: '当前文档',
        content: EMPTY_DOCUMENT,
        now: '2026-12-11T08:00:00.000Z',
      })
    : null
  const api = {
    platform: 'win32',
    documents: { list: async () => (document ? [document] : []), get: async () => document, save: async () => { throw new Error('not used') }, remove: async () => undefined },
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
    skipped: [],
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
    installWindow([previewBatch(0, 3, 3, 3, [{ sourceLabel: 'x.txt', reason: 'r' }])], [])
    const { useDocumentStore } = await import('../src/renderer/src/stores/document')
    const store = useDocumentStore()

    const outcome = await store.importDocuments({ mode: 'archive', categoryId: null, merge: false })
    expect(outcome.total).toBe(3)
    expect(outcome.consumed).toBe(3)
    // Dialog decides via remaining > 0; the store only exposes the numbers.
    expect(outcome.created).toBe(3)
    // Preview-reported failures land in the outcome untouched.
    expect(outcome.failed).toContainEqual({ sourceLabel: 'x.txt', reason: 'r' })
  })

  it('marks merge imports as non-resumable', async () => {
    installWindow([previewBatch(0, 2, 2, 2)], [], { withDocument: true })
    const { useDocumentStore } = await import('../src/renderer/src/stores/document')
    const store = useDocumentStore()
    await store.initialize()

    const outcome = await store.importDocuments({ mode: 'archive', categoryId: null, merge: true })

    expect(outcome.created).toBe(2)
    // Merge is a one-shot append into the open document; the dialog must not
    // be offered a resume even though the main process reported a source.
    expect(outcome.resume).toBeNull()
    store.dispose()
  })
})
