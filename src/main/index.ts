import { existsSync, readFileSync } from 'node:fs'
import { readFile, rm } from 'node:fs/promises'
import { join } from 'node:path'
import { app, BrowserWindow, globalShortcut, ipcMain, Menu, nativeImage, Notification, protocol, safeStorage, session, shell, Tray } from 'electron'
import { IPC_CHANNELS, type CaptureShortcutState } from '../shared/api.js'
import type { SavedSearchView } from '../shared/document.js'
import { localDayKey } from '../shared/settings.js'
import { ActivityStore } from './activityStore.js'
import { AiConfigStore } from './aiConfigStore.js'
import { AttachmentStore } from './attachments.js'
import { BackupService } from './backupService.js'
import { AtomicDocumentRepository } from './documentRepository.js'
import { EmbeddingIndexService } from './embeddings/indexer.js'
import { registerIpcHandlers } from './ipc.js'
import { AUTO_LAUNCH_RUN_KEY_NAME, LEGACY_AUTO_LAUNCH_RUN_KEY_NAMES } from './autostart.js'
import { JsonDocumentStore } from './jsonStore.js'
import { setMainLocale, tm } from './locale.js'
import { ReminderScheduler } from './reminderService.js'
import { runOrganizePass } from './organizeService.js'
import { SettingsStore } from './settingsStore.js'
import { SyncService } from './sync/syncService.js'
import { VaultService } from './vault/vaultService.js'
import { createWindowOptions, shouldDropApplicationMenu } from './windowConfig.js'
import { clearPendingUserDataReset, hasPendingUserDataReset } from './resetData.js'

// Keep the Windows profile directory stable and aligned with the uninstaller's
// optional data-removal prompt. This matches Electron's default for package name `shizhi`.
if (process.platform === 'win32') {
  app.setPath('userData', join(app.getPath('appData'), 'shizhi'))
}

protocol.registerSchemesAsPrivileged([
  {
    scheme: 'shizhi-attachment',
    privileges: { standard: true, secure: true, supportFetchAPI: true, stream: true },
  },
])

let mainWindow: BrowserWindow | null = null
let tray: Tray | null = null
let hasUnsavedChanges = false
let closeRequested = false
let servicesRegistered = false
let quitting = false
let settingsStore: SettingsStore | null = null
let activityStore: ActivityStore | null = null
let aiConfigStore: AiConfigStore | null = null
let repository: AtomicDocumentRepository | null = null
let backupService: BackupService | null = null
let backupTimer: ReturnType<typeof setInterval> | null = null
let reminderScheduler: ReminderScheduler | null = null
let organizeScheduler: ReminderScheduler | null = null
let captureState: CaptureShortcutState = { shortcut: '', registered: false }
let syncService: SyncService | null = null
let syncTimer: ReturnType<typeof setInterval> | null = null
let embeddingRefresh: (() => void) | null = null

const STARTED_SILENT = process.argv.includes('--silent')

async function createWindow(): Promise<void> {
  if (mainWindow && !mainWindow.isDestroyed()) {
    if (mainWindow.isMinimized()) mainWindow.restore()
    mainWindow.show()
    mainWindow.focus()
    return
  }

  registerApplicationServices()
  const settings = await settingsStore?.get()
  if (settings?.locale) setMainLocale(settings.locale)

  const appRoot = app.getAppPath()
  mainWindow = new BrowserWindow(createWindowOptions({
    platform: process.platform,
    appRoot,
    iconPath: iconAsset('icon.ico'),
  }))
  if (shouldDropApplicationMenu(process.platform, process.env.VITE_DEV_SERVER_URL)) {
    mainWindow.setMenuBarVisibility(false)
    mainWindow.removeMenu()
  }

  mainWindow.on('closed', () => {
    mainWindow = null
    hasUnsavedChanges = false
    closeRequested = false
  })

  mainWindow.on('close', (event) => {
    if (quitting) return
    const closeToTray = tray !== null && currentCloseToTray
    if (closeToTray && !hasUnsavedChanges) {
      event.preventDefault()
      mainWindow?.hide()
      return
    }
    if (!hasUnsavedChanges) return
    event.preventDefault()
    if (closeRequested) return
    closeRequested = true
    mainWindow?.webContents.send(IPC_CHANNELS.windowCloseRequested)
  })

  if (settings?.hideFromTaskbar) mainWindow.setSkipTaskbar(true)

  if (process.env.VITE_DEV_SERVER_URL) {
    await mainWindow.loadURL(process.env.VITE_DEV_SERVER_URL)
  } else {
    await mainWindow.loadFile(join(appRoot, 'out/renderer/index.html'))
  }
  // Silent start keeps the window hidden but present, so the tray can restore it
  // instantly and saves continue to work.
  if (!STARTED_SILENT) {
    mainWindow.show()
  }
  bindMinimizeToTray(mainWindow)
  hardenWebContents(mainWindow)
}

