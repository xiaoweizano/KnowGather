import { describe, expect, it } from 'vitest'
import { nextReminderDelay } from '../src/main/reminderService'
import {
  DEFAULT_APP_SETTINGS,
  normalizeAppSettings,
  normalizeCaptureShortcut,
  validateAppSettingsPatch,
} from '../src/shared/settings'
import { buildJournalReview, reviewRange } from '../src/renderer/src/app/journalReview'

describe('reminder scheduling', () => {
  it('returns the delay to a later time today', () => {
    const now = new Date(2026, 11, 1, 9, 0, 0)
    expect(nextReminderDelay(now, '20:30')).toBe(11 * 3600_000 + 30 * 60_000)
  })

  it('moves to tomorrow when the time has passed', () => {
    const now = new Date(2026, 11, 1, 21, 0, 0)
    expect(nextReminderDelay(now, '20:30')).toBe(23.5 * 3600_000)
  })

  it('rejects a malformed time', () => {
    expect(nextReminderDelay(new Date(), '25:00')).toBe(-1)
  })
})

describe('writing settings', () => {
  it('normalizes a valid accelerator and rejects a modifier-less one', () => {
    expect(normalizeCaptureShortcut('CommandOrControl+Shift+Space')).toBe('CommandOrControl+Shift+Space')
    expect(normalizeCaptureShortcut(' Ctrl + Alt + K ')).toBe('Ctrl+Alt+K')
    expect(normalizeCaptureShortcut('K')).toBe('')
    expect(normalizeCaptureShortcut('Ctrl+Nope')).toBe('')
  })

  it('fills defaults and clamps goals', () => {
    const settings = normalizeAppSettings({ goalDailyChars: 1200, goalStreak: -5, reminderTime: '07:05' })
    expect(settings.captureShortcut).toBe(DEFAULT_APP_SETTINGS.captureShortcut)
    expect(settings.captureTarget).toBe('today-journal')
    expect(settings.goalDailyChars).toBe(1200)
    expect(settings.goalStreak).toBe(0)
    expect(settings.reminderTime).toBe('07:05')
  })

  it('validates patches', () => {
    expect(validateAppSettingsPatch({ captureTarget: 'new-document' })).toEqual({ captureTarget: 'new-document' })
    expect(validateAppSettingsPatch({ reminderEnabled: true, reminderTime: '08:30' })).toMatchObject({
      reminderEnabled: true,
      reminderTime: '08:30',
    })
    expect(() => validateAppSettingsPatch({ captureShortcut: 'F5' })).toThrow()
    expect(() => validateAppSettingsPatch({ reminderTime: '8:30' })).toThrow()
    expect(() => validateAppSettingsPatch({ captureTarget: 'elsewhere' })).toThrow()
  })
})

describe('journal review', () => {
  const now = new Date(2026, 11, 3, 12, 0, 0)
  const entries = [
    { id: 'a', title: '周一', createdAt: new Date(2026, 11, 1, 9).toISOString(), characters: 100, categoryId: 'work' },
    { id: 'b', title: '周二', createdAt: new Date(2026, 11, 2, 9).toISOString(), characters: 50, categoryId: 'work' },
    { id: 'c', title: '上月', createdAt: new Date(2026, 9, 30, 9).toISOString(), characters: 999, categoryId: 'life' },
  ]
  const categoryNames = new Map([['work', '工作'], ['life', '生活']])

  it('uses a Monday-based week range', () => {
    expect(reviewRange('week', now)).toMatchObject({ from: '2026-11-30', to: '2026-12-06' })
  })

  it('summarizes only the period and builds an editable document', () => {
    const review = buildJournalReview(entries, 'week', { now, categoryNames })
    expect(review.stats.entries).toBe(2)
    expect(review.stats.characters).toBe(150)
    expect(review.stats.activeDays).toBe(2)
    expect(review.stats.bestStreak).toBe(2)
    expect(review.stats.topCategories[0]).toEqual({ name: '工作', count: 2 })
    expect(review.title).toContain('回顾')
    const text = JSON.stringify(review.content)
    expect(text).toContain('共 2 条记录')
    expect(text).toContain('常写分类')
    expect(text).toContain('周二')
  })
})