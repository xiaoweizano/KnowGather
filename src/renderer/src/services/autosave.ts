import type { SaveReceipt } from '../../../shared/document'

export type SavePhase = 'idle' | 'dirty' | 'saving' | 'saved' | 'error'

export interface AutoSaveState {
  phase: SavePhase
  revision: number
  savedRevision: number
  savedVersion: number
  error: string | null
  lastSavedAt: string | null
}

export interface AutoSaveOptions<TPayload extends { revision: number }> {
  delay?: number
  /** `manual` is true when a user action (e.g. Ctrl+S) forced the flush. */
  save: (payload: TPayload, context: { manual: boolean }) => Promise<SaveReceipt>
  onStateChange?: (state: AutoSaveState) => void
}

export class AutoSaveController<TPayload extends { revision: number } = { revision: number }> {
  private readonly delay: number
  private readonly save: AutoSaveOptions<TPayload>['save']
  private readonly onStateChange?: AutoSaveOptions<TPayload>['onStateChange']
  private timer: ReturnType<typeof setTimeout> | null = null
  private pending: TPayload | null = null
  private inFlight: Promise<boolean> | null = null
  private state: AutoSaveState = {
    phase: 'idle',
    revision: 0,
    savedRevision: 0,
    savedVersion: 0,
    error: null,
    lastSavedAt: null,
  }

  constructor(options: AutoSaveOptions<TPayload>) {
    this.delay = options.delay ?? 800
    this.save = options.save
    this.onStateChange = options.onStateChange
  }

  get snapshot(): Readonly<AutoSaveState> {
    return { ...this.state }
  }

  schedule(payload: TPayload): void {
    this.pending = payload
    this.setState({
      phase: 'dirty',
      revision: payload.revision,
      error: null,
    })
    this.clearTimer()
    this.timer = setTimeout(() => {
      this.timer = null
      void this.flush()
    }, this.delay)
  }

  /**
   * Writes the pending payload. `manual` marks a user-initiated save so the
   * activity store can count it; timer-driven flushes stay uncounted.
   */
  async flush(manual = false): Promise<boolean> {
    this.clearTimer()
    if (this.inFlight) {
      await this.inFlight
      if (!this.pending) return this.state.phase === 'saved' || this.state.phase === 'idle'
    }

    if (!this.pending) return this.state.phase === 'saved' || this.state.phase === 'idle'

    const payload = this.pending
    this.pending = null
    this.setState({ phase: 'saving', revision: payload.revision, error: null })

    this.inFlight = (async () => {
      try {
        const receipt = await this.save(payload, { manual })
        this.setState({
          phase: this.pending ? 'dirty' : 'saved',
          savedRevision: receipt.revision,
          savedVersion: receipt.version,
          lastSavedAt: receipt.savedAt,
          error: null,
        })
        return true
      } catch (error) {
        this.pending ??= payload
        this.setState({
          phase: 'error',
          // If newer edits arrived during this write, keep the visible revision
          // aligned with the payload retained for retry rather than the stale
          // revision that just failed.
          revision: this.pending?.revision ?? payload.revision,
          error: error instanceof Error ? error.message : '保存失败，请重试',
        })
        return false
      } finally {
        this.inFlight = null
      }
    })()

    const succeeded = await this.inFlight
    if (succeeded && this.pending) {
      return this.flush()
    }
    return succeeded
  }

  retry(): Promise<boolean> {
    return this.flush()
  }

  dispose(): void {
    this.clearTimer()
    this.inFlight = null
    this.pending = null
  }

  private clearTimer(): void {
    if (this.timer) {
      clearTimeout(this.timer)
      this.timer = null
    }
  }

  private setState(patch: Partial<AutoSaveState>): void {
    this.state = { ...this.state, ...patch }
    this.onStateChange?.(this.snapshot)
  }
}
