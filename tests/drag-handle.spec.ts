import { afterEach, describe, expect, it } from 'vitest'
import { Editor } from '@tiptap/core'
import StarterKit from '@tiptap/starter-kit'
import { moveBlock } from '../src/renderer/src/editor/core/dragHandle'

const editors: Editor[] = []

function createEditor(): Editor {
  const editor = new Editor({
    extensions: [StarterKit],
    content: {
      type: 'doc',
      content: ['第一段', '第二段', '第三段'].map((text) => ({
        type: 'paragraph',
        content: [{ type: 'text', text }],
      })),
    },
  })
  editors.push(editor)
  return editor
}

function blockRanges(editor: Editor): Array<{ from: number; to: number }> {
  const ranges: Array<{ from: number; to: number }> = []
  editor.state.doc.forEach((node, offset) => {
    ranges.push({ from: offset, to: offset + node.nodeSize })
  })
  return ranges
}

function blockTexts(editor: Editor): string[] {
  const values: string[] = []
  editor.state.doc.forEach((node) => values.push(node.textContent))
  return values
}

afterEach(() => editors.splice(0).forEach((editor) => editor.destroy()))

describe('top-level block reordering', () => {
  it('moves a block after a later block without changing its content', () => {
    const editor = createEditor()
    const [first, , third] = blockRanges(editor)
    const transaction = moveBlock(editor.state, first!.from, first!.to, third!.to)
    expect(transaction).not.toBeNull()
    editor.view.dispatch(transaction!)
    expect(blockTexts(editor)).toEqual(['第二段', '第三段', '第一段'])
  })

  it('moves a block before an earlier block', () => {
    const editor = createEditor()
    const [, , third] = blockRanges(editor)
    const transaction = moveBlock(editor.state, third!.from, third!.to, 0)
    expect(transaction).not.toBeNull()
    editor.view.dispatch(transaction!)
    expect(blockTexts(editor)).toEqual(['第三段', '第一段', '第二段'])
  })

  it('rejects empty ranges and drops inside the source block', () => {
    const editor = createEditor()
    const [first] = blockRanges(editor)
    expect(moveBlock(editor.state, first!.from, first!.from, 0)).toBeNull()
    expect(moveBlock(editor.state, first!.from, first!.to, first!.from + 1)).toBeNull()
  })
})
