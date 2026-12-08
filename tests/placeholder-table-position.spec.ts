import { afterEach, describe, expect, it } from 'vitest'
import { Editor } from '@tiptap/core'
import { createEditorExtensions, isInsideTable } from '../src/renderer/src/editor/core/extensions'

const editors: Editor[] = []

function createEditor(): Editor {
  const editor = new Editor({
    extensions: createEditorExtensions(),
    content: {
      type: 'doc',
      content: [{ type: 'paragraph', content: [{ type: 'text', text: '正文' }] }],
    },
  })
  editors.push(editor)
  return editor
}

afterEach(() => {
  editors.splice(0).forEach((editor) => editor.destroy())
})

describe('placeholder table position checks', () => {
  it('recognizes a position inside an inserted table', () => {
    const editor = createEditor()
    editor.commands.setTextSelection(2)
    expect(editor.commands.insertTable({ rows: 2, cols: 2, withHeaderRow: true })).toBe(true)

    let tablePosition: number | null = null
    editor.state.doc.descendants((node, pos) => {
      if (node.type.name === 'table') {
        tablePosition = pos
        return false
      }
      return true
    })

    expect(tablePosition).not.toBeNull()
    // Table -> row -> cell -> paragraph start.
    expect(isInsideTable(editor, tablePosition! + 3)).toBe(true)
  })

  it('ignores stale positions beyond the current document instead of throwing', () => {
    const editor = createEditor()
    const stalePosition = editor.state.doc.content.size + 1

    expect(() => isInsideTable(editor, stalePosition)).not.toThrow()
    expect(isInsideTable(editor, stalePosition)).toBe(false)
  })

  it('rejects invalid positions', () => {
    const editor = createEditor()

    expect(isInsideTable(editor, -1)).toBe(false)
    expect(isInsideTable(editor, Number.NaN)).toBe(false)
    expect(isInsideTable(editor, 1.5)).toBe(false)
  })
})
