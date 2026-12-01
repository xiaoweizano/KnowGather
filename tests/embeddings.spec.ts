import { mkdtemp, rm } from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { DEFAULT_AI_CONFIG, type AiProviderConfig } from '../src/shared/ai'
import type { SearchCorpusEntry } from '../src/shared/document'
import { cosineSimilarity, embedTexts, parseEmbeddings } from '../src/main/embeddingsClient'
import { EmbeddingIndexService } from '../src/main/embeddings/indexer'

const directories: string[] = []
afterEach(async () => {
  await Promise.all(directories.splice(0).map((directory) => rm(directory, { recursive: true, force: true })))
})

function config(overrides: Partial<AiProviderConfig> = {}): AiProviderConfig {
  return {
    ...DEFAULT_AI_CONFIG,
    baseUrl: 'https://example.com/v1',
    apiKey: 'sk-test',
    model: 'chat-model',
    embeddingModel: 'embed-model',
    ...overrides,
  }
}

/** Deterministic two-dimensional "embedding": payment topics vs everything else. */
function fakeFetch(calls: string[][] = []): typeof fetch {
  return (async (_url: string | URL | Request, init?: RequestInit) => {
    const body = JSON.parse(String(init?.body ?? '{}')) as { input: string[]; model: string }
    calls.push([...body.input])
    const data = body.input.map((text) => ({
      embedding: /付款|payment/.test(text) ? [1, 0] : [0, 1],
    }))
    return new Response(JSON.stringify({ data }), { status: 200, headers: { 'content-type': 'application/json' } })
  }) as typeof fetch
}

describe('embedding client', () => {
  it('parses vectors and rejects a count mismatch', () => {
    expect(parseEmbeddings({ data: [{ embedding: [1, 2] }, { embedding: [3, 4] }] }, 2)).toEqual([[1, 2], [3, 4]])
    expect(() => parseEmbeddings({ data: [{ embedding: [1, 2] }] }, 2)).toThrow()
    expect(() => parseEmbeddings({ data: [{ embedding: [1, 'x'] }] }, 1)).toThrow()
  })

  it('computes cosine similarity', () => {
    expect(cosineSimilarity([1, 0], [1, 0])).toBeCloseTo(1)
    expect(cosineSimilarity([1, 0], [0, 1])).toBeCloseTo(0)
    expect(cosineSimilarity([0, 0], [1, 0])).toBe(0)
  })

  it('sends a batch and returns one vector per input', async () => {
    const calls: string[][] = []
    const vectors = await embedTexts(config(), ['付款流程', '天气'], { fetchImpl: fakeFetch(calls) })
    expect(vectors).toEqual([[1, 0], [0, 1]])
    expect(calls[0]).toHaveLength(2)
  })

  it('refuses to build a request without an embedding model', async () => {
    await expect(embedTexts(config({ embeddingModel: '' }), ['x'], { fetchImpl: fakeFetch() }))
      .rejects.toThrow(/embedding/i)
  })
})

describe('embedding index', () => {
  function corpus(): SearchCorpusEntry[] {
    return [
      { id: 'doc-pay', kind: 'document', title: '付款流程', tags: ['工作'], categoryId: null, updatedAt: '2026-01-02T00:00:00.000Z', searchText: '付款流程的说明' },
      { id: 'journal-1', kind: 'journal', title: '天气', tags: [], categoryId: null, updatedAt: '2026-01-01T00:00:00.000Z', searchText: '今天下雨了' },
    ]
  }

  it('indexes incrementally and ranks by cosine similarity', async () => {
    const directory = await mkdtemp(path.join(os.tmpdir(), 'shizhi-embeddings-'))
    directories.push(directory)
    const calls: string[][] = []
    const service = new EmbeddingIndexService(directory, { listSearchCorpus: async () => corpus() }, { fetchImpl: fakeFetch(calls) })

    const status = await service.status(config())
    expect(status.enabled).toBe(true)
    expect(status.total).toBe(2)

    const hits = await service.search(config(), 'payment flow', 5)
    expect(hits[0]).toMatchObject({ id: 'doc-pay', kind: 'document', title: '付款流程' })
    expect(hits[0]!.score).toBeCloseTo(1)
    expect(hits[1]!.score).toBeCloseTo(0)

    // A second search reuses the stored vectors instead of re-embedding the corpus.
    const corpusEmbeddings = calls.filter((batch) => batch.some((text) => text.includes('付款流程'))).length
    callCount = calls.length
    await service.search(config(), 'payment again', 5)
    expect(calls.length).toBe(callCount + 1)
    expect(corpusEmbeddings).toBe(1)
  })

  it('returns no hits without a configured model and reports fetch failures', async () => {
    const directory = await mkdtemp(path.join(os.tmpdir(), 'shizhi-embeddings-'))
    directories.push(directory)
    const failing = (async () => new Response('nope', { status: 500 })) as typeof fetch
    const service = new EmbeddingIndexService(directory, { listSearchCorpus: async () => corpus() }, { fetchImpl: failing })

    expect(await service.search(config({ embeddingModel: '' }), 'x')).toEqual([])
    expect(await service.search(config(), 'x')).toEqual([])
    const status = await service.status(config())
    expect(status.lastError).toMatch(/HTTP 500/)
  })
})

let callCount = 0