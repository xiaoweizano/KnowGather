import { afterEach, describe, expect, it } from 'vitest'
import { Editor } from '@tiptap/core'
import StarterKit from '@tiptap/starter-kit'
import { ShizhiImage, normalizeImageAlign, normalizeImageWidth } from '../src/renderer/src/editor/extensions/image'

const editors: Editor[] = []

function createEditor(): Editor {
  const editor = new Editor({
    extensions: [StarterKit, ShizhiImage],
    content: {
      type: 'doc',
      content: [{ type: 'image', attrs: { src: 'https://example.com/photo.png', alt: '示例图片' } }],
    },
  })
  // Headless tests do not automatically apply extension plugins to EditorState.
  editor.view.updateState(editor.state.reconfigure({ plugins: editor.extensionManager.plugins }))
  editors.push(editor)
  return editor
}

afterEach(() => editors.splice(0).forEach((editor) => editor.destroy()))

describe('image attribute normalization', () => {
  it('accepts numeric and whitespace-padded legacy widths', () => {
    expect(normalizeImageWidth(50)).toBe('50')
    expect(normalizeImageWidth(' 75 ')).toBe('75')
    expect(normalizeImageWidth('120')).toBe('100')
    expect(normalizeImageWidth(null)).toBe('100')
  })

  it('normalizes unsupported alignment values safely', () => {
    expect(normalizeImageAlign('left')).toBe('left')
    expect(normalizeImageAlign('right')).toBe('right')
    expect(normalizeImageAlign('middle')).toBe('center')
  })
})

describe('image editing attributes', () => {
  it('persists width, alignment and alt text in the document and exported HTML', () => {
    const editor = createEditor()
    editor.commands.setNodeSelection(0)
    expect(editor.commands.updateAttributes('image', { width: '50', align: 'right', alt: '更新后的说明' })).toBe(true)

    const image = editor.getJSON().content?.[0]
    expect(image?.attrs).toMatchObject({ width: '50', align: 'right', alt: '更新后的说明' })
    expect(editor.getHTML()).toContain('data-width="50"')
    expect(editor.getHTML()).toContain('data-align="right"')
    expect(editor.getHTML()).toContain('alt="更新后的说明"')
    expect(editor.getHTML()).toContain('width: 50%')
  })

  it('restores image sizing and alignment from exported HTML', () => {
    const editor = createEditor()
    editor.commands.setNodeSelection(0)
    editor.commands.updateAttributes('image', { width: '25', align: 'left' })

    const restored = new Editor({ extensions: [StarterKit, ShizhiImage], content: editor.getHTML() })
    editors.push(restored)
    expect(restored.getJSON().content?.[0]?.attrs).toMatchObject({ width: '25', align: 'left' })
  })
})


describe('image undo and redo', () => {
  it('restores image attributes on undo and reapplies them on redo', () => {
    const editor = createEditor()
    editor.commands.setNodeSelection(0)

    expect(editor.commands.updateAttributes('image', {
      width: '50',
      align: 'right',
      alt: '待撤销的说明',
    })).toBe(true)
    expect(editor.getJSON().content?.[0]?.attrs).toMatchObject({
      width: '50',
      align: 'right',
      alt: '待撤销的说明',
    })

    expect(editor.commands.undo()).toBe(true)
    expect(editor.getJSON().content?.[0]?.attrs).toMatchObject({
      width: '100',
      align: 'center',
      alt: '示例图片',
    })

    expect(editor.commands.redo()).toBe(true)
    expect(editor.getJSON().content?.[0]?.attrs).toMatchObject({
      width: '50',
      align: 'right',
      alt: '待撤销的说明',
    })
  })
})
