import { randomUUID } from 'node:crypto'
import { mkdir, readFile, readdir, stat, writeFile } from 'node:fs/promises'
import { existsSync } from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import type {
  CategoryRecord,
  DocumentRecord,
  JournalRecord,
  TiptapDocument,
} from '../../shared/document.js'
import {
  documentPlainText,
  documentToPlainMarkdown,
  firstMarkdownHeading,
} from '../../shared/documentText.js'
import { markdownToDocument } from '../../shared/markdownBlocks.js'
import type { VaultExportResult, VaultImportResult, VaultStatus } from '../../shared/api.js'
import type { AttachmentStore } from '../attachments.js'
import type { AtomicDocumentRepository } from '../documentRepository.js'

const MAX_FILES = 2000
const MAX_DEPTH = 8
const MAX_FILE_BYTES = 2 * 1024 * 1024
const ATTACHMENT_DIR = '_attachments'

interface VaultFrontMatter {
  id?: string
  kind?: string
  title?: string
  tags: string[]
  favorite: boolean
  category?: string
  createdAt?: string
  updatedAt?: string
  sourceUrl?: string
}

export interface VaultServiceOptions {
  repository: AtomicDocumentRepository
  attachments?: AttachmentStore
}

/**
 * Markdown-folder synchronization.
 *
 * Export is one-way from the app; import compares the file's mtime with the
 * record's `updatedAt` and keeps a conflict copy instead of overwriting
 * whichever side is newer. No file watcher: the user triggers both directions.
 */
export class VaultService {
  constructor(private readonly options: VaultServiceOptions) {}

  status(folder: string): VaultStatus {
    return { folder, exists: Boolean(folder) && existsSync(folder) }
  }

  async exportAll(folder: string): Promise<VaultExportResult> {
    if (!folder) throw new Error('尚未选择 Markdown 文件夹')
    const snapshot = await this.options.repository.exportSnapshot()
    const categories = new Map(snapshot.categories.map((category) => [category.id, category.name]))
    const warnings: string[] = []
    let attachments = 0
    let exported = 0

    for (const document of snapshot.documents) {
      const relative = safeVaultPath(document.vaultPath, () =>
        documentRelativePath(document, categories),
      )
      const markdown = await this.renderMarkdown(
        frontMatterFor({
          kind: 'document',
          id: document.id,
          title: document.title,
          tags: document.tags,
          favorite: document.favorite,
          category: document.categoryId ? categories.get(document.categoryId) : undefined,
          createdAt: document.createdAt,
          updatedAt: document.updatedAt,
          sourceUrl: document.sourceUrl ?? undefined,
        }),
        document.content,
        folder,
      )
      attachments += markdown.attachments
      if (markdown.missing) warnings.push(`${document.title}：有 ${markdown.missing} 个附件缺失`)
      await writeVaultFile(folder, relative, markdown.text)
      await this.options.repository.setVaultPath('document', document.id, relative)
      exported += 1
    }

    for (const journal of snapshot.journals) {
      const relative = safeVaultPath(journal.vaultPath, () => journalRelativePath(journal))
      const markdown = await this.renderMarkdown(
        frontMatterFor({
          kind: 'journal',
          id: journal.id,
          title: journal.title,
          tags: [],
          favorite: false,
          category: journal.categoryId ? categories.get(journal.categoryId) : undefined,
          createdAt: journal.createdAt,
          updatedAt: journal.updatedAt,
        }),
        journal.content,
        folder,
      )
      attachments += markdown.attachments
      if (markdown.missing) warnings.push(`${journal.title}：有 ${markdown.missing} 个附件缺失`)
      await writeVaultFile(folder, relative, markdown.text)
      await this.options.repository.setVaultPath('journal', journal.id, relative)
      exported += 1
    }

    return { exported, attachments, warnings }
  }

