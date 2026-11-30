import { computed, ref } from 'vue'
import { defineStore } from 'pinia'
import { isTiptapDocument, type TiptapDocument } from '../../../shared/document'
import { BUILTIN_JOURNAL_TEMPLATES, CUSTOM_TEMPLATE_TONE, type JournalTemplate } from '../app/journalTemplates'
import { getShizhiApi } from '../services/api'

const LEGACY_STORAGE_KEY = 'shizhi.journal-templates.v1'

interface StoredTemplate {
  id: string
  title: string
  content: TiptapDocument
}

/**
 * User-defined journal templates.
 *
 * Stored in the data folder next to the library: a template is user content,
 * so clearing the browser profile must not lose it. `load()` migrates the
 * localStorage copy from older builds; the upload happens only when the file
 * has nothing yet.
 */
export const useJournalTemplateStore = defineStore('journalTemplates', () => {
  const api = getShizhiApi()
  const userTemplates = ref<StoredTemplate[]>(readLocalTemplates())
  const loaded = ref(false)

  const all = computed<JournalTemplate[]>(() => [
    ...BUILTIN_JOURNAL_TEMPLATES,
    ...userTemplates.value.map((template) => ({
      id: template.id,
      nameKey: null,
      title: template.title,
      icon: 'star',
      tone: CUSTOM_TEMPLATE_TONE,
      descriptionKey: null,
      content: template.content,
    })),
  ])

  const saved = computed<JournalTemplate[]>(() => all.value.slice(BUILTIN_JOURNAL_TEMPLATES.length))

  /** Reads the stored templates; safe to call more than once. */
  async function load(): Promise<void> {
    if (loaded.value) return
    try {
      const stored = parseTemplates(await api.ai.loadTemplates())
      if (stored.length) userTemplates.value = stored
      else if (userTemplates.value.length) persist()
      loaded.value = true
    } catch {
      // A failed read keeps whatever the legacy copy held.
      loaded.value = true
    }
  }

  /** Stores a copy of the current entry as a reusable template. */
  function saveTemplate(title: string, content: TiptapDocument): StoredTemplate | null {
    const name = title.trim()
    if (!name) return null
    const template: StoredTemplate = {
      id: crypto.randomUUID(),
      title: name,
      content: JSON.parse(JSON.stringify(content)) as TiptapDocument,
    }
    userTemplates.value = [...userTemplates.value, template]
    persist()
    return template
  }

  function removeTemplate(id: string): void {
    userTemplates.value = userTemplates.value.filter((template) => template.id !== id)
    persist()
  }

  function persist(): void {
    if (!loaded.value) return
    void api.ai.saveTemplates(userTemplates.value).catch(() => undefined)
  }

  return { userTemplates, all, saved, loaded, load, saveTemplate, removeTemplate }
})

function readLocalTemplates(): StoredTemplate[] {
  if (typeof localStorage === 'undefined') return []
  const raw = localStorage.getItem(LEGACY_STORAGE_KEY)
  if (!raw) return []
  try {
    return parseTemplates(JSON.parse(raw))
  } catch {
    return []
  }
}

/** Validates a stored template list, from either storage location. */
function parseTemplates(raw: unknown): StoredTemplate[] {
  if (!Array.isArray(raw)) return []
  return raw.flatMap((value) => {
    if (typeof value !== 'object' || value === null) return []
    const candidate = value as Record<string, unknown>
    if (typeof candidate.id !== 'string' || typeof candidate.title !== 'string') return []
    if (!isTiptapDocument(candidate.content)) return []
    return [{ id: candidate.id, title: candidate.title, content: candidate.content }]
  })
}
