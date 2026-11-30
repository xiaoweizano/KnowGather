<script setup lang="ts">
import { nextTick, ref, watch } from 'vue'
import AppIcon from './AppIcon.vue'
import ConfirmDialog from './ConfirmDialog.vue'
import { useDocumentStore } from '../stores/document'
import { useI18n } from '../i18n/useI18n'
import { formatKnowledgeUpdatedAt } from '../app/knowledgeView'
import type { RecordKind, RevisionSummary } from '../../../shared/document'

/**
 * Version history for one record.
 *
 * Each save keeps the body it replaced, so this is a plain list of moments the
 * content looked a certain way. Restoring writes the old body as a new save —
 * the version being replaced stays in the list, which makes a restore an
 * ordinary undoable edit rather than a destructive swap.
 */
const props = defineProps<{
  open: boolean
  kind: RecordKind
  id: string
  title: string
}>()

const emit = defineEmits<{ close: []; notify: [message: string] }>()
const documentStore = useDocumentStore()
const { t, locale } = useI18n()

const revisions = ref<RevisionSummary[]>([])
const loading = ref(false)
const error = ref<string | null>(null)
const previewVersion = ref<number | null>(null)
const pendingRestore = ref<RevisionSummary | null>(null)
const restoring = ref(false)
const dialog = ref<HTMLElement | null>(null)

watch(() => props.open, async (open) => {
  if (!open) return
  revisions.value = []
  error.value = null
  previewVersion.value = null
  pendingRestore.value = null
  loading.value = true
  try {
    revisions.value = await documentStore.listRevisions(props.kind, props.id)
  } finally {
    loading.value = false
  }
  await nextTick()
  dialog.value?.focus()
}, { immediate: true })

function savedAt(value: string): string {
  return formatKnowledgeUpdatedAt(value, new Date(), locale.value)
}

async function confirmRestore(): Promise<void> {
  const target = pendingRestore.value
  if (!target || restoring.value) return
  restoring.value = true
  try {
    const ok = await documentStore.restoreRevision(props.kind, props.id, target.version)
    pendingRestore.value = null
    if (ok) {
      emit('notify', t('history.restored'))
      emit('close')
    } else {
      error.value = documentStore.error ?? t('history.restoreFailed')
    }
  } finally {
    restoring.value = false
  }
}

function togglePreview(version: number): void {
  previewVersion.value = previewVersion.value === version ? null : version
}

function handleKeydown(event: KeyboardEvent): void {
  if (!props.open) return
  if (event.key === 'Escape') {
    event.preventDefault()
    if (pendingRestore.value) pendingRestore.value = null
    else emit('close')
  }
}
</script>

<template>
  <Teleport to="body">
    <Transition name="fade">
      <div v-if="props.open" class="history-backdrop" role="presentation" @mousedown.self="emit('close')">
        <section
          ref="dialog"
          class="history-dialog"
          role="dialog"
          aria-modal="true"
          aria-labelledby="history-title"
          tabindex="-1"
          @keydown="handleKeydown"
        >
          <header class="history-head">
            <div>
              <h2 id="history-title">{{ t('history.title') }}</h2>
              <small>{{ props.title }}</small>
            </div>
            <button type="button" class="history-close" :aria-label="t('history.close')" @click="emit('close')">
              <AppIcon name="x" :size="16" />
            </button>
          </header>

          <p v-if="error" class="history-error" role="alert">{{ error }}</p>
          <p v-else-if="loading" class="history-note">{{ t('history.loading') }}</p>
          <div v-else-if="!revisions.length" class="history-empty">
            <AppIcon name="clock" :size="22" />
            <strong>{{ t('history.empty') }}</strong>
            <span>{{ t('history.emptyHint') }}</span>
          </div>

          <ul v-else class="history-list">
            <li v-for="revision in revisions" :key="revision.version" class="history-item">
              <div class="history-item-main">
                <strong>{{ t('history.version', { version: revision.version }) }}</strong>
                <small>{{ t('history.savedAt', { time: savedAt(revision.savedAt) }) }} · {{ t('history.characters', { count: revision.characters }) }}</small>
              </div>
              <div class="history-actions">
                <button type="button" @click="togglePreview(revision.version)">
                  {{ previewVersion === revision.version ? t('history.close') : t('history.preview') }}
                </button>
                <button type="button" class="restore" :disabled="restoring" @click="pendingRestore = revision">
                  {{ t('history.restore') }}
                </button>
              </div>
            </li>
          </ul>
        </section>
      </div>
    </Transition>

    <ConfirmDialog
      :open="pendingRestore !== null"
      :title="pendingRestore ? t('history.restoreConfirmTitle', { version: pendingRestore.version }) : ''"
      :description="t('history.restoreConfirmBody')"
      :confirm-label="t('history.restore')"
      @close="pendingRestore = null"
      @confirm="confirmRestore"
    />
  </Teleport>
