import { mkdtemp, rm } from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import type { AiFetch } from '../src/main/aiClient'
import { AtomicDocumentRepository } from '../src/main/documentRepository'
import {
  buildOrganizePrompt,
  parseOrganizeReply,
  renderOrganizeDocument,
  runOrganizePass,
} from '../src/main/organizeService'
import type { AiProviderConfig } from '../src/shared/ai'
import type { DocumentSavePayload, TiptapDocument } from '../src/shared/document'

const directories: string[] = []

async function tempDirectory(): Promise<string> {
  const directory = await mkdtemp(path.join(os.tmpdir(), 'shizhi-organize-'))
  directories.push(directory)
  return directory
}

afterEach(async () => {
  await Promise.all(directories.splice(0).map((directory) => rm(directory, { recursive: true, force: true })))
})

const config: AiProviderConfig = {
  protocol: 'openai',
  baseUrl: 'https://model.test/v1',
  apiKey: 'key',
  model: 'test-model',
  embeddingModel: '',
  temperature: 0.2,
  maxTokens: 512,
  systemPrompt: '',
}

const reply = JSON.stringify({
  highlights: ['完成了搜索功能'],
  tagSuggestions: [{ title: '搜索设计', tags: ['产品', '搜索'] }],
  review: [{ title: '旧笔记', reason: '已经三个月没有更新' }],
})

function sseResponse(text: string): Response {
  const body = `data: ${JSON.stringify({ choices: [{ delta: { content: text } }] })}\n\ndata: [DONE]\n\n`
  return new Response(body, { status: 200, headers: { 'content-type': 'text/event-stream' } })
}

function fetchReplying(text: string): AiFetch {
  return async () => sseResponse(text)
}

function documentPayload(id: string, content: TiptapDocument): DocumentSavePayload {
  return {
    id,
    title: `文档 ${id}`,
    categoryId: null,
    tags: ['工作'],
    content,
    revision: 0,
    version: 1,
  }
}

async function libraryWithTodayEntry(now: Date): Promise<AtomicDocumentRepository> {
  const directory = await tempDirectory()
  const repository = new AtomicDocumentRepository(directory)
  await repository.save(documentPayload('doc-1', {
    type: 'doc',
    content: [{ type: 'paragraph', content: [{ type: 'text', text: '今天做完了搜索' }] }],
  }))
  // The pass is keyed to "today": make sure the seeded entry counts as today.
  const stale = await repository.get('doc-1')
  if (stale && stale.updatedAt < new Date(now.getFullYear(), now.getMonth(), now.getDate()).toISOString()) {
    await repository.save({ ...documentPayload('doc-1', stale.content), revision: stale.revision, version: stale.version })
  }
  return repository
}

describe('buildOrganizePrompt', () => {
  it('names the day, the entries and the tag vocabulary', () => {
    const prompt = buildOrganizePrompt(
      [{ kind: 'journal', title: '12月2日', excerpt: '今天写了搜索' }],
      ['工作', '产品'],
      [{ kind: 'document', title: '旧笔记', excerpt: '' }],
      '2026-12-02',
    )
    expect(prompt).toContain('2026-12-02')
    expect(prompt).toContain('[journal] 12月2日')
    expect(prompt).toContain('工作, 产品')
    expect(prompt).toContain('旧笔记')
    expect(prompt).toContain('"highlights"')
  })
})

describe('parseOrganizeReply', () => {
  it('accepts a bare JSON object', () => {
    const report = parseOrganizeReply(reply)
    expect(report?.highlights).toEqual(['完成了搜索功能'])
    expect(report?.tagSuggestions[0]).toEqual({ title: '搜索设计', tags: ['产品', '搜索'] })
    expect(report?.review[0]).toEqual({ title: '旧笔记', reason: '已经三个月没有更新' })
  })

  it('accepts a fenced reply wrapped in prose', () => {
    const report = parseOrganizeReply(`好的,这是结果:\n\`\`\`json\n${reply}\n\`\`\`\n希望有帮助`)
    expect(report?.highlights).toHaveLength(1)
  })

  it('drops non-string and empty entries instead of failing', () => {
    const report = parseOrganizeReply(JSON.stringify({
      highlights: ['ok', 3, null],
      tagSuggestions: [{ title: 'x' }, { title: 'y', tags: ['t'] }],
      review: 'nope',
    }))
    expect(report?.highlights).toEqual(['ok'])
    expect(report?.tagSuggestions).toEqual([{ title: 'y', tags: ['t'] }])
    expect(report?.review).toEqual([])
  })

  it('returns null for anything unusable', () => {
    expect(parseOrganizeReply('')).toBeNull()
    expect(parseOrganizeReply('普通文本回复')).toBeNull()
    expect(parseOrganizeReply('{"highlights": [], "tagSuggestions": [], "review": []}')).toBeNull()
    expect(parseOrganizeReply('{broken')).toBeNull()
  })
})

describe('renderOrganizeDocument', () => {
  it('renders one section per non-empty part of the report', () => {
    const content = renderOrganizeDocument(parseOrganizeReply(reply)!, '2026-12-02')
    expect(content.content.filter((node) => node.type === 'heading')).toHaveLength(3)
    expect(content.content.filter((node) => node.type === 'bulletList')).toHaveLength(3)
  })

  it('falls back to a paragraph when the report is empty', () => {
    const content = renderOrganizeDocument({ highlights: [], tagSuggestions: [], review: [] }, '2026-12-02')
    expect(content.content).toEqual([{ type: 'paragraph' }])
  })
})

describe('runOrganizePass', () => {
  it('calls the model and stores the parsed digest', async () => {
    const now = new Date()
    const repository = await libraryWithTodayEntry(now)

    const outcome = await runOrganizePass(repository, config, now, fetchReplying(reply))
    expect(outcome.status).toBe('written')

    const documents = await repository.list()
    const digest = documents.find((entry) => entry.title.startsWith('自动整理'))
    expect(digest).toBeDefined()
    expect(digest?.tags).toContain('auto-organize')
    // The digest body carries the model's highlight.
    const body = await repository.get(digest!.id)
    expect(JSON.stringify(body?.content)).toContain('完成了搜索功能')
  })

  it('updates the same document in place on a same-day rerun', async () => {
    const now = new Date()
    const repository = await libraryWithTodayEntry(now)
    await runOrganizePass(repository, config, now, fetchReplying(reply))
    const outcome = await runOrganizePass(repository, config, now, fetchReplying(reply))
    expect(outcome.status).toBe('written')
    expect((await repository.list()).filter((entry) => entry.title.startsWith('自动整理'))).toHaveLength(1)
  })

  it('stays idle — and never calls the model — on an empty day', async () => {
    const directory = await tempDirectory()
    const repository = new AtomicDocumentRepository(directory)
    let called = 0
    const fetchImpl: AiFetch = async () => {
      called += 1
      return sseResponse(reply)
    }
    const outcome = await runOrganizePass(repository, config, new Date(), fetchImpl)
    expect(outcome.status).toBe('idle')
    expect(called).toBe(0)
  })

  it('reports an error when the reply is not a usable JSON object', async () => {
    const now = new Date()
    const repository = await libraryWithTodayEntry(now)
    const outcome = await runOrganizePass(repository, config, now, fetchReplying('抱歉,我不能完成这个请求'))
    expect(outcome.status).toBe('error')
    if (outcome.status === 'error') expect(outcome.message).toContain('JSON')
  })
})
