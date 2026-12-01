<script setup lang="ts">
import { computed, ref, watch } from 'vue'
import type { DocumentBlockSummary, RecordKind } from '../../../shared/document'
import AppIcon from './AppIcon.vue'
import { useDocumentStore } from '../stores/document'
import { getShizhiApi } from '../services/api'
import { useI18n } from '../i18n/useI18n'

const props = defineProps<{
  open: boolean
  mode: 'link' | 'embed'
}>()
const emit = defineEmits<{
  select: [payload: { kind: RecordKind; docId: string; blockId: string; title: string; text: string }]
  close: []
}>()

const { t } = useI18n()
const store = useDocumentStore()
const api = getShizhiApi()
const query = ref('')
const selected = ref<{ kind: RecordKind; id: string; title: string } | null>(null)
const blocks = ref<DocumentBlockSummary[]>([])
const loading = ref(false)
const blockQuery = ref('')

watch(() => props.open, (open) => {
  if (!open) return
  query.value = ''
  blockQuery.value = ''
  selected.value = null
  blocks.value = []
})

const records = computed(() => {
  const needle = query.value.trim().toLocaleLowerCase('zh-CN')
  const all = [
    ...store.documents.map((document) => ({ kind: 'document' as const, id: document.id, title: document.title, updatedAt: document.updatedAt })),
    ...store.journals.map((journal) => ({ kind: 'journal' as const, id: journal.id, title: journal.title, updatedAt: journal.updatedAt })),
  ]
  return all
    .filter((record) => !needle || record.title.toLocaleLowerCase('zh-CN').includes(needle))
    .sort((left, right) => right.updatedAt.localeCompare(left.updatedAt))
    .slice(0, 12)
})

const visibleBlocks = computed(() => {
  const needle = blockQuery.value.trim().toLocaleLowerCase('zh-CN')
  return blocks.value.filter((block) => !needle || block.text.toLocaleLowerCase('zh-CN').includes(needle))
})

async function openRecord(record: { kind: RecordKind; id: string; title: string }): Promise<void> {
  selected.value = record
  loading.value = true
  blocks.value = []
  try {
    const list = await api.knowledge.blocks(record.kind, record.id)
    blocks.value = list?.blocks ?? []
  } catch {
    blocks.value = []
  } finally {
    loading.value = false
  }
}

function choose(block: DocumentBlockSummary): void {
  if (!selected.value) return
  emit('select', {
    kind: selected.value.kind,
    docId: selected.value.id,
    blockId: block.blockId,
    title: selected.value.title,
    text: block.text,
  })
}
</script>

<template>
  <Teleport to="body">
    <Transition name="fade">
      <div v-if="props.open" class="block-backdrop" role="presentation" @mousedown.self="emit('close')">
        <div class="block-dialog" role="dialog" aria-modal="true" aria-labelledby="block-picker-title">
          <header>
            <span class="block-icon"><AppIcon :name="props.mode === 'embed' ? 'columns' : 'quoteCard'" :size="16" /></span>
            <h2 id="block-picker-title">
              {{ props.mode === 'embed' ? t('blockPicker.embedTitle') : t('blockPicker.linkTitle') }}
            </h2>
            <button type="button" class="block-close" :aria-label="t('common.close')" @click="emit('close')">
              <AppIcon name="x" :size="14" />
            </button>
          </header>

          <template v-if="!selected">
            <input
              v-model="query"
              class="block-search"
              type="search"
              :placeholder="t('blockPicker.recordPlaceholder')"
            />
            <div class="block-list">
              <button
                v-for="record in records"
                :key="`${record.kind}:${record.id}`"
                type="button"
                @click="openRecord(record)"
              >
                <AppIcon :name="record.kind === 'journal' ? 'journal' : 'library'" :size="14" />
                <span>{{ record.title }}</span>
              </button>
              <p v-if="!records.length" class="block-empty">{{ t('blockPicker.noRecords') }}</p>
            </div>
          </template>

          <template v-else>
            <div class="block-selected">
              <button type="button" class="block-back" @click="selected = null">
                <AppIcon name="chevronLeft" :size="13" /> {{ t('blockPicker.back') }}
              </button>
              <strong>{{ selected.title }}</strong>
            </div>
            <input
              v-model="blockQuery"
              class="block-search"
              type="search"
              :placeholder="t('blockPicker.blockPlaceholder')"
            />
            <div class="block-list">
              <button
                v-for="block in visibleBlocks"
                :key="block.blockId"
                type="button"
                class="block-row"
                :class="{ heading: block.type === 'heading' }"
                @click="choose(block)"
              >
                <span>{{ block.text }}</span>
              </button>
              <p v-if="loading" class="block-empty">{{ t('common.loading') }}</p>
              <p v-else-if="!visibleBlocks.length" class="block-empty">{{ t('blockPicker.noBlocks') }}</p>
            </div>
          </template>
        </div>
      </div>
    </Transition>
  </Teleport>
