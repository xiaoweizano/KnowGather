import type {
  AttachmentReference,
  CategoryRecord,
  CategorySavePayload,
  DocumentRecord,
  DocumentSavePayload,
  DocumentSummary,
  JournalRecord,
  JournalSavePayload,
  JournalSummary,
  RecordKind,
  RevisionSummary,
  SaveReceipt,
  SearchHit,
  TiptapDocument,
} from './document.js'
import type { AiChatEvent, AiChatRequest, AiChatResult, AiConfigPatch, AiConfigView, AiTestFailureCode } from './ai.js'
import type {
  ActivityPayload,
  AppInfo,
  AppSettings,
  AppSettingsPatch,
  AutoLaunchState,
  BackupInfo,
  BackupResult,
  UpdateCheckResult,
} from './settings.js'

export interface ImportRequest {
  /** "files" picks individual files, "folder" a directory, "archive" a zip. */
  mode: 'files' | 'folder' | 'archive'
}

export interface ImportedDocumentPayload {
  title: string
  html: string
  format: 'text' | 'markdown' | 'docx'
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
  }
  imports: {
    pick(request: ImportRequest): Promise<ImportPreviewResult>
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
    openExternal(url: string): Promise<void>
    /** @deprecated Use `backup.export()`; kept for older renderers. */
    exportAll(): Promise<{ saved: boolean; path?: string }>
    onNavigate(handler: () => void): () => void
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
  attachmentsPickImages: 'shizhi:attachments:pick-images',
  attachmentsPickFiles: 'shizhi:attachments:pick-files',
  attachmentsSaveImage: 'shizhi:attachments:save-image',
  attachmentsAddBytes: 'shizhi:attachments:add-bytes',
  attachmentsOpen: 'shizhi:attachments:open',
  attachmentsSaveAs: 'shizhi:attachments:save-as',
  importsPick: 'shizhi:imports:pick',
  settingsGet: 'shizhi:settings:get',
  settingsUpdate: 'shizhi:settings:update',
  appGetInfo: 'shizhi:app:get-info',
  appSetAutoLaunch: 'shizhi:app:set-auto-launch',
  appSetTaskbarVisible: 'shizhi:app:set-taskbar-visible',
  appOpenDataFolder: 'shizhi:app:open-data-folder',
  appOpenExternal: 'shizhi:app:open-external',
  appExportAll: 'shizhi:app:export-all',
  appNavigate: 'shizhi:app:navigate',
  documentsExportMarkdown: 'shizhi:documents:export-markdown',
  journalsExportMarkdown: 'shizhi:journals:export-markdown',
  printDocument: 'shizhi:print:document',
  backupExport: 'shizhi:backup:export',
  backupImport: 'shizhi:backup:import',
  backupList: 'shizhi:backup:list',
  backupCreate: 'shizhi:backup:create',
  backupOpenFolder: 'shizhi:backup:open-folder',
  updateCheck: 'shizhi:update:check',
  activityList: 'shizhi:activity:list',
  aiGetConfig: 'shizhi:ai:get-config',
  aiSaveConfig: 'shizhi:ai:save-config',
  aiTest: 'shizhi:ai:test',
  aiChat: 'shizhi:ai:chat',
  aiCancel: 'shizhi:ai:cancel',
  aiEvent: 'shizhi:ai:event',
  aiApprove: 'shizhi:ai:approve',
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
