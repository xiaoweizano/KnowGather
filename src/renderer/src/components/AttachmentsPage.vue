<script setup lang="ts">
import { computed, onMounted, ref } from 'vue'
import AppIcon from './AppIcon.vue'
import ConfirmDialog from './ConfirmDialog.vue'
import { useI18n } from '../i18n/useI18n'
import { getShizhiApi } from '../services/api'
import type { AttachmentInventoryItem, RecordKind } from '../../../shared/document'

/**
 * Every stored attachment in one grid.
 *
 * The store keeps files under opaque uuid names; what makes them identifiable
 * here is where they are referenced, so each card shows the records that use
 * it and files with no references are offered for cleanup.
 */
const emit = defineEmits<{
  notify: [message: string]
  'open-record': [kind: RecordKind, id: string]
}>()

const api = getShizhiApi()
const { t, locale } = useI18n()

const loading = ref(false)
const error = ref<string | null>(null)
const items = ref<AttachmentInventoryItem[]>([])
const onlyOrphans = ref(false)
const confirmOpen = ref(false)
const busy = ref(false)

const orphans = computed(() => items.value.filter((item) => !item.usedBy.length))
const visible = computed(() => (onlyOrphans.value ? orphans.value : items.value))
const totalSize = computed(() => items.value.reduce((sum, item) => sum + item.size, 0))
const orphanSize = computed(() => orphans.value.reduce((sum, item) => sum + item.size, 0))

onMounted(() => {
  void reload()
})

async function reload(): Promise<void> {
  if (loading.value) return
  loading.value = true
  error.value = null
  try {
    items.value = await api.attachments.listInventory()
  } catch (cause) {
    error.value = cause instanceof Error ? cause.message : String(cause)
  } finally {
    loading.value = false
  }
}

function isImage(item: AttachmentInventoryItem): boolean {
  return item.mimeType.startsWith('image/')
}

