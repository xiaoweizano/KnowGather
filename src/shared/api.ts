import type {
  AttachmentInventoryItem,
  AttachmentReference,
  BacklinkHit,
  CategoryRecord,
  CategorySavePayload,
  DocumentBlockList,
  DocumentRecord,
  DocumentSavePayload,
  DocumentSummary,
  JournalRecord,
  JournalSavePayload,
  JournalSummary,
  RecordKind,
  RevisionSummary,
  SavedSearchView,
  SaveReceipt,
  SearchHit,
  SemanticHit,
  TaskItemHit,
  TiptapDocument,
} from './document.js'
import type {
  AiChatEvent,
  AiChatRequest,
  AiChatResult,
  AiConfigPatch,
  AiConfigView,
  AiTestFailureCode,
  EmbeddingStatus,
} from './ai.js'
import type {
  ActivityPayload,
  AppInfo,
  AppSettings,
  AppSettingsPatch,
  AutoLaunchState,
  BackupInfo,
  BackupResult,
  UpdateCheckResult,
  UpdateDownloadResult,
  UpdateProgress,
} from './settings.js'

export interface ImportRequest {
  /** "files" picks individual files, "folder" a directory, "archive" a zip. */
  mode: 'files' | 'folder' | 'archive'
  /**
   * Resume a previous batch: re-read this source without showing the file
   * dialog again. Only folder and archive sources can resume. The source
   * list must be identical to the batch the offset came from. When set,
   * `mode` is ignored (the resume branch runs first).
   */
  resume?: { path: string; kind: 'folder' | 'archive' }
  /**
   * Importable files to skip before converting (earlier batches' consumed
   * count). Positions are only stable when resuming the same, unchanged
   * source; a changed source silently misaligns the offset.
   */
  offset?: number
}

export interface ImportedDocumentPayload {
  title: string
  html: string
  format: 'text' | 'markdown' | 'docx' | 'pdf' | 'html'
  sourceLabel: string
  /** Local `YYYY-MM-DD` inferred from the file name and folder, or null. */
  date: string | null
  encoding?: string
  warnings: string[]
}

export interface ImportFailurePayload {
  sourceLabel: string
  reason: string
  /** Stable machine code so the renderer can translate the message. */
  code?: string
  /** Interpolated into the translated message as `{name}` style params. */
  params?: Record<string, string | number>
}

export interface ImportPreviewResult {
  documents: ImportedDocumentPayload[]
  failures: ImportFailurePayload[]
  skipped: ImportFailurePayload[]
  canceled: boolean
  /** Importable files found in the scan, across every batch. */
  total: number
  /** Importable files this batch consumed (converted or failed conversion). */
  processed: number
  /** Where a follow-up batch would continue; null for single-file imports. */
  source: { path: string; kind: 'folder' | 'archive' } | null
}

/** What the tray/notification asked the renderer to show. */
export type NavigateTarget = 'settings' | { page: 'journal'; day?: string }

export interface CaptureShortcutState {
  shortcut: string
  registered: boolean
}

/** A page reduced to an article body, ready for the editor's sanitizer. */
export interface ClippedPage {
  url: string
  title: string
  html: string
  warnings: string[]
}

export interface VaultStatus {
  folder: string
  exists: boolean
}

export interface VaultExportResult {
  exported: number
  attachments: number
  warnings: string[]
}

export interface VaultImportResult {
  created: number
  updated: number
  conflicts: number
  failures: Array<{ path: string; reason: string }>
}

export interface SyncPeerInfo {
  deviceId: string
  deviceName: string
  manifestAt: string | null
}

export interface SyncStatus {
  enabled: boolean
  folder: string
  deviceId: string
  deviceName: string
  lastSyncAt: string | null
  lastError: string | null
  peers: SyncPeerInfo[]
}

export interface SyncRunResult {
  /** Remote changes written into this library. */
  applied: number
  /** Concurrent edits kept as conflict copies. */
  conflicts: number
  /** Remote deletions moved into the trash. */
  deleted: number
  /** Local records written to the shared folder. */
  pushed: number
  /** Peer records read from the shared folder. */
  pulled: number
  /** Records that could not be read or applied. */
  failures: number
  durationMs: number
}

