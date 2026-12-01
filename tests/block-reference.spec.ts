import { mkdtemp, rm } from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { Editor } from '@tiptap/core'
import { AtomicDocumentRepository } from '../src/main/documentRepository'
import { createEditorExtensions } from '../src/renderer/src/editor/core/extensions'
import { moveBlock } from '../src/renderer/src/editor/core/dragHandle'
import { documentToPlainMarkdown } from '../src/shared/documentText'
import type { DocumentSavePayload, TiptapDocument } from '../src/shared/document'

const directories: string[] = []
afterEach(async () => {
  await Promise.all(directories.splice(0).map((directory) => rm(directory, { recursive: true, force: true })))
})

function paragraph(text: string) {
  return { type: 'paragraph', content: [{ type: 'text', text }] }
}

describe('block outlines', () => {
  it('lists top-level blocks with ids, text and heading levels', async () => {
    const directory = await mkdtemp(path.join(os.tmpdir(), 'shizhi-blocks-'))
    directories.push(directory)
    const repository = new AtomicDocumentRepository(directory)
    const payload: DocumentSavePayload = {
      id: 'doc-1',
      title: '带块',
      categoryId: null,
      tags: [],
      favorite: false,
      content: {
        type: 'doc',
        content: [
          { type: 'heading', attrs: { level: 2 }, content: [{ type: 'text', text: '小节' }] },
          paragraph('正文块'),
          { type: 'horizontalRule' },
        ],
      },
      revision: 0,
      version: 1,
    }
    await repository.save(payload)

    const outline = await repository.listBlocks('document', 'doc-1')
    expect(outline?.title).toBe('带块')
    expect(outline?.blocks).toHaveLength(2)
    expect(outline?.blocks[0]).toMatchObject({ type: 'heading', level: 2, text: '小节' })
    expect(outline?.blocks[1]?.text).toBe('正文块')
    expect(new Set(outline?.blocks.map((block) => block.blockId)).size).toBe(2)
  })
})

describe('footnote markdown', () => {
  it('renders footnote markers and definitions', () => {
    const content: TiptapDocument = {
      type: 'doc',
      content: [{
        type: 'paragraph',
        content: [
          { type: 'text', text: '正文' },
          { type: 'footnote', attrs: { id: 'fn-1', text: '补充说明', number: 1 } },
        ],
      }],
    }
    const markdown = documentToPlainMarkdown(content)
    expect(markdown).toContain('正文[^1]')
    expect(markdown).toContain('[^1]: 补充说明')
  })
})

describe('block reordering', () => {
  function stateOf(texts: string[]) {
    const editor = new Editor({
      extensions: createEditorExtensions(),
      content: { type: 'doc', content: texts.map(paragraph) },
    })
    return { editor, state: editor.state }
  }

  it('moves a block to the end and keeps undo-able order', () => {
    const { editor, state } = stateOf(['A', 'B', 'C'])
    const from = 0
    const to = state.doc.child(0).nodeSize
    const target = state.doc.content.size
    const tr = moveBlock(state, from, to, target)
    expect(tr).not.toBeNull()
    const next = state.apply(tr!)
    expect([0, 1, 2].map((index) => next.doc.child(index).textContent)).toEqual(['B', 'C', 'A'])
    editor.destroy()
  })

  it('moves a block before an earlier target', () => {
    const { editor, state } = stateOf(['A', 'B', 'C'])
    const firstSize = state.doc.child(0).nodeSize
    const secondSize = state.doc.child(1).nodeSize
    const from = firstSize + secondSize // block C
    const to = state.doc.content.size
    const tr = moveBlock(state, from, to, 0)
    expect(tr).not.toBeNull()
    expect([0, 1, 2].map((index) => state.apply(tr!).doc.child(index).textContent)).toEqual(['C', 'A', 'B'])
    editor.destroy()
  })

  it('refuses to drop a block inside itself', () => {
    const { editor, state } = stateOf(['A', 'B'])
    expect(moveBlock(state, 0, state.doc.child(0).nodeSize, 0)).toBeNull()
    editor.destroy()
  })
})