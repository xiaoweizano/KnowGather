import { mkdir, mkdtemp, readdir, rm, writeFile } from 'node:fs/promises'
import { randomUUID } from 'node:crypto'
import os from 'node:os'
import path from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { AttachmentStore } from '../src/main/attachments'
import { AtomicDocumentRepository } from '../src/main/documentRepository'
import type { DocumentSavePayload, TiptapDocument } from '../src/shared/document'

const directories: string[] = []

async function tempDirectory(prefix: string): Promise<string> {
  const directory = await mkdtemp(path.join(os.tmpdir(), prefix))
  directories.push(directory)
  return directory
}

afterEach(async () => {
  await Promise.all(directories.splice(0).map((directory) => rm(directory, { recursive: true, force: true })))
})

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

function imageDocument(urls: string[]): TiptapDocument {
  return {
    type: 'doc',
    content: urls.map((url) => ({
      type: 'image',
      attrs: { src: url, alt: '图' },
    })),
  }
}

describe('attachment inventory', () => {
  it('collects attachment urls per record and counts references', async () => {
    const directory = await tempDirectory('shizhi-attach-')
    const repository = new AtomicDocumentRepository(directory)
    const urlA = 'shizhi-attachment://a.png'
    const urlB = 'shizhi-attachment://b.pdf'
    await repository.save(documentPayload('doc-1', imageDocument([urlA, urlB])))
    await repository.save(documentPayload('doc-2', imageDocument([urlA])))

    const usage = await repository.collectAttachmentUsage()
    expect(usage.get(urlA)).toHaveLength(2)
    expect(usage.get(urlB)).toEqual([{ kind: 'document', id: 'doc-1', title: '文档 doc-1' }])
    expect(usage.get('shizhi-attachment://missing.png')).toBeUndefined()
  })

  it('covers attachment nodes and link marks but ignores outside urls', async () => {
    const directory = await tempDirectory('shizhi-attach-')
    const repository = new AtomicDocumentRepository(directory)
    await repository.save(documentPayload('doc-1', {
      type: 'doc',
      content: [
        { type: 'attachment', attrs: { name: 'file', url: 'shizhi-attachment://kept.png' } },
        {
          type: 'paragraph',
          content: [{
            type: 'text',
            text: '链接',
            marks: [{ type: 'link', attrs: { href: 'shizhi-attachment://kept.png' } }],
          }],
        },
        { type: 'image', attrs: { src: 'https://example.com/a.png', alt: '' } },
      ],
    }))

    const usage = await repository.collectAttachmentUsage()
    expect(usage.size).toBe(1)
    expect(usage.has('shizhi-attachment://kept.png')).toBe(true)
  })

  it('lists stored files with size and deletes only inside the store', async () => {
    const root = await tempDirectory('shizhi-store-')
    const store = new AttachmentStore(path.join(root, 'attachments'))
    await mkdir(store.directory, { recursive: true })
    const firstName = `${randomUUID()}.png`
    const secondName = `${randomUUID()}.png`
    await writeFile(path.join(store.directory, firstName), 'aaaa')
    await writeFile(path.join(store.directory, secondName), 'b')
    // A file the store did not create; deleteUrls must never touch it.
    await writeFile(path.join(root, 'escape.png'), 'outside')

    const stored = await store.listStored()
    expect(stored).toHaveLength(2)
    expect(stored.map((file) => file.size).sort()).toEqual([1, 4])

    const removed = await store.deleteUrls([
      `shizhi-attachment://${firstName}`,
      `shizhi-attachment://escape.png`,
      'not-a-url',
      '../outside.png',
    ])
    expect(removed).toBe(1)
    const remaining = await readdir(store.directory)
    expect(remaining).toEqual([secondName])
  })
})