/**
 * Security posture for the renderer.
 *
 * The window only ever shows the local app, so any navigation to another
 * origin, and any `window.open`, is a sign that content the app did not author
 * is in the page. Both are refused and handed to the system browser instead,
 * which is also what makes a clicked link behave the way a user expects.
 */
function hardenWebContents(window: BrowserWindow): void {
  const contents = window.webContents
  contents.setWindowOpenHandler(({ url }) => {
    void openExternalSafe(url)
    return { action: 'deny' }
  })
  contents.on('will-navigate', (event, url) => {
    const devUrl = process.env.VITE_DEV_SERVER_URL
    // The two legitimate origins: the dev server during development and the
    // packaged index.html (a file:// URL) in production.
    if (devUrl && url.startsWith(devUrl)) return
    if (url.startsWith('file://')) return
    event.preventDefault()
    void openExternalSafe(url)
  })
  // `will-navigate` never fires for in-page hash edits, but those are harmless;
  // what must not load is remote content, which `will-attach-webview` would
  // allow if a webview ever appeared in the page.
  contents.on('will-attach-webview', (event) => event.preventDefault())
}

async function openExternalSafe(url: string): Promise<void> {
  try {
    const parsed = new URL(url)
    if (parsed.protocol === 'https:' || parsed.protocol === 'http:') await shell.openExternal(url)
  } catch {
    // A malformed URL is not worth a dialog; the navigation is simply dropped.
  }
}

let currentCloseToTray = false
let currentMinimizeToTray = false

function bindMinimizeToTray(window: BrowserWindow): void {
  // This Electron version exposes `minimize` without a cancellable event, so the
  // window minimises and is then hidden; the tray restores it identically.
  window.on('minimize', () => {
    if (!currentMinimizeToTray || !tray) return
    window.hide()
  })
}

/**
 * Creates or destroys the tray so it exists exactly while a tray-related
 * setting wants it; called on every change to those settings, which is what
 * makes the toggles take effect without a restart.
 */
function syncTrayPresence(): void {
  if (currentCloseToTray || currentMinimizeToTray) {
    createTray()
    return
  }
  if (tray) {
    tray.destroy()
    tray = null
    // The window can only be hidden by these settings, so if it is invisible
    // now the tray it hides in is the one that just went away.
    if (mainWindow && !mainWindow.isVisible()) showWindow()
  }
}

function showWindow(): void {
  if (!mainWindow) {
    void createWindow()
    return
  }
  if (mainWindow.isMinimized()) mainWindow.restore()
  mainWindow.show()
  mainWindow.focus()
}

/** Opens the capture dialog, creating/showing the window first if needed. */
function requestQuickCapture(): void {
  showWindow()
  mainWindow?.webContents.send(IPC_CHANNELS.appCaptureOpen)
}

/**
 * Registers the user's global shortcut, replacing the previous one.
 *
 * `globalShortcut.register` returns false when another application owns the
 * combination (and on Wayland); that is reported back to the settings page
 * instead of silently leaving a shortcut that does nothing.
 */
function applyGlobalCapture(shortcut: string): void {
  if (captureState.registered && captureState.shortcut) {
    try {
      globalShortcut.unregister(captureState.shortcut)
    } catch {
      // The registration is gone already; nothing to undo.
    }
  }
  captureState = { shortcut: '', registered: false }
  if (!shortcut) return
  try {
    const registered = globalShortcut.register(shortcut, requestQuickCapture)
    captureState = { shortcut, registered }
  } catch {
    captureState = { shortcut, registered: false }
  }
}

