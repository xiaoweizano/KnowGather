import { describe, expect, it } from 'vitest'
import { Schema } from '@tiptap/pm/model'
import { EditorState } from '@tiptap/pm/state'
import {
  MAX_HIGHLIGHTED_CODE_BLOCK_LENGTH,
  MAX_HIGHLIGHTED_DOCUMENT_CODE_LENGTH,
  mappingTouchesCodeBlock,
  rangeTouchesCodeBlock,
} from '../src/renderer/src/editor/extensions/codeBlock'

describe('code block highlighting limits', () => {
  it('keeps an individual large code block below the interactive tokenization limit', () => {
    expect(MAX_HIGHLIGHTED_CODE_BLOCK_LENGTH).toBe(20_000)
    expect(MAX_HIGHLIGHTED_DOCUMENT_CODE_LENGTH).toBeGreaterThan(MAX_HIGHLIGHTED_CODE_BLOCK_LENGTH)
  })

  it('sets a finite document-wide highlighting budget', () => {
    expect(Number.isFinite(MAX_HIGHLIGHTED_DOCUMENT_CODE_LENGTH)).toBe(true)
    expect(MAX_HIGHLIGHTED_DOCUMENT_CODE_LENGTH).toBe(100_000)
  })

  it('checks StepMaps when an ordinary paragraph is edited', () => {
    const transaction = EditorState.create({ doc }).tr.insertText('!', 2)
    expect(mappingTouchesCodeBlock(transaction, doc)).toBe(false)
  })

  it('checks StepMaps when code content is edited', () => {
    const transaction = EditorState.create({ doc }).tr.insertText('!', 18)
    expect(mappingTouchesCodeBlock(transaction, doc)).toBe(true)
  })

  it('uses each intermediate document for multi-step transactions', () => {
    const transaction = EditorState.create({ doc }).tr
      .insertText('!', 2)
      .insertText('x', 19)
    expect(mappingTouchesCodeBlock(transaction, doc)).toBe(true)
  })
})

describe('code block highlighting invalidation', () => {
  const schema = new Schema({
    nodes: {
      doc: { content: 'block+' },
      paragraph: { content: 'text*', group: 'block' },
      codeBlock: { content: 'text*', group: 'block', code: true },
      text: { group: 'inline' },
    },
  })

  const doc = schema.node('doc', null, [
    schema.node('paragraph', null, [schema.text('ordinary text')]),
    schema.node('codeBlock', null, [schema.text('const value = 1')]),
    schema.node('paragraph', null, [schema.text('more text')]),
  ])

  it('does not invalidate syntax decorations for edits in ordinary paragraphs', () => {
    expect(rangeTouchesCodeBlock(doc, 2, 4)).toBe(false)
    expect(rangeTouchesCodeBlock(doc, doc.content.size - 3, doc.content.size - 1)).toBe(false)
  })

  it('invalidates syntax decorations for edits inside code content', () => {
    expect(rangeTouchesCodeBlock(doc, 18, 20)).toBe(true)
  })

  it('treats code block insertion and deletion boundaries conservatively', () => {
    expect(rangeTouchesCodeBlock(doc, 15, 15)).toBe(true)
  })

  it('checks StepMaps when an ordinary paragraph is edited', () => {
    const transaction = EditorState.create({ doc }).tr.insertText('!', 2)
    expect(mappingTouchesCodeBlock(transaction, doc)).toBe(false)
  })

  it('checks StepMaps when code content is edited', () => {
    const transaction = EditorState.create({ doc }).tr.insertText('!', 18)
    expect(mappingTouchesCodeBlock(transaction, doc)).toBe(true)
  })

  it('uses each intermediate document for multi-step transactions', () => {
    const transaction = EditorState.create({ doc }).tr
      .insertText('!', 2)
      .insertText('x', 19)
    expect(mappingTouchesCodeBlock(transaction, doc)).toBe(true)
  })

})
