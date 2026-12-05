import { readFile } from 'node:fs/promises'
import { describe, expect, it } from 'vitest'

const bubblePath = new URL('../src/renderer/src/editor/components/BubbleMenu.vue', import.meta.url)

describe('selection formatting menu', () => {
  it('exposes subscript and superscript alongside common text marks', async () => {
    const source = await readFile(bubblePath, 'utf8')
    expect(source).toContain("{ command: 'subscript', labelKey: 'editor.subscript', icon: 'subscript' }")
    expect(source).toContain("{ command: 'superscript', labelKey: 'editor.superscript', icon: 'superscript' }")
  })

  it('continues to hide the floating menu during IME composition', async () => {
    const source = await readFile(bubblePath, 'utf8')
    expect(source).toContain('if (!props.editor.isEditable || props.composing) return false')
  })
})
