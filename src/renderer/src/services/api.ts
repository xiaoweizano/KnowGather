import type { ShizhiApi } from '../../../shared/api'
import { detectDesktopPlatform } from '../../../shared/platform'
import type {
  AttachmentReference,
  DocumentRecord,
  DocumentSavePayload,
  JournalSavePayload,
  SaveReceipt,
  SavedSearchView,
  TaskItemHit,
} from '../../../shared/document'
import { documentToPlainMarkdown } from '../../../shared/documentText'
import { applyTaskCheck, recordTaskHits, taskSavePayload } from '../../../shared/taskScan'
import {
  buildAiChatRequest,
  DEFAULT_AI_CONFIG,
  type AiChatErrorCode,
  type AiChatEvent,
  type AiChatRequest,
  type AiChatResult,
  type AiConfigPatch,
  type AiConfigView,
  type AiProviderConfig,
} from '../../../shared/ai'
import { AiStreamParser } from '../../../shared/aiStream'
import {
  DEFAULT_APP_SETTINGS,
  localDayKey,
  normalizeAppSettings,
  normalizeFeedUrl,
  type ActivityPayload,
  type AppSettings,
  type AppSettingsPatch,
} from '../../../shared/settings'
import { BrowserDocumentRepository } from './documentRepository'

const browserRepository = new BrowserDocumentRepository()
const SETTINGS_KEY = 'shizhi.app-settings'
const ACTIVITY_KEY = 'shizhi.activity'
const AI_CONFIG_KEY = 'shizhi.ai-config'
const AI_EVENT = 'shizhi:ai-event'
const BROWSER_CONVERSATIONS_KEY = 'shizhi.ai-conversations'
const BROWSER_TEMPLATES_KEY = 'shizhi.journal-templates.v1'
const BROWSER_SAVED_VIEWS_KEY = 'shizhi.saved-searches.v1'

