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
  /** Accelerator that opens the quick-capture dialog; '' disables it. */
  captureShortcut: string
  /** Where quick capture lands by default. */
  captureTarget: 'today-journal' | 'new-document'
  /** Daily writing reminder. */
  reminderEnabled: boolean
  /** Local `HH:mm`, 24-hour. */
  reminderTime: string
  /** Nightly AI pass that summarizes the day and suggests tags. */
  aiAutoOrganize: boolean
  /** Local `HH:mm`, 24-hour, for the nightly pass. */
  aiAutoOrganizeTime: string
  /** Daily writing goals; 0 disables a goal. */
  goalDailyChars: number
  goalDailyEntries: number
  goalStreak: number
  /** Markdown vault directory; '' disables vault export/import. */
  vaultFolder: string
  /** Folder-sync through a directory the user already syncs elsewhere. */
  syncEnabled: boolean
  syncFolder: string
  /** Minutes between automatic syncs (5–1440). */
  syncIntervalMinutes: number
  /** Label shown on the other device; '' falls back to the host name. */
  deviceName: string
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
  captureShortcut: 'CommandOrControl+Shift+Space',
  captureTarget: 'today-journal',
  reminderEnabled: false,
  reminderTime: '20:30',
  aiAutoOrganize: false,
  aiAutoOrganizeTime: '21:30',
  goalDailyChars: 0,
  goalDailyEntries: 0,
  goalStreak: 0,
  vaultFolder: '',
  syncEnabled: false,
  syncFolder: '',
  syncIntervalMinutes: 15,
  deviceName: '',
}

export const MAX_CAPTURE_SHORTCUT_LENGTH = 64
export const MIN_SYNC_INTERVAL_MINUTES = 5
export const MAX_SYNC_INTERVAL_MINUTES = 1440
export const MAX_DEVICE_NAME_LENGTH = 80
export const DEFAULT_REMINDER_TIME = '20:30'
export const MAX_GOAL_DAILY_CHARS = 1_000_000
export const MAX_GOAL_DAILY_ENTRIES = 1000
export const MAX_GOAL_STREAK = 3650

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

export interface UpdateDownloadResult {
  saved: boolean
  path?: string
  message?: string
}

export interface UpdateProgress {
  received: number
  /** Content-Length when the server sent one. */
  total: number | null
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
    captureShortcut: candidate.captureShortcut === undefined
      ? DEFAULT_APP_SETTINGS.captureShortcut
      : normalizeCaptureShortcut(candidate.captureShortcut),
    captureTarget: candidate.captureTarget === 'new-document' ? 'new-document' : 'today-journal',
    reminderEnabled: candidate.reminderEnabled === true,
    reminderTime: normalizeReminderTime(candidate.reminderTime),
    aiAutoOrganize: candidate.aiAutoOrganize === true,
    aiAutoOrganizeTime: normalizeReminderTime(candidate.aiAutoOrganizeTime),
    goalDailyChars: Math.round(clampSetting(candidate.goalDailyChars, 0, MAX_GOAL_DAILY_CHARS, 0)),
    goalDailyEntries: Math.round(clampSetting(candidate.goalDailyEntries, 0, MAX_GOAL_DAILY_ENTRIES, 0)),
    goalStreak: Math.round(clampSetting(candidate.goalStreak, 0, MAX_GOAL_STREAK, 0)),
    vaultFolder: normalizeWorkspaceRoot(candidate.vaultFolder),
    syncEnabled: candidate.syncEnabled === true,
    syncFolder: normalizeWorkspaceRoot(candidate.syncFolder),
    syncIntervalMinutes: Math.round(clampSetting(
      candidate.syncIntervalMinutes,
      MIN_SYNC_INTERVAL_MINUTES,
      MAX_SYNC_INTERVAL_MINUTES,
      DEFAULT_APP_SETTINGS.syncIntervalMinutes,
    )),
    deviceName: typeof candidate.deviceName === 'string'
      ? candidate.deviceName.trim().slice(0, MAX_DEVICE_NAME_LENGTH)
      : '',
  }
}

