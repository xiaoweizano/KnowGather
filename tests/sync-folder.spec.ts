import { mkdtemp, rm } from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { AttachmentStore } from '../src/main/attachments'
import { AtomicDocumentRepository } from '../src/main/documentRepository'
import { SyncService } from '../src/main/sync/syncService'
import { DEFAULT_APP_SETTINGS, type AppSettings } from '../src/shared/settings'
import type { DocumentRecord, DocumentSavePayload, TiptapDocument } from '../src/shared/document'

const directories: string[] = []
afterEach(async () => {
  await Promise.all(directories.splice(0).map((directory) => rm(directory, { recursive: true, force: true })))
})

function doc(id: string, title: string, text: string, extra: Partial<DocumentSavePayload> = {}): DocumentSavePayload {
  return {
    id,
    title,
    categoryId: null,
    tags: [],
    favorite: false,
    content: { type: 'doc', content: [{ type: 'paragraph', content: [{ type: 'text', text }] }] },
    revision: 0,
    version: 1,
    ...extra,
  }
}

async function makeDevice(name: string, syncFolder: string) {
  const data = await mkdtemp(path.join(os.tmpdir(), `shizhi-sync-${name}-`))
  directories.push(data)
  const attachments = new AttachmentStore(path.join(data, 'attachments'))
  const repository = new AtomicDocumentRepository(data)
  const settings: AppSettings = {
    ...DEFAULT_APP_SETTINGS,
    syncEnabled: true,
    syncFolder,
    syncIntervalMinutes: 15,
    deviceName: name,
  }
  const service = new SyncService({
    userDataDir: data,
    repository,
    attachments,
    getSettings: async () => settings,
  })
  return { repository, attachments, service }
}

async function makeFolder(): Promise<string> {
  const folder = await mkdtemp(path.join(os.tmpdir(), 'shizhi-sync-folder-'))
  directories.push(folder)
  return folder
}

function textOf(record: DocumentRecord | null): string {
  return JSON.stringify(record?.content ?? {})
}

describe('folder sync', () => {
  it('exchanges new records in both directions and is idempotent', async () => {
    const folder = await makeFolder()
    const a = await makeDevice('A', folder)
    const b = await makeDevice('B', folder)
    await a.repository.save(doc('doc-a', 'A 的文档', '来自 A'))
    await b.repository.save(doc('doc-b', 'B 的文档', '来自 B'))

    await a.service.run()
    await b.service.run()
    await a.service.run()

    expect((await a.repository.get('doc-b'))?.title).toBe('B 的文档')
    expect((await b.repository.get('doc-a'))?.title).toBe('A 的文档')

    const again = await b.service.run()
    expect(again.applied).toBe(0)
    expect(again.conflicts).toBe(0)
  })

  it('keeps a conflict copy when both devices edit the same record', async () => {
    const folder = await makeFolder()
    const a = await makeDevice('A', folder)
    const b = await makeDevice('B', folder)
    await a.repository.save(doc('doc-shared', '共享', '初始'))
    await a.service.run()
    await b.service.run()
    // Establish a shared baseline (each side has seen the other's version).
    await a.service.run()

    const baseA = await a.repository.get('doc-shared')
    const baseB = await b.repository.get('doc-shared')
    await a.repository.save({ ...doc('doc-shared', '共享', 'A 改过'), revision: baseA!.revision + 1, version: baseA!.version })
    await b.repository.save({ ...doc('doc-shared', '共享', 'B 改过'), revision: baseB!.revision + 1, version: baseB!.version })

    // A publishes its edit first; B then sees a concurrent local change.
    await a.service.run()
    const result = await b.service.run()
    expect(result.conflicts).toBe(1)
    const documents = await b.repository.list()
    expect(documents.some((record) => record.title.includes('冲突副本'))).toBe(true)
    expect(textOf(await b.repository.get('doc-shared'))).toContain('B 改过')
  })

  it('propagates a deletion as a trashed record, not a purge', async () => {
    const folder = await makeFolder()
    const a = await makeDevice('A', folder)
    const b = await makeDevice('B', folder)
    await a.repository.save(doc('doc-del', '要删除', '内容'))
    await a.service.run()
    await b.service.run()
    expect(await b.repository.get('doc-del')).not.toBeNull()

    await a.repository.remove('doc-del')
    await a.service.run()
    const result = await b.service.run()

    expect(result.deleted).toBe(1)
    expect(await b.repository.get('doc-del')).toBeNull()
    expect((await b.repository.listDeletedDocuments()).map((record) => record.id)).toContain('doc-del')
  })

  it('carries attachments referenced by synced records', async () => {
    const folder = await makeFolder()
    const a = await makeDevice('A', folder)
    const b = await makeDevice('B', folder)
    const image = await a.attachments.addBytes(Buffer.from('png-bytes'), '图.png', 'image/png', '.png')
    const content: TiptapDocument = {
      type: 'doc',
      content: [
        { type: 'paragraph', content: [{ type: 'text', text: '带图' }] },
        { type: 'image', attrs: { src: image.url, alt: '图' } },
      ],
    }
    await a.repository.save(doc('doc-img', '带图', '带图', { content }))
    await a.service.run()
    await b.service.run()

    const received = await b.repository.get('doc-img')
    const match = /shizhi-attachment:\/\/([^\s"']+)/.exec(JSON.stringify(received?.content))
    expect(match).not.toBeNull()
    expect(await b.attachments.read(`shizhi-attachment://${match![1]}`)).not.toBeNull()
  })
})