<script setup lang="ts">
import { computed, onMounted, ref } from 'vue'
import AppIcon from './AppIcon.vue'
import { useDocumentStore } from '../stores/document'
import { useI18n } from '../i18n/useI18n'
import { getShizhiApi } from '../services/api'
import { formatKnowledgeUpdatedAt } from '../app/knowledgeView'
import type { TaskItemHit } from '../../../shared/document'

/**
 * Every checkbox in the library, in one place.
 *
 * Ticking a box writes through to the record in the main process. When the
 * record is open in the editor, its in-memory copy is flushed first and
 * reloaded after, so the autosave can never write the unticked state back.
 */
const emit = defineEmits<{
  notify: [message: string]
  'open-block': [id: string, blockId: string]
}>()

const api = getShizhiApi()
const documentStore = useDocumentStore()
const { t, locale } = useI18n()

const loading = ref(false)
const error = ref<string | null>(null)
const hits = ref<TaskItemHit[]>([])
const showDone = ref(false)
const busyKey = ref<string | null>(null)

const openCount = computed(() => hits.value.filter((hit) => !hit.checked).length)

const groups = computed(() => {
  const visible = hits.value.filter((hit) => showDone.value || !hit.checked)
  const out: Array<{ key: string; kind: 'document' | 'journal'; id: string; title: string; updatedAt: string; items: TaskItemHit[] }> = []
  for (const hit of visible) {
    const key = `${hit.kind}-${hit.id}`
    const group = out.find((candidate) => candidate.key === key)
    if (group) {
      group.items.push(hit)
      continue
    }
    out.push({ key, kind: hit.kind, id: hit.id, title: hit.title, updatedAt: hit.updatedAt, items: [hit] })
  }
  return out
})

onMounted(() => {
  void reload()
})

async function reload(): Promise<void> {
  if (loading.value) return
  loading.value = true
  error.value = null
  try {
    hits.value = await api.tasks.list()
  } catch (cause) {
    error.value = message(cause)
  } finally {
    loading.value = false
  }
}

function message(cause: unknown): string {
  return cause instanceof Error ? cause.message : String(cause)
}

function rowKey(hit: TaskItemHit): string {
  return `${hit.kind}-${hit.id}-${hit.path.join('.')}`
}

function isOpenRecord(hit: TaskItemHit): boolean {
  return hit.kind === 'document'
    ? documentStore.current?.id === hit.id
    : documentStore.currentJournal?.id === hit.id
}

async function toggle(hit: TaskItemHit): Promise<void> {
  const key = rowKey(hit)
  if (busyKey.value) return
  busyKey.value = key
  try {
    const open = isOpenRecord(hit)
    if (open) {
      // Land the editor's copy first: the toggle saves with the revision it
      // reads, and an unsaved editor change would be silently lost otherwise.
      await documentStore.saveNow()
      await documentStore.saveJournalNow()
    }
    const updated = await api.tasks.toggle(hit.kind, hit.id, hit.path, !hit.checked)
    if (!updated) {
      emit('notify', t('tasks.stale'))
      await reload()
      return
    }
    const index = hits.value.findIndex((candidate) => rowKey(candidate) === key)
    if (index >= 0) hits.value[index] = updated
    if (open) {
      if (hit.kind === 'document') await documentStore.selectDocument(hit.id)
      else await documentStore.selectJournal(hit.id)
    }
  } catch (cause) {
    emit('notify', message(cause) || t('tasks.toggleFailed'))
  } finally {
    busyKey.value = null
  }
}

function updatedLabel(hit: TaskItemHit): string {
  return formatKnowledgeUpdatedAt(hit.updatedAt, new Date(), locale.value)
}
</script>