</template>

<style scoped>
.block-backdrop {
  position: fixed;
  z-index: 320;
  inset: 0;
  display: grid;
  place-items: center;
  padding: 24px;
  background: rgba(28, 24, 44, 0.32);
  backdrop-filter: blur(2px);
}

.block-dialog {
  display: flex;
  width: min(480px, 100%);
  max-height: min(560px, 80vh);
  flex-direction: column;
  gap: 9px;
  padding: 18px;
  border: 1px solid var(--border-soft);
  border-radius: 14px;
  background: var(--panel-strong);
  box-shadow: var(--shadow-float);
}

.block-dialog header {
  display: flex;
  align-items: center;
  gap: 9px;
}

.block-icon {
  display: grid;
  width: 30px;
  height: 30px;
  place-items: center;
  border-radius: 9px;
  background: var(--accent-faint);
  color: var(--accent);
}

.block-dialog h2 {
  flex: 1;
  margin: 0;
  font-size: 14px;
}

.block-close {
  display: grid;
  width: 26px;
  height: 26px;
  place-items: center;
  border: 1px solid var(--border-soft);
  border-radius: 7px;
  background: var(--panel-muted);
  color: var(--text-secondary);
  cursor: pointer;
}

.block-search {
  height: 32px;
  padding: 0 9px;
  border: 1px solid var(--border-strong);
  border-radius: 8px;
  outline: none;
  background: var(--panel-muted);
  color: var(--text-primary);
  font: inherit;
  font-size: 11.5px;
}

.block-list {
  min-height: 120px;
  overflow-y: auto;
  border: 1px solid var(--border-soft);
  border-radius: 10px;
  background: var(--panel-muted);
}

.block-list > button {
  display: flex;
  width: 100%;
  align-items: center;
  gap: 8px;
  padding: 8px 10px;
  border: 0;
  border-bottom: 1px solid var(--divider-soft);
  background: transparent;
  color: var(--text-primary);
  cursor: pointer;
  font: inherit;
  font-size: 11px;
  text-align: left;
}

.block-list > button:last-child {
  border-bottom: 0;
}

.block-list > button:hover {
  background: var(--accent-faint);
  color: var(--accent-strong);
}

.block-list .block-row.heading span {
  font-weight: 650;
}

.block-empty {
  margin: 0;
  padding: 24px 10px;
  color: var(--text-tertiary);
  font-size: 10px;
  text-align: center;
}

.block-selected {
  display: flex;
  align-items: center;
  gap: 8px;
  font-size: 11px;
}

.block-back {
  display: flex;
  align-items: center;
  gap: 3px;
  padding: 3px 7px;
  border: 1px solid var(--border-soft);
  border-radius: 7px;
  background: var(--panel-muted);
  color: var(--text-secondary);
  cursor: pointer;
  font: inherit;
  font-size: 9.5px;
}
</style>