  async importAll(folder: string): Promise<VaultImportResult> {
    if (!folder) throw new Error('尚未选择 Markdown 文件夹')
    const result: VaultImportResult = { created: 0, updated: 0, conflicts: 0, failures: [] }
    const files = await listMarkdownFiles(folder)
    const categoryIds = new Map<string, string>()
    for (const category of await this.options.repository.listCategories()) {
      categoryIds.set(category.name, category.id)
    }

    for (const file of files) {
      try {
        const fullPath = path.join(folder, file)
        if (!isInside(folder, fullPath)) throw new Error('路径越界')
        const info = await stat(fullPath)
        if (info.size > MAX_FILE_BYTES) throw new Error('文件过大')
        const raw = await readFile(fullPath, 'utf8')
        const { frontMatter, body } = parseVaultMarkdown(raw)
        const converted = await this.attachmentAwareMarkdown(body, folder)
        const content = markdownToDocument(converted)
        const title = frontMatter.title
          || firstMarkdownHeading(body)
          || path.basename(file, '.md').replace(/--[0-9a-f]{8}$/i, '')
        const categoryId = frontMatter.category
          ? await ensureCategory(this.options.repository, categoryIds, frontMatter.category)
          : null
        const kind = frontMatter.kind === 'journal' ? 'journal' : 'document'
        const mtime = info.mtimeMs

        if (kind === 'journal') {
          const existing = frontMatter.id ? await this.options.repository.getJournal(frontMatter.id) : null
          if (!existing) {
            const id = frontMatter.id && /^[A-Za-z0-9-]{6,64}$/.test(frontMatter.id)
              ? frontMatter.id
              : randomUUID()
            await this.options.repository.saveJournal({
              id,
              title,
              categoryId,
              content,
              revision: 0,
              version: 1,
              ...(frontMatter.createdAt ? { createdAt: frontMatter.createdAt } : {}),
              vaultPath: file,
            })
            result.created += 1
            continue
          }
          if (mtime > Date.parse(existing.updatedAt) + 1000) {
            await this.options.repository.saveJournal({
              id: existing.id,
              title,
              categoryId: categoryId ?? existing.categoryId,
              content,
              revision: existing.revision + 1,
              version: existing.version,
              vaultPath: file,
            })
            result.updated += 1
          } else if (Date.parse(existing.updatedAt) > mtime + 1000) {
            await this.writeConflict(folder, file, existing, 'journal')
            result.conflicts += 1
          }
          continue
        }

        const existing = frontMatter.id ? await this.options.repository.get(frontMatter.id) : null
        if (!existing) {
          const id = frontMatter.id && /^[A-Za-z0-9-]{6,64}$/.test(frontMatter.id)
            ? frontMatter.id
            : randomUUID()
          await this.options.repository.save({
            id,
            title,
            categoryId,
            tags: frontMatter.tags,
            favorite: frontMatter.favorite,
            content,
            revision: 0,
            version: 1,
            ...(frontMatter.createdAt ? { createdAt: frontMatter.createdAt } : {}),
            ...(frontMatter.sourceUrl ? { sourceUrl: frontMatter.sourceUrl } : {}),
            vaultPath: file,
          })
          result.created += 1
          continue
        }
        if (mtime > Date.parse(existing.updatedAt) + 1000) {
          await this.options.repository.save({
            id: existing.id,
            title,
            categoryId: categoryId ?? existing.categoryId,
            tags: frontMatter.tags.length ? frontMatter.tags : existing.tags,
            favorite: frontMatter.favorite || existing.favorite,
            content,
            revision: existing.revision + 1,
            version: existing.version,
            vaultPath: file,
          })
          result.updated += 1
        } else if (Date.parse(existing.updatedAt) > mtime + 1000) {
          await this.writeConflict(folder, file, existing, 'document')
          result.conflicts += 1
        }
      } catch (error) {
        result.failures.push({ path: file, reason: error instanceof Error ? error.message : String(error) })
      }
    }
    return result
  }

