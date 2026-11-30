<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, onMounted, ref } from 'vue'
import AppIcon from './AppIcon.vue'
import ConfirmDialog from './ConfirmDialog.vue'
import { useDocumentStore } from '../stores/document'
import { useI18n } from '../i18n/useI18n'
import { formatKnowledgeUpdatedAt } from '../app/knowledgeView'
import type { RecordKind } from '../../../shared/document'

/**
 * Deleted records, kept until they expire or are purged.
 *
 * The repository tombstones records instead of erasing them, which is what
 * makes recovery possible after an accidental delete; this view is the only
 * place that reaches them.
 */
const emit = defineEmits<{
  open: [kind: RecordKind, id: string]
  notify: [message: string]
}>()

const documentStore = useDocumentStore()
const { t, locale } = useI18n()

const entries = computed(() => [
  ...documentStore.deletedDocuments.map((record) => ({ kind: 'document' as const, record })),
  ...documentStore.deletedJournals.map((record) => ({ kind: 'journal' as const, record })),
].sort((left, right) => String(right.record.deletedAt).localeCompare(String(left.record.deletedAt))))

const busyId = ref<string | null>(null)
const purgeTarget = ref<{ kind: RecordKind; id: string; title: string } | null>(null)

onMounted(() => {
  void documentStore.refreshTrash()
})

onBeforeUnmount(() => {
  purgeTarget.value = null
})

function deletedAt(value: string | null): string {
  if (!value) return ''
  return formatKnowledgeUpdatedAt(value, new Date(), locale.value)
}

async function restore(kind: RecordKind, id: string, title: string): Promise<void> {
  if (busyId.value) return
  busyId.value = id
  try {
    const ok = await documentStore.restoreRecord(kind, id)
    emit('notify', ok ? t('trash.restored', { name: title }) : (documentStore.error ?? t('common.pleaseRetry')))
  } finally {
    busyId.value = null
  }
}

async function confirmPurge(): Promise<void> {
  const target = purgeTarget.value
  if (!target) return
  purgeTarget.value = null
  const ok = await documentStore.purgeRecord(target.kind, target.id)
  emit('notify', ok ? t('trash.purged') : (documentStore.error ?? t('common.pleaseRetry')))
  await nextTick()
}
</script>

<template>
  <section class="trash-pane" :aria-label="t('trash.aria')">
    <header class="trash-head">
      <div>
        <h1>{{ t('trash.title') }}</h1>
        <p>{{ t('trash.emptyHint') }}</p>
      </div>
      <button type="button" class="trash-refresh" :title="t('common.retry')" @click="documentStore.refreshTrash()">
        <AppIcon name="retry" :size="14" />
      </button>
    </header>

    <div v-if="!entries.length" class="trash-empty">
      <AppIcon name="trash" :size="24" />
      <strong>{{ t('trash.empty') }}</strong>
      <span>{{ t('trash.emptyHint') }}</span>
    </div>

    <ul v-else class="trash-list">
      <li v-for="entry in entries" :key="`${entry.kind}-${entry.record.id}`" class="trash-item">
        <span class="trash-kind" :class="entry.kind">
          {{ entry.kind === 'document' ? t('trash.document') : t('trash.journal') }}
        </span>
        <div class="trash-copy">
          <strong>{{ entry.record.title }}</strong>
          <small>{{ t('trash.deletedAt', { time: deletedAt(entry.record.deletedAt) }) }}</small>
        </div>
        <div class="trash-actions">
          <button type="button" :disabled="busyId === entry.record.id" @click="restore(entry.kind, entry.record.id, entry.record.title)">
            {{ t('trash.restore') }}
          </button>
          <button
            type="button"
            class="purge"
            :disabled="busyId === entry.record.id"
            @click="purgeTarget = { kind: entry.kind, id: entry.record.id, title: entry.record.title }"
          >
            {{ t('trash.purge') }}
          </button>
        </div>
      </li>
    </ul>

    <ConfirmDialog
      :open="purgeTarget !== null"
      :title="purgeTarget ? t('trash.purgeConfirmTitle', { name: purgeTarget.title }) : ''"
      :description="t('trash.purgeConfirmBody')"
      :confirm-label="t('trash.purge')"
      danger
      @close="purgeTarget = null"
      @confirm="confirmPurge"
    />
  </section>
</template>

<style scoped>
.trash-pane {
  display: flex;
  min-width: 0;
  flex: 1;
  flex-direction: column;
  gap: 14px;
  padding: 26px 30px;
  overflow-y: auto;
  background: var(--panel-strong);
}

.trash-head {
  display: flex;
  align-items: flex-start;
  justify-content: space-between;
  gap: 12px;
}

.trash-head h1 {
  margin: 0;
  color: var(--text-primary);
  font-size: 19px;
}

.trash-head p {
  margin: 5px 0 0;
  max-width: 520px;
  color: var(--text-secondary);
  font-size: 12px;
  line-height: 1.6;
}

.trash-refresh {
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

.trash-list {
  display: flex;
  flex-direction: column;
  gap: 8px;
  margin: 0;
  padding: 0;
  list-style: none;
}

.trash-item {
  display: flex;
  align-items: center;
  gap: 12px;
  padding: 11px 14px;
  border: 1px solid var(--border-soft);
  border-radius: 11px;
  background: var(--panel-muted);
}

.trash-kind {
  flex: 0 0 auto;
  padding: 2px 7px;
  border-radius: 6px;
  font-size: 10px;
  font-weight: 650;
}

.trash-kind.document {
  background: var(--accent-soft);
  color: var(--accent-strong);
}

.trash-kind.journal {
  background: var(--panel-strong);
  color: var(--state-info-fg, var(--text-secondary));
}

.trash-copy {
  display: flex;
  min-width: 0;
  flex: 1;
  flex-direction: column;
  gap: 2px;
}

.trash-copy strong {
  overflow: hidden;
  color: var(--text-primary);
  font-size: 13px;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.trash-copy small {
  color: var(--text-tertiary);
  font-size: 11px;
}

.trash-actions {
  display: flex;
  gap: 6px;
}

.trash-actions button {
  padding: 5px 10px;
  border: 1px solid var(--border-soft);
  border-radius: 7px;
  background: var(--panel-strong);
  color: var(--text-secondary);
  cursor: pointer;
  font: inherit;
  font-size: 11px;
  white-space: nowrap;
}

.trash-actions button:hover:not(:disabled) {
  border-color: var(--accent);
  color: var(--accent-strong);
}

.trash-actions .purge:hover:not(:disabled) {
  border-color: var(--state-danger-fg);
  color: var(--state-danger-fg);
}

.trash-actions button:disabled {
  cursor: wait;
  opacity: 0.6;
}

.trash-empty {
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

.trash-empty strong {
  color: var(--text-primary);
  font-size: 14px;
}
</style>
