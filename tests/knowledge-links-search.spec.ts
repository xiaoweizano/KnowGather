import { mkdtemp, readFile, rm, writeFile, mkdir } from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { AtomicDocumentRepository } from '../src/main/documentRepository'
import type { DocumentSavePayload, JournalSavePayload, TiptapDocument } from '../src/shared/document'

const tempDirectories: string[] = []

async function createRepository(): Promise<{ repository: AtomicDocumentRepository; directory: string }> {
  const directory = await mkdtemp(path.join(os.tmpdir(), 'shizhi-links-'))
  tempDirectories.push(directory)
  return { repository: new AtomicDocumentRepository(directory), directory }
}

function documentPayload(
  id: string,
  title: string,
  content: TiptapDocument,
  extra: Partial<DocumentSavePayload> = {},
): DocumentSavePayload {
  return {
    id,
    title,
    categoryId: null,
    tags: [],
    favorite: false,
    content,
    revision: 0,
    version: 1,
    ...extra,
  }
}

function journalPayload(id: string, content: TiptapDocument, extra: Partial<JournalSavePayload> = {}): JournalSavePayload {
  return { id, title: id, categoryId: null, content, revision: 0, version: 1, ...extra }
}

function paragraph(text: string): TiptapDocument {
  return { type: 'doc', content: [{ type: 'paragraph', content: [{ type: 'text', text }] }] }
}

function linkTo(targetId: string): TiptapDocument {
  return {
    type: 'doc',
    content: [{
      type: 'paragraph',
      content: [
        { type: 'text', text: '见 ' },
        { type: 'wikiLink', attrs: { targetId, kind: 'document', label: '目标' } },
      ],
    }],
  }
}

afterEach(async () => {
  await Promise.all(tempDirectories.splice(0).map((directory) => rm(directory, { recursive: true, force: true })))
})

describe('schema v4 index', () => {
  it('stores link targets and stable block ids on save', async () => {
    const { repository, directory } = await createRepository()
    await repository.save(documentPayload('doc-target', '目标', paragraph('目标正文')))
    await repository.save(documentPayload('doc-source', '来源', linkTo('doc-target')))

    const index = JSON.parse(await readFile(path.join(directory, 'shizhi-documents.json'), 'utf8'))
    expect(index.schemaVersion).toBe(4)
    expect(index.documents['doc-source'].links).toEqual(['doc-target'])

    const body = JSON.parse(await readFile(
      path.join(directory, 'shizhi-records', 'documents', 'doc-source.json'),
      'utf8',
    ))
    expect(typeof body.content.content[0].attrs.blockId).toBe('string')
    expect(body.content.content[0].attrs.blockId.length).toBeGreaterThan(5)
  })

  it('reports written mentions and the promoted journal relation as backlinks', async () => {
    const { repository } = await createRepository()
    await repository.save(documentPayload('doc-target', '目标', paragraph('正文')))
    await repository.save(documentPayload('doc-source', '来源', linkTo('doc-target')))
    await repository.saveJournal(journalPayload('journal-1', paragraph('日志'), { documentId: 'doc-target' }))

    const hits = await repository.backlinks('document', 'doc-target')
    expect(hits.map((hit) => `${hit.kind}:${hit.id}:${hit.relation}`).sort()).toEqual([
      'journal:journal-1:promoted',
      'document:doc-source:mention',
    ].sort())

    // A journal pointing at a document also appears as a backlink of the journal.
    await repository.save(documentPayload('doc-promoted', '来自日志', paragraph('内容'), { sourceJournalId: 'journal-1' }))
    const journalHits = await repository.backlinks('journal', 'journal-1')
    expect(journalHits.map((hit) => `${hit.kind}:${hit.relation}`)).toContain('document:promoted')
  })

  it('migrates a v3 index in place, keeping a .v3.bak and backfilling ids and links', async () => {
    const { directory } = await createRepository()
    const record = {
      id: 'doc-old',
      title: '旧文档',
      categoryId: null,
      tags: ['旧'],
      favorite: false,
      content: {
        type: 'doc',
        content: [
          { type: 'paragraph', content: [{ type: 'text', text: '旧正文' }] },
          { type: 'paragraph', content: [{ type: 'wikiLink', attrs: { targetId: 'doc-target', kind: 'document', label: '目标' } }] },
        ],
      },
      revision: 1,
      version: 2,
      createdAt: '2026-01-01T00:00:00.000Z',
      updatedAt: '2026-01-02T00:00:00.000Z',
      deletedAt: null,
    }
    const v3Index = {
      schemaVersion: 3,
      documents: {
        'doc-old': {
          ...record,
          content: undefined,
          characters: 4,
          searchText: '旧正文',
        },
      },
      categories: {},
      journalEntries: {},
    }
    await writeFile(path.join(directory, 'shizhi-documents.json'), JSON.stringify(v3Index), 'utf8')
    await mkdir(path.join(directory, 'shizhi-records', 'documents'), { recursive: true })
    await writeFile(
      path.join(directory, 'shizhi-records', 'documents', 'doc-old.json'),
      JSON.stringify(record),
      'utf8',
    )

    const repository = new AtomicDocumentRepository(directory)
    await repository.list()

    const index = JSON.parse(await readFile(path.join(directory, 'shizhi-documents.json'), 'utf8'))
    expect(index.schemaVersion).toBe(4)
    expect(index.documents['doc-old'].links).toEqual(['doc-target'])
    const backup = JSON.parse(await readFile(path.join(directory, 'shizhi-documents.json.v3.bak'), 'utf8'))
    expect(backup.schemaVersion).toBe(3)

    const body = JSON.parse(await readFile(
      path.join(directory, 'shizhi-records', 'documents', 'doc-old.json'),
      'utf8',
    ))
    expect(typeof body.content.content[0].attrs.blockId).toBe('string')
    expect(typeof body.content.content[1].attrs.blockId).toBe('string')
  })
})