/**
 * Runs folder sync shortly after launch and then on the configured interval.
 *
 * A failed pass is recorded in the sync state and retried next time; it must
 * never surface as a dialog while the user is writing.
 */
function scheduleFolderSync(enabled: boolean, intervalMinutes: number): void {
  if (syncTimer) {
    clearInterval(syncTimer)
    syncTimer = null
  }
  if (!enabled || !syncService) return
  const run = (): void => {
    void syncService?.run().then((result) => {
      if (!result.applied && !result.conflicts && !result.deleted) return
      embeddingRefresh?.()
      if (mainWindow && !mainWindow.isDestroyed()) {
        mainWindow.webContents.send(IPC_CHANNELS.aiDocumentsChanged)
      }
    }).catch(() => undefined)
  }
  setTimeout(run, 15_000).unref?.()
  syncTimer = setInterval(run, Math.max(5, intervalMinutes) * 60_000)
  syncTimer.unref?.()
}

function applyReminder(settings: { reminderEnabled: boolean; reminderTime: string }): void {
  reminderScheduler ??= new ReminderScheduler()
  reminderScheduler.update(settings.reminderEnabled, settings.reminderTime, () => {
    const notification = new Notification({
      title: tm('reminderTitle'),
      body: tm('reminderBody'),
    })
    notification.on('click', () => {
      showWindow()
      mainWindow?.webContents.send(IPC_CHANNELS.appNavigate, { page: 'journal', day: localDayKey(new Date()) })
    })
    notification.show()
  })
}

function applyOrganize(settings: { aiAutoOrganize: boolean; aiAutoOrganizeTime: string }): void {
  organizeScheduler ??= new ReminderScheduler()
  organizeScheduler.update(settings.aiAutoOrganize, settings.aiAutoOrganizeTime, () => {
    void runOrganize()
  })
}

/**
 * One nightly pass; the toast notification is the only failure surface, so a
 * background run never interrupts the user with a dialog.
 */
async function runOrganize(): Promise<void> {
  if (!repository || !aiConfigStore) return
  try {
    const config = await aiConfigStore.get()
    const outcome = await runOrganizePass(repository, config)
    if (outcome.status === 'idle') return
    const notification = new Notification(
      outcome.status === 'written'
        ? {
            title: tm('organizeDoneTitle'),
            body: tm('organizeDoneBody').replace('{title}', outcome.title),
          }
        : {
            title: tm('organizeFailedTitle'),
            body: outcome.message,
          },
    )
    notification.on('click', () => showWindow())
    notification.show()
  } catch {
    // The scheduled run stays silent on failure; the settings button is where
    // errors are shown to the user.
  }
}

function createTray(): void {
  if (tray) return
  tray = new Tray(createTrayIcon())
  tray.setToolTip(tm('windowTitle'))
  rebuildTrayMenu()
  tray.on('click', () => showWindow())
}

function rebuildTrayMenu(): void {
  if (!tray) return
  tray.setContextMenu(Menu.buildFromTemplate([
    { label: tm('trayShow'), click: () => showWindow() },
    { label: tm('trayCapture'), click: () => requestQuickCapture() },
    { label: tm('traySettings'), click: () => { showWindow(); mainWindow?.webContents.send(IPC_CHANNELS.appNavigate, 'settings') } },
    { type: 'separator' },
    { label: tm('trayQuit'), click: () => { quitting = true; app.quit() } },
  ]))
}

/**
 * Absolute path of a bundled icon asset, or undefined when it is missing.
 *
 * Icons ship outside the asar archive (`build.asarUnpack`), because
 * `nativeImage` and `BrowserWindow.icon` cannot read an `.ico` from inside it.
 * The packed app path therefore has to be rewritten to the unpacked directory;
 * a source checkout already has the plain path and resolves first.
 */
function iconAsset(name: 'icon.png' | 'icon.ico' | 'tray-16.png' | 'tray-32.png'): string | undefined {
  const appRoot = app.getAppPath()
  const unpacked = appRoot.replace(/app\.asar$/, 'app.asar.unpacked')
  for (const candidate of [join(unpacked, 'build', name), join(appRoot, 'build', name)]) {
    try {
      if (existsSync(candidate)) return candidate
    } catch {
      // Try the next location: the icon is cosmetic.
    }
  }
  return undefined
}

