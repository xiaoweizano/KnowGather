import { readFile } from 'node:fs/promises'
import { describe, expect, it } from 'vitest'

const configPath = new URL('../src/renderer/src/editor/core/toolbarConfig.ts', import.meta.url)
const toolbarPath = new URL('../src/renderer/src/editor/components/EditorToolbar.vue', import.meta.url)

describe('editor toolbar hierarchy', () => {
  it('keeps block inserts in the insert menu instead of the primary toolbar', async () => {
    const [config, toolbar] = await Promise.all([
      readFile(configPath, 'utf8'),
      readFile(toolbarPath, 'utf8'),
    ])

    expect(config).toContain("{ key: 'blockquote'")
    expect(config).toContain("{ key: 'horizontalRule'")
    expect(config).not.toContain('INSERT_GROUP')
    expect(toolbar).not.toContain('toolbar-group-insert')
  })

  it('keeps indentation on the primary toolbar and format painter in the overflow menu', async () => {
    const [config, toolbar] = await Promise.all([
      readFile(configPath, 'utf8'),
      readFile(toolbarPath, 'utf8'),
    ])

    expect(config).toContain('export const INDENT_ITEMS')
    expect(toolbar).toContain('v-for="item in INDENT_ITEMS"')
    expect(toolbar).toContain("t('editor.toolbar.formatPainter')")
    expect(toolbar).toContain('MORE_TOOLBAR_ITEMS')
  })
})
