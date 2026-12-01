import { describe, expect, it } from 'vitest'
import {
  validateCategorySavePayload,
  validateDocumentSavePayload,
  validateJournalSavePayload,
} from '../src/shared/validation'

const content = { type: 'doc' as const, content: [{ type: 'paragraph' }] }

describe('IPC business payload validation', () => {
  it('accepts valid document, category and journal payloads', () => {
    const document = validateDocumentSavePayload({
      id: 'doc-1', title: '标题', categoryId: null, tags: ['标签'], content, revision: 0, version: 1,
    })
    expect(document.tags).toEqual(['标签'])
    expect(validateCategorySavePayload({ name: '工作' }).name).toBe('工作')
    expect(validateJournalSavePayload({
      id: 'journal-1', title: '日志', categoryId: null, content, revision: 0, version: 1,
    }).title).toBe('日志')
  })

  it('rejects malformed tags, invalid counters and malformed Tiptap content', () => {
    expect(() => validateDocumentSavePayload({
      id: 'doc-1', title: '标题', categoryId: null, tags: ['ok', 3], content, revision: 0, version: 1,
    })).toThrow()
    expect(() => validateDocumentSavePayload({
      id: 'doc-1', title: '标题', categoryId: null, tags: [], content, revision: -1, version: 1,
    })).toThrow()
    expect(() => validateDocumentSavePayload({
      id: 'doc-1', title: '标题', categoryId: null, tags: [], content, revision: 0, version: 1.5,
    })).toThrow()
    expect(() => validateDocumentSavePayload({
      id: 'doc-1', title: '标题', categoryId: null, tags: [], content: { type: 'doc', content: [null] }, revision: 0, version: 1,
    })).toThrow()
  })

  it('rejects empty or oversized category names and invalid journal counters', () => {
    expect(() => validateCategorySavePayload({ name: '   ' })).toThrow()
    expect(() => validateCategorySavePayload({ name: 'x'.repeat(81) })).toThrow()
    expect(() => validateJournalSavePayload({
      id: 'journal-1', title: '日志', categoryId: null, content, revision: 0, version: -2,
    })).toThrow()
  })

  it('accepts an ISO createdAt hint and rejects a malformed one', () => {
    const base = { id: 'doc-1', title: '标题', categoryId: null, tags: [], content, revision: 0, version: 1 }
    expect(validateDocumentSavePayload({ ...base, createdAt: '2024-05-22T04:00:00.000Z' }).createdAt)
      .toBe('2024-05-22T04:00:00.000Z')
    expect(validateDocumentSavePayload(base).createdAt).toBeUndefined()
    expect(() => validateDocumentSavePayload({ ...base, createdAt: 'last tuesday' })).toThrow()
    expect(() => validateDocumentSavePayload({ ...base, createdAt: 20240522 })).toThrow()
  })

  it('normalizes a clipped source URL and rejects non-http schemes', () => {
    const base = { id: 'doc-1', title: '标题', categoryId: null, tags: [], content, revision: 0, version: 1 }
    expect(validateDocumentSavePayload({ ...base, sourceUrl: 'https://example.com/a' }).sourceUrl)
      .toBe('https://example.com/a')
    expect(validateDocumentSavePayload({ ...base, sourceUrl: null }).sourceUrl).toBeNull()
    expect(() => validateDocumentSavePayload({ ...base, sourceUrl: 'file:///secret.txt' })).toThrow()
    expect(() => validateDocumentSavePayload({ ...base, sourceUrl: 'not a url' })).toThrow()
  })

  it('accepts a relative vault path and rejects escaping paths', () => {
    const base = { id: 'doc-1', title: '标题', categoryId: null, tags: [], content, revision: 0, version: 1 }
    expect(validateDocumentSavePayload({ ...base, vaultPath: '工作/周报--abc.md' }).vaultPath)
      .toBe('工作/周报--abc.md')
    expect(validateDocumentSavePayload({ ...base, vaultPath: '工作\\周报.md' }).vaultPath)
      .toBe('工作/周报.md')
    expect(() => validateDocumentSavePayload({ ...base, vaultPath: '../escape.md' })).toThrow()
    expect(() => validateDocumentSavePayload({ ...base, vaultPath: 'C:/absolute.md' })).toThrow()
    expect(() => validateJournalSavePayload({
      id: 'journal-1', title: '日志', categoryId: null, content, revision: 0, version: 1, vaultPath: '/root.md',
    })).toThrow()
  })
})
