import { readFile } from 'node:fs/promises'
import { describe, expect, it } from 'vitest'

const pagePath = new URL('../src/renderer/src/app/DocumentEditorPage.vue', import.meta.url)

describe('editor save teardown', () => {
  it('waits for pending document and journal saves before disposing their controllers', async () => {
    const source = await readFile(pagePath, 'utf8')
    const teardown = source.slice(source.indexOf('onBeforeUnmount(() => {'), source.indexOf('</script>'))
    const flushIndex = teardown.indexOf('await Promise.all([documentStore.saveNow(), documentStore.saveJournalNow()])')
    const disposeIndex = teardown.indexOf('documentStore.dispose()')

    expect(flushIndex).toBeGreaterThanOrEqual(0)
    expect(disposeIndex).toBeGreaterThan(flushIndex)
    expect(teardown).toContain('if (documentSaved && journalSaved) documentStore.dispose()')
  })
})