/**
 * The tray icon.
 *
 * Three sources, best first:
 *
 * 1. `tray-16.png` — the vector silhouette, drawn for exactly this size. The
 *    full artwork has four cards and an orbit that survive down to 32px but
 *    read as a smear at 16.
 * 2. A frame parsed out of `icon.ico`. `nativeImage.createFromPath` cannot
 *    decode an `.ico` that was packed into `app.asar`, which is why the tray
 *    fell back to the drawn square before the icons shipped unpacked.
 * 3. A generated square, for a checkout with no built icons.
 */
function createTrayIcon(): Electron.NativeImage {
  const trayPath = iconAsset('tray-16.png')
  if (trayPath) {
    const image = nativeImage.createFromPath(trayPath)
    if (!image.isEmpty()) return image
  }
  const icoPath = iconAsset('icon.ico')
  if (icoPath) {
    try {
      const frame = trayFrame(icoPath)
      if (frame) {
        const image = nativeImage.createFromBuffer(frame)
        if (!image.isEmpty()) return image
      }
    } catch {
      // Fall through to the drawn placeholder.
    }
  }
  return fallbackTrayIcon()
}

/**
 * Picks the frame best suited to a 16–32px tray out of a PNG-compressed .ico.
 *
 * Preferred over `createFromPath` because the 256px frame it returns has to be
 * downscaled by the shell, and the intermediate 48px frame is mostly ring.
 * @returns the PNG payload, or null when the file holds no usable frame.
 */
function trayFrame(icoPath: string): Buffer | null {
  const ico = readFileSync(icoPath)
  if (ico.length < 6 || ico.readUInt16LE(2) !== 1) return null
  const count = ico.readUInt16LE(4)
  const frames: Buffer[] = []
  for (let index = 0; index < count; index += 1) {
    const at = 6 + index * 16
    if (at + 16 > ico.length) break
    const size = ico.readUInt32LE(at + 8)
    const offset = ico.readUInt32LE(at + 12)
    if (offset + size > ico.length || size < 8) continue
    const payload = ico.subarray(offset, offset + size)
    // PNG signature: a BMP-stored frame would start with a BITMAPINFOHEADER.
    if (payload[0] === 0x89 && payload[1] === 0x50 && payload[2] === 0x4e && payload[3] === 0x47) {
      frames.push(payload)
    }
  }
  return frames.find((frame) => frame.readUInt32BE(16) === 32)
    ?? frames.find((frame) => frame.readUInt32BE(16) >= 24)
    ?? frames[0]
    ?? null
}

/** Drawn placeholder for a checkout without a built icon. */
function fallbackTrayIcon(): Electron.NativeImage {
  const size = 16
  const buffer = Buffer.alloc(size * size * 4)
  for (let y = 0; y < size; y += 1) {
    for (let x = 0; x < size; x += 1) {
      const index = (y * size + x) * 4
      const inside = x >= 2 && x < size - 2 && y >= 2 && y < size - 2
      buffer[index] = 111
      buffer[index + 1] = 92
      buffer[index + 2] = 232
      buffer[index + 3] = inside ? 255 : 0
    }
  }
  return nativeImage.createFromBuffer(buffer, { width: size, height: size })
}

