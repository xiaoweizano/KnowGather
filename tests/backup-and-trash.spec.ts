import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { AtomicDocumentRepository } from '../src/main/documentRepository'
import { BackupService, parseArchive } from '../src/main/backupService'
import type { DocumentSavePayload } from '../src/shared/document'

const directories: string[] = []

async function tempDirectory(): Promise<string> {
  const directory = await mkdtemp(path.join(os.tmpdir(), 'shizhi-backup-'))
  directories.push(directory)
  return directory
}

afterEach(async () => {
  await Promise.all(directories.splice(0).map((directory) => rm(directory, { recursive: true, force: true })))
})

function payload(id: string, revision = 0, text = '正文'): DocumentSavePayload {
  return {
    id,
    title: `文档 ${id}`,
    categoryId: null,
    tags: ['备份'],
    content: { type: 'doc', content: [{ type: 'paragraph', content: [{ type: 'text', text }] }] },
    revision,
    version: 1,
  }
}

describe('backup archives', () => {
  it('round-trips documents, categories and journals through a file', async () => {
    const directory = await tempDirectory()
    const repository = new AtomicDocumentRepository(directory)
    const service = new BackupService({ repository, backupsDir: path.join(directory, 'backups') })
    const category = await repository.saveCategory({ name: '工作' })
    await repository.save({ ...payload('doc-a'), categoryId: category.id })
    await repository.saveJournal({
      id: 'journal-a',
      title: '今日',
      categoryId: category.id,
      content: { type: 'doc', content: [{ type: 'paragraph', content: [{ type: 'text', text: '今天' }] }] },
      revision: 0,
      version: 1,
    })

    const target = path.join(directory, 'backup.json')
    const result = await service.exportToFile(target)
    expect(result.attachments).toBe(0)

    const raw = JSON.parse(await readFile(target, 'utf8'))
    expect(raw.format).toBe('shizhi-backup')
    expect(raw.documents).toHaveLength(1)
    expect(raw.categories).toHaveLength(1)

    // Restore into a fresh library.
    const restoredDirectory = await tempDirectory()
    const restored = new AtomicDocumentRepository(restoredDirectory)
    const restoreService = new BackupService({ repository: restored, backupsDir: path.join(restoredDirectory, 'backups') })
    const summary = await restoreService.restoreArchive(await service.readArchive(target))
    expect(summary.documents).toBe(1)
    expect(summary.journals).toBe(1)
    expect(summary.categories).toBe(1)
    expect((await restored.get('doc-a'))?.title).toBe('文档 doc-a')
  })

  it('keeps the newer copy when the same record exists in both places', async () => {
    const directory = await tempDirectory()
    const repository = new AtomicDocumentRepository(directory)
    const service = new BackupService({ repository, backupsDir: path.join(directory, 'backups') })
    await repository.save(payload('doc-shared', 0, '旧内容'))
    const target = path.join(directory, 'backup.json')
    await service.exportToFile(target)

    // A newer edit lands on disk after the backup was taken.
    await repository.save(payload('doc-shared', 1, '新内容'))
    const summary = await service.restoreArchive(await service.readArchive(target))

    // The archive is older, so nothing is overwritten.
    expect(summary.documents).toBe(0)
    expect((await repository.get('doc-shared'))?.content.content[0]?.content?.[0]?.text).toBe('新内容')
  })

  it('rejects a file that is not a Shizhi backup', () => {
    expect(() => parseArchive('{"hello": 1}')).toThrow(/备份/)
    expect(() => parseArchive('not json')).toThrow()
    expect(() => parseArchive(JSON.stringify({ format: 'shizhi-backup', version: 99 }))).toThrow(/版本/)
  })

  it('takes a snapshot, reports when the next one is due, and prunes old ones', async () => {
    const directory = await tempDirectory()
    const repository = new AtomicDocumentRepository(directory)
    const service = new BackupService({ repository, backupsDir: path.join(directory, 'backups') })
    await repository.save(payload('doc-snap'))

    expect(await service.isDue(1)).toBe(true)
    // One fixed base time: Date.now() drifting between calls used to collide
    // two snapshots on the same second under load.
    const base = new Date()
    for (let index = 0; index < 3; index += 1) {
      await service.createSnapshot(new Date(base.getTime() - index * 1000))
    }
    const snapshots = await service.listSnapshots()
    expect(snapshots).toHaveLength(3)
    expect(snapshots[0]?.documents).toBe(1)
    // A snapshot taken now is not due again for a day.
    expect(await service.isDue(1)).toBe(false)
    // Two days later it is.
    expect(await service.isDue(1, new Date(Date.now() + 2 * 86_400_000))).toBe(true)

    // Pruning keeps the requested number of newest snapshots.
    await service.prune(2)
    expect(await service.listSnapshots()).toHaveLength(2)
  })
})

