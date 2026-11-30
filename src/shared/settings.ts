export type AppLocale = 'zh-CN' | 'en-US'

import {
  AI_PERMISSION_MODES,
  DEFAULT_AI_MAX_STEPS,
  DEFAULT_AI_PERMISSION_MODE,
  DEFAULT_COMMAND_TIMEOUT_MS,
  MAX_AI_MAX_STEPS,
  MAX_COMMAND_TIMEOUT_MS,
  MIN_AI_MAX_STEPS,
  MIN_COMMAND_TIMEOUT_MS,
  type AiPermissionMode,
} from './aiTools.js'

/**
 * Application-level settings that the main process must know about (tray,
 * window behaviour, auto launch, update feed). Pure UI preferences stay in the
 * renderer's `ui` store so they can apply without an IPC round-trip.
 */
export interface AppSettings {
  locale: AppLocale
  autoLaunch: boolean
  silentStart: boolean
  hideFromTaskbar: boolean
  minimizeToTray: boolean
  closeToTray: boolean
  autoCheckUpdates: boolean
  updateFeedUrl: string
  /** How freely the assistant may use tools without asking. */
  aiPermissionMode: AiPermissionMode
  /** Directory the file and shell tools are confined to; '' disables them. */
  workspaceRoot: string
  /** Upper bound on model↔tool round trips in one run. */
  aiMaxSteps: number
  /** Default timeout for `run_command`. */
  commandTimeoutMs: number
  /** Whether the rolling data snapshot is written automatically. */
  autoBackup: boolean
  /** Days between automatic snapshots (and how many are kept). */
  backupIntervalDays: number
}

export type AppSettingsPatch = Partial<AppSettings>

export const DEFAULT_APP_SETTINGS: AppSettings = {
  locale: 'zh-CN',
  autoLaunch: false,
  silentStart: false,
  hideFromTaskbar: false,
  minimizeToTray: false,
  closeToTray: false,
  autoCheckUpdates: false,
  updateFeedUrl: '',
  aiPermissionMode: DEFAULT_AI_PERMISSION_MODE,
  workspaceRoot: '',
  aiMaxSteps: DEFAULT_AI_MAX_STEPS,
  commandTimeoutMs: DEFAULT_COMMAND_TIMEOUT_MS,
  autoBackup: true,
  backupIntervalDays: 1,
}

export const MIN_BACKUP_INTERVAL_DAYS = 1
export const MAX_BACKUP_INTERVAL_DAYS = 30

export interface AppInfo {
  version: string
  platform: string
  electron: string
  chrome: string
  packaged: boolean
}

export interface AutoLaunchState {
  enabled: boolean
  supported: boolean
}

export interface ActivityDay {
  edits: number
  journals: number
  characters: number
}

/** Day keys are local calendar dates formatted as `YYYY-MM-DD`. */
export interface ActivityPayload {
  days: Record<string, ActivityDay>
  seeded: boolean
}

export type UpdateStatus = 'up-to-date' | 'available' | 'not-configured' | 'error'

/** One automatic snapshot on disk. */
export interface BackupInfo {
  /** Directory name, also the timestamp of the snapshot. */
  name: string
  createdAt: string
  documents: number
  journals: number
  /** Bytes occupied by the snapshot's database files (attachments excluded). */
  size: number
}

/** Result of a manual backup or a restore. */
export interface BackupResult {
  saved: boolean
  path?: string
  /** Attachments written into the archive. */
  attachments?: number
  restored?: { documents: number; journals: number; categories: number; attachments: number }
}

export interface UpdateCheckResult {
  status: UpdateStatus
  currentVersion: string
  latestVersion?: string
  notes?: string
  url?: string
  message?: string
}

export const MAX_UPDATE_FEED_LENGTH = 2048
export const MAX_WORKSPACE_ROOT_LENGTH = 1024