  /* ------------------------------------------------------------ internals */

  private async renderMarkdown(
    frontMatter: string,
    content: TiptapDocument,
    vaultFolder: string,
  ): Promise<{ text: string; attachments: number; missing: number }> {
    let body = documentToPlainMarkdown(content)
    let attachments = 0
    let missing = 0
    const names = new Set([...body.matchAll(/shizhi-attachment:\/\/([^\s)"'>]+)/g)].map((match) => match[1]!))
    for (const name of names) {
      const stored = await this.options.attachments?.read(`shizhi-attachment://${name}`)
      if (!stored) {
        missing += 1
        continue
      }
      await mkdir(path.join(vaultFolder, ATTACHMENT_DIR), { recursive: true })
      await writeFile(path.join(vaultFolder, ATTACHMENT_DIR, path.basename(name)), stored.bytes)
      body = body.split(`shizhi-attachment://${name}`).join(`${ATTACHMENT_DIR}/${path.basename(name)}`)
      attachments += 1
    }
    return { text: `${frontMatter}${body}\n`, attachments, missing }
  }

  private async attachmentAwareMarkdown(markdown: string, vaultFolder: string): Promise<string> {
    const store = this.options.attachments
    if (!store) return markdown
    const names = new Set([...markdown.matchAll(/_attachments\/([^\s)"'>]+)/g)].map((match) => match[1]!))
    let output = markdown
    for (const name of names) {
      const source = path.join(vaultFolder, ATTACHMENT_DIR, path.basename(name))
      if (!isInside(path.join(vaultFolder, ATTACHMENT_DIR), source)) continue
      try {
        const bytes = await readFile(source)
        const reference = await store.addNamed(bytes, path.basename(name))
        output = output.split(`${ATTACHMENT_DIR}/${name}`).join(reference.url)
      } catch {
        // A missing attachment leaves the original path; the import continues.
      }
    }
    return output
  }

  private async writeConflict(
    folder: string,
    file: string,
    record: DocumentRecord | JournalRecord,
    kind: 'document' | 'journal',
  ): Promise<void> {
    const suffix = `.conflict-${safeHostName()}-${new Date().toISOString().replace(/[:.]/g, '-')}.md`
    const target = path.join(folder, file.replace(/\.md$/i, '') + suffix)
    const frontMatter = frontMatterFor({
      kind,
      id: record.id,
      title: record.title,
      tags: 'tags' in record ? record.tags : [],
      favorite: 'favorite' in record ? record.favorite : false,
      createdAt: record.createdAt,
      updatedAt: record.updatedAt,
    })
    await mkdir(path.dirname(target), { recursive: true })
    await writeFile(target, `${frontMatter}${documentToPlainMarkdown(record.content)}\n`, 'utf8')
  }
}

/* -------------------------------------------------------------- helpers */

function frontMatterFor(meta: {
  kind: 'document' | 'journal'
  id: string
  title: string
  tags: string[]
  favorite: boolean
  category?: string
  createdAt: string
  updatedAt: string
  sourceUrl?: string
}): string {
  const lines = [
    '---',
    `id: ${meta.id}`,
    `kind: ${meta.kind}`,
    `title: ${quote(meta.title)}`,
    `tags: ${meta.tags.join(', ')}`,
    `favorite: ${meta.favorite ? 'true' : 'false'}`,
    ...(meta.category ? [`category: ${quote(meta.category)}`] : []),
    `createdAt: ${meta.createdAt}`,
    `updatedAt: ${meta.updatedAt}`,
    ...(meta.sourceUrl ? [`sourceUrl: ${meta.sourceUrl}`] : []),
    '---',
    '',
  ]
  return lines.join('\n')
}

function parseVaultMarkdown(raw: string): { frontMatter: VaultFrontMatter; body: string } {
  const match = /^---\r?\n([\s\S]*?)\r?\n---\r?\n?/.exec(raw)
  const frontMatter: VaultFrontMatter = { tags: [], favorite: false }
  if (!match) return { frontMatter, body: raw }
  for (const line of match[1]!.split(/\r?\n/)) {
    const pair = /^([A-Za-z0-9_-]+)\s*:\s*(.*)$/.exec(line)
    if (!pair) continue
    const key = pair[1]!
    const value = pair[2]!.trim().replace(/^["']|["']$/g, '')
    if (!value) continue
    if (key === 'tags') frontMatter.tags = value.split(',').map((tag) => tag.trim()).filter(Boolean)
    else if (key === 'favorite') frontMatter.favorite = value === 'true'
    else if (key === 'id' || key === 'kind' || key === 'title' || key === 'category'
      || key === 'createdAt' || key === 'updatedAt' || key === 'sourceUrl') {
      frontMatter[key] = value
    }
  }
  return { frontMatter, body: raw.slice(match[0].length) }
}

async function ensureCategory(
  repository: AtomicDocumentRepository,
  cache: Map<string, string>,
  name: string,
): Promise<string> {
  const existing = cache.get(name)
  if (existing) return existing
  const created: CategoryRecord = await repository.saveCategory({ name })
  cache.set(name, created.id)
  return created.id
}

function documentRelativePath(record: DocumentRecord, categories: ReadonlyMap<string, string>): string {
  const category = record.categoryId ? categories.get(record.categoryId) : undefined
  const folder = category ? safeSegment(category) : '未分类'
  return `${folder}/${safeSegment(record.title)}--${record.id.slice(0, 8)}.md`
}

function journalRelativePath(record: JournalRecord): string {
  const day = record.createdAt.slice(0, 10)
  return `日志/${day} ${safeSegment(record.title)}--${record.id.slice(0, 8)}.md`
}

function safeVaultPath(existing: string | null | undefined, fallback: () => string): string {
  if (existing && !existing.includes('..') && !path.isAbsolute(existing)) return existing
  return fallback()
}

async function writeVaultFile(folder: string, relative: string, contents: string): Promise<void> {
  const target = path.join(folder, relative)
  if (!isInside(folder, target)) throw new Error('vault 路径越界')
  await mkdir(path.dirname(target), { recursive: true })
  await writeFile(target, contents, 'utf8')
}

async function listMarkdownFiles(folder: string, directory = '', depth = 0): Promise<string[]> {
  if (depth > MAX_DEPTH) return []
  const output: string[] = []
  let entries
  try {
    entries = await readdir(path.join(folder, directory), { withFileTypes: true })
  } catch {
    return []
  }
  for (const entry of entries) {
    if (output.length >= MAX_FILES) break
    const relative = directory ? path.join(directory, entry.name) : entry.name
    if (entry.name.startsWith('.')) continue
    if (entry.isDirectory()) {
      if (entry.name === ATTACHMENT_DIR) continue
      output.push(...await listMarkdownFiles(folder, relative, depth + 1))
    } else if (/\.(md|markdown)$/i.test(entry.name) && !entry.name.includes('.conflict-')) {
      output.push(relative)
    }
  }
  return output
}

function isInside(root: string, target: string): boolean {
  const relative = path.relative(path.resolve(root), path.resolve(target))
  return Boolean(relative) && !relative.startsWith('..') && !path.isAbsolute(relative) || relative === ''
}

function safeSegment(value: string): string {
  return value.replace(/[\\/:*?"<>| -]/g, '').trim().slice(0, 80) || '未命名'
}

function safeHostName(): string {
  return safeSegment(os.hostname()).replace(/\s+/g, '-')
}

function quote(value: string): string {
  return value.includes(':') || value.includes('#') ? JSON.stringify(value) : value
}

export function vaultDocumentText(record: DocumentRecord | JournalRecord): string {
  return documentPlainText(record.content)
}