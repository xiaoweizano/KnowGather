import { describe, expect, it } from 'vitest'
import { CODE_BLOCK_TAB_SIZE, isImeCompositionEvent, transformCodeIndent } from '../src/renderer/src/editor/extensions/codeBlockIndent'

describe('code block indentation', () => {
  it('does not treat IME candidate confirmation as a code indentation shortcut', () => {
    expect(isImeCompositionEvent({ isComposing: true, keyCode: 9 })).toBe(true)
    expect(isImeCompositionEvent({ isComposing: false, keyCode: 229 })).toBe(true)
    expect(isImeCompositionEvent({ isComposing: false, keyCode: 9 })).toBe(false)
  })

  it('inserts a tab stop at a caret without changing surrounding whitespace', () => {
    expect(transformCodeIndent('  value  ', 2, 2, 1)).toEqual({
      text: '      value  ',
      from: 6,
      to: 6,
    })
  })

  it('indents every touched line when a selection starts and ends mid-line', () => {
    const source = 'const first = 1\n  const second = 2\nconst third = 3'
    const result = transformCodeIndent(source, 3, 27, 1)

    expect(result.text).toBe('    const first = 1\n      const second = 2\nconst third = 3')
    expect(result.from).toBe(7)
    expect(result.to).toBe(35)
  })

  it('does not indent the next line when selection ends at its start', () => {
    const result = transformCodeIndent('one\ntwo\nthree', 0, 4, 1)

    expect(result.text).toBe('    one\ntwo\nthree')
    expect(result.from).toBe(4)
    expect(result.to).toBe(8)
  })

  it('outdents mixed indentation without removing code characters', () => {
    const result = transformCodeIndent('\tfirst\n  second\nthird', 0, 21, -1)

    expect(result.text).toBe('first\nsecond\nthird')
  })

  it('maps a selection after outdenting lines with different indentation', () => {
    const source = '    first\n  second\nthird'
    const result = transformCodeIndent(source, 4, 16, -1)

    expect(result.text).toBe('first\nsecond\nthird')
    expect(result.from).toBe(0)
    expect(result.to).toBe(10)
  })

  it('outdents the current line at a caret and keeps the caret position', () => {
    expect(transformCodeIndent('    value', 6, 6, -1)).toEqual({
      text: 'value',
      from: 2,
      to: 2,
    })
  })

  it('outdents leading spaces even when the caret is at column zero', () => {
    expect(transformCodeIndent('    value', 0, 0, -1)).toEqual({
      text: 'value',
      from: 0,
      to: 0,
    })
  })

  it('uses a four-space tab stop', () => {
    expect(CODE_BLOCK_TAB_SIZE).toBe(4)
  })
})
