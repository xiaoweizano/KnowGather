/**
 * Month matrix for the calendar view.
 *
 * Pure date math so the component stays declarative: a fixed 6×7 grid, weeks
 * starting Monday, days from the neighbouring months filled in but marked.
 */

export interface CalendarCell {
  dayKey: string
  inMonth: boolean
}

export function monthMatrix(year: number, month: number): CalendarCell[] {
  const first = new Date(year, month, 1)
  // Monday-first: three days back when the month opens on a Sunday.
  const lead = (first.getDay() + 6) % 7
  const cells: CalendarCell[] = []
  const cursor = new Date(year, month, 1 - lead)
  for (let index = 0; index < 42; index += 1) {
    cells.push({
      dayKey: localDateKey(cursor),
      inMonth: cursor.getMonth() === month,
    })
    cursor.setDate(cursor.getDate() + 1)
  }
  return cells
}

export function localDateKey(value: Date): string {
  const year = value.getFullYear()
  const month = String(value.getMonth() + 1).padStart(2, '0')
  const day = String(value.getDate()).padStart(2, '0')
  return `${year}-${month}-${day}`
}

/** Steps the cursor; `delta` is ±1 and the day-of-month is pinned to the 1st. */
export function shiftMonth(year: number, month: number, delta: number): { year: number; month: number } {
  const next = new Date(year, month + delta, 1)
  return { year: next.getFullYear(), month: next.getMonth() }
}
