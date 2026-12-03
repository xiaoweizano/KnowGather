import { describe, expect, it } from 'vitest'
import { monthMatrix, shiftMonth } from '../src/renderer/src/app/calendarMonth'

describe('monthMatrix', () => {
  it('always returns a fixed six-week grid, Monday first', () => {
    const cells = monthMatrix(2026, 11) // December 2026 opens on a Tuesday
    expect(cells).toHaveLength(42)
    // Monday 2026-11-30 fills the first cell.
    expect(cells[0]).toEqual({ dayKey: '2026-11-30', inMonth: false })
    expect(cells[1]).toEqual({ dayKey: '2026-12-01', inMonth: true })
    // The grid runs into January rather than leaving a ragged row.
    expect(cells[41]?.inMonth).toBe(false)
    expect(cells.every((cell) => /^\d{4}-\d{2}-\d{2}$/.test(cell.dayKey))).toBe(true)
  })

  it('marks every in-month day exactly once', () => {
    const cells = monthMatrix(2026, 11)
    const december = cells.filter((cell) => cell.inMonth)
    expect(december).toHaveLength(31)
    expect(december[0]?.dayKey.endsWith('-01')).toBe(true)
    expect(december.at(-1)?.dayKey.endsWith('-31')).toBe(true)
  })

  it('handles a month that opens on a Monday', () => {
    // February 2027 opens on a Monday: no leading out-month days.
    const cells = monthMatrix(2027, 1)
    expect(cells[0]).toEqual({ dayKey: '2027-02-01', inMonth: true })
  })
})

describe('shiftMonth', () => {
  it('steps across year boundaries in both directions', () => {
    expect(shiftMonth(2026, 11, 1)).toEqual({ year: 2027, month: 0 })
    expect(shiftMonth(2026, 0, -1)).toEqual({ year: 2025, month: 11 })
    expect(shiftMonth(2026, 3, 1)).toEqual({ year: 2026, month: 4 })
  })
})
