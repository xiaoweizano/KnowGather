import { describe, expect, it } from 'vitest'
import {
  MAX_HIGHLIGHTED_CODE_BLOCK_LENGTH,
  MAX_HIGHLIGHTED_DOCUMENT_CODE_LENGTH,
} from '../src/renderer/src/editor/extensions/codeBlock'

describe('code block highlighting limits', () => {
  it('keeps an individual large code block below the interactive tokenization limit', () => {
    expect(MAX_HIGHLIGHTED_CODE_BLOCK_LENGTH).toBe(20_000)
    expect(MAX_HIGHLIGHTED_DOCUMENT_CODE_LENGTH).toBeGreaterThan(MAX_HIGHLIGHTED_CODE_BLOCK_LENGTH)
  })

  it('sets a finite document-wide highlighting budget', () => {
    expect(Number.isFinite(MAX_HIGHLIGHTED_DOCUMENT_CODE_LENGTH)).toBe(true)
    expect(MAX_HIGHLIGHTED_DOCUMENT_CODE_LENGTH).toBe(100_000)
  })
})