const browserApi: ShizhiApi = {
  platform: detectDesktopPlatform(navigator.platform, navigator.userAgent),
  documents: {
    list: () => browserRepository.list(),
    get: (id) => browserRepository.get(id),
    save: (payload) => browserRepository.save(payload),
    remove: (id) => browserRepository.remove(id),
    listDeleted: () => browserRepository.listDeleted(),
  },
  categories: {
    list: () => browserRepository.listCategories(),
    save: (payload) => browserRepository.saveCategory(payload),
    remove: (id) => browserRepository.removeCategory(id),
    reorder: (ids) => browserRepository.reorderCategories(ids),
  },
  journals: {
    list: () => browserRepository.listJournals(),
    get: (id) => browserRepository.getJournal(id),
    save: (payload) => browserRepository.saveJournal(payload),
    remove: (id) => browserRepository.removeJournal(id),
    listDeleted: () => browserRepository.listDeletedJournals(),
  },
  trash: {
    restore: (kind, id) => browserRepository.restore(kind, id),
    purge: (kind, id) => browserRepository.purge(kind, id),
  },
  history: {
    list: (kind, id) => browserRepository.listRevisions(kind, id),
    get: (kind, id, version) => browserRepository.getRevision(kind, id, version),
  },
  search: {
    query: (text, limit) => browserRepository.search(text, limit),
    semantic: async () => [],
    listViews: async () => readBrowserSavedViews(),
    saveView: async (name, query) => {
      const viewName = name.trim()
      const viewQuery = query.trim()
      if (!viewName || viewName.length > 60 || !viewQuery || viewQuery.length > 500) {
        throw new TypeError('Invalid saved search')
      }
      const views = readBrowserSavedViews()
      const existing = views.find((view) => view.name.toLocaleLowerCase('zh-CN') === viewName.toLocaleLowerCase('zh-CN'))
      const next = existing
        ? views.map((view) => (view.id === existing.id ? { ...view, query: viewQuery } : view))
        : [...views, { id: crypto.randomUUID(), name: viewName, query: viewQuery, createdAt: new Date().toISOString() }]
      if (next.length > 50) throw new TypeError('Too many saved searches')
      localStorage.setItem(BROWSER_SAVED_VIEWS_KEY, JSON.stringify(next))
      return next.find((view) => view.name === viewName)!
    },
    removeView: async (id) => {
      const views = readBrowserSavedViews().filter((view) => view.id !== id)
      localStorage.setItem(BROWSER_SAVED_VIEWS_KEY, JSON.stringify(views))
    },
  },
  knowledge: {
    backlinks: (kind, id) => browserRepository.backlinks(kind, id),
    blocks: (kind, id) => browserRepository.blocks(kind, id),
  },
  embeddings: {
    status: async () => ({
      enabled: false,
      model: '',
      indexed: 0,
      total: 0,
      pending: 0,
      lastError: '语义索引需要桌面版',
    }),
    rebuild: async () => {
      throw new Error('语义索引需要桌面版')
    },
  },
  attachments: {
    pickImages: () => pickBrowserFiles('image/*'),
    pickFiles: () => pickBrowserFiles(),
    saveImage: async ({ bytes, name, mimeType }) => ({
      id: crypto.randomUUID(),
      name,
      mimeType,
      size: bytes.byteLength,
      url: `shizhi-attachment://${encodeURIComponent(name)}`,
    }),
    addBytes: async ({ bytes, name, mimeType }) => ({
      id: crypto.randomUUID(),
      name,
      mimeType,
      size: bytes.byteLength,
      url: `shizhi-attachment://${encodeURIComponent(name)}`,
    }),
    // Browser mode cannot hand a file to the OS; the URL opens in a tab.
    open: async (url) => {
      window.open(url, '_blank', 'noopener,noreferrer')
    },
    saveAs: async () => ({ saved: false }),
    // The browser fallback keeps no real attachment files on disk, so there is
    // nothing to inventory and no orphan to sweep.
    listInventory: async () => [],
    deleteOrphans: async () => 0,
  },
  tasks: {
    list: async () => {
      const [documents, journals] = await Promise.all([
        browserRepository.list(),
        browserRepository.listJournals(),
      ])
      const hits: TaskItemHit[] = []
      for (const summary of documents) {
        const record = await browserRepository.get(summary.id)
        if (record) hits.push(...recordTaskHits('document', record))
      }
      for (const summary of journals) {
        const record = await browserRepository.getJournal(summary.id)
        if (record) hits.push(...recordTaskHits('journal', record))
      }
      return hits.sort((a, b) =>
        Number(a.checked) - Number(b.checked) || b.updatedAt.localeCompare(a.updatedAt))
    },
    toggle: async (kind, id, path, checked) => {
      const record = kind === 'document'
        ? await browserRepository.get(id)
        : await browserRepository.getJournal(id)
      if (!record) return null
      const applied = applyTaskCheck(record.content, path, checked)
      if (!applied) return null
      const payload = taskSavePayload(record, kind)
      const receipt = kind === 'document'
        ? await browserRepository.save(payload as DocumentSavePayload)
        : await browserRepository.saveJournal(payload as JournalSavePayload)
      return {
        kind,
        id,
        title: record.title,
        blockId: applied.blockId,
        path: [...path],
        text: applied.text,
        checked: applied.checked,
        updatedAt: receipt.savedAt,
      }
    },
  },
  imports: {
    pick: async () => ({ canceled: true, documents: [], failures: [], skipped: [], total: 0, processed: 0, source: null }),
  },
  clipper: {
    fetch: async () => {
      throw new Error('网页剪藏需要桌面版')
    },
  },
  vault: {
    pick: async () => null,
    status: async () => ({ folder: '', exists: false }),
    exportAll: async () => ({ exported: 0, attachments: 0, warnings: ['Markdown 文件夹需要桌面版'] }),
    importAll: async () => ({ created: 0, updated: 0, conflicts: 0, failures: [] }),
  },
  sync: {
    pickFolder: async () => null,
    status: async () => ({
      enabled: false,
      folder: '',
      deviceId: '',
      deviceName: '',
      lastSyncAt: null,
      lastError: '同步文件夹需要桌面版',
      peers: [],
    }),
    run: async () => {
      throw new Error('同步文件夹需要桌面版')
    },
  },
  settings: {
    get: async () => readBrowserSettings(),
    update: async (patch) => writeBrowserSettings(patch),
  },
  app: {
    getInfo: async () => ({
      version: 'development',
      platform: detectDesktopPlatform(navigator.platform, navigator.userAgent),
      electron: '',
      chrome: '',
      packaged: false,
    }),
    // Auto launch is a desktop capability; the browser fallback is explicit
    // about not supporting it rather than silently pretending.
    setAutoLaunch: async () => ({ enabled: false, supported: false }),
    setTaskbarVisible: async () => undefined,
    openDataFolder: async () => undefined,
    resetData: async () => {
      throw new Error('应用数据重置需要桌面版')
    },
    openExternal: async (url) => {
      window.open(url, '_blank', 'noopener,noreferrer')
    },
    exportAll: async () => {
      const [documents, categories, journals] = await Promise.all([
        browserRepository.list(),
        browserRepository.listCategories(),
        browserRepository.listJournals(),
      ])
      downloadJson({ exportedAt: new Date().toISOString(), documents, categories, journals })
      return { saved: true }
    },
    onNavigate: () => () => undefined,
    onCaptureRequested: () => () => undefined,
    getCaptureState: async () => ({ shortcut: '', registered: false }),
  },
  export: {
    documentMarkdown: async (id) => {
      const record = await browserRepository.get(id)
      if (!record) return { saved: false }
      const markdown = documentToPlainMarkdown(record.content)
      downloadText(`${record.title || 'document'}.md`, markdown)
      return { saved: true }
    },
    journalMarkdown: async (id) => {
      const record = await browserRepository.getJournal(id)
      if (!record) return { saved: false }
      const markdown = documentToPlainMarkdown(record.content)
      downloadText(`${record.title || 'journal'}.md`, markdown)
      return { saved: true }
    },
    // PDF printing needs the desktop shell.
    pdf: async () => ({ saved: false }),
  },
  backup: {
    export: async () => ({
      saved: false,
      path: '备份需要桌面版',
    }),
    import: async () => ({ saved: false }),
    list: async () => [],
    create: async () => null,
    openFolder: async () => undefined,
  },
  update: {
    check: async (feedUrl) => ({
      status: normalizeFeedUrl(feedUrl) ? 'error' : 'not-configured',
      currentVersion: 'development',
      ...(normalizeFeedUrl(feedUrl) ? { message: 'Update checks require the desktop app' } : {}),
    }),
    download: async () => ({ saved: false, message: '下载更新需要桌面版' }),
    launch: async () => {
      throw new Error('安装更新需要桌面版')
    },
    onProgress: () => () => undefined,
  },
  activity: {
    list: async () => readBrowserActivity(),
  },
  ai: {
    getConfig: async () => toBrowserAiView(readBrowserAiConfig()),
    saveConfig: async (patch) => toBrowserAiView(writeBrowserAiConfig(patch)),
    test: async () => ({ ok: false, code: 'desktopOnly' as const, message: 'AI requests require the desktop app' }),
    chat: (request) => browserAiChat(request),
    cancel: async (requestId) => {
      browserAiControllers.get(requestId)?.abort()
    },
    // Browser mode has no agent loop: a tool call can never be parked here.
    approve: async () => undefined,
    organizeNow: async () => ({ ok: false, status: 'error' as const, message: 'AI 自动整理需要桌面版' }),
    onEvent: (handler) => {
      const listener = (event: Event): void => {
        const detail = (event as CustomEvent<unknown>).detail
        if (detail && typeof detail === 'object') handler(detail as Parameters<typeof handler>[0])
      }
      window.addEventListener(AI_EVENT, listener)
      return () => window.removeEventListener(AI_EVENT, listener)
    },
    onDocumentsChanged: () => () => undefined,
    // Browser mode keeps conversations and templates in localStorage, so the
    // desktop-shaped bridge must not silently drop them.
    loadConversations: async () => {
      try {
        return JSON.parse(localStorage.getItem(BROWSER_CONVERSATIONS_KEY) ?? '[]')
      } catch {
        return []
      }
    },
    saveConversations: async (data) => {
      localStorage.setItem(BROWSER_CONVERSATIONS_KEY, JSON.stringify(data))
    },
    loadTemplates: async () => {
      try {
        return JSON.parse(localStorage.getItem(BROWSER_TEMPLATES_KEY) ?? '[]')
      } catch {
        return []
      }
    },
    saveTemplates: async (data) => {
      localStorage.setItem(BROWSER_TEMPLATES_KEY, JSON.stringify(data))
    },
  },
  workspace: {
    pick: async () => null,
    reveal: async () => undefined,
  },
  window: {
    setCloseGuard: async () => undefined,
    onCloseRequested: () => () => undefined,
  },
}

