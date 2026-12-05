import { afterEach, describe, expect, it } from 'vitest'
import { Editor, type JSONContent } from '@tiptap/core'
import StarterKit from '@tiptap/starter-kit'

const editors: Editor[] = []

function createEditor(content: JSONContent): Editor {
  const editor = new Editor({
    extensions: [StarterKit.configure({ codeBlock: { enableTabIndentation: false } })],
    content,
  })
  editors.push(editor)
  return editor
}

function pressKey(editor: Editor, key: string): boolean {
  const event = {
    key,
    altKey: false,
    ctrlKey: false,
    metaKey: false,
    shiftKey: false,
    isComposing: false,
    keyCode: 0,
    preventDefault() {},
    stopPropagation() {},
  } as unknown as KeyboardEvent

  return editor.view.someProp('handleKeyDown', (handler) => handler(editor.view, event)) ?? false
}

function codeDocument(text: string, withFollowingParagraph = false): JSONContent {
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

    pressKey(editor, 'Enter')
    expect(editor.state.selection.$from.parent.type.name).toBe('codeBlock')
    pressKey(editor, 'Enter')
    expect(editor.state.selection.$from.parent.type.name).toBe('codeBlock')
    expect(editor.state.selection.$from.parent.textContent).toBe('const value = 1\n\n')

    pressKey(editor, 'Enter')

    expect(editor.state.doc.childCount).toBe(2)
    expect(editor.state.doc.child(0).type.name).toBe('codeBlock')
    expect(editor.state.doc.child(0).textContent).toBe('const value = 1')
    expect(editor.state.doc.child(1).type.name).toBe('paragraph')
    expect(editor.state.selection.$from.parent.type.name).toBe('paragraph')
  })

  it('moves ArrowDown from the end of a code block into the following paragraph', () => {
    const editor = createEditor(codeDocument('const value = 1', true))
    editor.commands.setTextSelection(1 + 'const value = 1'.length)

    pressKey(editor, 'ArrowDown')

    expect(editor.state.selection.$from.parent.type.name).toBe('paragraph')
    expect(editor.state.selection.$from.parent.textContent).toBe('下一段')
    expect(editor.state.selection.$from.parentOffset).toBe(0)
  })

  it('creates a paragraph before a code block when ArrowUp is pressed at the document start', () => {
    const editor = createEditor(codeDocument('const value = 1'))
    editor.commands.setTextSelection(1)

    pressKey(editor, 'ArrowUp')

    expect(editor.state.doc.childCount).toBe(2)
    expect(editor.state.doc.child(0).type.name).toBe('paragraph')
    expect(editor.state.doc.child(1).type.name).toBe('codeBlock')
    expect(editor.state.selection.$from.parent.type.name).toBe('paragraph')
  })

  it('exits the final code block into a new paragraph with ArrowDown', () => {
    const editor = createEditor(codeDocument('const value = 1'))
    editor.commands.setTextSelection(1 + 'const value = 1'.length)

    pressKey(editor, 'ArrowDown')

    expect(editor.state.doc.childCount).toBe(2)
    expect(editor.state.doc.child(0).type.name).toBe('codeBlock')
    expect(editor.state.doc.child(1).type.name).toBe('paragraph')
    expect(editor.state.selection.$from.parent.type.name).toBe('paragraph')
  })
})


describe('paragraph and list keyboard behavior', () => {
  it('splits a paragraph with Enter without changing its text', () => {
    const editor = createEditor({
      type: 'doc',
      content: [{ type: 'paragraph', content: [{ type: 'text', text: '第一段第二段' }] }],
    })
    editor.commands.setTextSelection(4)

    expect(pressKey(editor, 'Enter')).toBe(true)
    expect(editor.state.doc.childCount).toBe(2)
    expect(editor.state.doc.child(0).textContent).toBe('第一段')
    expect(editor.state.doc.child(1).textContent).toBe('第二段')
  })

  it('joins adjacent paragraphs with Backspace and preserves undo/redo', () => {
    const editor = createEditor({
      type: 'doc',
      content: [
        { type: 'paragraph', content: [{ type: 'text', text: '第一段' }] },
        { type: 'paragraph', content: [{ type: 'text', text: '第二段' }] },
      ],
    })
    editor.commands.setTextSelection(6)

    expect(pressKey(editor, 'Backspace')).toBe(true)
    expect(editor.state.doc.childCount).toBe(1)
    expect(editor.state.doc.child(0).textContent).toBe('第一段第二段')

    expect(editor.commands.undo()).toBe(true)
    expect(editor.state.doc.childCount).toBe(2)
    expect(editor.state.doc.child(1).textContent).toBe('第二段')

    expect(editor.commands.redo()).toBe(true)
    expect(editor.state.doc.childCount).toBe(1)
    expect(editor.state.doc.child(0).textContent).toBe('第一段第二段')
  })

  it('exits an empty final bullet item without deleting the preceding item', () => {
    const editor = createEditor({
      type: 'doc',
      content: [{
        type: 'bulletList',
        content: [
          { type: 'listItem', content: [{ type: 'paragraph', content: [{ type: 'text', text: '保留的项目' }] }] },
          { type: 'listItem', content: [{ type: 'paragraph' }] },
        ],
      }],
    })
    editor.commands.setTextSelection(1 + 9 + 2)

    expect(pressKey(editor, 'Enter')).toBe(true)
    expect(editor.state.doc.childCount).toBe(2)
    expect(editor.state.doc.child(0).type.name).toBe('bulletList')
    expect(editor.state.doc.child(0).childCount).toBe(1)
    expect(editor.state.doc.child(0).firstChild?.textContent).toBe('保留的项目')
    expect(editor.state.doc.child(1).type.name).toBe('paragraph')
  })
})