function registerApplicationServices(): void {
  if (servicesRegistered) {
    return
  }
  servicesRegistered = true

  const userDataPath = app.getPath('userData')
  const documentRepository = new AtomicDocumentRepository(userDataPath)
  repository = documentRepository
  const attachments = new AttachmentStore(join(userDataPath, 'attachments'))
  settingsStore = new SettingsStore(userDataPath)
  activityStore = new ActivityStore(userDataPath)
  aiConfigStore = new AiConfigStore(userDataPath, {
    // safeStorage uses DPAPI on Windows and the Keychain on macOS. When the OS
    // backend refuses (a Linux desktop without a keyring), a plain key is kept
    // instead of making the assistant unusable.
    available: safeStorage.isEncryptionAvailable(),
    encrypt: (plain) => safeStorage.encryptString(plain).toString('base64'),
    decrypt: (stored) => safeStorage.decryptString(Buffer.from(stored, 'base64')),
  })
  backupService = new BackupService({
    repository: documentRepository,
    attachments,
    backupsDir: join(userDataPath, 'backups'),
  })
  const aiConversations = new JsonDocumentStore<unknown>(userDataPath, 'shizhi-ai-conversations.json', () => [])
  const journalTemplates = new JsonDocumentStore<unknown>(userDataPath, 'shizhi-journal-templates.json', () => [])
  const savedSearches = new JsonDocumentStore<SavedSearchView[]>(userDataPath, 'shizhi-saved-searches.json', () => [])
  const embeddingIndex = new EmbeddingIndexService(
    join(userDataPath, 'shizhi-embeddings'),
    documentRepository,
  )
  const vault = new VaultService({ repository: documentRepository, attachments })
  syncService = new SyncService({
    userDataDir: userDataPath,
    repository: documentRepository,
    attachments,
    getSettings: () => settingsStore!.get(),
  })
  // Saving does not embed inline: a short debounce coalesces an autosave burst
  // and keeps the network call off the save path.
  let embeddingTimer: ReturnType<typeof setTimeout> | null = null
  const scheduleEmbeddingRefresh = (delay = 5_000): void => {
    if (embeddingTimer) clearTimeout(embeddingTimer)
    embeddingTimer = setTimeout(() => {
      embeddingTimer = null
      void aiConfigStore?.get()
        .then((config) => embeddingIndex.ensureIndex(config))
        .catch(() => undefined)
    }, delay)
    embeddingTimer.unref?.()
  }
  embeddingRefresh = scheduleEmbeddingRefresh
  // Give the window time to paint before a background embedding pass starts.
  scheduleEmbeddingRefresh(15_000)
  protocol.handle('shizhi-attachment', async (request) => {
    const resolved = attachments.resolveUrl(request.url)
    if (!resolved) return new Response('Not found', { status: 404 })
    try {
      const data = await readFile(resolved.path)
      return new Response(data, {
        headers: {
          'Content-Type': resolved.mimeType,
          'Cache-Control': 'private, max-age=31536000, immutable',
        },
      })
    } catch {
      return new Response('Not found', { status: 404 })
    }
  })
  registerIpcHandlers(ipcMain, documentRepository, {
    attachments,
    settings: settingsStore,
    activity: activityStore,
    ai: aiConfigStore,
    backup: backupService,
    aiConversations,
    journalTemplates,
    savedSearches,
    embeddings: embeddingIndex,
    vault,
    sync: syncService,
    onKnowledgeChanged: () => scheduleEmbeddingRefresh(),
    getCaptureState: () => captureState,
    setHasUnsavedChanges(value) {
      hasUnsavedChanges = value
      if (!value) {
        // A save failure leaves the guard on; reset the close request so the
        // user can still close the window intentionally afterwards.
        closeRequested = false
      }
      if (!value && closeRequested) {
        queueMicrotask(() => mainWindow?.close())
      }
    },
    setTaskbarVisible(visible) {
      mainWindow?.setSkipTaskbar(!visible)
    },
    onSettingsChanged(patch) {
      if (patch.locale) {
        setMainLocale(patch.locale)
        rebuildTrayMenu()
      }
      currentCloseToTray = patch.closeToTray ?? currentCloseToTray
      currentMinimizeToTray = patch.minimizeToTray ?? currentMinimizeToTray
      if (patch.closeToTray !== undefined || patch.minimizeToTray !== undefined) {
        syncTrayPresence()
      }
      if (patch.autoBackup !== undefined || patch.backupIntervalDays !== undefined) {
        void settingsStore?.get().then((current) => {
          scheduleAutomaticBackup(current.autoBackup, current.backupIntervalDays)
        }).catch(() => undefined)
      }
      if (
        patch.captureShortcut !== undefined
        || patch.reminderEnabled !== undefined
        || patch.reminderTime !== undefined
        || patch.aiAutoOrganize !== undefined
        || patch.aiAutoOrganizeTime !== undefined
        || patch.syncEnabled !== undefined
        || patch.syncFolder !== undefined
        || patch.syncIntervalMinutes !== undefined
      ) {
        void settingsStore?.get().then((current) => {
          applyGlobalCapture(current.captureShortcut)
          applyReminder(current)
          applyOrganize(current)
          scheduleFolderSync(current.syncEnabled && Boolean(current.syncFolder), current.syncIntervalMinutes)
        }).catch(() => undefined)
      }
    },
  })
}