export function getShizhiApi(): ShizhiApi {
  return window.shizhi ?? browserApi
}

/** Used by the store after a successful save in browser mode. */
export function recordBrowserActivity(kind: 'document' | 'journal', characters: number): void {
  if (window.shizhi) return
  try {
    const activity = readBrowserActivity()
    const key = localDayKey(new Date())
    const day = activity.days[key] ?? { edits: 0, journals: 0, characters: 0 }
    activity.days[key] = {
      edits: day.edits + 1,
      journals: day.journals + (kind === 'journal' ? 1 : 0),
      characters: day.characters + Math.max(0, characters),
    }
    localStorage.setItem(ACTIVITY_KEY, JSON.stringify({ ...activity, seeded: true }))
  } catch {
    // Activity is decorative; a failure must never break saving.
  }
}

function readBrowserSavedViews(): SavedSearchView[] {
  try {
    const parsed = JSON.parse(localStorage.getItem(BROWSER_SAVED_VIEWS_KEY) ?? '[]') as unknown
    if (!Array.isArray(parsed)) return []
    return parsed.filter((view): view is SavedSearchView => {
      if (!view || typeof view !== 'object') return false
      const candidate = view as Partial<SavedSearchView>
      return typeof candidate.id === 'string'
        && typeof candidate.name === 'string'
        && typeof candidate.query === 'string'
        && typeof candidate.createdAt === 'string'
    })
  } catch {
    return []
  }
}