export function normalizeAppSettings(input: unknown): AppSettings {
  const candidate = isRecord(input) ? input : {}
  return {
    locale: candidate.locale === 'en-US' ? 'en-US' : 'zh-CN',
    autoLaunch: candidate.autoLaunch === true,
    silentStart: candidate.silentStart === true,
    hideFromTaskbar: candidate.hideFromTaskbar === true,
    minimizeToTray: candidate.minimizeToTray === true,
    closeToTray: candidate.closeToTray === true,
    autoCheckUpdates: candidate.autoCheckUpdates === true,
    updateFeedUrl: normalizeFeedUrl(candidate.updateFeedUrl),
    aiPermissionMode: AI_PERMISSION_MODES.includes(candidate.aiPermissionMode as AiPermissionMode)
      ? candidate.aiPermissionMode as AiPermissionMode
      : DEFAULT_AI_PERMISSION_MODE,
    workspaceRoot: normalizeWorkspaceRoot(candidate.workspaceRoot),
    aiMaxSteps: Math.round(clampSetting(candidate.aiMaxSteps, MIN_AI_MAX_STEPS, MAX_AI_MAX_STEPS, DEFAULT_AI_MAX_STEPS)),
    commandTimeoutMs: Math.round(clampSetting(candidate.commandTimeoutMs, MIN_COMMAND_TIMEOUT_MS, MAX_COMMAND_TIMEOUT_MS, DEFAULT_COMMAND_TIMEOUT_MS)),
    autoBackup: candidate.autoBackup !== false,
    backupIntervalDays: Math.round(clampSetting(
      candidate.backupIntervalDays,
      MIN_BACKUP_INTERVAL_DAYS,
      MAX_BACKUP_INTERVAL_DAYS,
      DEFAULT_APP_SETTINGS.backupIntervalDays,
    )),
  }
}

export function validateAppSettingsPatch(value: unknown): AppSettingsPatch {
  if (!isRecord(value)) throw new TypeError('Invalid settings patch')
  const patch: AppSettingsPatch = {}
  if ('locale' in value) {
    if (value.locale !== 'zh-CN' && value.locale !== 'en-US') throw new TypeError('Invalid locale')
    patch.locale = value.locale
  }
  for (const key of ['autoLaunch', 'silentStart', 'hideFromTaskbar', 'minimizeToTray', 'closeToTray', 'autoCheckUpdates', 'autoBackup'] as const) {
    if (key in value) {
      if (typeof value[key] !== 'boolean') throw new TypeError(`Invalid ${key}`)
      patch[key] = value[key]
    }
  }
  if ('updateFeedUrl' in value) patch.updateFeedUrl = normalizeFeedUrl(value.updateFeedUrl)
  if ('aiPermissionMode' in value) {
    if (!AI_PERMISSION_MODES.includes(value.aiPermissionMode as AiPermissionMode)) {
      throw new TypeError('Invalid AI permission mode')
    }
    patch.aiPermissionMode = value.aiPermissionMode as AiPermissionMode
  }
  if ('workspaceRoot' in value) {
    if (typeof value.workspaceRoot !== 'string') throw new TypeError('Invalid workspace root')
    patch.workspaceRoot = normalizeWorkspaceRoot(value.workspaceRoot)
  }
  for (const key of ['aiMaxSteps', 'commandTimeoutMs', 'backupIntervalDays'] as const) {
    if (key in value) {
      if (typeof value[key] !== 'number' || !Number.isFinite(value[key])) throw new TypeError(`Invalid ${key}`)
      patch[key] = value[key]
    }
  }
  return patch
}

/** Absolute paths only; a relative one would resolve differently per launch. */
function normalizeWorkspaceRoot(value: unknown): string {
  if (typeof value !== 'string') return ''
  const trimmed = value.trim().slice(0, MAX_WORKSPACE_ROOT_LENGTH)
  if (!trimmed) return ''
  return /^[a-zA-Z]:[\\/]/.test(trimmed) || trimmed.startsWith('/') || /^\\\\/.test(trimmed) ? trimmed : ''
}

function clampSetting(value: unknown, min: number, max: number, fallback: number): number {
  if (typeof value !== 'number' || !Number.isFinite(value)) return fallback
  return Math.min(max, Math.max(min, value))
}

export function normalizeFeedUrl(value: unknown): string {
  if (typeof value !== 'string') return ''
  const trimmed = value.trim().slice(0, MAX_UPDATE_FEED_LENGTH)
  if (!trimmed) return ''
  try {
    const parsed = new URL(trimmed)
    return parsed.protocol === 'https:' || parsed.protocol === 'http:' ? parsed.toString() : ''
  } catch {
    return ''
  }
}

/** Local calendar date key, deliberately not UTC. */
export function localDayKey(date: Date): string {
  const year = date.getFullYear()
  const month = String(date.getMonth() + 1).padStart(2, '0')
  const day = String(date.getDate()).padStart(2, '0')
  return `${year}-${month}-${day}`
}

/**
 * ISO timestamp for local noon on a `YYYY-MM-DD` key.
 *
 * Noon rather than midnight because the value is stored in UTC: midnight local
 * can land on the previous day once the offset is applied, which would shift a
 * backdated import onto the wrong heatmap cell.
 */
export function dayKeyToLocalNoonIso(dayKey: string): string | null {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(dayKey)
  if (!match) return null
  const date = new Date(Number(match[1]), Number(match[2]) - 1, Number(match[3]), 12, 0, 0, 0)
  return Number.isNaN(date.getTime()) ? null : date.toISOString()
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}