<template>
  <section class="tasks-pane" :aria-label="t('tasks.aria')">
    <header class="tasks-head">
      <div>
        <h1>{{ t('tasks.title') }}</h1>
        <p>{{ t('tasks.hint', { open: openCount, total: hits.length }) }}</p>
      </div>
      <div class="tasks-tools">
        <button
          type="button"
          class="tasks-toggle"
          :class="{ on: showDone }"
          @click="showDone = !showDone"
        >
          {{ showDone ? t('tasks.hideDone') : t('tasks.showDone') }}
        </button>
        <button type="button" class="tasks-refresh" :title="t('common.retry')" @click="reload()">
          <AppIcon name="retry" :size="14" />
        </button>
      </div>
    </header>

    <div v-if="loading && !hits.length" class="tasks-state">
      <span class="tasks-mark">{{ t('document.brandLetter') }}</span>
      <span>{{ t('library.loading') }}</span>
    </div>

    <div v-else-if="error" class="tasks-state" role="alert">
      <AppIcon name="info" :size="22" />
      <strong>{{ t('library.loadErrorTitle') }}</strong>
      <span>{{ error }}</span>
      <button type="button" @click="reload()">{{ t('library.retryLoad') }}</button>
    </div>

    <div v-else-if="!groups.length" class="tasks-state">
      <AppIcon name="checkSquare" :size="24" />
      <strong>{{ t('tasks.emptyTitle') }}</strong>
      <span>{{ t('tasks.emptyHint') }}</span>
    </div>

    <div v-else class="tasks-groups">
      <section v-for="group in groups" :key="group.key" class="tasks-group">
        <header class="tasks-group-head">
          <span class="tasks-kind" :class="group.kind">
            {{ group.kind === 'document' ? t('tasks.document') : t('tasks.journal') }}
          </span>
          <button type="button" class="tasks-group-title" :title="t('tasks.openRecord')" @click="emit('open-block', group.id, group.items[0]?.blockId ?? '')">
            {{ group.title }}
          </button>
          <small>{{ updatedLabel(group.items[0]!) }}</small>
        </header>
        <ul class="tasks-list">
          <li v-for="item in group.items" :key="rowKey(item)" class="tasks-item" :class="{ done: item.checked }">
            <button
              type="button"
              class="tasks-checkbox"
              role="checkbox"
              :aria-checked="item.checked"
              :disabled="busyKey === rowKey(item)"
              :title="t('tasks.checkToggle')"
              @click="toggle(item)"
            >
              <AppIcon v-if="item.checked" name="check" :size="12" />
            </button>
            <button
              type="button"
              class="tasks-text"
              :disabled="busyKey === rowKey(item) || !item.blockId"
              @click="emit('open-block', item.id, item.blockId)"
            >
              {{ item.text || t('tasks.untitled') }}
            </button>
          </li>
        </ul>
      </section>
    </div>
  </section>
</template>

<style scoped>
.tasks-pane {
  display: flex;
  min-width: 0;
  flex: 1;
  flex-direction: column;
  gap: 14px;
  padding: 26px 30px;
  overflow-y: auto;
  background: var(--panel-strong);
}

.tasks-head {
  display: flex;
  align-items: flex-start;
  justify-content: space-between;
  gap: 12px;
}

.tasks-head h1 {
  margin: 0;
  color: var(--text-primary);
  font-size: 19px;
}

.tasks-head p {
  margin: 5px 0 0;
  color: var(--text-secondary);
  font-size: 12px;
  line-height: 1.6;
}

.tasks-tools {
  display: flex;
  align-items: center;
  gap: 8px;
}

.tasks-toggle {
  padding: 5px 10px;
  border: 1px solid var(--border-soft);
  border-radius: 7px;
  background: var(--panel-muted);
  color: var(--text-secondary);
  cursor: pointer;
  font: inherit;
  font-size: 11px;
  white-space: nowrap;
}

.tasks-toggle.on {
  border-color: var(--accent);
  background: var(--accent-soft);
  color: var(--accent-strong);
}