/**
 * 安装器在选项页执行过时留下此标记（build/installer.nsh 写入），内容为
 * `on`（勾选开机自启）或 `off`（取消勾选）。
 */
const INSTALL_AUTOLAUNCH_MARKER = 'shizhi-autostart-requested'

/**
 * 安装器的自启选择默认会被本应用的 autoLaunch 设置覆盖：勾选时安装器写了
 * Run 键但设置仍是 false，取消勾选时设置可能仍是 true 而 Run 键已被删。
 * 启动时读到标记就按内容采纳（on → true，off → false），使安装器选择生效。
 * 标记只由页面执行过的安装写入；静默安装不会产生标记。
 */
async function adoptInstallerAutoLaunch(): Promise<void> {
  const markerPath = join(app.getPath('userData'), INSTALL_AUTOLAUNCH_MARKER)
  let content: string
  try {
    content = await readFile(markerPath, 'utf8')
  } catch {
    return
  }
  await rm(markerPath, { force: true })
  await settingsStore?.update({ autoLaunch: content.trim() !== 'off' })
}

/**
 * Applies settings that only the main process can enact. Called once during
 * startup; later renderer changes are applied incrementally by the settings
 * IPC handlers instead of re-running this whole pass.
 */
async function applyStartupSettings(): Promise<void> {
  await adoptInstallerAutoLaunch()
  const settings = await settingsStore?.get()
  if (!settings) return
  setMainLocale(settings.locale)
  currentCloseToTray = settings.closeToTray
  currentMinimizeToTray = settings.minimizeToTray
  if (app.isPackaged) {
    app.setLoginItemSettings({
      openAtLogin: settings.autoLaunch,
      // Must match the Run value the installer/uninstaller uses (build/installer.nsh);
      // Electron would otherwise fall back to the AppUserModelId.
      name: AUTO_LAUNCH_RUN_KEY_NAME,
      args: settings.autoLaunch && settings.silentStart ? ['--silent'] : [],
    })
    if (process.platform === 'win32') {
      // Migration: builds before the shared name wrote `com.knowgather.shizhi`
      // (Electron's AUMID default) or `electron.app.*`. Leaving them behind
      // means an upgraded install has a second, unmanageable autostart entry,
      // so every startup re-clears them; with openAtLogin false this is an
      // idempotent delete and does nothing once they are gone.
      for (const name of LEGACY_AUTO_LAUNCH_RUN_KEY_NAMES) {
        app.setLoginItemSettings({ openAtLogin: false, name })
      }
    }
  }
  if (settings.closeToTray || settings.minimizeToTray) createTray()
  applyGlobalCapture(settings.captureShortcut)
  applyReminder(settings)
  applyOrganize(settings)
  scheduleFolderSync(settings.syncEnabled && Boolean(settings.syncFolder), settings.syncIntervalMinutes)
  if (settings.autoCheckUpdates && settings.updateFeedUrl) {
    // Fire and forget: a failed check must never block startup.
    void import('./updateService.js').then(({ checkForUpdates }) =>
      checkForUpdates({ feedUrl: settings.updateFeedUrl, currentVersion: app.getVersion() }),
    ).catch(() => undefined)
  }
  scheduleAutomaticBackup(settings.autoBackup, settings.backupIntervalDays)
  // Tombstoned records expire; doing it at startup keeps the sweep off the
  // interactive path and bounds how long "recently deleted" grows.
  void repository?.purgeExpired().catch(() => undefined)
}

/**
 * Takes a rolling snapshot when one is due, then keeps checking hourly.
 *
 * The interval is in days, but a long-running window would never notice the
 * boundary if the check only ran at launch; an hour granularity is far below
 * the smallest interval, so the snapshot lands within an hour of being due.
 */
function scheduleAutomaticBackup(enabled: boolean, intervalDays: number): void {
  if (backupTimer) {
    clearInterval(backupTimer)
    backupTimer = null
  }
  if (!enabled || !backupService) return
  const maybeSnapshot = (): void => {
    void (async () => {
      const service = backupService
      if (!service) return
      if (!(await service.isDue(intervalDays))) return
      await service.createSnapshot()
    })().catch(() => undefined)
  }
  // First check shortly after launch, so a cold start does not block the window.
  setTimeout(maybeSnapshot, 8_000).unref?.()
  backupTimer = setInterval(maybeSnapshot, 60 * 60_000)
  backupTimer.unref?.()
}