describe('repository trash and history', () => {
  it('moves a deleted document to the trash and restores it', async () => {
    const directory = await tempDirectory()
    const repository = new AtomicDocumentRepository(directory)
    await repository.save(payload('doc-trash'))

    await repository.remove('doc-trash')
    expect(await repository.get('doc-trash')).toBeNull()
    expect(await repository.list()).toEqual([])
    const deleted = await repository.listDeletedDocuments()
    expect(deleted.map((entry) => entry.id)).toEqual(['doc-trash'])

    expect(await repository.restore('document', 'doc-trash')).toBe(true)
    expect((await repository.get('doc-trash'))?.title).toBe('文档 doc-trash')
    expect(await repository.listDeletedDocuments()).toEqual([])
  })

  it('purges only records that are already in the trash', async () => {
    const directory = await tempDirectory()
    const repository = new AtomicDocumentRepository(directory)
    await repository.save(payload('doc-live'))

    // A live record is not purged by a stray call.
    await repository.purge('document', 'doc-live')
    expect(await repository.get('doc-live')).not.toBeNull()

    await repository.remove('doc-live')
    await repository.purge('document', 'doc-live')
    expect(await repository.listDeletedDocuments()).toEqual([])
  })

  it('keeps the previous body as a revision and restores it by version', async () => {
    const directory = await tempDirectory()
    const repository = new AtomicDocumentRepository(directory)
    const first = await repository.save(payload('doc-history', 0, '第一版'))
    await repository.save(payload('doc-history', 1, '第二版'))

    const revisions = await repository.listRevisions('document', 'doc-history')
    expect(revisions.map((revision) => revision.version)).toEqual([first.version])
    const body = await repository.getRevision('document', 'doc-history', first.version)
    expect(body?.content[0]?.content?.[0]?.text).toBe('第一版')
  })

  it('searches titles and body text including CJK phrases', async () => {
    const directory = await tempDirectory()
    const repository = new AtomicDocumentRepository(directory)
    await repository.save(payload('doc-search', 0, '今天完成了一次功能审计'))
    await repository.save({ ...payload('doc-other', 0, 'unrelated'), title: '审计计划' })

    const hits = await repository.search('功能审计')
    expect(hits.map((hit) => hit.id)).toEqual(['doc-search'])
    expect(hits[0]?.snippet).toContain('功能审计')
    expect((await repository.search('审计')).map((hit) => hit.id).sort()).toEqual(['doc-other', 'doc-search'])
  })

  it('orders categories by the stored position', async () => {
    const directory = await tempDirectory()
    const repository = new AtomicDocumentRepository(directory)
    const a = await repository.saveCategory({ name: 'A' })
    const b = await repository.saveCategory({ name: 'B' })
    const c = await repository.saveCategory({ name: 'C' })

    const reordered = await repository.reorderCategories([c.id, a.id, b.id])
    expect(reordered.map((category) => category.name)).toEqual(['C', 'A', 'B'])
    expect((await new AtomicDocumentRepository(directory).listCategories()).map((category) => category.name))
      .toEqual(['C', 'A', 'B'])
  })
})

describe('search stays cheap after a large import', () => {
  it('finds a phrase in a document written through a body file', async () => {
    const directory = await tempDirectory()
    const repository = new AtomicDocumentRepository(directory)
    const long = '开头内容。'.repeat(400) + '关键短语在这里' + '结尾内容。'.repeat(400)
    await repository.save(payload('doc-long', 0, long))
    // The index — not the body file — answers the search; reading it back is
    // what proves the text made it into the index.
    const index = JSON.parse(await readFile(path.join(directory, 'shizhi-documents.json'), 'utf8'))
    expect(index.documents['doc-long'].searchText).toContain('关键短语在这里')
    expect(index.documents['doc-long'].content).toBeUndefined()
    const hits = await repository.search('关键短语')
    expect(hits[0]?.id).toBe('doc-long')
  })
})
