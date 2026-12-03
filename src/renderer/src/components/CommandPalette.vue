<script setup lang="ts">
import { computed, nextTick, ref, watch } from 'vue'
import AppIcon from './AppIcon.vue'
import { useDocumentStore } from '../stores/document'
import { useUiStore } from '../stores/ui'
import { useI18n } from '../i18n/useI18n'
import { getShizhiApi } from '../services/api'
import { formatKnowledgeUpdatedAt } from '../app/knowledgeView'
import type { NavigationKey } from '../app/knowledgeNavigation'

/**
 * Ctrl+P: everything reachable by typing.
 *
 * Records come from the already-loaded lists, pages and commands are static,
 * and matching is a plain case-insensitive substring over label and hint —
 * the same trade-off the full-text search makes for CJK text.
 */
const props = defineProps<{ open: boolean }>()

const emit = defineEmits<{
  close: []
  navigate: [key: NavigationKey]
  'open-record': [kind: 'document' | 'journal', id: string]
  'open-day': [dayKey: string]
  notify: [message: string]
  action: [command: 'new-document' | 'quick-capture' | 'import' | 'organize']
}>()

const documentStore = useDocumentStore()
const ui = useUiStore()
const { t, locale } = useI18n()
const api = getShizhiApi()

const query = ref('')
const activeIndex = ref(0)
const input = ref<HTMLInputElement | null>(null)

interface PaletteItem {
  key: string
  group: 'commands' | 'pages' | 'documents' | 'journals'
  label: string
  hint?: string
  icon: string
  run(): void | Promise<void>
}

async function flushOpenEditor(): Promise<void> {
  // The palette can jump anywhere from anywhere; landing the editor's copy
  // first keeps an autosave from writing over what comes next.
  await documentStore.saveNow()
  await documentStore.saveJournalNow()
}

const pages: Array<{ key: NavigationKey; labelKey: string; icon: string }> = [
  { key: 'home', labelKey: 'nav.home', icon: 'home' },
  { key: 'journal', labelKey: 'nav.journal', icon: 'journal' },
  { key: 'library', labelKey: 'nav.library', icon: 'library' },
  { key: 'tasks', labelKey: 'nav.tasks', icon: 'checkSquare' },
  { key: 'attachments', labelKey: 'nav.attachments', icon: 'attachment' },
  { key: 'assistant', labelKey: 'nav.assistant', icon: 'sparkles' },
  { key: 'trash', labelKey: 'nav.trash', icon: 'trash' },
  { key: 'settings', labelKey: 'nav.settings', icon: 'settings' },
]

const commands = computed<PaletteItem[]>(() => [
  {
    key: 'cmd-new-document',
    group: 'commands',
    label: t('shortcuts.newDocument'),
    hint: t('shortcuts.newDocument'),
    icon: 'filePlus',
    run: () => emit('action', 'new-document'),
  },
  {
    key: 'cmd-capture',
    group: 'commands',
    label: t('palette.cmd.capture'),
    icon: 'edit',
    run: () => emit('action', 'quick-capture'),
  },
  {
    key: 'cmd-import',
    group: 'commands',
    label: t('home.importDocuments'),
    icon: 'attachment',
    run: () => emit('action', 'import'),
  },
  {
    key: 'cmd-organize',
    group: 'commands',
    label: t('palette.cmd.organize'),
    icon: 'sparkles',
    run: async () => {
      emit('action', 'organize')
    },
  },
  {
    key: 'cmd-theme',
    group: 'commands',
    label: t('shortcuts.toggleTheme'),
    icon: 'sunMoon',
    run: () => ui.toggleTheme(),
  },
  {
    key: 'cmd-focus',
    group: 'commands',
    label: t('shortcuts.focusMode'),
    icon: 'focus',
    run: () => ui.toggleFocusMode(),
  },
  {
    key: 'cmd-backup',
    group: 'commands',
    label: t('palette.cmd.backup'),
    icon: 'copy',
    run: async () => {
      const result = await api.backup.create().catch(() => null)
      emit('notify', result ? t('palette.backupDone') : t('palette.backupFailed'))
    },
  },
])

const items = computed<PaletteItem[]>(() => {
  const needle = query.value.trim().toLocaleLowerCase('zh-CN')
  const recordItems: PaletteItem[] = [
    ...documentStore.documents.slice(0, 40).map((document) => ({
      key: `doc-${document.id}`,
      group: 'documents' as const,
      label: document.title,
      hint: document.tags.join(' · ') || formatKnowledgeUpdatedAt(document.updatedAt, new Date(), locale.value),
      icon: 'file',
      run: async () => {
        await flushOpenEditor()
        emit('open-record', 'document', document.id)
      },
    })),
    ...documentStore.journals.slice(0, 20).map((journal) => ({
      key: `journal-${journal.id}`,
      group: 'journals' as const,
      label: journal.title,
      hint: formatKnowledgeUpdatedAt(journal.createdAt, new Date(), locale.value),
      icon: 'journal',
      run: async () => {
        await flushOpenEditor()
        emit('open-record', 'journal', journal.id)
      },
    })),
  ]
  const pageItems: PaletteItem[] = pages.map((page) => ({
    key: `page-${page.key}`,
    group: 'pages' as const,
    label: t(page.labelKey),
    icon: page.icon,
    run: () => emit('navigate', page.key),
  }))
  const everything = [...commands.value, ...pageItems, ...recordItems]
  if (!needle) return everything.slice(0, 24)
  return everything
    .filter((item) => `${item.label}\n${item.hint ?? ''}`.toLocaleLowerCase('zh-CN').includes(needle))
    .slice(0, 24)
})

