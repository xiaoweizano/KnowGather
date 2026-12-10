import { contextBridge, ipcRenderer } from 'electron'
import { IPC_CHANNELS, type ShizhiApi } from '../shared/api.js'

const api: ShizhiApi = {
  platform: process.platform,
  documents: {
    list: () => ipcRenderer.invoke(IPC_CHANNELS.documentsList) as ReturnType<ShizhiApi['documents']['list']>,
    get: (id) => ipcRenderer.invoke(IPC_CHANNELS.documentsGet, id) as ReturnType<ShizhiApi['documents']['get']>,
    save: (payload) => ipcRenderer.invoke(IPC_CHANNELS.documentsSave, payload) as ReturnType<ShizhiApi['documents']['save']>,
    remove: (id) => ipcRenderer.invoke(IPC_CHANNELS.documentsRemove, id) as ReturnType<ShizhiApi['documents']['remove']>,
    listDeleted: () => ipcRenderer.invoke(IPC_CHANNELS.documentsListDeleted) as ReturnType<ShizhiApi['documents']['listDeleted']>,
  },
  categories: {
    list: () => ipcRenderer.invoke(IPC_CHANNELS.categoriesList) as ReturnType<ShizhiApi['categories']['list']>,
    save: (payload) => ipcRenderer.invoke(IPC_CHANNELS.categoriesSave, payload) as ReturnType<ShizhiApi['categories']['save']>,
    remove: (id) => ipcRenderer.invoke(IPC_CHANNELS.categoriesRemove, id) as ReturnType<ShizhiApi['categories']['remove']>,
    reorder: (ids) => ipcRenderer.invoke(IPC_CHANNELS.categoriesReorder, ids) as ReturnType<ShizhiApi['categories']['reorder']>,
  },
  journals: {
    list: () => ipcRenderer.invoke(IPC_CHANNELS.journalsList) as ReturnType<ShizhiApi['journals']['list']>,
    get: (id) => ipcRenderer.invoke(IPC_CHANNELS.journalsGet, id) as ReturnType<ShizhiApi['journals']['get']>,
    save: (payload) => ipcRenderer.invoke(IPC_CHANNELS.journalsSave, payload) as ReturnType<ShizhiApi['journals']['save']>,
    remove: (id) => ipcRenderer.invoke(IPC_CHANNELS.journalsRemove, id) as ReturnType<ShizhiApi['journals']['remove']>,
    listDeleted: () => ipcRenderer.invoke(IPC_CHANNELS.journalsListDeleted) as ReturnType<ShizhiApi['journals']['listDeleted']>,
  },
  trash: {
    restore: (kind, id) => ipcRenderer.invoke(IPC_CHANNELS.trashRestore, kind, id) as ReturnType<ShizhiApi['trash']['restore']>,
    purge: (kind, id) => ipcRenderer.invoke(IPC_CHANNELS.trashPurge, kind, id) as ReturnType<ShizhiApi['trash']['purge']>,
  },
  history: {
    list: (kind, id) => ipcRenderer.invoke(IPC_CHANNELS.historyList, kind, id) as ReturnType<ShizhiApi['history']['list']>,
    get: (kind, id, version) =>
      ipcRenderer.invoke(IPC_CHANNELS.historyGet, kind, id, version) as ReturnType<ShizhiApi['history']['get']>,
  },
  search: {
    query: (text, limit) => ipcRenderer.invoke(IPC_CHANNELS.searchQuery, text, limit) as ReturnType<ShizhiApi['search']['query']>,
    semantic: (text, limit) =>
      ipcRenderer.invoke(IPC_CHANNELS.searchSemantic, text, limit) as ReturnType<ShizhiApi['search']['semantic']>,
    listViews: () => ipcRenderer.invoke(IPC_CHANNELS.searchViewsList) as ReturnType<ShizhiApi['search']['listViews']>,
    saveView: (name, query) =>
      ipcRenderer.invoke(IPC_CHANNELS.searchViewsSave, name, query) as ReturnType<ShizhiApi['search']['saveView']>,
    removeView: (id) => ipcRenderer.invoke(IPC_CHANNELS.searchViewsRemove, id) as Promise<void>,
  },
  knowledge: {
    backlinks: (kind, id) =>
      ipcRenderer.invoke(IPC_CHANNELS.knowledgeBacklinks, kind, id) as ReturnType<ShizhiApi['knowledge']['backlinks']>,
    blocks: (kind, id) =>
      ipcRenderer.invoke(IPC_CHANNELS.knowledgeBlocks, kind, id) as ReturnType<ShizhiApi['knowledge']['blocks']>,
  },
  tasks: {
    list: () => ipcRenderer.invoke(IPC_CHANNELS.tasksList) as ReturnType<ShizhiApi['tasks']['list']>,
    toggle: (kind, id, path, checked) =>
      ipcRenderer.invoke(IPC_CHANNELS.tasksToggle, kind, id, path, checked) as ReturnType<ShizhiApi['tasks']['toggle']>,
  },
  embeddings: {
    status: () => ipcRenderer.invoke(IPC_CHANNELS.embeddingsStatus) as ReturnType<ShizhiApi['embeddings']['status']>,
    rebuild: () => ipcRenderer.invoke(IPC_CHANNELS.embeddingsRebuild) as Promise<void>,
  },
  attachments: {
    pickImages: () => ipcRenderer.invoke(IPC_CHANNELS.attachmentsPickImages) as ReturnType<ShizhiApi['attachments']['pickImages']>,
    pickFiles: () => ipcRenderer.invoke(IPC_CHANNELS.attachmentsPickFiles) as ReturnType<ShizhiApi['attachments']['pickFiles']>,
    saveImage: (payload) => ipcRenderer.invoke(IPC_CHANNELS.attachmentsSaveImage, payload) as ReturnType<ShizhiApi['attachments']['saveImage']>,
    addBytes: (payload) => ipcRenderer.invoke(IPC_CHANNELS.attachmentsAddBytes, payload) as ReturnType<ShizhiApi['attachments']['addBytes']>,
    open: (url) => ipcRenderer.invoke(IPC_CHANNELS.attachmentsOpen, url) as ReturnType<ShizhiApi['attachments']['open']>,
    saveAs: (url) => ipcRenderer.invoke(IPC_CHANNELS.attachmentsSaveAs, url) as ReturnType<ShizhiApi['attachments']['saveAs']>,
    listInventory: () => ipcRenderer.invoke(IPC_CHANNELS.attachmentsListInventory) as ReturnType<ShizhiApi['attachments']['listInventory']>,
    deleteOrphans: (urls) => ipcRenderer.invoke(IPC_CHANNELS.attachmentsDeleteOrphans, urls) as ReturnType<ShizhiApi['attachments']['deleteOrphans']>,
  },
  imports: {
    pick: (request) => ipcRenderer.invoke(IPC_CHANNELS.importsPick, request) as ReturnType<ShizhiApi['imports']['pick']>,
  },
  clipper: {
    fetch: (url) => ipcRenderer.invoke(IPC_CHANNELS.clipperFetch, url) as ReturnType<ShizhiApi['clipper']['fetch']>,
  },
  vault: {
    pick: () => ipcRenderer.invoke(IPC_CHANNELS.vaultPick) as Promise<string | null>,
    status: () => ipcRenderer.invoke(IPC_CHANNELS.vaultStatus) as ReturnType<ShizhiApi['vault']['status']>,
    exportAll: () => ipcRenderer.invoke(IPC_CHANNELS.vaultExport) as ReturnType<ShizhiApi['vault']['exportAll']>,
    importAll: () => ipcRenderer.invoke(IPC_CHANNELS.vaultImport) as ReturnType<ShizhiApi['vault']['importAll']>,
  },
  sync: {
    pickFolder: () => ipcRenderer.invoke(IPC_CHANNELS.syncPickFolder) as Promise<string | null>,
    status: () => ipcRenderer.invoke(IPC_CHANNELS.syncStatus) as ReturnType<ShizhiApi['sync']['status']>,
    run: () => ipcRenderer.invoke(IPC_CHANNELS.syncRun) as ReturnType<ShizhiApi['sync']['run']>,
  },
  settings: {
    get: () => ipcRenderer.invoke(IPC_CHANNELS.settingsGet) as ReturnType<ShizhiApi['settings']['get']>,
    update: (patch) => ipcRenderer.invoke(IPC_CHANNELS.settingsUpdate, patch) as ReturnType<ShizhiApi['settings']['update']>,
  },
  app: {
    getInfo: () => ipcRenderer.invoke(IPC_CHANNELS.appGetInfo) as ReturnType<ShizhiApi['app']['getInfo']>,
    setAutoLaunch: (enabled) => ipcRenderer.invoke(IPC_CHANNELS.appSetAutoLaunch, enabled) as ReturnType<ShizhiApi['app']['setAutoLaunch']>,
    setTaskbarVisible: (visible) => ipcRenderer.invoke(IPC_CHANNELS.appSetTaskbarVisible, visible) as Promise<void>,
    openDataFolder: () => ipcRenderer.invoke(IPC_CHANNELS.appOpenDataFolder) as Promise<void>,
    resetData: () => ipcRenderer.invoke(IPC_CHANNELS.appResetData) as ReturnType<ShizhiApi['app']['resetData']>,
    openExternal: (url) => ipcRenderer.invoke(IPC_CHANNELS.appOpenExternal, url) as Promise<void>,
    exportAll: () => ipcRenderer.invoke(IPC_CHANNELS.appExportAll) as ReturnType<ShizhiApi['app']['exportAll']>,
    onNavigate: (handler) => {
      const listener = (_event: Electron.IpcRendererEvent, target: unknown): void => {
        handler(target as Parameters<typeof handler>[0])
      }
      ipcRenderer.on(IPC_CHANNELS.appNavigate, listener)
      return () => ipcRenderer.removeListener(IPC_CHANNELS.appNavigate, listener)
    },
    onCaptureRequested: (handler) => {
      const listener = (): void => handler()
      ipcRenderer.on(IPC_CHANNELS.appCaptureOpen, listener)
      return () => ipcRenderer.removeListener(IPC_CHANNELS.appCaptureOpen, listener)
    },
    getCaptureState: () => ipcRenderer.invoke(IPC_CHANNELS.appCaptureState) as ReturnType<ShizhiApi['app']['getCaptureState']>,
  },
  export: {
    documentMarkdown: (id, suggestedName) =>
      ipcRenderer.invoke(IPC_CHANNELS.documentsExportMarkdown, id, suggestedName) as ReturnType<ShizhiApi['export']['documentMarkdown']>,
    journalMarkdown: (id, suggestedName) =>
      ipcRenderer.invoke(IPC_CHANNELS.journalsExportMarkdown, id, suggestedName) as ReturnType<ShizhiApi['export']['journalMarkdown']>,
    pdf: (payload) => ipcRenderer.invoke(IPC_CHANNELS.printDocument, payload) as ReturnType<ShizhiApi['export']['pdf']>,
  },
  backup: {
    export: () => ipcRenderer.invoke(IPC_CHANNELS.backupExport) as ReturnType<ShizhiApi['backup']['export']>,
    import: () => ipcRenderer.invoke(IPC_CHANNELS.backupImport) as ReturnType<ShizhiApi['backup']['import']>,
    list: () => ipcRenderer.invoke(IPC_CHANNELS.backupList) as ReturnType<ShizhiApi['backup']['list']>,
    create: () => ipcRenderer.invoke(IPC_CHANNELS.backupCreate) as ReturnType<ShizhiApi['backup']['create']>,
    openFolder: () => ipcRenderer.invoke(IPC_CHANNELS.backupOpenFolder) as Promise<void>,
  },
  update: {
    check: (feedUrl) => ipcRenderer.invoke(IPC_CHANNELS.updateCheck, feedUrl) as ReturnType<ShizhiApi['update']['check']>,
    download: (url) => ipcRenderer.invoke(IPC_CHANNELS.updateDownload, url) as ReturnType<ShizhiApi['update']['download']>,
    launch: (path) => ipcRenderer.invoke(IPC_CHANNELS.updateLaunch, path) as Promise<void>,
    onProgress: (handler) => {
      const listener = (_event: Electron.IpcRendererEvent, progress: unknown): void => {
        if (progress && typeof progress === 'object') handler(progress as Parameters<typeof handler>[0])
      }
      ipcRenderer.on(IPC_CHANNELS.updateProgress, listener)
      return () => ipcRenderer.removeListener(IPC_CHANNELS.updateProgress, listener)
    },
  },
  activity: {
    list: () => ipcRenderer.invoke(IPC_CHANNELS.activityList) as ReturnType<ShizhiApi['activity']['list']>,
  },
  ai: {
    getConfig: () => ipcRenderer.invoke(IPC_CHANNELS.aiGetConfig) as ReturnType<ShizhiApi['ai']['getConfig']>,
    saveConfig: (patch) => ipcRenderer.invoke(IPC_CHANNELS.aiSaveConfig, patch) as ReturnType<ShizhiApi['ai']['saveConfig']>,
    test: () => ipcRenderer.invoke(IPC_CHANNELS.aiTest) as ReturnType<ShizhiApi['ai']['test']>,
    chat: (request) => ipcRenderer.invoke(IPC_CHANNELS.aiChat, request) as ReturnType<ShizhiApi['ai']['chat']>,
    cancel: (requestId) => ipcRenderer.invoke(IPC_CHANNELS.aiCancel, requestId) as Promise<void>,
    approve: (requestId, toolUseId, decision, remember) =>
      ipcRenderer.invoke(IPC_CHANNELS.aiApprove, requestId, toolUseId, decision, remember === true) as Promise<void>,
    organizeNow: () => ipcRenderer.invoke(IPC_CHANNELS.aiOrganizeNow) as ReturnType<ShizhiApi['ai']['organizeNow']>,
    onEvent: (handler) => {
      // The main process sends one JSON payload; re-validate it so a malformed
      // event cannot reach the renderer as an arbitrary object.
      const listener = (_event: Electron.IpcRendererEvent, payload: unknown): void => {
        if (payload && typeof payload === 'object') handler(payload as Parameters<typeof handler>[0])
      }
      ipcRenderer.on(IPC_CHANNELS.aiEvent, listener)
      return () => ipcRenderer.removeListener(IPC_CHANNELS.aiEvent, listener)
    },
    onDocumentsChanged: (handler) => {
      const listener = (): void => handler()
      ipcRenderer.on(IPC_CHANNELS.aiDocumentsChanged, listener)
      return () => ipcRenderer.removeListener(IPC_CHANNELS.aiDocumentsChanged, listener)
    },
    loadConversations: () => ipcRenderer.invoke(IPC_CHANNELS.aiLoadConversations) as Promise<unknown>,
    saveConversations: (data) => ipcRenderer.invoke(IPC_CHANNELS.aiSaveConversations, data) as Promise<void>,
    loadTemplates: () => ipcRenderer.invoke(IPC_CHANNELS.aiLoadTemplates) as Promise<unknown>,
    saveTemplates: (data) => ipcRenderer.invoke(IPC_CHANNELS.aiSaveTemplates, data) as Promise<void>,
  },
  workspace: {
    pick: () => ipcRenderer.invoke(IPC_CHANNELS.workspacePick) as Promise<string | null>,
    reveal: (path) => ipcRenderer.invoke(IPC_CHANNELS.workspaceReveal, path) as Promise<void>,
  },
  window: {
    setCloseGuard: (hasUnsavedChanges) =>
      ipcRenderer.invoke(IPC_CHANNELS.windowSetCloseGuard, hasUnsavedChanges) as Promise<void>,
    onCloseRequested: (handler) => {
      ipcRenderer.on(IPC_CHANNELS.windowCloseRequested, handler)
      return () => ipcRenderer.removeListener(IPC_CHANNELS.windowCloseRequested, handler)
    },
  },
}

contextBridge.exposeInMainWorld('shizhi', api)
