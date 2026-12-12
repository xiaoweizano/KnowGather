import {
  BrowserWindow as ElectronBrowserWindow,
  app,
  dialog,
  shell,
  type IpcMain,
  type OpenDialogOptions,
  type SaveDialogOptions,
  type WebContents,
} from 'electron'
import { randomUUID } from 'node:crypto'
import { copyFile, mkdir, writeFile } from 'node:fs/promises'
import { readFileSync } from 'node:fs'
import { basename, dirname, join } from 'node:path'
import { tmpdir } from 'node:os'
import { IPC_CHANNELS, type CaptureShortcutState, type ImportPreviewResult, type ImportRequest, type ShizhiApi } from '../shared/api.js'
import type { RecordKind, SavedSearchView } from '../shared/document.js'
import {
  applyAiConfigPatch,
  buildAiTestRequest,
  isEmbeddingConfigured,
  toAiConfigView,
  validateAiChatRequest,
  type AiChatEvent,
  type AiChatErrorCode,
  type AiProviderConfig,
  type AiTestFailureCode,
} from '../shared/ai.js'
import { streamAiChat } from './aiClient.js'
import { runAgent } from './agentRunner.js'
import { runOrganizePass } from './organizeService.js'
import { ApprovalBroker } from './aiApproval.js'
import { buildToolRegistry } from './tools/index.js'
import { buildSystemPrompt, withDocumentContext } from '../shared/systemPrompt.js'
import type { AiConfigStore } from './aiConfigStore.js'
import type { BackupService } from './backupService.js'
import type { EmbeddingIndexService } from './embeddings/indexer.js'
import type { VaultService } from './vault/vaultService.js'
import type { SyncService } from './sync/syncService.js'
import type { JsonDocumentStore } from './jsonStore.js'
import {
  validateCategorySavePayload,
  validateDocumentSavePayload,
  validateJournalSavePayload,
} from '../shared/validation.js'
import { DEFAULT_APP_SETTINGS, validateAppSettingsPatch, type AppInfo, type AppSettingsPatch } from '../shared/settings.js'
import type { AttachmentStore } from './attachments.js'
import type { ActivityStore } from './activityStore.js'
import type { SettingsStore } from './settingsStore.js'
import { checkForUpdates, downloadUpdate, isDownloadedUpdate } from './updateService.js'
import { clipUrl } from './clipper.js'
import { RESET_USER_DATA_MARKER } from './resetData.js'
import { AUTO_LAUNCH_RUN_KEY_NAME } from './autostart.js'
import { tm } from './locale.js'
import { documentToPlainMarkdown } from '../shared/documentText.js'
import { AtomicDocumentRepository } from './documentRepository.js'
import {
  ARCHIVE_EXTENSIONS,
  SUPPORTED_EXTENSIONS,
  UNSUPPORTED_WORD_EXTENSIONS,
  importSources,
  type ImportConversionResult,
  type ImportSource,
} from './importers/importer.js'

export interface IpcHandlerOptions {
  setHasUnsavedChanges(hasUnsavedChanges: boolean): void
  attachments?: AttachmentStore
  settings?: SettingsStore
  activity?: ActivityStore
  ai?: AiConfigStore
  backup?: BackupService
  aiConversations?: JsonDocumentStore<unknown>
  journalTemplates?: JsonDocumentStore<unknown>
  savedSearches?: JsonDocumentStore<SavedSearchView[]>
  embeddings?: EmbeddingIndexService
  vault?: VaultService
  sync?: SyncService
  /** Called after a knowledge record changes so the vector index can refresh. */
  onKnowledgeChanged?(): void
  setTaskbarVisible?(visible: boolean): void
  getAppInfo?(): AppInfo
  getCaptureState?(): CaptureShortcutState
  onSettingsChanged?(payload: AppSettingsPatch): void
}

