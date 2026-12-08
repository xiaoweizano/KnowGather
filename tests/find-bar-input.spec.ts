import { readFile } from 'node:fs/promises'
import { describe, expect, it } from 'vitest'

const findBarPath = new URL('../src/renderer/src/editor/components/FindBar.vue', import.meta.url)

describe('find bar input behavior', () => {
  it('keeps search navigation from stealing focus from the query field', async () => {
    const source = await readFile(findBarPath, 'utf8')
    const focusActive = source.slice(source.indexOf('function focusActive'), source.indexOf('function step'))

    expect(focusActive).not.toContain('.focus()')
    expect(focusActive).toContain('setTextSelection')
  })

  it('ignores IME composition confirmation keys', async () => {
    const source = await readFile(findBarPath, 'utf8')
    expect(source).toContain('event.isComposing || event.keyCode === 229')
  })

  it('unbinds update listeners when the editor instance changes', async () => {
    const source = await readFile(findBarPath, 'utf8')
    // The listener is removed only after confirming the old editor is still alive.
    expect(source).toContain('if (boundEditor && !boundEditor.isDestroyed)')
    expect(source).toContain("boundEditor.off('update', handleEditorUpdate)")
    expect(source).toContain('watch(() => props.editor, bindEditor, { immediate: true })')
  })
})
