import { describe, expect, it } from 'vitest'
import { highlight, normalizeLanguage } from '../src/renderer/src/editor/core/syntaxHighlight'

describe('syntax highlighting', () => {
  it('normalizes common language aliases', () => {
    expect(normalizeLanguage('JS')).toBe('javascript')
    expect(normalizeLanguage('ts')).toBe('typescript')
    expect(normalizeLanguage('py')).toBe('python')
    expect(normalizeLanguage('sh')).toBe('bash')
    expect(normalizeLanguage('vue')).toBe('html')
    expect(normalizeLanguage('unknown-lang')).toBe('unknown-lang')
  })

  it('returns the code unchanged for an unknown language', () => {
    const code = 'anything at all 123'
    expect(highlight(code, 'brainfuck')).toEqual([{ text: code, kind: 'plain' }])
  })

  it('classifies strings, comments, numbers and keywords', () => {
    const tokens = highlight('const x = 42 // note\nconst s = "text"', 'javascript')
    const kinds = new Map(tokens.map((token) => [token.text, token.kind]))
    expect(kinds.get('const')).toBe('keyword')
    expect(kinds.get('42')).toBe('number')
    expect(kinds.get('// note')).toBe('comment')
    expect(kinds.get('"text"')).toBe('string')
  })

  it('never loses or invents characters', () => {
    const code = ['def f(x):', '    # comment', '    return "a" + str(1)', ''].join('\n')
    expect(highlight(code, 'python').map((token) => token.text).join('')).toBe(code)
  })

  it('keeps a quote inside a string instead of ending it', () => {
    const tokens = highlight(`const a = "it's fine"`, 'javascript')
    expect(tokens.find((token) => token.kind === 'string')?.text).toBe(`"it's fine"`)
  })

  it('tokenizes markup into tags, attributes and text', () => {
    const code = '<a href="/x" class="c">link</a>'
    const tokens = highlight(code, 'html')
    expect(tokens.map((token) => token.text).join('')).toBe(code)
    expect(tokens.some((token) => token.kind === 'tag' && token.text === 'a')).toBe(true)
    expect(tokens.some((token) => token.kind === 'attr' && token.text === 'href')).toBe(true)
  })

  it('preserves every character in closed and unterminated CSS strings', () => {
    const samples = [
      '.a { content: "done"; color: red; }',
      '.a { content: "unfinished',
      ".a { content: 'escaped\\' quote'; padding: 0; }",
      '.a { content: "ends with slash\\',
    ]
    for (const code of samples) {
      expect(highlight(code, 'css').map((token) => token.text).join('')).toBe(code)
    }
  })

  it('distinguishes css properties from selectors', () => {
    const tokens = highlight('.box { color: red; }', 'css')
    expect(tokens.map((token) => token.text).join('')).toBe('.box { color: red; }')
    expect(tokens.some((token) => token.kind === 'property' && token.text === 'color')).toBe(true)
    expect(tokens.some((token) => token.kind === 'tag' && token.text === '.box')).toBe(true)
  })
})