export interface ShizhiApi {
  platform: string
  documents: {
    /** Metadata only; bodies are fetched per record with `get`. */
    list(): Promise<DocumentSummary[]>
    get(id: string): Promise<DocumentRecord | null>
    save(payload: DocumentSavePayload): Promise<SaveReceipt>
    remove(id: string): Promise<void>
    listDeleted(): Promise<DocumentSummary[]>
  }
  categories: {
    list(): Promise<CategoryRecord[]>
    save(payload: CategorySavePayload): Promise<CategoryRecord>
    remove(id: string): Promise<void>
    /** Persists a new manual order for the given category ids, in that order. */
    reorder(ids: string[]): Promise<CategoryRecord[]>
  }
  journals: {
    list(): Promise<JournalSummary[]>
    get(id: string): Promise<JournalRecord | null>
    save(payload: JournalSavePayload): Promise<SaveReceipt>
    remove(id: string): Promise<void>
    listDeleted(): Promise<JournalSummary[]>
  }
  trash: {
    /** Puts a tombstoned record back into the library. */
    restore(kind: RecordKind, id: string): Promise<boolean>
    /** Deletes a tombstoned record and its history for good. */
    purge(kind: RecordKind, id: string): Promise<void>
  }
  history: {
    list(kind: RecordKind, id: string): Promise<RevisionSummary[]>
    get(kind: RecordKind, id: string, version: number): Promise<TiptapDocument | null>
  }
  search: {
    query(text: string, limit?: number): Promise<SearchHit[]>
    /** Vector search; empty when no embedding model is configured. */
    semantic(text: string, limit?: number): Promise<SemanticHit[]>
    /** Named queries shown under the sidebar search box. */
    listViews(): Promise<SavedSearchView[]>
    saveView(name: string, query: string): Promise<SavedSearchView>
    removeView(id: string): Promise<void>
  }
  embeddings: {
    status(): Promise<EmbeddingStatus>
    rebuild(): Promise<void>
  }
  knowledge: {
    /** Records that link to, or are paired with, the given record. */
    backlinks(kind: RecordKind, id: string): Promise<BacklinkHit[]>
    /** Referenceable top-level blocks of one record. */
    blocks(kind: RecordKind, id: string): Promise<DocumentBlockList | null>
  }
  tasks: {
    /** Every checkbox item across the library, unfinished first. */
    list(): Promise<TaskItemHit[]>
    /** Flips one checkbox; null when the record or its scan path is stale. */
    toggle(kind: RecordKind, id: string, path: number[], checked: boolean): Promise<TaskItemHit | null>
  }
  attachments: {
    pickImages(): Promise<AttachmentReference[]>
    pickFiles(): Promise<AttachmentReference[]>
    /** Persists imported inline image bytes as a real attachment. */
    saveImage(payload: { bytes: Uint8Array; name: string; mimeType: string; extension: string }): Promise<AttachmentReference>
    /** Persists dropped/pasted bytes of any type as an attachment. */
    addBytes(payload: { bytes: Uint8Array; name: string; mimeType: string }): Promise<AttachmentReference>
    /** Hands the stored file to the OS so the user can open it. */
    open(url: string): Promise<void>
    saveAs(url: string): Promise<{ saved: boolean; path?: string }>
    /** Attachment library: every stored file with where it is referenced. */
    listInventory(): Promise<AttachmentInventoryItem[]>
    /** Deletes stored files that are still unreferenced; returns how many went. */
    deleteOrphans(urls: string[]): Promise<number>
  }
  imports: {
    pick(request: ImportRequest): Promise<ImportPreviewResult>
  }
  clipper: {
    /** Fetches a public page and returns its readable body. */
    fetch(url: string): Promise<ClippedPage>
  }
  vault: {
    /** Opens a directory picker for the Markdown vault. */
    pick(): Promise<string | null>
    status(): Promise<VaultStatus>
    exportAll(): Promise<VaultExportResult>
    importAll(): Promise<VaultImportResult>
  }
  sync: {
    pickFolder(): Promise<string | null>
    status(): Promise<SyncStatus>
    run(): Promise<SyncRunResult>
  }
  settings: {
    get(): Promise<AppSettings>
    update(patch: AppSettingsPatch): Promise<AppSettings>
  }
  app: {
    getInfo(): Promise<AppInfo>
    setAutoLaunch(enabled: boolean): Promise<AutoLaunchState>
    setTaskbarVisible(visible: boolean): Promise<void>
    openDataFolder(): Promise<void>
    /** Clears local application data and relaunches into a clean state. */
    resetData(): Promise<boolean>
    openExternal(url: string): Promise<void>
    /** @deprecated Use `backup.export()`; kept for older renderers. */
    exportAll(): Promise<{ saved: boolean; path?: string }>
    onNavigate(handler: (target: NavigateTarget) => void): () => void
    /** Fires when the global capture shortcut (or the tray) asks for the dialog. */
    onCaptureRequested(handler: () => void): () => void
    /** Whether the configured global shortcut is actually registered. */
    getCaptureState(): Promise<CaptureShortcutState>
  }
  export: {
    /** Writes one document's body as a Markdown file. */
    documentMarkdown(id: string, suggestedName: string): Promise<{ saved: boolean; path?: string }>
    journalMarkdown(id: string, suggestedName: string): Promise<{ saved: boolean; path?: string }>
    /** Renders the given HTML to a PDF the user picks a location for. */
    pdf(payload: { title: string; suggestedName: string; html: string }): Promise<{ saved: boolean; path?: string }>
  }
  backup: {
    /** Writes a single-file archive with the library and its attachments. */
    export(): Promise<BackupResult>
    /** Merges a backup archive back in; newer records on disk win. */
    import(): Promise<BackupResult>
    list(): Promise<BackupInfo[]>
    create(): Promise<BackupInfo | null>
    openFolder(): Promise<void>
  }
  update: {
    check(feedUrl: string | null): Promise<UpdateCheckResult>
    /** Downloads the installer to a temporary folder; never runs it silently. */
    download(url: string): Promise<UpdateDownloadResult>
    /** Hands a downloaded installer to the OS. */
    launch(path: string): Promise<void>
    onProgress(handler: (progress: UpdateProgress) => void): () => void
  }
  activity: {
    list(): Promise<ActivityPayload>
  }
  ai: {
    getConfig(): Promise<AiConfigView>
    saveConfig(patch: AiConfigPatch): Promise<AiConfigView>
    /** Sends a minimal turn and reports whether the endpoint, key and model work. */
    test(): Promise<{ ok: boolean; message?: string; code?: AiTestFailureCode }>
    /**
     * Runs one assistant turn, including any tool calls it decides to make.
     *
     * Text and tool progress arrive through `onEvent` while the run proceeds,
     * and the promise resolves with the complete result: IPC does not order the
     * invoke reply against the stream events, so the resolved value is what the
     * UI must end up showing.
     */
    chat(request: AiChatRequest): Promise<AiChatResult>
    cancel(requestId: string): Promise<void>
    /** Answers an `approval` event; `remember` allows this tool for the session. */
    approve(requestId: string, toolUseId: string, decision: 'allow' | 'deny', remember?: boolean): Promise<void>
    /** Runs the nightly auto-organize pass immediately; reports what it did. */
    organizeNow(): Promise<{
      ok: boolean
      status?: 'written' | 'idle' | 'error'
      title?: string
      message?: string
    }>
    onEvent(handler: (event: AiChatEvent) => void): () => void
    /** Fires when a tool wrote to the knowledge base, so views can refresh. */
    onDocumentsChanged(handler: () => void): () => void
    /** Conversation list persisted by the main process. */
    loadConversations(): Promise<unknown>
    saveConversations(data: unknown): Promise<void>
    /** User-defined journal templates persisted by the main process. */
    loadTemplates(): Promise<unknown>
    saveTemplates(data: unknown): Promise<void>
  }
  workspace: {
    /** Opens a directory picker; resolves to the chosen absolute path or null. */
    pick(): Promise<string | null>
    /** Reveals a folder in the OS file manager. */
    reveal(path: string): Promise<void>
  }
  window: {
    setCloseGuard(hasUnsavedChanges: boolean): Promise<void>
    onCloseRequested(handler: () => void): () => void
  }
}