function readBrowserSettings(): AppSettings {
  try {
    return normalizeAppSettings(JSON.parse(localStorage.getItem(SETTINGS_KEY) ?? 'null'))
  } catch {
    return { ...DEFAULT_APP_SETTINGS }
  }
}

function writeBrowserSettings(patch: AppSettingsPatch): AppSettings {
  const next = normalizeAppSettings({ ...readBrowserSettings(), ...patch })
  localStorage.setItem(SETTINGS_KEY, JSON.stringify(next))
  return next
}

function readBrowserActivity(): ActivityPayload {
  try {
    const parsed = JSON.parse(localStorage.getItem(ACTIVITY_KEY) ?? 'null') as ActivityPayload | null
    if (!parsed || typeof parsed.days !== 'object' || parsed.days === null) return { days: {}, seeded: false }
    return { days: parsed.days, seeded: parsed.seeded === true }
  } catch {
    return { days: {}, seeded: false }
  }
}

/**
 * Browser-mode AI: the same request shape as the main process, but a direct
 * `fetch` from the page. Half of the point of the desktop app is that the key
 * stays out of the renderer; this path exists so `pnpm dev` can preview the
 * assistant, and it is what the settings page reports as "desktop only".
 */
const browserAiControllers = new Map<string, AbortController>()

function readBrowserAiConfig(): AiProviderConfig {
  try {
    const stored = JSON.parse(localStorage.getItem(AI_CONFIG_KEY) ?? 'null') as unknown
    return normalizeBrowserAiConfig(stored) ?? { ...DEFAULT_AI_CONFIG }
  } catch {
    return { ...DEFAULT_AI_CONFIG }
  }
}

function normalizeBrowserAiConfig(value: unknown): AiProviderConfig | null {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return null
  const candidate = value as Partial<AiProviderConfig>
  return {
    protocol: candidate.protocol === 'anthropic' ? 'anthropic' : 'openai',
    baseUrl: typeof candidate.baseUrl === 'string' ? candidate.baseUrl.trim() : '',
    apiKey: typeof candidate.apiKey === 'string' ? candidate.apiKey : '',
    model: typeof candidate.model === 'string' ? candidate.model.trim() : '',
    embeddingModel: typeof candidate.embeddingModel === 'string' ? candidate.embeddingModel.trim() : '',
    temperature: typeof candidate.temperature === 'number' ? candidate.temperature : DEFAULT_AI_CONFIG.temperature,
    maxTokens: typeof candidate.maxTokens === 'number' ? candidate.maxTokens : DEFAULT_AI_CONFIG.maxTokens,
    systemPrompt: typeof candidate.systemPrompt === 'string' ? candidate.systemPrompt : '',
  }
}

function toBrowserAiView(config: AiProviderConfig): AiConfigView {
  return {
    protocol: config.protocol,
    baseUrl: config.baseUrl,
    model: config.model,
    embeddingModel: config.embeddingModel,
    temperature: config.temperature,
    maxTokens: config.maxTokens,
    systemPrompt: config.systemPrompt,
    hasApiKey: config.apiKey.length > 0,
  }
}

function writeBrowserAiConfig(patch: AiConfigPatch): AiProviderConfig {
  const current = readBrowserAiConfig()
  const next: AiProviderConfig = {
    ...current,
    ...('protocol' in patch ? { protocol: patch.protocol ?? current.protocol } : {}),
    ...('baseUrl' in patch ? { baseUrl: patch.baseUrl ?? current.baseUrl } : {}),
    ...('model' in patch ? { model: patch.model ?? current.model } : {}),
    ...('embeddingModel' in patch ? { embeddingModel: patch.embeddingModel ?? current.embeddingModel } : {}),
    ...('temperature' in patch ? { temperature: patch.temperature ?? current.temperature } : {}),
    ...('maxTokens' in patch ? { maxTokens: patch.maxTokens ?? current.maxTokens } : {}),
    ...('systemPrompt' in patch ? { systemPrompt: patch.systemPrompt ?? current.systemPrompt } : {}),
    ...('apiKey' in patch && patch.apiKey !== undefined ? { apiKey: patch.apiKey ?? '' } : {}),
  }
  localStorage.setItem(AI_CONFIG_KEY, JSON.stringify(next))
  return next
}

