// @vitest-environment happy-dom

import { describe, expect, it } from 'vitest'
import { Schema, type Node } from '@tiptap/pm/model'
import { Editor } from '@tiptap/core'
import StarterKit from '@tiptap/starter-kit'
import { collectTextSegments, findMatches, replaceMatches } from '../src/renderer/src/editor/core/findReplace'

/**
 * A paragraph-only schema is enough to exercise position mapping: positions
 * depend on block structure, not on which marks exist.
 */
const schema = new Schema({
  nodes: {
    doc: { content: 'block+' },
    paragraph: { content: 'inline*', group: 'block' },
    text: { group: 'inline' },
  },
})

function createHeadlessEditor(options: ConstructorParameters<typeof Editor>[0]): Editor {
  const editor = new Editor(options)
  editor.view.updateState(editor.state.reconfigure({ plugins: editor.extensionManager.plugins }))
  return editor
}

function paragraph(text: string): Node {
  return schema.node('paragraph', null, [schema.text(text)])
}

function documentWith(...texts: string[]): Node {
  return schema.node('doc', null, texts.map(paragraph))
}

describe('find and replace matching', () => {
  it('finds literal matches case-insensitively by default', () => {
    const document = documentWith('Alpha beta', 'alpha gamma')
    const segments = collectTextSegments(document)
    expect(findMatches(segments, { query: 'alpha' })).toHaveLength(2)
    expect(findMatches(segments, { query: 'ALPHA', caseSensitive: true })).toHaveLength(0)
    expect(findMatches(segments, { query: 'Alpha', caseSensitive: true })).toHaveLength(1)
  })

  it('reports a range that covers the matched text in the document', () => {
    const document = documentWith('hello world')
    const [match] = findMatches(collectTextSegments(document), { query: 'world' })
    expect(match).toBeDefined()
    expect(document.textBetween(match!.from, match!.to)).toBe('world')
  })

  it('matches a phrase that spans two text runs', () => {
    // A mark boundary splits the text node in ProseMirror; the phrase still has
    // to match across it.
    const split = schema.node('paragraph', null, [schema.text('bold '), schema.text('split')])
    const document = schema.node('doc', null, [split])
    const matches = findMatches(collectTextSegments(document), { query: 'bold split' })
    expect(matches).toHaveLength(1)
    expect(document.textBetween(matches[0]!.from, matches[0]!.to)).toBe('bold split')
  })

  it('does not match across paragraph boundaries', () => {
    const document = documentWith('end of one', 'start of two')
    const segments = collectTextSegments(document)
    expect(findMatches(segments, { query: 'one' })).toHaveLength(1)
    expect(findMatches(segments, { query: 'one start' })).toEqual([])
  })

  it('supports whole-word matching for latin text', () => {
    const document = documentWith('cat concatenate cat.')
    const segments = collectTextSegments(document)
    expect(findMatches(segments, { query: 'cat', wholeWord: true })).toHaveLength(2)
  })

  it('keeps CJK phrase searches useful with whole-word enabled', () => {
    const segments = collectTextSegments(documentWith('知识管理工具与知识库'))
    expect(findMatches(segments, { query: '知识', wholeWord: true })).toHaveLength(2)
  })

  it('reports no matches for an empty query', () => {
    expect(findMatches(collectTextSegments(documentWith('any')), { query: '  ' })).toEqual([])
  })
})


describe('multi-match replacement', () => {
  it('replaces all matches in one undo step', () => {
    const editor = createHeadlessEditor({
      extensions: [StarterKit],
      content: '<p>cat and cat</p><p>cat</p>',
    })
    try {
      const matches = findMatches(collectTextSegments(editor.state.doc), { query: 'cat' })
      expect(matches).toHaveLength(3)
      expect(replaceMatches(editor, matches, 'dog')).toBe(true)
      expect(editor.state.doc.textContent).toBe('dog and dogdog')
      expect(editor.commands.undo()).toBe(true)
      expect(editor.state.doc.textContent).toBe('cat and catcat')
    } finally {
      editor.destroy()
    }
  })
})


describe('literal replacement content', () => {
  it('inserts replacement text as text rather than parsing HTML', () => {
    const editor = new Editor({ extensions: [StarterKit], content: '<p>find and find</p>' })
    try {
      const matches = findMatches(collectTextSegments(editor.state.doc), { query: 'find' })
      expect(replaceMatches(editor, matches, '<b>literal</b> & text')).toBe(true)
      expect(editor.state.doc.textContent).toBe('<b>literal</b> & text and <b>literal</b> & text')
      expect(JSON.stringify(editor.getJSON())).not.toContain('"type":"bold"')
      expect(editor.commands.undo()).toBe(true)
      expect(editor.state.doc.textContent).toBe('find and find')
    } finally { editor.destroy() }
  })

  it('supports empty replacement in one undo step', () => {
    const editor = new Editor({ extensions: [StarterKit], content: '<p>remove me, remove me</p>' })
    try {
      const matches = findMatches(collectTextSegments(editor.state.doc), { query: 'remove me' })
      expect(replaceMatches(editor, matches, '')).toBe(true)
      expect(editor.state.doc.textContent).toBe(', ')
      expect(editor.commands.undo()).toBe(true)
      expect(editor.state.doc.textContent).toBe('remove me, remove me')
    } finally { editor.destroy() }
  })
})