function formatSize(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`
  return `${(bytes / 1024 / 1024).toFixed(1)} MB`
}

function formatWhen(value: string): string {
  const date = new Date(value)
  if (Number.isNaN(date.getTime())) return ''
  return date.toLocaleDateString(locale.value === 'en-US' ? 'en-US' : 'zh-CN')
}

async function confirmDelete(): Promise<void> {
  confirmOpen.value = false
  if (busy.value) return
  busy.value = true
  try {
    const removed = await api.attachments.deleteOrphans(orphans.value.map((item) => item.url))
    emit('notify', t('attachments.deleted', { count: removed }))
    await reload()
  } catch (cause) {
    emit('notify', cause instanceof Error ? cause.message : String(cause))
  } finally {
    busy.value = false
  }
}
</script>

<template>
  <section class="attachments-pane" :aria-label="t('attachments.aria')">
    <header class="attachments-head">
      <div>
        <h1>{{ t('attachments.title') }}</h1>
        <p>{{ t('attachments.hint', { count: items.length, size: formatSize(totalSize), orphans: orphans.length }) }}</p>
      </div>
      <div class="attachments-tools">
        <button
          type="button"
          class="attachments-filter"
          :class="{ on: onlyOrphans }"
          @click="onlyOrphans = !onlyOrphans"
        >
          {{ onlyOrphans ? t('attachments.filterAll') : t('attachments.filterOrphans', { count: orphans.length, size: formatSize(orphanSize) }) }}
        </button>
        <button
          type="button"
          class="attachments-cleanup"
          :disabled="!orphans.length || busy"
          @click="confirmOpen = true"
        >
          {{ t('attachments.deleteOrphans') }}
        </button>
        <button type="button" class="attachments-refresh" :title="t('common.retry')" @click="reload()">
          <AppIcon name="retry" :size="14" />
        </button>
      </div>
    </header>

    <div v-if="loading && !items.length" class="attachments-state">
      <span class="attachments-mark">{{ t('document.brandLetter') }}</span>
      <span>{{ t('library.loading') }}</span>
    </div>

    <div v-else-if="error" class="attachments-state" role="alert">
      <AppIcon name="info" :size="22" />
      <strong>{{ t('library.loadErrorTitle') }}</strong>
      <span>{{ error }}</span>
      <button type="button" @click="reload()">{{ t('library.retryLoad') }}</button>
    </div>

    <div v-else-if="!visible.length" class="attachments-state">
      <AppIcon name="attachment" :size="24" />
      <strong>{{ t('attachments.emptyTitle') }}</strong>
      <span>{{ t('attachments.emptyHint') }}</span>
    </div>

    <div v-else class="attachments-grid">
      <article v-for="item in visible" :key="item.url" class="attachments-card" :class="{ orphan: !item.usedBy.length }">
        <div class="attachments-preview">
          <img v-if="isImage(item)" :src="item.url" loading="lazy" alt="" />
          <AppIcon v-else name="file" :size="30" />
        </div>
        <div class="attachments-meta">
          <span class="attachments-size">{{ formatSize(item.size) }}</span>
          <span class="attachments-date">{{ formatWhen(item.modifiedAt) }}</span>
          <span v-if="!item.usedBy.length" class="attachments-orphan">{{ t('attachments.orphan') }}</span>
          <span v-else class="attachments-refs">{{ t('attachments.refCount', { count: item.usedBy.length }) }}</span>
        </div>
        <div class="attachments-usage">
          <button
            v-for="ref in item.usedBy"
            :key="`${ref.kind}-${ref.id}`"
            type="button"
            class="attachments-ref"
            :title="t('attachments.openRecord')"
            @click="emit('open-record', ref.kind, ref.id)"
          >
            <span class="attachments-ref-kind" :class="ref.kind">{{ ref.kind === 'document' ? t('tasks.document') : t('tasks.journal') }}</span>
            <span class="attachments-ref-title">{{ ref.title }}</span>
          </button>
        </div>
        <div class="attachments-actions">
          <button type="button" @click="api.attachments.open(item.url)">{{ t('attachments.open') }}</button>
          <button type="button" @click="api.attachments.saveAs(item.url)">{{ t('attachments.saveAs') }}</button>
        </div>
      </article>
    </div>

    <ConfirmDialog
      :open="confirmOpen"
      :title="t('attachments.deleteConfirmTitle', { count: orphans.length, size: formatSize(orphanSize) })"
      :description="t('attachments.deleteConfirmBody')"
      :confirm-label="t('attachments.deleteOrphans')"
      danger
      @close="confirmOpen = false"
      @confirm="confirmDelete"
    />
  </section>
</template>

<style scoped>
.attachments-pane {
  display: flex;
  min-width: 0;
  flex: 1;
  flex-direction: column;
  gap: 14px;
  padding: 26px 30px;
  overflow-y: auto;
  background: var(--panel-strong);
}

.attachments-head {
  display: flex;
  align-items: flex-start;
  justify-content: space-between;
  gap: 12px;
}

.attachments-head h1 {
  margin: 0;
  color: var(--text-primary);
  font-size: 19px;
}

.attachments-head p {
  margin: 5px 0 0;
  color: var(--text-secondary);
  font-size: 12px;
  line-height: 1.6;
}

.attachments-tools {
  display: flex;
  align-items: center;
  gap: 8px;
}

.attachments-tools button {
  font: inherit;
  font-size: 11px;
  cursor: pointer;
  white-space: nowrap;
}

.attachments-filter {
  padding: 5px 10px;
  border: 1px solid var(--border-soft);
  border-radius: 7px;
  background: var(--panel-muted);
  color: var(--text-secondary);
}

.attachments-filter.on {
  border-color: var(--accent);
  background: var(--accent-soft);
  color: var(--accent-strong);
}

.attachments-cleanup {
  padding: 5px 10px;
  border: 1px solid var(--border-soft);
  border-radius: 7px;
  background: var(--panel-muted);
  color: var(--text-secondary);
}

.attachments-cleanup:hover:not(:disabled) {
  border-color: var(--state-danger-fg);
  color: var(--state-danger-fg);
}

.attachments-cleanup:disabled {
  cursor: default;
  opacity: 0.5;
}

.attachments-refresh {
  display: grid;
  width: 30px;
  height: 30px;
  place-items: center;
  border: 1px solid var(--border-soft);
  border-radius: 8px;
  background: var(--panel-muted);
  color: var(--text-secondary);
}

.attachments-grid {
  display: grid;
  grid-template-columns: repeat(auto-fill, minmax(190px, 1fr));
  gap: 12px;
}

.attachments-card {
  display: flex;
  flex-direction: column;
  gap: 8px;
  padding: 10px;
  border: 1px solid var(--border-soft);
  border-radius: 11px;
  background: var(--panel-muted);
}

.attachments-card.orphan {
  border-style: dashed;
}

.attachments-preview {
  display: grid;
  height: 108px;
  place-items: center;
  overflow: hidden;
  border-radius: 8px;
  background: var(--panel-strong);
  color: var(--text-tertiary);
}

.attachments-preview img {
  max-width: 100%;
  max-height: 100%;
  object-fit: contain;
}

.attachments-meta {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 4px 8px;
  font-size: 11px;
}

.attachments-size {
  color: var(--text-primary);
  font-weight: 650;
  font-variant-numeric: tabular-nums;
}

.attachments-date {
  color: var(--text-tertiary);
}

.attachments-orphan {
  padding: 1px 6px;
  border-radius: 5px;
  background: var(--panel-strong);
  color: var(--state-danger-fg, var(--text-secondary));
  font-size: 10px;
  font-weight: 650;
}

.attachments-refs {
  color: var(--text-tertiary);
}

.attachments-usage {
  display: flex;
  flex-direction: column;
  gap: 3px;
  min-height: 0;
}

.attachments-ref {
  display: flex;
  align-items: center;
  gap: 6px;
  min-width: 0;
  padding: 3px 6px;
  border: 0;
  border-radius: 6px;
  background: transparent;
  cursor: pointer;
  font: inherit;
  font-size: 11px;
  text-align: left;
}

.attachments-ref:hover {
  background: var(--panel-strong);
}

.attachments-ref-kind {
  flex: 0 0 auto;
  padding: 1px 5px;
  border-radius: 5px;
  font-size: 9px;
  font-weight: 650;
}

.attachments-ref-kind.document {
  background: var(--accent-soft);
  color: var(--accent-strong);
}

.attachments-ref-kind.journal {
  background: var(--panel-strong);
  color: var(--text-secondary);
}

.attachments-ref-title {
  overflow: hidden;
  color: var(--text-secondary);
  text-overflow: ellipsis;
  white-space: nowrap;
}

.attachments-actions {
  display: flex;
  gap: 6px;
}

.attachments-actions button {
  flex: 1;
  padding: 4px 0;
  border: 1px solid var(--border-soft);
  border-radius: 7px;
  background: var(--panel-strong);
  color: var(--text-secondary);
  cursor: pointer;
}

.attachments-actions button:hover {
  border-color: var(--accent);
  color: var(--accent-strong);
}

.attachments-state {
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

.attachments-state strong {
  color: var(--text-primary);
  font-size: 14px;
}

.attachments-state span {
  max-width: 420px;
  line-height: 1.6;
}

.attachments-state .attachments-mark {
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

.attachments-state button {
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