export const IPC_CHANNELS = {
  documentsList: 'shizhi:documents:list',
  documentsGet: 'shizhi:documents:get',
  documentsSave: 'shizhi:documents:save',
  documentsRemove: 'shizhi:documents:remove',
  documentsListDeleted: 'shizhi:documents:list-deleted',
  categoriesList: 'shizhi:categories:list',
  categoriesSave: 'shizhi:categories:save',
  categoriesRemove: 'shizhi:categories:remove',
  categoriesReorder: 'shizhi:categories:reorder',
  journalsList: 'shizhi:journals:list',
  journalsGet: 'shizhi:journals:get',
  journalsSave: 'shizhi:journals:save',
  journalsRemove: 'shizhi:journals:remove',
  journalsListDeleted: 'shizhi:journals:list-deleted',
  trashRestore: 'shizhi:trash:restore',
  trashPurge: 'shizhi:trash:purge',
  historyList: 'shizhi:history:list',
  historyGet: 'shizhi:history:get',
  searchQuery: 'shizhi:search:query',
  searchSemantic: 'shizhi:search:semantic',
  embeddingsStatus: 'shizhi:embeddings:status',
  embeddingsRebuild: 'shizhi:embeddings:rebuild',
  searchViewsList: 'shizhi:search:views-list',
  searchViewsSave: 'shizhi:search:views-save',
  searchViewsRemove: 'shizhi:search:views-remove',
  knowledgeBacklinks: 'shizhi:knowledge:backlinks',
  knowledgeBlocks: 'shizhi:knowledge:blocks',
  tasksList: 'shizhi:tasks:list',
  tasksToggle: 'shizhi:tasks:toggle',
  attachmentsPickImages: 'shizhi:attachments:pick-images',
  attachmentsPickFiles: 'shizhi:attachments:pick-files',
  attachmentsSaveImage: 'shizhi:attachments:save-image',
  attachmentsAddBytes: 'shizhi:attachments:add-bytes',
  attachmentsOpen: 'shizhi:attachments:open',
  attachmentsSaveAs: 'shizhi:attachments:save-as',
  attachmentsListInventory: 'shizhi:attachments:list-inventory',
  attachmentsDeleteOrphans: 'shizhi:attachments:delete-orphans',
  importsPick: 'shizhi:imports:pick',
  clipperFetch: 'shizhi:clipper:fetch',
  vaultPick: 'shizhi:vault:pick',
  vaultStatus: 'shizhi:vault:status',
  vaultExport: 'shizhi:vault:export',
  vaultImport: 'shizhi:vault:import',
  syncPickFolder: 'shizhi:sync:pick-folder',
  syncStatus: 'shizhi:sync:status',
  syncRun: 'shizhi:sync:run',
  syncChanged: 'shizhi:sync:changed',
  settingsGet: 'shizhi:settings:get',
  settingsUpdate: 'shizhi:settings:update',
  appGetInfo: 'shizhi:app:get-info',
  appSetAutoLaunch: 'shizhi:app:set-auto-launch',
  appSetTaskbarVisible: 'shizhi:app:set-taskbar-visible',
  appOpenDataFolder: 'shizhi:app:open-data-folder',
  appResetData: 'shizhi:app:reset-data',
  appOpenExternal: 'shizhi:app:open-external',
  appExportAll: 'shizhi:app:export-all',
  appNavigate: 'shizhi:app:navigate',
  appCaptureOpen: 'shizhi:app:capture-open',
  appCaptureState: 'shizhi:app:capture-state',
  documentsExportMarkdown: 'shizhi:documents:export-markdown',
  journalsExportMarkdown: 'shizhi:journals:export-markdown',
  printDocument: 'shizhi:print:document',
  backupExport: 'shizhi:backup:export',
  backupImport: 'shizhi:backup:import',
  backupList: 'shizhi:backup:list',
  backupCreate: 'shizhi:backup:create',
  backupOpenFolder: 'shizhi:backup:open-folder',
  updateCheck: 'shizhi:update:check',
  updateDownload: 'shizhi:update:download',
  updateLaunch: 'shizhi:update:launch',
  updateProgress: 'shizhi:update:progress',
  activityList: 'shizhi:activity:list',
  aiGetConfig: 'shizhi:ai:get-config',
  aiSaveConfig: 'shizhi:ai:save-config',
  aiTest: 'shizhi:ai:test',
  aiChat: 'shizhi:ai:chat',
  aiCancel: 'shizhi:ai:cancel',
  aiEvent: 'shizhi:ai:event',
  aiApprove: 'shizhi:ai:approve',
  aiOrganizeNow: 'shizhi:ai:organize-now',
  aiDocumentsChanged: 'shizhi:ai:documents-changed',
  aiLoadConversations: 'shizhi:ai:load-conversations',
  aiSaveConversations: 'shizhi:ai:save-conversations',
  aiLoadTemplates: 'shizhi:ai:load-templates',
  aiSaveTemplates: 'shizhi:ai:save-templates',
  workspacePick: 'shizhi:workspace:pick',
  workspaceReveal: 'shizhi:workspace:reveal',
  windowSetCloseGuard: 'shizhi:window:set-close-guard',
  windowCloseRequested: 'shizhi:window:close-requested',
} as const