async function browserAiChat(request: AiChatRequest): Promise<AiChatResult> {
  const config = readBrowserAiConfig()
  let text = ''
  let aborted = false
  let error: string | undefined
  let errorCode: AiChatErrorCode | undefined
  const emit = (payload: AiChatEvent): void => {
    if (payload.type === 'delta') text += payload.text
    if (payload.type === 'error') {
      error = payload.message
      errorCode = payload.code
    }
    if (payload.type === 'done' && payload.aborted) aborted = true
    window.dispatchEvent(new CustomEvent(AI_EVENT, { detail: payload }))
  }
  let wire: ReturnType<typeof buildAiChatRequest>
  try {
    wire = buildAiChatRequest(config, request.messages)
  } catch (cause) {
    emit({ requestId: request.requestId, type: 'error', code: 'notConfigured', message: messageOf(cause) })
    return { text, toolCalls: [], aborted, error: messageOf(cause), errorCode: 'notConfigured' }
  }
  const controller = new AbortController()
  browserAiControllers.set(request.requestId, controller)
  try {
    const response = await fetch(wire.url, {
      method: 'POST',
      headers: wire.headers,
      body: JSON.stringify(wire.body),
      signal: controller.signal,
    })
    if (!response.ok) {
      emit({ requestId: request.requestId, type: 'error', code: 'upstream', message: `HTTP ${response.status}` })
      return { text, toolCalls: [], aborted, error: `HTTP ${response.status}`, errorCode: 'upstream' }
    }
    const parser = new AiStreamParser(config.protocol)
    const reader = response.body?.getReader()
    if (!reader) {
      emit({ requestId: request.requestId, type: 'error', code: 'upstream', message: 'Empty response body' })
      return { text, toolCalls: [], aborted, error: 'Empty response body', errorCode: 'upstream' }
    }
    const decoder = new TextDecoder()
    let finished = false
    while (!finished) {
      const { done, value } = await reader.read()
      const events = done ? parser.end() : parser.push(decoder.decode(value, { stream: true }))
      for (const event of events) {
        if (event.type === 'text') emit({ requestId: request.requestId, type: 'delta', text: event.text })
        if (event.type === 'error') emit({ requestId: request.requestId, type: 'error', code: 'upstream', message: event.message })
        if (event.type === 'done' || event.type === 'error') finished = true
      }
      if (done) break
    }
    emit({ requestId: request.requestId, type: 'done' })
    reader.cancel().catch(() => undefined)
  } catch (cause) {
    if (controller.signal.aborted) emit({ requestId: request.requestId, type: 'done', aborted: true })
    else emit({ requestId: request.requestId, type: 'error', code: 'network', message: messageOf(cause) })
  } finally {
    browserAiControllers.delete(request.requestId)
  }
  return { text, toolCalls: [], aborted, ...(error ? { error, errorCode } : {}) }
}

function messageOf(cause: unknown): string {
  return cause instanceof Error ? cause.message : String(cause)
}

function downloadJson(payload: unknown): void {
  const blob = new Blob([JSON.stringify(payload, null, 2)], { type: 'application/json' })
  const url = URL.createObjectURL(blob)
  const anchor = document.createElement('a')
  anchor.href = url
  anchor.download = 'shizhi-export.json'
  anchor.click()
  URL.revokeObjectURL(url)
}

function downloadText(name: string, contents: string): void {
  const blob = new Blob([contents], { type: 'text/markdown;charset=utf-8' })
  const url = URL.createObjectURL(blob)
  const anchor = document.createElement('a')
  anchor.href = url
  anchor.download = name
  anchor.click()
  URL.revokeObjectURL(url)
}

async function pickBrowserFiles(accept?: string): Promise<AttachmentReference[]> {
  return new Promise((resolve) => {
    const input = document.createElement('input')
    input.type = 'file'
    input.multiple = true
    if (accept) input.accept = accept
    input.addEventListener(
      'change',
      () => {
        const files = Array.from(input.files ?? [])
        resolve(
          files.map((file) => ({
            id: crypto.randomUUID(),
            name: file.name,
            mimeType: file.type || 'application/octet-stream',
            size: file.size,
            url: `shizhi-attachment://${encodeURIComponent(file.name)}`,
          })),
        )
      },
      { once: true },
    )
    input.click()
  })
}

export type { DocumentRecord, DocumentSavePayload, SaveReceipt }
