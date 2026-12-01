import { mkdtemp, readFile, readdir, rm, utimes, writeFile } from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { AtomicDocumentRepository } from '../src/main/documentRepository'
import { AttachmentStore } from '../src/main/attachments'
import { VaultService } from '../src/main/vault/vaultService'
import type { DocumentSavePayload } from '../src/shared/document'

const directories: string[] = []
afterEach(async () => {
  await Promise.all(directories.splice(0).map((directory) => rm(directory, { recursive: true, force: true })))
})

async function setup() {
  const data = await mkdtemp(path.join(os.tmpdir(), 'shizhi-vault-data-'))
  const vault = await mkdtemp(path.join(os.tmpdir(), 'shizhi-vault-md-'))
  directories.push(data, vault)
  const repository = new AtomicDocumentRepository(data)
  const attachments = new AttachmentStore(path.join(data, 'attachments'))
  const service = new VaultService({ repository, attachments })
  return { repository, attachments, service, vault }
}

function payload(id: string, title: string, text: string): DocumentSavePayload {
  return {
    id,
    title,
    categoryId: null,
    tags: ['标签'],
    favorite: true,
    content: { type: 'doc', content: [{ type: 'paragraph', content: [{ type: 'text', text }] }] },
    revision: 0,
    version: 1,
  }
}

async function listAll(directory: string, prefix = ''): Promise<string[]> {
  const entries = await readdir(path.join(directory, prefix), { withFileTypes: true })
  const output: string[] = []
  for (const entry of entries) {
    const relative = prefix ? path.join(prefix, entry.name) : entry.name
    if (entry.isDirectory()) output.push(...await listAll(directory, relative))
    else output.push(relative)
  }
  return output
}

describe('Markdown vault', () => {
  it('exports front matter, attachments and paths, then imports a newer file', async () => {
    const { repository, attachments, service, vault } = await setup()
    const image = await attachments.addBytes(Buffer.from('png'), '图.png', 'image/png', '.png')
    await repository.save({
      ...payload('doc-vault', '我的文档', '原始正文'),
      content: {
        type: 'doc',
        content: [
          { type: 'paragraph', content: [{ type: 'text', text: '原始正文' }] },
          { type: 'image', attrs: { src: image.url, alt: '图' } },
        ],
      },
    })

    const exported = await service.exportAll(vault)
    expect(exported.exported).toBe(1)
    expect(exported.attachments).toBe(1)

    const record = await repository.get('doc-vault')
    expect(record?.vaultPath).toMatch(/\.md$/)
    const filePath = path.join(vault, record!.vaultPath!)
    const markdown = await readFile(filePath, 'utf8')
    expect(markdown).toContain('id: doc-vault')
    expect(markdown).toContain('tags: 标签')
    expect(markdown).toContain('_attachments/')
    expect(await listAll(path.join(vault, '_attachments'))).toHaveLength(1)

    await writeFile(filePath, markdown.replace('原始正文', '文件里改过'), 'utf8')
    const future = new Date(Date.now() + 60_000)
    await utimes(filePath, future, future)

    const imported = await service.importAll(vault)
    expect(imported.updated).toBe(1)
    const updated = await repository.get('doc-vault')
    expect(JSON.stringify(updated?.content)).toContain('文件里改过')
  })

  it('keeps a conflict copy when the app copy is newer', async () => {
    const { repository, service, vault } = await setup()
    await repository.save(payload('doc-local', '本地文档', '旧内容'))
    await service.exportAll(vault)
    const record = await repository.get('doc-local')
    const filePath = path.join(vault, record!.vaultPath!)

    await repository.save({ ...payload('doc-local', '本地文档', '本地新内容'), revision: 1, version: 2 })
    const old = new Date(Date.now() - 120_000)
    await utimes(filePath, old, old)

    const imported = await service.importAll(vault)
    expect(imported.conflicts).toBe(1)
    const files = await listAll(vault)
    expect(files.some((file) => file.includes('.conflict-'))).toBe(true)
    const kept = await repository.get('doc-local')
    expect(JSON.stringify(kept?.content)).toContain('本地新内容')
  })
})