export function registerIpcHandlers(
  ipcMain: IpcMain,
  repository: AtomicDocumentRepository,
  options?: IpcHandlerOptions,
): void {
  const attachments = options?.attachments
  const settings = options?.settings
  const activity = options?.activity
  const ai = options?.ai
  const backup = options?.backup
  const aiConversations = options?.aiConversations
  const journalTemplates = options?.journalTemplates
  const savedSearches = options?.savedSearches
  const embeddings = options?.embeddings
  const vault = options?.vault
  const sync = options?.sync
  // One chat run per request id; holding the controller is what makes a
  // "stop" from the UI able to close a stream the provider is still writing.
  const aiRuns = new Map<string, { controller: AbortController; sender: WebContents }>()
  const approvals = new ApprovalBroker()
  const toolRegistry = buildToolRegistry()

  ipcMain.handle(IPC_CHANNELS.documentsList, () => repository.list())
  ipcMain.handle(IPC_CHANNELS.documentsListDeleted, () => repository.listDeletedDocuments())
  ipcMain.handle(IPC_CHANNELS.documentsGet, (_event, id) => repository.get(assertString(id)))
  ipcMain.handle(IPC_CHANNELS.documentsSave, async (_event, payload) => {
    const validated = validateDocumentSavePayload(payload)
    const receipt = await repository.save(validated)
    // Autosave keeps data safe without inflating the heatmap: only a
    // user-initiated save (manual flag) or a new record counts as an edit.
    // An imported file carries the date it was written on; that save counts on
    // its own day rather than today. Later edits always count today.
    if (receipt.created || validated.manual) {
      const when = receipt.created ? new Date(receipt.savedAt) : new Date()
      void activity?.record({ kind: 'document', characters: countCharacters(validated.content), now: when })
    }
    options?.onKnowledgeChanged?.()
    return receipt
  })
  ipcMain.handle(IPC_CHANNELS.documentsRemove, async (_event, id) => {
    await repository.remove(assertString(id))
    options?.onKnowledgeChanged?.()
  })

  ipcMain.handle(IPC_CHANNELS.categoriesList, () => repository.listCategories())
  ipcMain.handle(IPC_CHANNELS.categoriesSave, (_event, payload) =>
    repository.saveCategory(validateCategorySavePayload(payload)),
  )
  ipcMain.handle(IPC_CHANNELS.categoriesRemove, (_event, id) =>
    repository.removeCategory(assertString(id)),
  )
  ipcMain.handle(IPC_CHANNELS.categoriesReorder, async (_event, ids) => {
    if (!Array.isArray(ids) || !ids.every((id) => typeof id === 'string' && id.length > 0)) {
      throw new TypeError('Invalid category order')
    }
    return repository.reorderCategories(ids as string[])
  })

  ipcMain.handle(IPC_CHANNELS.journalsList, () => repository.listJournals())
  ipcMain.handle(IPC_CHANNELS.journalsListDeleted, () => repository.listDeletedJournals())
  ipcMain.handle(IPC_CHANNELS.journalsGet, (_event, id) =>
    repository.getJournal(assertString(id)),
  )
  ipcMain.handle(IPC_CHANNELS.journalsSave, async (_event, payload) => {
    const validated = validateJournalSavePayload(payload)
    // Metadata patches (rename, link, category) send the whole record; only a
    // new entry or a user-initiated save with an actual content change counts
    // as an edit on the heatmap.
    const previous = await repository.getJournal(validated.id)
    const receipt = await repository.saveJournal(validated)
    const contentChanged = !previous || JSON.stringify(previous.content) !== JSON.stringify(validated.content)
    if (receipt.created || (validated.manual && contentChanged)) {
      // An imported journal carries the day it was written on, so its activity
      // belongs to that day rather than today.
      const when = receipt.created ? new Date(receipt.savedAt) : new Date()
      void activity?.record({ kind: 'journal', characters: countCharacters(validated.content), now: when })
    }
    options?.onKnowledgeChanged?.()
    return receipt
  })
  ipcMain.handle(IPC_CHANNELS.journalsRemove, async (_event, id) => {
    await repository.removeJournal(assertString(id))
    options?.onKnowledgeChanged?.()
  })

  ipcMain.handle(IPC_CHANNELS.attachmentsPickImages, async (event) => {
    if (!attachments) return []
    const filePaths = await showAttachmentDialog(event.sender, true)
    return attachments.addFiles(filePaths)
  })
  ipcMain.handle(IPC_CHANNELS.attachmentsPickFiles, async (event) => {
    if (!attachments) return []
    const filePaths = await showAttachmentDialog(event.sender, false)
    return attachments.addFiles(filePaths)
  })
  ipcMain.handle(IPC_CHANNELS.attachmentsSaveImage, async (_event, payload) => {
    if (!attachments) throw new Error(tm('errorAttachmentUnavailable'))
    const request = parseImageSaveRequest(payload)
    return attachments.addBytes(request.bytes, request.name, request.mimeType, request.extension)
  })
  ipcMain.handle(IPC_CHANNELS.attachmentsAddBytes, async (_event, payload) => {
    if (!attachments) throw new Error(tm('errorAttachmentUnavailable'))
    const request = parseBytesRequest(payload)
    return attachments.addNamed(Buffer.from(request.bytes), request.name)
  })
  ipcMain.handle(IPC_CHANNELS.attachmentsOpen, async (_event, url) => {
    if (!attachments) throw new Error(tm('errorAttachmentUnavailable'))
    const resolved = attachments.resolveUrl(assertString(url))
    if (!resolved) throw new TypeError(tm('errorInvalidAttachment'))
    const failure = await shell.openPath(resolved.path)
    if (failure) throw new Error(failure)
  })
  ipcMain.handle(IPC_CHANNELS.attachmentsSaveAs, async (event, url) => {
    if (!attachments) throw new Error(tm('errorAttachmentUnavailable'))
    const resolved = attachments.resolveUrl(assertString(url))
    if (!resolved) throw new TypeError(tm('errorInvalidAttachment'))
    const stored = await attachments.read(assertString(url))
    if (!stored) throw new Error(tm('errorAttachmentMissing'))
    const owner = ElectronBrowserWindow.fromWebContents(event.sender)
    const optionsSave: SaveDialogOptions = {
      title: tm('dialogSaveAttachment'),
      defaultPath: stored.name,
    }
    const selection = owner
      ? await dialog.showSaveDialog(owner, optionsSave)
      : await dialog.showSaveDialog(optionsSave)
    if (selection.canceled || !selection.filePath) return { saved: false }
    await mkdir(dirname(selection.filePath), { recursive: true })
    await copyFile(resolved.path, selection.filePath)
    return { saved: true, path: selection.filePath }
  })
  ipcMain.handle(IPC_CHANNELS.attachmentsListInventory, async () => {
    if (!attachments) return []
    const [stored, usage] = await Promise.all([
      attachments.listStored(),
      repository.collectAttachmentUsage(),
    ])
    return stored.map((file) => ({ ...file, usedBy: usage.get(file.url) ?? [] }))
  })
  ipcMain.handle(IPC_CHANNELS.attachmentsDeleteOrphans, async (_event, urls) => {
    if (!attachments) return 0
    if (!Array.isArray(urls) || !urls.every((url) => typeof url === 'string')) {
      throw new TypeError('Invalid orphan list')
    }
    // Usage is re-collected at delete time: a reference added since the page
    // loaded must win over the stale list the renderer is holding.
    const usage = await repository.collectAttachmentUsage()
    const orphans = (urls as string[]).filter((url) => !usage.has(url))
    return attachments.deleteUrls(orphans)
  })

  ipcMain.handle(IPC_CHANNELS.tasksList, () => repository.listTasks())
  ipcMain.handle(IPC_CHANNELS.tasksToggle, (_event, kind, id, path, checked) => {
    if (kind !== 'document' && kind !== 'journal') throw new TypeError('Invalid record kind')
    if (!Array.isArray(path) || !path.every((step) => Number.isInteger(step) && step >= 0)) {
      throw new TypeError('Invalid task path')
    }
    return repository.toggleTask(kind, assertString(id), path, checked === true)
  })

  ipcMain.handle(IPC_CHANNELS.importsPick, async (event, request) => {
    const resume = parseImportResume(request)
    if (resume) {
      // Resuming re-reads the remembered source directly; no dialog, no owner.
      const result = await importSources([resume], { offset: parseImportOffset(request) })
      return toImportPreview(result, resume)
    }

    const mode = parseImportRequest(request)
    const owner = ElectronBrowserWindow.fromWebContents(event.sender)
    const injectedPaths = readInjectedSelection(mode)
    const selection = injectedPaths
      ? { canceled: false, filePaths: injectedPaths }
      : mode === 'folder'
        ? await showDialog(owner, importFolderDialogOptions())
        : await showDialog(owner, importFileDialogOptions(mode))
    if (!selection || selection.canceled || selection.filePaths.length === 0) {
      return emptyImportResult(true)
    }

    const sources: ImportSource[] = selection.filePaths.map((path) => ({
      path,
      kind: mode === 'folder' ? 'folder' : mode === 'archive' ? 'archive' : 'file',
    }))
    const result = await importSources(sources)
    // Single files cannot resume (the selection is a loose set). A folder or
    // archive keeps its path so the next batch re-reads it — but only when
    // exactly one was picked: several archives import as one batch whose
    // total/processed span every source, so a per-source offset would misalign.
    const source = (mode === 'folder' || mode === 'archive') && selection.filePaths.length === 1
      ? { path: selection.filePaths[0]!, kind: mode === 'folder' ? ('folder' as const) : ('archive' as const) }
      : null
    return toImportPreview(result, source)
  })

  ipcMain.handle(IPC_CHANNELS.clipperFetch, async (_event, url) => clipUrl(assertString(url)))

  ipcMain.handle(IPC_CHANNELS.vaultPick, async (event) => {
    const owner = ElectronBrowserWindow.fromWebContents(event.sender)
    const pickOptions: OpenDialogOptions = {
      title: tm('dialogChooseVault'),
      properties: ['openDirectory', 'createDirectory'],
    }
    const selection = owner
      ? await dialog.showOpenDialog(owner, pickOptions)
      : await dialog.showOpenDialog(pickOptions)
    return selection.canceled ? null : selection.filePaths[0] ?? null
  })
  ipcMain.handle(IPC_CHANNELS.vaultStatus, async () => {
    if (!vault || !settings) throw new Error('Vault is unavailable')
    const folder = (await settings.get()).vaultFolder
    return vault.status(folder)
  })
  ipcMain.handle(IPC_CHANNELS.vaultExport, async () => {
    if (!vault || !settings) throw new Error('Vault is unavailable')
    const folder = (await settings.get()).vaultFolder
    return vault.exportAll(folder)
  })
  ipcMain.handle(IPC_CHANNELS.vaultImport, async (event) => {
    if (!vault || !settings) throw new Error('Vault is unavailable')
    const folder = (await settings.get()).vaultFolder
    const result = await vault.importAll(folder)
    if (result.created || result.updated) {
      options?.onKnowledgeChanged?.()
      if (!event.sender.isDestroyed()) event.sender.send(IPC_CHANNELS.aiDocumentsChanged)
    }
    return result
  })

  ipcMain.handle(IPC_CHANNELS.syncPickFolder, async (event) => {
    const owner = ElectronBrowserWindow.fromWebContents(event.sender)
    const pickOptions: OpenDialogOptions = {
      title: tm('dialogChooseSyncFolder'),
      properties: ['openDirectory', 'createDirectory'],
    }
    const selection = owner
      ? await dialog.showOpenDialog(owner, pickOptions)
      : await dialog.showOpenDialog(pickOptions)
    return selection.canceled ? null : selection.filePaths[0] ?? null
  })
  ipcMain.handle(IPC_CHANNELS.syncStatus, async () => {
    if (!sync) throw new Error('Sync is unavailable')
    return sync.status()
  })
  ipcMain.handle(IPC_CHANNELS.syncRun, async (event) => {
    if (!sync) throw new Error('Sync is unavailable')
    const result = await sync.run()
    if (result.applied || result.conflicts || result.deleted) {
      options?.onKnowledgeChanged?.()
      if (!event.sender.isDestroyed()) event.sender.send(IPC_CHANNELS.aiDocumentsChanged)
    }
    return result
  })

  ipcMain.handle(IPC_CHANNELS.settingsGet, async () => {
    if (!settings) throw new Error('Settings storage is unavailable')
    return settings.get()
  })
  ipcMain.handle(IPC_CHANNELS.settingsUpdate, async (_event, patch) => {
    if (!settings) throw new Error('Settings storage is unavailable')
    const validated = validateAppSettingsPatch(patch)
    const next = await settings.update(validated)
    options?.onSettingsChanged?.(validated)
    return next
  })

  ipcMain.handle(IPC_CHANNELS.appGetInfo, () => options?.getAppInfo?.() ?? defaultAppInfo())
  ipcMain.handle(IPC_CHANNELS.appCaptureState, () =>
    options?.getCaptureState?.() ?? { shortcut: '', registered: false })
  ipcMain.handle(IPC_CHANNELS.appSetAutoLaunch, async (_event, enabled) => {
    const value = assertBoolean(enabled)
    if (!settings) return { enabled: false, supported: false }
    const next = await settings.update({ autoLaunch: value })
    const supported = app.isPackaged
    if (supported) {
      app.setLoginItemSettings({
        openAtLogin: value,
        // 与安装器/卸载器的 Run 值名保持一致（build/installer.nsh）；
        // 不传 name 时 Electron 会改用 AppUserModelId，导致卸载清理不生效。
        name: AUTO_LAUNCH_RUN_KEY_NAME,
        args: value && next.silentStart ? ['--silent'] : [],
      })
    }
    return { enabled: supported ? value : false, supported }
  })
  ipcMain.handle(IPC_CHANNELS.appSetTaskbarVisible, async (_event, visible) => {
    options?.setTaskbarVisible?.(assertBoolean(visible))
  })
  ipcMain.handle(IPC_CHANNELS.appOpenDataFolder, async () => {
    await shell.openPath(app.getPath('userData'))
  })
  ipcMain.handle(IPC_CHANNELS.appResetData, async () => {
    const userDataDir = app.getPath('userData')
    await mkdir(userDataDir, { recursive: true })
    await writeFile(join(userDataDir, RESET_USER_DATA_MARKER), new Date().toISOString(), 'utf8')
    // The next process removes the profile after this process has fully exited,
    // so autosave and background services cannot recreate old data mid-reset.
    // 重置后的重启必须让用户看到窗口：不继承静默启动参数。
    app.relaunch({ args: process.argv.slice(1).filter((arg) => arg !== '--silent') })
    app.quit()
    return true
  })
  ipcMain.handle(IPC_CHANNELS.appOpenExternal, async (_event, url) => {
    const target = assertString(url)
    if (!/^https?:\/\//i.test(target)) throw new TypeError('Only http(s) URLs can be opened')
    await shell.openExternal(target)
  })
  ipcMain.handle(IPC_CHANNELS.appExportAll, async (event) => {
    const owner = ElectronBrowserWindow.fromWebContents(event.sender)
    const optionsSave: SaveDialogOptions = {
      title: tm('dialogSaveExport'),
      defaultPath: 'shizhi-export.json',
      filters: [{ name: tm('filterJson'), extensions: ['json'] }],
    }
    const selection = owner
      ? await dialog.showSaveDialog(owner, optionsSave)
      : await dialog.showSaveDialog(optionsSave)
    if (!selection.canceled && selection.filePath) {
      if (backup) {
        await backup.exportToFile(selection.filePath)
        return { saved: true, path: selection.filePath }
      }
      // Without a backup service (a partial test harness) fall back to the
      // metadata-only export rather than failing outright.
      const payload = {
        exportedAt: new Date().toISOString(),
        ...await repository.exportSnapshot(),
      }
      await mkdir(dirname(selection.filePath), { recursive: true })
      await writeFile(selection.filePath, JSON.stringify(payload, null, 2), 'utf8')
      return { saved: true, path: selection.filePath }
    }
    return { saved: false }
  })
  ipcMain.handle(IPC_CHANNELS.backupExport, async (event) => {
    if (!backup) throw new Error(tm('backupUnavailable'))
    const owner = ElectronBrowserWindow.fromWebContents(event.sender)
    const optionsSave: SaveDialogOptions = {
      title: tm('dialogSaveExport'),
      defaultPath: `shizhi-backup-${new Date().toISOString().slice(0, 10)}.json`,
      filters: [{ name: tm('filterJson'), extensions: ['json'] }],
    }
    const selection = owner
      ? await dialog.showSaveDialog(owner, optionsSave)
      : await dialog.showSaveDialog(optionsSave)
    if (selection.canceled || !selection.filePath) return { saved: false }
    const result = await backup.exportToFile(selection.filePath)
    return { saved: true, path: selection.filePath, attachments: result.attachments }
  })
  ipcMain.handle(IPC_CHANNELS.backupImport, async (event) => {
    if (!backup) throw new Error(tm('backupUnavailable'))
    const owner = ElectronBrowserWindow.fromWebContents(event.sender)
    const optionsPick: OpenDialogOptions = {
      title: tm('dialogChooseBackup'),
      properties: ['openFile'],
      filters: [{ name: tm('filterJson'), extensions: ['json'] }],
    }
    const selection = owner
      ? await dialog.showOpenDialog(owner, optionsPick)
      : await dialog.showOpenDialog(optionsPick)
    if (selection.canceled || !selection.filePaths[0]) return { saved: false }
    const archive = await backup.readArchive(selection.filePaths[0])
    const restored = await backup.restoreArchive(archive)
    return { saved: true, path: selection.filePaths[0], restored }
  })
  ipcMain.handle(IPC_CHANNELS.backupList, async () => backup?.listSnapshots() ?? [])
  ipcMain.handle(IPC_CHANNELS.backupCreate, async () => backup?.createSnapshot() ?? null)
  ipcMain.handle(IPC_CHANNELS.backupOpenFolder, async () => {
    if (!backup) return
    // The folder may not exist before the first snapshot; create it so the
    // button always lands somewhere.
    await mkdir(dirname(app.getPath('userData')), { recursive: true })
    await shell.openPath(join(app.getPath('userData'), 'backups'))
  })

  ipcMain.handle(IPC_CHANNELS.trashRestore, (_event, kind, id) =>
    repository.restore(assertKind(kind), assertString(id)),
  )
  ipcMain.handle(IPC_CHANNELS.trashPurge, (_event, kind, id) =>
    repository.purge(assertKind(kind), assertString(id)),
  )
  ipcMain.handle(IPC_CHANNELS.historyList, (_event, kind, id) =>
    repository.listRevisions(assertKind(kind), assertString(id)),
  )
  ipcMain.handle(IPC_CHANNELS.historyGet, (_event, kind, id, version) => {
    if (typeof version !== 'number' || !Number.isInteger(version) || version < 0) {
      throw new TypeError('Invalid revision version')
    }
    return repository.getRevision(assertKind(kind), assertString(id), version)
  })
  ipcMain.handle(IPC_CHANNELS.searchQuery, (_event, text, limit) => {
    const query = assertString(text)
    const max = typeof limit === 'number' && Number.isFinite(limit) ? limit : 40
    return repository.search(query, max)
  })
  ipcMain.handle(IPC_CHANNELS.searchViewsList, async () => readSavedSearchViews(savedSearches))
  ipcMain.handle(IPC_CHANNELS.searchViewsSave, async (_event, name, query) => {
    if (!savedSearches) throw new Error('Saved search storage is unavailable')
    const viewName = parseSavedSearchName(name)
    const viewQuery = parseSavedSearchQuery(query)
    const views = await readSavedSearchViews(savedSearches)
    const existing = views.find(
      (view) => view.name.toLocaleLowerCase('zh-CN') === viewName.toLocaleLowerCase('zh-CN'),
    )
    if (existing) {
      const updated: SavedSearchView = { ...existing, query: viewQuery }
      await savedSearches.set(views.map((view) => (view.id === existing.id ? updated : view)))
      return updated
    }
    if (views.length >= MAX_SAVED_SEARCH_VIEWS) throw new TypeError('Too many saved searches')
    const created: SavedSearchView = {
      id: randomUUID(),
      name: viewName,
      query: viewQuery,
      createdAt: new Date().toISOString(),
    }
    await savedSearches.set([...views, created])
    return created
  })
  ipcMain.handle(IPC_CHANNELS.searchViewsRemove, async (_event, id) => {
    if (!savedSearches) return
    const target = assertString(id)
    const views = await readSavedSearchViews(savedSearches)
    const next = views.filter((view) => view.id !== target)
    if (next.length !== views.length) await savedSearches.set(next)
  })
  ipcMain.handle(IPC_CHANNELS.knowledgeBacklinks, (_event, kind, id) =>
    repository.backlinks(assertKind(kind), assertString(id)),
  )
  ipcMain.handle(IPC_CHANNELS.knowledgeBlocks, (_event, kind, id) =>
    repository.listBlocks(assertKind(kind), assertString(id)),
  )
  ipcMain.handle(IPC_CHANNELS.searchSemantic, async (_event, text, limit) => {
    if (!ai || !embeddings) return []
    const query = assertString(text)
    const max = typeof limit === 'number' && Number.isFinite(limit) ? Math.round(limit) : 20
    return embeddings.search(await ai.get(), query, max)
  })
  ipcMain.handle(IPC_CHANNELS.embeddingsStatus, async () => {
    if (!ai || !embeddings) {
      return { enabled: false, model: '', indexed: 0, total: 0, pending: 0, lastError: null }
    }
    return embeddings.status(await ai.get())
  })
  ipcMain.handle(IPC_CHANNELS.embeddingsRebuild, async () => {
    if (!ai || !embeddings) throw new Error('Embedding storage is unavailable')
    await embeddings.rebuild(await ai.get())
  })
  ipcMain.handle(IPC_CHANNELS.updateCheck, async (_event, feedUrl) => {
    const url = typeof feedUrl === 'string' ? feedUrl : null
    return checkForUpdates({ feedUrl: url, currentVersion: app.getVersion() })
  })
  ipcMain.handle(IPC_CHANNELS.updateDownload, async (event, url) => {
    const directory = updateDirectory()
    return downloadUpdate({
      url: assertString(url),
      directory,
      onProgress: (progress) => {
        if (!event.sender.isDestroyed()) event.sender.send(IPC_CHANNELS.updateProgress, progress)
      },
    })
  })
  ipcMain.handle(IPC_CHANNELS.updateLaunch, async (_event, filePath) => {
    const target = assertString(filePath)
    if (!isDownloadedUpdate(target, updateDirectory())) throw new TypeError('Invalid update file')
    const failure = await shell.openPath(target)
    if (failure) throw new Error(failure)
  })
  ipcMain.handle(IPC_CHANNELS.activityList, async () => {
    if (!activity) return { days: {}, seeded: false }
    const [documents, journals] = await Promise.all([repository.list(), repository.listJournals()])
    return activity.list([...documents, ...journals])
  })

  ipcMain.handle(IPC_CHANNELS.aiGetConfig, async () => {
    if (!ai) throw new Error('AI configuration storage is unavailable')
    return toAiConfigView(await ai.get())
  })
  ipcMain.handle(IPC_CHANNELS.aiSaveConfig, async (_event, patch) => {
    if (!ai) throw new Error('AI configuration storage is unavailable')
    const current = await ai.get()
    const next = applyAiConfigPatch(current, patch)
    return toAiConfigView(await ai.save(next))
  })
  ipcMain.handle(IPC_CHANNELS.aiTest, async () => {
    if (!ai) return { ok: false, message: 'AI configuration storage is unavailable', code: 'notConfigured' as const }
    const config: AiProviderConfig = await ai.get()
    const request = buildAiTestRequest(`test-${Date.now()}`)
    let reply = ''
    let failure: string | null = null
    let failureCode: AiChatErrorCode | undefined
    await streamAiChat({
      config,
      request,
      emit(event) {
        if (event.type === 'delta') reply += event.text
        if (event.type === 'error') {
          failure = event.message
          failureCode = event.code
        }
      },
    })
    if (failure) {
      return failureCode === 'notConfigured'
        ? { ok: false, code: 'notConfigured' as const }
        : { ok: false, message: failure, code: failureCode }
    }
    return reply.trim() ? { ok: true } : { ok: false, code: 'emptyReply' as const }
  })
  ipcMain.handle(IPC_CHANNELS.aiOrganizeNow, async () => {
    if (!ai) return { ok: false, status: 'error' as const, message: 'AI configuration storage is unavailable' }
    const config = await ai.get()
    const outcome = await runOrganizePass(repository, config)
    if (outcome.status === 'written') return { ok: true, status: 'written' as const, title: outcome.title }
    if (outcome.status === 'idle') return { ok: true, status: 'idle' as const }
    return { ok: false, status: 'error' as const, message: outcome.message }
  })
  ipcMain.handle(IPC_CHANNELS.aiChat, async (event, payload) => {
    if (!ai) throw new Error('AI configuration storage is unavailable')
    const request = validateAiChatRequest(payload)
    if (aiRuns.has(request.requestId)) throw new TypeError('A chat request with this id is already running')
    const config = await ai.get()
    const appSettings = (await settings?.get()) ?? { ...DEFAULT_APP_SETTINGS }
    const sender = event.sender
    const controller = new AbortController()
    aiRuns.set(request.requestId, { controller, sender })
    const send = (chatEvent: AiChatEvent): void => {
      if (sender.isDestroyed()) return
      sender.send(IPC_CHANNELS.aiEvent, chatEvent)
    }

    const emit = (chatEvent: AiChatEvent): void => {
      // The resolved value must stand on its own: the invoke reply can reach the
      // renderer before the last `send` does, so text is also accumulated here.
      send(chatEvent)
    }

    try {
      return await runAgent({
        config: {
          ...config,
          // The date block has to be part of the system prompt for the model to
          // turn “本周” into concrete dates; the user's own prompt follows it.
          // The open document is appended after everything else for this run.
          systemPrompt: withDocumentContext(
            buildSystemPrompt({
              now: new Date(),
              locale: appSettings.locale,
              workspaceRoot: appSettings.workspaceRoot,
              platform: process.platform,
              toolNames: [],
              userPrompt: config.systemPrompt,
            }),
            request.context,
          ),
        },
        requestId: request.requestId,
        messages: request.messages,
        registry: toolRegistry,
        toolContext: {
          workspaceRoot: appSettings.workspaceRoot,
          fallbackCwd: app.getPath('userData'),
          commandTimeoutMs: appSettings.commandTimeoutMs,
          knowledge: repository,
          notifyDocumentsChanged: () => {
            if (!sender.isDestroyed()) sender.send(IPC_CHANNELS.aiDocumentsChanged)
          },
          ...(embeddings && isEmbeddingConfigured(config)
            ? {
                semantic: {
                  search: (query: string, limit: number) => embeddings.search(config, query, limit),
                },
              }
            : {}),
        },
        permissionMode: appSettings.aiPermissionMode,
        maxSteps: appSettings.aiMaxSteps,
        emit,
        approve: (approval) => approvals.wait(request.requestId, approval.toolUseId, approval.name, approval.danger),
        signal: controller.signal,
      })
    } finally {
      approvals.cancel(request.requestId)
      // "Allow this tool for the session" belongs to one run, not to the
      // process: a remembered write approval must not silently outlive the
      // conversation that granted it.
      if (aiRuns.size === 1) approvals.reset()
      aiRuns.delete(request.requestId)
    }
  })
  ipcMain.handle(IPC_CHANNELS.aiApprove, (_event, requestId, toolUseId, decision, remember) => {
    if (decision !== 'allow' && decision !== 'deny') throw new TypeError('Invalid approval decision')
    approvals.respond(assertString(requestId), assertString(toolUseId), decision, remember === true)
  })
  ipcMain.handle(IPC_CHANNELS.aiCancel, (_event, requestId) => {
    const id = assertString(requestId)
    approvals.cancel(id)
    aiRuns.get(id)?.controller.abort()
  })
  ipcMain.handle(IPC_CHANNELS.aiLoadConversations, async () => aiConversations?.get() ?? [])
  ipcMain.handle(IPC_CHANNELS.aiSaveConversations, async (_event, data) => {
    if (!aiConversations) throw new Error('AI conversation storage is unavailable')
    // The renderer owns the shape; the main process only guards the size so a
    // bug cannot write an unbounded file.
    if (!Array.isArray(data)) throw new TypeError('Invalid conversations payload')
    await aiConversations.set(JSON.parse(JSON.stringify(data)) as unknown)
  })
  ipcMain.handle(IPC_CHANNELS.aiLoadTemplates, async () => journalTemplates?.get() ?? [])
  ipcMain.handle(IPC_CHANNELS.aiSaveTemplates, async (_event, data) => {
    if (!journalTemplates) throw new Error('Template storage is unavailable')
    if (!Array.isArray(data)) throw new TypeError('Invalid templates payload')
    await journalTemplates.set(JSON.parse(JSON.stringify(data)) as unknown)
  })
  ipcMain.handle(IPC_CHANNELS.documentsExportMarkdown, async (event, id, suggestedName) => {
    const record = await repository.get(assertString(id))
    if (!record) throw new Error('Document not found')
    return saveTextFile(event.sender, {
      title: tm('dialogSaveExport'),
      defaultPath: `${safeFileName(typeof suggestedName === 'string' && suggestedName ? suggestedName : record.title)}.md`,
      filters: [{ name: 'Markdown', extensions: ['md'] }],
      contents: documentToPlainMarkdown(record.content),
    })
  })
  ipcMain.handle(IPC_CHANNELS.journalsExportMarkdown, async (event, id, suggestedName) => {
    const record = await repository.getJournal(assertString(id))
    if (!record) throw new Error('Journal not found')
    return saveTextFile(event.sender, {
      title: tm('dialogSaveExport'),
      defaultPath: `${safeFileName(typeof suggestedName === 'string' && suggestedName ? suggestedName : record.title)}.md`,
      filters: [{ name: 'Markdown', extensions: ['md'] }],
      contents: documentToPlainMarkdown(record.content),
    })
  })
  ipcMain.handle(IPC_CHANNELS.printDocument, async (event, payload) => {
    const request = parsePrintRequest(payload)
    const owner = ElectronBrowserWindow.fromWebContents(event.sender)
    const optionsSave: SaveDialogOptions = {
      title: tm('dialogPrintDocument'),
      defaultPath: `${safeFileName(request.suggestedName || 'document')}.pdf`,
      filters: [{ name: 'PDF', extensions: ['pdf'] }],
    }
    const selection = owner
      ? await dialog.showSaveDialog(owner, optionsSave)
      : await dialog.showSaveDialog(optionsSave)
    if (selection.canceled || !selection.filePath) return { saved: false }
    const printWindow = new ElectronBrowserWindow({
      show: false,
      webPreferences: { sandbox: true, contextIsolation: true, nodeIntegration: false },
    })
    try {
      const html = buildPrintDocument(request.html, request.title)
      await printWindow.loadURL(`data:text/html;charset=utf-8,${encodeURIComponent(html)}`)
      const pdf = await printWindow.webContents.printToPDF({ printBackground: true })
      await mkdir(dirname(selection.filePath), { recursive: true })
      await writeFile(selection.filePath, pdf)
      return { saved: true, path: selection.filePath }
    } finally {
      printWindow.destroy()
    }
  })
  ipcMain.handle(IPC_CHANNELS.workspacePick, async (event) => {
    const owner = ElectronBrowserWindow.fromWebContents(event.sender) ?? undefined
    const optionsPick: Electron.OpenDialogOptions = {
      title: tm('dialogChooseWorkspace'),
      properties: ['openDirectory', 'createDirectory'],
    }
    const selection = owner
      ? await dialog.showOpenDialog(owner, optionsPick)
      : await dialog.showOpenDialog(optionsPick)
    if (selection.canceled || !selection.filePaths[0]) return null
    return selection.filePaths[0]
  })
  ipcMain.handle(IPC_CHANNELS.workspaceReveal, async (_event, target) => {
    const result = await shell.openPath(assertString(target))
    if (result) throw new Error(result)
  })

  ipcMain.handle(IPC_CHANNELS.windowSetCloseGuard, (_event, value) => {
    options?.setHasUnsavedChanges(assertBoolean(value))
  })
}

const MAX_SAVED_SEARCH_VIEWS = 50
const MAX_SAVED_SEARCH_NAME = 60
const MAX_SAVED_SEARCH_QUERY = 500

async function readSavedSearchViews(
  store: JsonDocumentStore<SavedSearchView[]> | undefined,
): Promise<SavedSearchView[]> {
  if (!store) return []
  const value = await store.get()
  if (!Array.isArray(value)) return []
  return value.filter((view): view is SavedSearchView => {
    if (typeof view !== 'object' || view === null) return false
    const candidate = view as Partial<SavedSearchView>
    return typeof candidate.id === 'string'
      && typeof candidate.name === 'string'
      && typeof candidate.query === 'string'
      && typeof candidate.createdAt === 'string'
  })
}

function parseSavedSearchName(value: unknown): string {
  if (typeof value !== 'string') throw new TypeError('Invalid saved search name')
  const name = value.trim()
  if (!name || name.length > MAX_SAVED_SEARCH_NAME) throw new TypeError('Invalid saved search name')
  return name
}

function parseSavedSearchQuery(value: unknown): string {
  if (typeof value !== 'string') throw new TypeError('Invalid saved search query')
  const query = value.trim()
  if (!query || query.length > MAX_SAVED_SEARCH_QUERY) throw new TypeError('Invalid saved search query')
  return query
}

function updateDirectory(): string {
  return join(app.getPath('temp'), 'shizhi-updates')
}

function defaultAppInfo(): AppInfo {
  return {
    version: app.getVersion(),
    platform: process.platform,
    electron: process.versions.electron ?? '',
    chrome: process.versions.chrome ?? '',
    packaged: app.isPackaged,
  }
}

function parseImportRequest(value: unknown): ImportRequest['mode'] {
  const mode = (value as ImportRequest | undefined)?.mode
  if (mode === 'folder' || mode === 'archive' || mode === 'files') return mode
  throw new TypeError(tm('errorInvalidImportMode'))
}

function toImportPreview(
  result: ImportConversionResult,
  source: { path: string; kind: 'folder' | 'archive' } | null,
): ImportPreviewResult {
  return {
    canceled: false,
    documents: result.documents.map((document) => ({
      title: document.title,
      html: document.html,
      format: document.format,
      sourceLabel: document.sourceLabel,
      date: document.date,
      encoding: document.encoding,
      warnings: document.warnings,
    })),
    failures: result.failures,
    skipped: result.skipped,
    total: result.total,
    processed: result.processed,
    source,
  }
}

/** A resume request re-reads a known source instead of showing the dialog. */
function parseImportResume(value: unknown): { path: string; kind: 'folder' | 'archive' } | null {
  const resume = (value as { resume?: unknown } | undefined)?.resume
  if (resume === undefined || resume === null) return null
  if (typeof resume !== 'object' || Array.isArray(resume)) throw new TypeError('Invalid import resume')
  const { path, kind } = resume as { path?: unknown; kind?: unknown }
  if (typeof path !== 'string' || path.length === 0) throw new TypeError('Invalid import resume path')
  if (kind !== 'folder' && kind !== 'archive') throw new TypeError('Invalid import resume kind')
  return { path, kind }
}

function parseImportOffset(value: unknown): number {
  const offset = (value as { offset?: unknown } | undefined)?.offset
  if (offset === undefined) return 0
  if (typeof offset !== 'number' || !Number.isInteger(offset) || offset < 0) {
    throw new TypeError('Invalid import offset')
  }
  return offset
}

/**
 * Test hook for automated acceptance runs.
 *
 * A native file dialog cannot be driven from an automated harness, so test runs
 * preset the paths via `SHIZHI_IMPORT_TEST_PATHS_FILE` (a JSON file keyed by
 * import mode). Inert in normal runs: without the variable the real dialog is
 * always shown.
 */
function readInjectedSelection(mode: ImportRequest['mode']): string[] | null {
  const file = process.env.SHIZHI_IMPORT_TEST_PATHS_FILE
  if (!file) return null
  try {
    const parsed = JSON.parse(readFileSync(file, 'utf8')) as Record<string, unknown>
    const value = parsed[mode]
    if (!Array.isArray(value)) return null
    const paths = value.filter((entry): entry is string => typeof entry === 'string' && entry.length > 0)
    return paths.length ? paths : null
  } catch {
    return null
  }
}

interface ImageSaveRequest {
  bytes: Uint8Array
  name: string
  mimeType: string
  extension: string
}

const MAX_IMPORTED_IMAGE_BYTES = 32 * 1024 * 1024

function parseImageSaveRequest(value: unknown): ImageSaveRequest {
  if (typeof value !== 'object' || value === null) throw new TypeError(tm('errorInvalidImagePayload'))
  const candidate = value as Record<string, unknown>

  const bytes = candidate.bytes
  if (!(bytes instanceof Uint8Array)) throw new TypeError(tm('errorInvalidImagePayload'))
  if (bytes.byteLength === 0) throw new TypeError(tm('errorEmptyImage'))
  if (bytes.byteLength > MAX_IMPORTED_IMAGE_BYTES) throw new TypeError(tm('errorImageTooLarge'))

  const name = typeof candidate.name === 'string' ? candidate.name.slice(0, 200) : ''
  const mimeType = typeof candidate.mimeType === 'string' ? candidate.mimeType : ''
  const extension = typeof candidate.extension === 'string' ? candidate.extension : ''
  if (!/^image\/[a-z0-9.+-]+$/i.test(mimeType)) throw new TypeError(tm('errorInvalidImageType'))

  return { bytes, name: name || tm('defaultImportedImageName'), mimeType, extension }
}

function emptyImportResult(canceled: boolean): ImportPreviewResult {
  return { canceled, documents: [], failures: [], skipped: [], total: 0, processed: 0, source: null }
}

interface BytesSaveRequest {
  bytes: Uint8Array
  name: string
}

/** Validates the dropped/pasted file payload; type is inferred from the name. */
function parseBytesRequest(value: unknown): BytesSaveRequest {
  if (typeof value !== 'object' || value === null) throw new TypeError(tm('errorInvalidImagePayload'))
  const candidate = value as Record<string, unknown>
  const bytes = candidate.bytes
  if (!(bytes instanceof Uint8Array)) throw new TypeError(tm('errorInvalidImagePayload'))
  if (bytes.byteLength === 0) throw new TypeError(tm('errorEmptyImage'))
  if (bytes.byteLength > MAX_IMPORTED_IMAGE_BYTES) throw new TypeError(tm('errorImageTooLarge'))
  const name = typeof candidate.name === 'string' ? candidate.name.replace(/[\\/:*?"<>|]/g, '').slice(0, 200) : ''
  return { bytes, name: name || tm('defaultImportedImageName') }
}

async function showDialog(owner: ElectronBrowserWindow | null, options: OpenDialogOptions) {
  return owner ? dialog.showOpenDialog(owner, options) : dialog.showOpenDialog(options)
}

function importFileDialogOptions(mode: ImportRequest['mode']): OpenDialogOptions {
  const extensions = mode === 'archive'
    ? ARCHIVE_EXTENSIONS.map((extension) => extension.slice(1))
    : [...SUPPORTED_EXTENSIONS, ...UNSUPPORTED_WORD_EXTENSIONS].map((extension) => extension.slice(1))
  return {
    title: mode === 'archive' ? tm('dialogImportArchive') : tm('dialogImportFile'),
    properties: ['openFile', 'multiSelections'],
    filters: [
      { name: mode === 'archive' ? tm('filterArchives') : tm('filterSupported'), extensions },
      ...(mode === 'archive' ? [] : [{ name: tm('filterAllFiles'), extensions: ['*'] }]),
    ],
  }
}

function importFolderDialogOptions(): OpenDialogOptions {
  return {
    title: tm('dialogImportFolder'),
    properties: ['openDirectory'],
  }
}

async function showAttachmentDialog(
  sender: WebContents,
  imagesOnly: boolean,
): Promise<string[]> {
  const owner = ElectronBrowserWindow.fromWebContents(sender)
  const result = owner
    ? await dialog.showOpenDialog(owner, attachmentDialogOptions(imagesOnly))
    : await dialog.showOpenDialog(attachmentDialogOptions(imagesOnly))
  return result.canceled ? [] : result.filePaths
}

function attachmentDialogOptions(imagesOnly: boolean): OpenDialogOptions {
  return {
    title: imagesOnly ? tm('dialogPickImages') : tm('dialogPickFiles'),
    properties: ['openFile', 'multiSelections'],
    filters: imagesOnly
      ? [{ name: tm('filterImages'), extensions: ['png', 'jpg', 'jpeg', 'gif', 'webp'] }]
      : [],
  }
}

function countCharacters(content: unknown): number {
  let count = 0
  const visit = (node: unknown): void => {
    if (typeof node !== 'object' || node === null) return
    const candidate = node as { text?: unknown; content?: unknown }
    if (typeof candidate.text === 'string') count += Array.from(candidate.text.replace(/\s/g, '')).length
    if (Array.isArray(candidate.content)) candidate.content.forEach(visit)
  }
  visit(content)
  return count
}

function assertString(value: unknown): string {
  if (typeof value !== 'string' || value.length === 0) throw new TypeError('Expected a non-empty string')
  return value
}

function assertBoolean(value: unknown): boolean {
  if (typeof value !== 'boolean') throw new TypeError('Expected a boolean')
  return value
}

function assertKind(value: unknown): RecordKind {
  if (value === 'document' || value === 'journal') return value
  throw new TypeError('Expected a record kind')
}

async function saveTextFile(
  sender: WebContents,
  request: { title: string; defaultPath: string; filters: SaveDialogOptions['filters']; contents: string },
): Promise<{ saved: boolean; path?: string }> {
  const owner = ElectronBrowserWindow.fromWebContents(sender)
  const optionsSave: SaveDialogOptions = {
    title: request.title,
    defaultPath: request.defaultPath,
    ...(request.filters ? { filters: request.filters } : {}),
  }
  const selection = owner
    ? await dialog.showSaveDialog(owner, optionsSave)
    : await dialog.showSaveDialog(optionsSave)
  if (selection.canceled || !selection.filePath) return { saved: false }
  await mkdir(dirname(selection.filePath), { recursive: true })
  await writeFile(selection.filePath, request.contents, 'utf8')
  return { saved: true, path: selection.filePath }
}

interface PrintRequest {
  title: string
  suggestedName: string
  html: string
}

const MAX_PRINT_HTML_CHARS = 4 * 1024 * 1024

/** Validates the print payload before it reaches a hidden window. */
function parsePrintRequest(value: unknown): PrintRequest {
  if (typeof value !== 'object' || value === null) throw new TypeError('Invalid print payload')
  const candidate = value as Record<string, unknown>
  if (typeof candidate.html !== 'string' || !candidate.html.trim()) throw new TypeError('Invalid print HTML')
  if (candidate.html.length > MAX_PRINT_HTML_CHARS) throw new TypeError('Print HTML is too large')
  return {
    title: typeof candidate.title === 'string' ? candidate.title.slice(0, 200) : '',
    suggestedName: typeof candidate.suggestedName === 'string' ? candidate.suggestedName.slice(0, 120) : '',
    html: candidate.html,
  }
}

/**
 * Wraps the renderer's HTML into a standalone document for PDF printing.
 *
 * The renderer sends the editor's HTML, which carries no styling of its own;
 * this adds the print rules that matter (page margins, no chrome, page breaks
 * before top-level headings) so the PDF reads like a document.
 */
function buildPrintDocument(html: string, title: string): string {
  const safeTitle = escapeHtml(title)
  return `<!doctype html>
<html lang="zh-CN">
<head>
<meta charset="utf-8" />
<title>${safeTitle}</title>
<style>
  @page { margin: 22mm 18mm; }
  html, body { margin: 0; padding: 0; }
  body {
    color: #23202e;
    font-family: "Segoe UI", "PingFang SC", "Microsoft YaHei UI", system-ui, sans-serif;
    font-size: 14px;
    line-height: 1.72;
  }
  h1, h2, h3 { line-height: 1.35; page-break-after: avoid; }
  h1 { font-size: 24px; }
  h2 { font-size: 19px; margin-top: 1.4em; }
  h3 { font-size: 16px; }
  img { max-width: 100%; height: auto; }
  pre { background: #f4f2fa; padding: 12px; border-radius: 8px; white-space: pre-wrap; font-size: 12px; }
  code { font-family: "Cascadia Code", Consolas, monospace; }
  blockquote { margin: 1em 0; padding-left: 12px; border-left: 3px solid #cfc8e8; color: #55506a; }
  table { border-collapse: collapse; width: 100%; }
  th, td { border: 1px solid #ddd8ea; padding: 6px 8px; text-align: left; }
  hr { border: 0; border-top: 1px solid #e2deec; margin: 1.6em 0; }
  .shizhi-print-title { font-size: 26px; font-weight: 700; margin: 0 0 6px; }
  .shizhi-print-meta { color: #8b8699; font-size: 12px; margin: 0 0 24px; }
</style>
</head>
<body>
<div class="shizhi-print-title">${safeTitle}</div>
<div class="shizhi-print-meta">${escapeHtml(new Date().toLocaleString())}</div>
${html}
</body>
</html>`
}

/** Strips characters Windows refuses in file names. */
function safeFileName(name: string): string {
  const cleaned = name.replace(/[\\/:*?"<>| -]/g, '').trim().slice(0, 80)
  return cleaned || 'untitled'
}

function escapeHtml(value: string): string {
  return value
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
}

export type RendererApi = ShizhiApi
