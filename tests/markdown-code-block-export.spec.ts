import { describe, expect, it } from 'vitest'
import type { TiptapDocument } from '@shared/document'
import { documentToMarkdown } from '../src/renderer/src/editor/core/markdown'

describe('code block markdown export', () => {
  it('chooses a fence longer than any backtick run in the code', () => {
    const code = 'const fence = \`\`\`\`\\nconsole.log("safe")'
    const document = {
      type: 'doc',
      content: [{
        type: 'codeBlock',
        attrs: { language: 'typescript' },
        content: [{ type: 'text', text: code }],
      }],
    } as unknown as TiptapDocument

    const markdown = documentToMarkdown(document)
    expect(markdown).toContain('\`\`\`\`\`typescript')
    expect(markdown).toContain(code)
    expect(markdown.endsWith('\`\`\`\`\`\\n')).toBe(true)
  })

  it('does not allow a language attribute to inject a new fence line', () => {
    const document = {
      type: 'doc',
      content: [{
        type: 'codeBlock',
        attrs: { language: 'ts\\n\`\`\`\\n# injected' },
        content: [{ type: 'text', text: 'const value = 1' }],
      }],
    } as unknown as TiptapDocument

    expect(documentToMarkdown(document)).toContain('\`\`\`\\nconst value = 1')
    expect(documentToMarkdown(document)).not.toContain('ts\\n')
  })
})