export function validateAppSettingsPatch(value: unknown): AppSettingsPatch {
  if (!isRecord(value)) throw new TypeError('Invalid settings patch')
  const patch: AppSettingsPatch = {}
  if ('locale' in value) {
    if (value.locale !== 'zh-CN' && value.locale !== 'en-US') throw new TypeError('Invalid locale')
    patch.locale = value.locale
  }
  for (const key of ['autoLaunch', 'silentStart', 'hideFromTaskbar', 'minimizeToTray', 'closeToTray', 'autoCheckUpdates', 'autoBackup', 'reminderEnabled', 'syncEnabled', 'aiAutoOrganize'] as const) {
    if (key in value) {
      if (typeof value[key] !== 'boolean') throw new TypeError(`Invalid ${key}`)
      patch[key] = value[key]
    }
  }
  if ('captureShortcut' in value) {
    if (typeof value.captureShortcut !== 'string') throw new TypeError('Invalid capture shortcut')
    const shortcut = normalizeCaptureShortcut(value.captureShortcut)
    if (value.captureShortcut.trim() && !shortcut) throw new TypeError('Invalid capture shortcut')
    patch.captureShortcut = shortcut
  }
  if ('captureTarget' in value) {
    if (value.captureTarget !== 'today-journal' && value.captureTarget !== 'new-document') {
      throw new TypeError('Invalid capture target')
    }
    patch.captureTarget = value.captureTarget
  }
  if ('reminderTime' in value) {
    if (typeof value.reminderTime !== 'string') throw new TypeError('Invalid reminder time')
    const time = normalizeReminderTime(value.reminderTime)
    if (value.reminderTime.trim() && time !== value.reminderTime.trim()) {
      throw new TypeError('Reminder time must be HH:mm')
    }
    patch.reminderTime = time
  }
  if ('aiAutoOrganizeTime' in value) {
    if (typeof value.aiAutoOrganizeTime !== 'string') throw new TypeError('Invalid auto-organize time')
    patch.aiAutoOrganizeTime = normalizeReminderTime(value.aiAutoOrganizeTime)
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
  if ('vaultFolder' in value) {
    if (typeof value.vaultFolder !== 'string') throw new TypeError('Invalid vault folder')
    patch.vaultFolder = normalizeWorkspaceRoot(value.vaultFolder)
  }
  if ('syncFolder' in value) {
    if (typeof value.syncFolder !== 'string') throw new TypeError('Invalid sync folder')
    patch.syncFolder = normalizeWorkspaceRoot(value.syncFolder)
  }
  if ('deviceName' in value) {
    if (typeof value.deviceName !== 'string') throw new TypeError('Invalid device name')
    patch.deviceName = value.deviceName.trim().slice(0, MAX_DEVICE_NAME_LENGTH)
  }
  for (const key of ['aiMaxSteps', 'commandTimeoutMs', 'backupIntervalDays', 'goalDailyChars', 'goalDailyEntries', 'goalStreak', 'syncIntervalMinutes'] as const) {
    if (key in value) {
      if (typeof value[key] !== 'number' || !Number.isFinite(value[key])) throw new TypeError(`Invalid ${key}`)
      patch[key] = value[key]
    }
  }
  return patch
}

const SHORTCUT_MODIFIERS = new Set([
  'commandorcontrol', 'cmdorctrl', 'command', 'cmd', 'control', 'ctrl',
  'alt', 'option', 'shift', 'super', 'meta',
])
const SHORTCUT_KEY = /^(?:[a-z0-9]|f(?:[1-9]|1[0-9]|2[0-4])|space|tab|backspace|delete|insert|enter|return|escape|esc|up|down|left|right|home|end|pageup|pagedown|plus|minus|comma|period|slash|backslash|semicolon|quote|bracketleft|bracketright)$/i
const REMINDER_TIME = /^([01]\d|2[0-3]):[0-5]\d$/

/**
 * Normalizes an Electron accelerator used for global capture.
 *
 * A modifier is required: a bare letter would take a key away from every other
 * application while the shortcut is registered. Invalid input normalizes to ''
 * (disabled) rather than throwing, so a hand-edited settings file cannot stop
 * startup.
 */
export function normalizeCaptureShortcut(value: unknown): string {
  if (typeof value !== 'string') return ''
  const trimmed = value.trim().slice(0, MAX_CAPTURE_SHORTCUT_LENGTH)
  if (!trimmed) return ''
  const parts = trimmed.split('+').map((part) => part.trim()).filter(Boolean)
  if (parts.length < 2) return ''
  const key = parts.pop()!
  if (!SHORTCUT_KEY.test(key)) return ''
  if (!parts.every((part) => SHORTCUT_MODIFIERS.has(part.toLocaleLowerCase('en-US')))) return ''
  return [...parts, key].join('+')
}

export function normalizeReminderTime(value: unknown): string {
  if (typeof value !== 'string') return DEFAULT_REMINDER_TIME
  const trimmed = value.trim()
  return REMINDER_TIME.test(trimmed) ? trimmed : DEFAULT_REMINDER_TIME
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