</template>

<style scoped>
.history-backdrop {
  position: fixed;
  z-index: 300;
  inset: 0;
  display: grid;
  place-items: center;
  padding: 24px;
  background: rgba(28, 24, 44, 0.32);
  backdrop-filter: blur(2px);
}

.history-dialog {
  display: flex;
  width: min(520px, 100%);
  max-height: min(620px, 84vh);
  flex-direction: column;
  gap: 12px;
  padding: 18px 20px;
  border: 1px solid var(--border-soft);
  border-radius: 14px;
  background: var(--panel-strong);
  box-shadow: var(--shadow-float);
}

.history-dialog:focus {
  outline: none;
}

.history-head {
  display: flex;
  align-items: flex-start;
  justify-content: space-between;
  gap: 12px;
}

.history-head h2 {
  margin: 0;
  color: var(--text-primary);
  font-size: 15px;
}

.history-head small {
  color: var(--text-tertiary);
  font-size: 11px;
}

.history-close {
  display: grid;
  width: 28px;
  height: 28px;
  place-items: center;
  border: 0;
  border-radius: 7px;
  background: transparent;
  color: var(--text-secondary);
  cursor: pointer;
}

.history-close:hover {
  background: var(--panel-muted);
  color: var(--text-primary);
}

.history-list {
  display: flex;
  min-height: 0;
  flex-direction: column;
  gap: 6px;
  margin: 0;
  padding: 0;
  overflow-y: auto;
  list-style: none;
}

.history-item {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 10px;
  padding: 9px 11px;
  border: 1px solid var(--border-soft);
  border-radius: 10px;
  background: var(--panel-muted);
}

.history-item-main {
  display: flex;
  min-width: 0;
  flex-direction: column;
  gap: 2px;
}

.history-item-main strong {
  color: var(--text-primary);
  font-size: 12.5px;
}

.history-item-main small {
  color: var(--text-tertiary);
  font-size: 11px;
}

.history-actions {
  display: flex;
  gap: 6px;
}

.history-actions button {
  padding: 4px 9px;
  border: 1px solid var(--border-soft);
  border-radius: 7px;
  background: var(--panel-strong);
  color: var(--text-secondary);
  cursor: pointer;
  font: inherit;
  font-size: 11px;
  white-space: nowrap;
}

.history-actions button:hover:not(:disabled) {
  border-color: var(--accent);
  color: var(--accent-strong);
}

.history-actions .restore {
  background: var(--accent);
  border-color: var(--accent);
  color: white;
}

.history-actions button:disabled {
  cursor: wait;
  opacity: 0.6;
}

.history-note,
.history-error {
  margin: 0;
  font-size: 12px;
}

.history-note {
  color: var(--text-secondary);
}

.history-error {
  color: var(--state-danger-fg);
}

.history-empty {
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: 6px;
  padding: 26px 12px;
  color: var(--text-tertiary);
  font-size: 11.5px;
  text-align: center;
}

.history-empty strong {
  color: var(--text-primary);
  font-size: 13px;
}

.fade-enter-active,
.fade-leave-active {
  transition: opacity var(--motion-fast, 140ms) ease;
}

.fade-enter-from,
.fade-leave-to {
  opacity: 0;
}
</style>
