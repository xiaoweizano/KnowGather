import { describe, expect, it } from 'vitest'
import { readVscodeCodeClipboard } from '../src/renderer/src/editor/core/vscodeClipboard'

function clipboard(values: Record<string, string>): Pick<DataTransfer, 'getData'> {
  return {
    getData: (type: string) => values[type] ?? '',
  }
}

describe('VS Code code clipboard', () => {
  it('reads a supported language and normalizes Windows line endings', () => {
    const result = readVscodeCodeClipboard(clipboard({
      'text/plain': 'const value = 1\r\n\tconsole.log(value)\r',
      'vscode-editor-data': JSON.stringify({ mode: 'typescript' }),
    }))

    expect(result).toEqual({
      text: 'const value = 1\n\tconsole.log(value)\n',
      language: 'typescript',
    })
  })

  it('keeps source text when VS Code metadata is malformed', () => {
    expect(readVscodeCodeClipboard(clipboard({
      'text/plain': 'if (value < 3) return;',
      'vscode-editor-data': '{broken json',
    }))).toEqual({
      text: 'if (value < 3) return;',
      language: null,
    })
  })

  it('rejects unsafe or oversized language metadata without losing code', () => {
    for (const metadata of [
      JSON.stringify({ mode: 'typescript\n<script>' }),
      'x'.repeat(4_097),
    ]) {
      expect(readVscodeCodeClipboard(clipboard({
        'text/plain': '  indented\ncode  ',
        'vscode-editor-data': metadata,
      }))).toEqual({
        text: '  indented\ncode  ',
        language: null,
      })
    }
  })

  it('ignores ordinary clipboard text without VS Code metadata', () => {
    expect(readVscodeCodeClipboard(clipboard({
      'text/plain': 'ordinary text',
    }))).toBeNull()
  })
})
