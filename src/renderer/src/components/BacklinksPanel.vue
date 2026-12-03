<script setup lang="ts">
import { onMounted, ref, watch } from 'vue'
import type { BacklinkHit, RecordKind } from '../../../shared/document'
import AppIcon from './AppIcon.vue'
import { getShizhiApi } from '../services/api'
import { useI18n } from '../i18n/useI18n'

const props = defineProps<{
  kind: RecordKind
  recordId: string
}>()
const emit = defineEmits<{
  open: [kind: RecordKind, id: string]
}>()

const { t } = useI18n()
const api = getShizhiApi()
const backlinks = ref<BacklinkHit[]>([])
const expanded = ref(false)

async function load(): Promise<void> {
  if (!props.recordId) {
    backlinks.value = []
    return
  }
  try {
    backlinks.value = await api.knowledge.backlinks(props.kind, props.recordId)
  } catch {
    // A missing or slow backlink read is never worth interrupting editing.
    backlinks.value = []
  }
}

onMounted(load)
watch(() => [props.kind, props.recordId] as const, load)
</script>

<template>
  <section v-if="backlinks.length" class="backlinks" :aria-label="t('backlinks.title')">
    <button type="button" class="backlinks-head" :aria-expanded="expanded" @click="expanded = !expanded">
      <AppIcon name="link" :size="13" />
      <span>{{ t('backlinks.title') }}</span>
      <span class="backlinks-count">{{ backlinks.length }}</span>
      <AppIcon :name="expanded ? 'chevronDown' : 'chevronRight'" :size="12" />
    </button>
    <div v-if="expanded" class="backlinks-list">
      <button
        v-for="hit in backlinks"
        :key="`${hit.kind}:${hit.id}`"
        type="button"
        class="backlink-chip"
        :title="hit.title"
        @click="emit('open', hit.kind, hit.id)"
      >
        <AppIcon :name="hit.kind === 'journal' ? 'journal' : 'library'" :size="12" />
        <span>{{ hit.title }}</span>
        <small v-if="hit.relation === 'promoted'">{{ t('backlinks.promoted') }}</small>
      </button>
    </div>
  </section>
</template>

<style scoped>
.backlinks {
  flex: 0 0 auto;
  flex: 0 0 auto;
  max-height: 112px;
  overflow-y: auto;
  padding: 5px 18px 7px;
  border-top: 1px solid var(--divider-soft);
  background: var(--panel-strong);
  scrollbar-width: thin;
}

.backlinks-head {
  display: flex;
  width: 100%;
  align-items: center;
  gap: 6px;
  padding: 2px 0;
  border: 0;
  background: transparent;
  color: var(--text-secondary);
  cursor: pointer;
  font: inherit;
  font-size: 10.5px;
  font-weight: 600;
  text-align: left;
}

.backlinks-head :last-child {
  margin-left: auto;
}

.backlinks-count {
  display: inline-grid;
  min-width: 16px;
  height: 16px;
  place-items: center;
  padding: 0 4px;
  border-radius: 8px;
  background: var(--accent-faint);
  color: var(--accent-strong);
  font-size: 9px;
}

.backlinks-list {
  display: flex;
  flex-wrap: wrap;
  gap: 5px;
  padding-top: 5px;
}

.backlink-chip {
  display: flex;
  max-width: 260px;
  align-items: center;
  gap: 5px;
  padding: 4px 9px;
  border: 1px solid var(--divider-soft);
  border-radius: 7px;
  background: var(--panel-muted);
  color: var(--text-primary);
  cursor: pointer;
  font: inherit;
  font-size: 10px;
}

.backlink-chip:hover {
  border-color: var(--accent);
  color: var(--accent-strong);
}

.backlink-chip span {
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.backlink-chip small {
  flex: 0 0 auto;
  color: var(--text-tertiary);
  font-size: 8.5px;
}
</style>