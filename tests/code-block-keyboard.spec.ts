import { afterEach, describe, expect, it } from 'vitest'
import { Editor } from '@tiptap/core'
import StarterKit from '@tiptap/starter-kit'

const editors: Editor[] = []

function createEditor(content: Record<string, unknown>): Editor {
  const editor = new Editor({
    extensions: [StarterKit.configure({ codeBlock: { enableTabIndentation: false } })],
    content,
  })
  editors.push(editor)
  return editor
}

function codeDocument(text: string, withFollowingParagraph = false): Record<string, unknown> {
  return {
    type: 'doc',
    content: [
      { type: 'codeBlock', content: text ? [{ type: 'text', text }] : [] },
      ...(withFollowingParagraph
        ? [{ type: 'paragraph', content: [{ type: 'text', text: '下一段' }] }]
        : []),
    ],
  }
}

afterEach(() => {
  editors.splice(0).forEach((editor) => editor.destroy())
})

describe('code block keyboard navigation', () => {
  it('keeps Enter inside a code block until the third consecutive Enter', () => {
    const editor = createEditor(codeDocument('const value = 1'))
    editor.commands.setTextSelection(1 + 'const value = 1'.length)

    editor.commands.keyboardShortcut('Enter')
    expect(editor.state.selection.$from.parent.type.name).toBe('codeBlock')
    editor.commands.keyboardShortcut('Enter')
    expect(editor.state.selection.$from.parent.type.name).toBe('codeBlock')
    expect(editor.state.selection.$from.parent.textContent).toBe('const value = 1\n\n')

    editor.commands.keyboardShortcut('Enter')

    expect(editor.state.doc.childCount).toBe(2)
    expect(editor.state.doc.child(0).type.name).toBe('codeBlock')
    expect(editor.state.doc.child(0).textContent).toBe('const value = 1')
    expect(editor.state.doc.child(1).type.name).toBe('paragraph')
    expect(editor.state.selection.$from.parent.type.name).toBe('paragraph')
  })

  it('moves ArrowDown from the end of a code block into the following paragraph', () => {
    const editor = createEditor(codeDocument('const value = 1', true))
    editor.commands.setTextSelection(1 + 'const value = 1'.length)

    editor.commands.keyboardShortcut('ArrowDown')

    expect(editor.state.selection.$from.parent.type.name).toBe('paragraph')
    expect(editor.state.selection.$from.parent.textContent).toBe('下一段')
    expect(editor.state.selection.$from.parentOffset).toBe(0)
  })

  it('creates a paragraph before a code block when ArrowUp is pressed at the document start', () => {
    const editor = createEditor(codeDocument('const value = 1'))
    editor.commands.setTextSelection(1)

    editor.commands.keyboardShortcut('ArrowUp')

    expect(editor.state.doc.childCount).toBe(2)
    expect(editor.state.doc.child(0).type.name).toBe('paragraph')
    expect(editor.state.doc.child(1).type.name).toBe('codeBlock')
    expect(editor.state.selection.$from.parent.type.name).toBe('paragraph')
  })

  it('exits the final code block into a new paragraph with ArrowDown', () => {
    const editor = createEditor(codeDocument('const value = 1'))
    editor.commands.setTextSelection(1 + 'const value = 1'.length)

    editor.commands.keyboardShortcut('ArrowDown')

    expect(editor.state.doc.childCount).toBe(2)
    expect(editor.state.doc.child(0).type.name).toBe('codeBlock')
    expect(editor.state.doc.child(1).type.name).toBe('paragraph')
    expect(editor.state.selection.$from.parent.type.name).toBe('paragraph')
  })
})
