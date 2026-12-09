import { readFile } from 'node:fs/promises'
import { describe, expect, it } from 'vitest'

const findBarPath = new URL('../src/renderer/src/editor/components/FindBar.vue', import.meta.url)
const extensionsPath = new URL('../src/renderer/src/editor/core/extensions.ts', import.meta.url)

describe('find result visibility', () => {
  it('uses persistent inline decorations instead of stealing editor focus', async () => {
    const [bar, extensions] = await Promise.all([
      readFile(findBarPath, 'utf8'),
      readFile(extensionsPath, 'utf8'),
    ])
    expect(bar).toContain('setFindHighlights(editor, matches.value, activeIndex.value)')
    expect(bar).not.toContain('editor.chain().focus().setTextSelection')
    expect(extensions).toContain('FindHighlights,')
  })
})
