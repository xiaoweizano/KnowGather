import { readFile } from 'node:fs/promises'
import { describe, expect, it } from 'vitest'

const canvasPath = new URL('../src/renderer/src/editor/components/EditorCanvas.vue', import.meta.url)

describe('editor writing canvas layout', () => {
  it('uses a comfortable default measure and a wider optional canvas', async () => {
    const source = await readFile(canvasPath, 'utf8')

    expect(source).toContain('width: min(920px, calc(100% - 64px))')
    expect(source).toContain('width: min(1200px, calc(100% - 64px))')
  })

  it('keeps both width presets proportional when editor zoom changes', async () => {
    const source = await readFile(canvasPath, 'utf8')

    expect(source).toContain('calc(920px / var(--editor-zoom))')
    expect(source).toContain('calc(1200px / var(--editor-zoom))')
  })
})