const grouped = computed(() => {
  const order: Array<PaletteItem['group']> = ['commands', 'pages', 'documents', 'journals']
  return order
    .map((group) => ({ group, items: items.value.filter((item) => item.group === group) }))
    .filter((section) => section.items.length)
})

watch(() => props.open, async (open) => {
  if (!open) return
  query.value = ''
  activeIndex.value = 0
  await nextTick()
  input.value?.focus()
})

watch(items, () => {
  activeIndex.value = 0
})

function move(delta: number): void {
  const count = items.value.length
  if (!count) return
  activeIndex.value = (activeIndex.value + delta + count) % count
}

function choose(item: PaletteItem): void {
  emit('close')
  void item.run()
}

function onKeydown(event: KeyboardEvent): void {
  if (event.key === 'ArrowDown') {
    event.preventDefault()
    move(1)
  } else if (event.key === 'ArrowUp') {
    event.preventDefault()
    move(-1)
  } else if (event.key === 'Enter') {
    event.preventDefault()
    const item = items.value[activeIndex.value]
    if (item) choose(item)
  } else if (event.key === 'Escape') {
    event.preventDefault()
    emit('close')
  }
}
</script>

<template>
  <Teleport to="body">
    <div v-if="open" class="palette-overlay" @pointerdown.self="emit('close')">
      <div class="palette" role="dialog" aria-modal="true" :aria-label="t('palette.aria')">
        <div class="palette-input-row">
          <AppIcon name="search" :size="15" />
          <input
            ref="input"
            v-model="query"
            class="palette-input"
            type="text"
            :placeholder="t('palette.placeholder')"
            :aria-label="t('palette.placeholder')"
            @keydown="onKeydown"
          />
        </div>

        <div v-if="!grouped.length" class="palette-empty">{{ t('palette.noResults') }}</div>

        <div v-else class="palette-list">
          <section v-for="section in grouped" :key="section.group">
            <div class="palette-group">{{ t(`palette.group.${section.group}`) }}</div>
            <button
              v-for="item in section.items"
              :key="item.key"
              type="button"
              class="palette-item"
              :class="{ active: items[activeIndex]?.key === item.key }"
              @click="choose(item)"
              @pointerenter="activeIndex = items.findIndex((candidate) => candidate.key === item.key)"
            >
              <AppIcon :name="item.icon" :size="14" />
              <span class="palette-label">{{ item.label }}</span>
              <small v-if="item.hint">{{ item.hint }}</small>
            </button>
          </section>
        </div>

        <footer class="palette-foot">{{ t('palette.hintKeys') }}</footer>
      </div>
    </div>
  </Teleport>
</template>

<style scoped>
.palette-overlay {
  position: fixed;
  inset: 0;
  z-index: 300;
  display: flex;
  justify-content: center;
  padding: 10vh 16px 0;
  background: color-mix(in srgb, var(--panel-bg) 45%, transparent);
  backdrop-filter: blur(2px);
}

.palette {
  display: flex;
  flex-direction: column;
  width: min(560px, 100%);
  max-height: 62vh;
  overflow: hidden;
  border: 1px solid var(--border-soft);
  border-radius: 13px;
  background: var(--panel-strong);
  box-shadow: var(--shadow-float);
}

.palette-input-row {
  display: flex;
  align-items: center;
  gap: 9px;
  padding: 12px 14px;
  border-bottom: 1px solid var(--border-soft);
  color: var(--text-tertiary);
}

.palette-input {
  flex: 1;
  border: 0;
  background: transparent;
  color: var(--text-primary);
  font: inherit;
  font-size: 14px;
  outline: none;
}

.palette-input::placeholder {
  color: var(--text-tertiary);
}

.palette-list {
  flex: 1;
  overflow-y: auto;
  padding: 6px 6px 10px;
}

.palette-group {
  padding: 9px 10px 4px;
  color: var(--text-tertiary);
  font-size: 10px;
  font-weight: 650;
  letter-spacing: 0.05em;
}

.palette-item {
  display: flex;
  align-items: center;
  gap: 9px;
  width: 100%;
  padding: 8px 10px;
  border: 0;
  border-radius: 8px;
  background: transparent;
  color: var(--text-primary);
  cursor: pointer;
  font: inherit;
  font-size: 12.5px;
  text-align: left;
}

.palette-item.active {
  background: var(--accent-soft);
  color: var(--accent-strong);
}

.palette-item.active small {
  color: var(--accent-strong);
}

.palette-label {
  flex: 1;
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.palette-item small {
  flex: 0 1 auto;
  max-width: 45%;
  overflow: hidden;
  color: var(--text-tertiary);
  font-size: 10.5px;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.palette-empty {
  padding: 28px 0;
  color: var(--text-tertiary);
  font-size: 12px;
  text-align: center;
}

.palette-foot {
  padding: 8px 14px;
  border-top: 1px solid var(--border-soft);
  color: var(--text-tertiary);
  font-size: 10px;
}
</style>