describe('ranked search', () => {
  async function seed(): Promise<AtomicDocumentRepository> {
    const { repository } = await createRepository()
    await repository.save(documentPayload('doc-title', '付款流程说明', paragraph('随便写点'), { tags: ['工作'], favorite: true }))
    await repository.save(documentPayload('doc-tag', '五月记录', paragraph('随便写点'), { tags: ['付款'] }))
    await repository.save(documentPayload('doc-body', '六月记录', paragraph('今天梳理了付款流程')))
    await repository.saveJournal(journalPayload('journal-1', paragraph('付款流水')))
    return repository
  }

  it('filters with operators and ranks title hits first', async () => {
    const repository = await seed()
    const hits = await repository.search('付款')
    // Title and tag hits outrank body hits; body-hit ordering follows updatedAt.
    expect(hits.slice(0, 2).map((hit) => hit.id)).toEqual(['doc-title', 'doc-tag'])
    expect(new Set(hits.map((hit) => hit.id))).toEqual(
      new Set(['doc-title', 'doc-tag', 'doc-body', 'journal-1']),
    )
    expect(hits[0]!.match).toBe('title')

    expect((await repository.search('is:favorite')).map((hit) => hit.id)).toEqual(['doc-title'])
    expect((await repository.search('tag:付款')).map((hit) => hit.id)).toEqual(['doc-tag'])
    expect((await repository.search('kind:journal')).map((hit) => hit.id)).toEqual(['journal-1'])
  })

  it('returns snippet highlights relative to the snippet', async () => {
    const repository = await seed()
    const hits = await repository.search('梳理')
    const hit = hits.find((entry) => entry.id === 'doc-body')!
    const [range] = hit.highlights ?? []
    expect(range).toBeTruthy()
    expect(hit.snippet.slice(range!.start, range!.end)).toBe('梳理')
  })
})