if (!app.requestSingleInstanceLock()) {
  void waitForLockAfterReset()
} else {
  startApp()
}

function startApp(): void {
  app.on('second-instance', () => {
    showWindow()
  })

  app.whenReady().then(async () => {
    // Finish a user-requested reset only after the previous process has exited.
    try {
      await clearPendingUserDataReset(app.getPath('userData'))
    } catch (error) {
      // A locked file (antivirus, indexer) must not leave the app windowless:
      // keep starting with the old data; the marker makes the next launch retry.
      // Best effort: if the marker itself was already deleted mid-removal, this
      // launch simply will not retry.
      console.error('Failed to clear user data after reset request', error)
    }
    // Windows toast notifications need an AppUserModelId matching the installer.
    if (process.platform === 'win32') app.setAppUserModelId('com.knowgather.shizhi')
    installContentSecurityPolicy()
    await createWindow()
    await applyStartupSettings()
    app.on('activate', () => {
      if (BrowserWindow.getAllWindows().length === 0) {
        void createWindow()
      } else {
        showWindow()
      }
    })
  })
}

/**
 * 重启竞态：relaunch 出的新进程可能在旧进程释放单实例锁之前启动。
 * 存在重置标记时短暂重试获取锁（约 6 秒），避免应用"退出却不重启"。
 * 依赖 Electron 45 上 requestSingleInstanceLock 重复调用会重新尝试获取锁。
 */
async function waitForLockAfterReset(): Promise<void> {
  await app.whenReady()
  if (!(await hasPendingUserDataReset(app.getPath('userData')))) {
    app.quit()
    return
  }
  for (let attempt = 0; attempt < 24; attempt += 1) {
    await new Promise((resolve) => setTimeout(resolve, 250))
    if (app.requestSingleInstanceLock()) {
      startApp()
      return
    }
  }
  app.quit()
}

app.on('before-quit', () => {
  quitting = true
})

app.on('will-quit', () => {
  globalShortcut.unregisterAll()
  reminderScheduler?.dispose()
  organizeScheduler?.dispose()
  if (syncTimer) clearInterval(syncTimer)
})

/**
 * Restricts what the renderer may load and connect to.
 *
 * The app is one local page: inline styles are how Vue and Tiptap render, and
 * attachments arrive over the custom protocol. Everything else — remote
 * scripts, iframes, XHR to arbitrary hosts — is refused. The dev server needs
 * two relaxations (Vite's inline scripts and its websocket) that production
 * does not, so the two policies are kept apart rather than shared.
 */
function installContentSecurityPolicy(): void {
  const devServer = process.env.VITE_DEV_SERVER_URL
  const policy = devServer
    ? [
        "default-src 'self'",
        `script-src 'self' 'unsafe-inline' ${devServer}`,
        `style-src 'self' 'unsafe-inline' ${devServer}`,
        `img-src 'self' data: blob: shizhi-attachment: ${devServer}`,
        "font-src 'self' data:",
        `connect-src 'self' ws://localhost:* ws://127.0.0.1:* ${devServer}`,
        "object-src 'none'",
        "frame-src 'none'",
        "base-uri 'none'",
      ]
    : [
        "default-src 'self'",
        "script-src 'self' 'unsafe-inline'",
        "style-src 'self' 'unsafe-inline'",
        "img-src 'self' data: blob: shizhi-attachment:",
        "font-src 'self' data:",
        // The assistant talks to the user's own gateway from the main process;
        // the page itself never needs to reach the network.
        "connect-src 'self'",
        "object-src 'none'",
        "frame-src 'none'",
        "base-uri 'none'",
      ]
  session.defaultSession.webRequest.onHeadersReceived((details, callback) => {
    callback({
      responseHeaders: {
        ...details.responseHeaders,
        'Content-Security-Policy': [policy.join('; ')],
      },
    })
  })
}

app.on('window-all-closed', () => {
  // With a tray the app stays resident; otherwise behave like a normal desktop app.
  if (tray && !quitting) return
  if (process.platform !== 'darwin') app.quit()
})

// Keep the export surface tiny but explicit for tests that import the module.
export { localDayKey }
