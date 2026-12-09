// @vitest-environment happy-dom

import { afterEach, describe, expect, it } from 'vitest'
import { Editor, type Extension, type JSONContent } from '@tiptap/core'
import StarterKit from '@tiptap/starter-kit'
import TaskList from '@tiptap/extension-task-list'
import TaskItem from '@tiptap/extension-task-item'
import { CodeBlockNavigation } from '../src/renderer/src/editor/extensions/codeBlockNavigation'
import { ListKeyboard } from '../src/renderer/src/editor/extensions/listKeyboard'
import { CodeBlockIndent } from '../src/renderer/src/editor/extensions/codeBlockIndent'

const editors: Editor[] = []

function createEditor(content: JSONContent, extraExtensions: Extension[] = []): Editor {
  const editor = new Editor({
    extensions: [StarterKit.configure({ codeBlock: { enableTabIndentation: false, exitOnTripleEnter: false, exitOnArrowUp: false } }), ListKeyboard, CodeBlockNavigation, CodeBlockIndent, ...extraExtensions],
    content,
  })
  // Headless tests do not automatically apply extension plugins to EditorState.
  editor.view.updateState(editor.state.reconfigure({ plugins: editor.extensionManager.plugins }))
  editors.push(editor)
  return editor
}

function pressKey(
  editor: Editor,
  key: string,
  options: { shiftKey?: boolean; isComposing?: boolean; keyCode?: number } = {},
): boolean {
  const event = {
    key,
    altKey: false,
    ctrlKey: false,
    metaKey: false,
    shiftKey: options.shiftKey ?? false,
    isComposing: options.isComposing ?? false,
    keyCode: options.keyCode ?? 0,
    preventDefault() {},
    stopPropagation() {},
  } as unknown as KeyboardEvent

  return editor.view.someProp('handleKeyDown', (handler) => handler(editor.view, event)) ?? false
}

function findTextStart(editor: Editor, text: string): number {
  let position = -1
  editor.state.doc.descendants((node, pos) => {
    if (position < 0 && node.isText && node.text === text) {
      position = pos
      return false
    }
    return position < 0
  })
  if (position < 0) throw new Error(`Text not found: ${text}`)
  return position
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

    // TrailingNode keeps an empty paragraph at the document end as well.
    expect(editor.state.doc.childCount).toBe(3)
    expect(editor.state.doc.child(0).type.name).toBe('paragraph')
    expect(editor.state.doc.child(1).type.name).toBe('codeBlock')
    expect(editor.state.doc.child(2).type.name).toBe('paragraph')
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


describe('code block indentation', () => {
  it('indents at the caret with Tab', () => {
    const editor = createEditor(codeDocument('abc'))
    editor.commands.setTextSelection(2)

    expect(pressKey(editor, 'Tab')).toBe(true)
    expect(editor.state.doc.child(0).textContent).toBe('a    bc')
  })

  it('outdents the current line with Shift-Tab', () => {
    const editor = createEditor(codeDocument('    abc'))
    editor.commands.setTextSelection(8)

    expect(pressKey(editor, 'Tab', { shiftKey: true })).toBe(true)
    expect(editor.state.doc.child(0).textContent).toBe('abc')
  })

  it('does not consume Tab while an IME candidate is being confirmed', () => {
    const editor = createEditor(codeDocument('abc'))
    editor.commands.setTextSelection(2)

    expect(pressKey(editor, 'Tab', { isComposing: true })).toBe(false)
    expect(editor.state.doc.child(0).textContent).toBe('abc')
    expect(pressKey(editor, 'Tab', { keyCode: 229 })).toBe(false)
    expect(editor.state.doc.child(0).textContent).toBe('abc')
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


describe('nested and task list keyboard behavior', () => {
  it('nests a list item with Tab and lifts it back with Shift-Tab', () => {
    const editor = createEditor({
      type: 'doc',
      content: [{
        type: 'bulletList',
        content: [
          { type: 'listItem', content: [{ type: 'paragraph', content: [{ type: 'text', text: '父项' }] }] },
          { type: 'listItem', content: [{ type: 'paragraph', content: [{ type: 'text', text: '子项' }] }] },
        ],
      }],
    })
    editor.commands.setTextSelection(findTextStart(editor, '子项'))

    expect(pressKey(editor, 'Tab')).toBe(true)
    expect(editor.state.doc.child(0).child(0).childCount).toBe(2)
    expect(editor.state.doc.child(0).child(0).child(1).type.name).toBe('bulletList')
    expect(editor.state.doc.textContent).toBe('父项子项')

    editor.commands.setTextSelection(findTextStart(editor, '子项'))
    expect(pressKey(editor, 'Shift-Tab')).toBe(true)
    expect(editor.state.doc.child(0).childCount).toBe(2)
    expect(editor.state.doc.child(0).child(1).textContent).toBe('子项')
  })

  it('splits a checked task item into a new unchecked item without losing text', () => {
    const editor = createEditor({
      type: 'doc',
      content: [{
        type: 'taskList',
        content: [{
          type: 'taskItem',
          attrs: { checked: true },
          content: [{ type: 'paragraph', content: [{ type: 'text', text: '完成的任务' }] }],
        }],
      }],
    }, [TaskList, TaskItem.configure({ nested: true })])
    editor.commands.setTextSelection(findTextStart(editor, '完成的任务') + '完成的任务'.length)

    expect(pressKey(editor, 'Enter')).toBe(true)
    const list = editor.state.doc.child(0)
    expect(list.type.name).toBe('taskList')
    expect(list.childCount).toBe(2)
    expect(list.child(0).attrs.checked).toBe(true)
    expect(list.child(1).attrs.checked).toBe(false)
    expect(list.child(0).textContent).toBe('完成的任务')
    expect(list.child(1).textContent).toBe('')
  })

  it('lifts a nested item with Backspace at its start without losing content', () => {
    const editor = createEditor({
      type: 'doc',
      content: [{
        type: 'bulletList',
        content: [{
          type: 'listItem',
          content: [
            { type: 'paragraph', content: [{ type: 'text', text: '父项' }] },
            {
              type: 'bulletList',
              content: [{ type: 'listItem', content: [{ type: 'paragraph', content: [{ type: 'text', text: '子项' }] }] }],
            },
          ],
        }],
      }],
    })
    editor.commands.setTextSelection(findTextStart(editor, '子项'))

    expect(pressKey(editor, 'Backspace')).toBe(true)
    expect(editor.state.doc.textContent).toBe('父项子项')
    expect(editor.state.doc.child(0).childCount).toBe(2)
    expect(editor.state.doc.child(0).child(1).textContent).toBe('子项')
    expect(editor.state.doc.child(0).child(1).type.name).toBe('listItem')
  })
})
