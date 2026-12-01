/**
 * Daily writing reminder.
 *
 * The delay is computed as a pure function so the crossing-midnight and
 * already-past cases can be tested without timers; the scheduler then re-arms
 * itself after each fire.
 */

/** Milliseconds until the next occurrence of `HH:mm` local time, or -1. */
export function nextReminderDelay(now: Date, time: string): number {
  const match = /^([01]\d|2[0-3]):([0-5]\d)$/.exec(time.trim())
  if (!match) return -1
  const target = new Date(now.getTime())
  target.setHours(Number(match[1]), Number(match[2]), 0, 0)
  if (target.getTime() <= now.getTime()) target.setDate(target.getDate() + 1)
  return target.getTime() - now.getTime()
}

type FireHandler = () => void

export class ReminderScheduler {
  private timer: ReturnType<typeof setTimeout> | null = null
  private enabled = false
  private time = ''
  private onFire: FireHandler | null = null

  update(enabled: boolean, time: string, onFire: FireHandler): void {
    this.enabled = enabled
    this.time = time
    this.onFire = onFire
    this.clear()
    if (!enabled) return
    this.arm()
  }

  dispose(): void {
    this.clear()
    this.enabled = false
    this.onFire = null
  }

  private arm(): void {
    if (!this.enabled || !this.onFire) return
    const delay = nextReminderDelay(new Date(), this.time)
    if (delay < 0) return
    this.timer = setTimeout(() => {
      this.timer = null
      // Re-arm first: a slow callback must not delay tomorrow's reminder.
      this.arm()
      this.onFire?.()
    }, delay)
    this.timer.unref?.()
  }

  private clear(): void {
    if (this.timer) {
      clearTimeout(this.timer)
      this.timer = null
    }
  }
}