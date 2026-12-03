import { mkdtemp, rm } from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { AtomicDocumentRepository } from '../src/main/documentRepository'
import { applyTaskCheck, recordTaskHits, scanTaskItems, taskSavePayload } from '../src/shared/taskScan'
import type { DocumentRecord, DocumentSavePayload, JournalRecord, TiptapDocument } from '../src/shared/document'

const directories: string[] = []

async function tempDirectory(): Promise<string> {
  const directory = await mkdtemp(path.join(os.tmpdir(), 'shizhi-tasks-'))
  directories.push(directory)
  return directory
}

afterEach(async () => {
  await Promise.all(directories.splice(0).map((directory) => rm(directory, { recursive: true, force: true })))
})

function taskDocument(items: Array<{ text: string; checked: boolean }>): TiptapDocument {
  return {
    type: 'doc',
    content: [
      { type: 'paragraph', content: [{ type: 'text', text: '开头' }] },
      {
        type: 'taskList',
        content: items.map((item) => ({
          type: 'taskItem',
          attrs: { checked: item.checked },
          content: [{ type: 'paragraph', content: [{ type: 'text', text: item.text }] }],
        })),
      },
    ],
  }
}

function documentPayload(id: string, content: TiptapDocument): DocumentSavePayload {
  return {
    id,
    title: `文档 ${id}`,
    categoryId: null,
    tags: [],
    content,
    revision: 0,
    version: 1,
  }
}

describe('scanTaskItems', () => {
  it('flattens checkbox items with their root-to-item path', () => {
    const items = scanTaskItems(taskDocument([
      { text: '买菜', checked: false },
      { text: '写 周报', checked: true },
    ]))
    expect(items).toHaveLength(2)
    expect(items[0]).toMatchObject({ path: [1, 0], text: '买菜', checked: false })
    expect(items[1]).toMatchObject({ path: [1, 1], text: '写 周报', checked: true })
    // No save has assigned block ids yet.
    expect(items.every((item) => item.blockId === '')).toBe(true)
  })

  it('returns nothing for a document without task lists', () => {
    expect(scanTaskItems({ type: 'doc', content: [{ type: 'paragraph' }] })).toEqual([])
  })
})

describe('applyTaskCheck', () => {
  it('writes checked onto the addressed item', () => {
    const content = taskDocument([{ text: '买菜', checked: false }])
    const applied = applyTaskCheck(content, [1, 0], true)
    expect(applied?.checked).toBe(true)
    expect(content.content[1]?.content?.[0]?.attrs?.checked).toBe(true)
  })

  it('refuses a stale path instead of writing to the wrong node', () => {
    const content = taskDocument([{ text: '买菜', checked: false }])
    expect(applyTaskCheck(content, [0, 0], true)).toBeNull()
    expect(applyTaskCheck(content, [5, 0], true)).toBeNull()
    expect(applyTaskCheck(content, [1], true)).toBeNull()
    expect(applyTaskCheck(content, [], true)).toBeNull()
    // The refused attempts must not have touched anything.
    expect(content.content[1]?.content?.[0]?.attrs?.checked).toBe(false)
  })
})

describe('recordTaskHits and taskSavePayload', () => {
  it('maps a record onto task rows and a pass-through save payload', () => {
    const record: DocumentRecord = {
      id: 'doc-1',
      title: '标题',
      categoryId: 'cat',
      tags: ['工作'],
      favorite: true,
      content: taskDocument([{ text: '任务', checked: false }]),
      revision: 3,
      version: 5,
      createdAt: '2026-01-01T00:00:00.000Z',
      updatedAt: '2026-06-01T00:00:00.000Z',
      deletedAt: null,
      sourceJournalId: null,
      sourceUrl: null,
      vaultPath: null,
    }
    const hits = recordTaskHits('document', record)
    expect(hits).toHaveLength(1)
    expect(hits[0]).toMatchObject({ kind: 'document', id: 'doc-1', title: '标题', updatedAt: record.updatedAt })

    const payload = taskSavePayload(record, 'document')
    expect(payload).toMatchObject({
      id: 'doc-1',
      tags: ['工作'],
      favorite: true,
      revision: 3,
      version: 5,
    })

    const journal: JournalRecord = { ...record, tags: undefined, favorite: undefined } as unknown as JournalRecord
    const journalPayload = taskSavePayload(journal, 'journal')
    expect(journalPayload).toMatchObject({ id: 'doc-1', revision: 3, version: 5 })
  })
})

describe('repository task views', () => {
  it('lists tasks across documents and journals, unfinished first', async () => {
    const directory = await tempDirectory()
    const repository = new AtomicDocumentRepository(directory)
    await repository.save(documentPayload('doc-1', taskDocument([{ text: '未完成', checked: false }])))
    await repository.saveJournal({
      id: 'journal-1',
      title: '日志',
      categoryId: null,
      content: taskDocument([{ text: '已完成', checked: true }]),
      revision: 0,
      version: 1,
    })

    const hits = await repository.listTasks()
    expect(hits.map((hit) => hit.text)).toEqual(['未完成', '已完成'])
    expect(hits.map((hit) => hit.kind)).toEqual(['document', 'journal'])
    // The save assigns stable block ids, which is what the view scrolls to.
    expect(hits.every((hit) => hit.blockId.length > 0)).toBe(true)
  })

  it('toggles a checkbox through the scanned path and keeps history', async () => {
    const directory = await tempDirectory()
    const repository = new AtomicDocumentRepository(directory)
    await repository.save(documentPayload('doc-1', taskDocument([{ text: '任务', checked: false }])))

    const hit = (await repository.listTasks()).find((candidate) => candidate.text === '任务')!
    const updated = await repository.toggleTask(hit.kind, hit.id, hit.path, true)
    expect(updated?.checked).toBe(true)

    const body = await repository.get('doc-1')
    expect(body?.content.content[1]?.content?.[0]?.attrs?.checked).toBe(true)
    // Ticking a box is an edit like any other: the previous body is a revision.
    expect(await repository.listRevisions('document', 'doc-1')).toHaveLength(1)
    // The block id survives, so the view can still scroll to the list.
    expect(updated?.blockId).toBe(hit.blockId)
  })

  it('returns null for a stale path or a missing record', async () => {
    const directory = await tempDirectory()
    const repository = new AtomicDocumentRepository(directory)
    await repository.save(documentPayload('doc-1', taskDocument([{ text: '任务', checked: false }])))

    expect(await repository.toggleTask('document', 'missing', [1, 0], true)).toBeNull()
    expect(await repository.toggleTask('document', 'doc-1', [9, 9], true)).toBeNull()
    expect(await repository.toggleTask('journal', 'doc-1', [1, 0], true)).toBeNull()
    // The refused toggles leave the body untouched.
    expect((await repository.get('doc-1'))?.content.content[1]?.content?.[0]?.attrs?.checked).toBe(false)
  })
})