.tasks-refresh {
  display: grid;
  width: 30px;
  height: 30px;
  place-items: center;
  border: 1px solid var(--border-soft);
  border-radius: 8px;
  background: var(--panel-muted);
  color: var(--text-secondary);
  cursor: pointer;
}

.tasks-groups {
  display: flex;
  flex-direction: column;
  gap: 12px;
}

.tasks-group {
  border: 1px solid var(--border-soft);
  border-radius: 11px;
  background: var(--panel-muted);
  padding: 10px 12px 6px;
}

.tasks-group-head {
  display: flex;
  align-items: center;
  gap: 8px;
  padding-bottom: 7px;
  border-bottom: 1px solid var(--border-soft);
}

.tasks-kind {
  flex: 0 0 auto;
  padding: 2px 7px;
  border-radius: 6px;
  font-size: 10px;
  font-weight: 650;
}

.tasks-kind.document {
  background: var(--accent-soft);
  color: var(--accent-strong);
}

.tasks-kind.journal {
  background: var(--panel-strong);
  color: var(--state-info-fg, var(--text-secondary));
}

.tasks-group-title {
  min-width: 0;
  padding: 0;
  border: 0;
  overflow: hidden;
  background: transparent;
  color: var(--text-primary);
  cursor: pointer;
  font: inherit;
  font-size: 13px;
  font-weight: 650;
  text-align: left;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.tasks-group-title:hover {
  color: var(--accent-strong);
}

.tasks-group-head small {
  margin-left: auto;
  flex: 0 0 auto;
  color: var(--text-tertiary);
  font-size: 11px;
}

.tasks-list {
  display: flex;
  flex-direction: column;
  margin: 0;
  padding: 0;
  list-style: none;
}

.tasks-item {
  display: flex;
  align-items: center;
  gap: 10px;
  padding: 6px 2px;
}

.tasks-item + .tasks-item {
  border-top: 1px solid color-mix(in srgb, var(--border-soft) 55%, transparent);
}

.tasks-checkbox {
  display: grid;
  flex: 0 0 auto;
  width: 17px;
  height: 17px;
  place-items: center;
  border: 1.6px solid var(--border-strong);
  border-radius: 5px;
  background: var(--panel-strong);
  color: white;
  cursor: pointer;
  padding: 0;
}

.tasks-checkbox:hover:not(:disabled) {
  border-color: var(--accent);
}

.tasks-item.done .tasks-checkbox {
  border-color: var(--accent);
  background: var(--accent);
}

.tasks-checkbox:disabled {
  cursor: wait;
  opacity: 0.6;
}

.tasks-text {
  min-width: 0;
  padding: 0;
  border: 0;
  overflow: hidden;
  background: transparent;
  color: var(--text-primary);
  cursor: pointer;
  font: inherit;
  font-size: 12.5px;
  text-align: left;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.tasks-text:hover:not(:disabled) {
  color: var(--accent-strong);
}

.tasks-item.done .tasks-text {
  color: var(--text-tertiary);
  text-decoration: line-through;
}

.tasks-text:disabled {
  cursor: wait;
}

.tasks-state {
  display: flex;
  flex: 1;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  gap: 8px;
  color: var(--text-tertiary);
  font-size: 12px;
  text-align: center;
}

.tasks-state strong {
  color: var(--text-primary);
  font-size: 14px;
}

.tasks-state span {
  max-width: 420px;
  line-height: 1.6;
}

.tasks-state .tasks-mark {
  display: grid;
  width: 42px;
  height: 42px;
  place-items: center;
  border-radius: 12px;
  background: var(--accent-faint);
  color: var(--accent);
  font-size: 17px;
  font-weight: 700;
}

.tasks-state button {
  margin-top: 6px;
  padding: 7px 13px;
  border: 1px solid color-mix(in srgb, var(--accent) 26%, var(--border-soft));
  border-radius: 9px;
  background: var(--accent);
  color: white;
  cursor: pointer;
  font: inherit;
  font-weight: 650;
}
</style>
