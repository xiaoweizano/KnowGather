<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, onMounted, ref, watch } from 'vue'
import type { Editor } from '@tiptap/core'
import { computePosition, flip, offset, shift } from '@floating-ui/dom'
import AppIcon from '../../components/AppIcon.vue'
import { useDocumentStore } from '../../stores/document'
import { useI18n } from '../../i18n/useI18n'
import {
  filterWikiTargets,
  type WikiLinkTrigger,
  type WikiTarget,
} from '../core/wikiLinkMenuModel'

const props = defineProps<{
  editor: Editor
  trigger: WikiLinkTrigger
  suppressed?: boolean
}>()
const emit = defineEmits<{
  select: [target: WikiTarget]
  close: []
}>()

const { t } = useI18n()
const store = useDocumentStore()
const menu = ref<HTMLElement | null>(null)
const selectedIndex = ref(0)

const targets = computed<WikiTarget[]>(() => [
  ...store.documents.map((document) => ({
    id: document.id,
    kind: 'document' as const,
    title: document.title,
    updatedAt: document.updatedAt,
  })),
  ...store.journals.map((journal) => ({
    id: journal.id,
    kind: 'journal' as const,
    title: journal.title,
    updatedAt: journal.updatedAt,
  })),
])

const items = computed(() => filterWikiTargets(targets.value, props.trigger.query))

watch(items, () => {
  selectedIndex.value = 0
  void nextTick(positionMenu)
})
watch(() => props.trigger, () => void nextTick(positionMenu), { deep: true })
watch(() => props.suppressed, (suppressed) => {
  if (suppressed) emit('close')
})

onMounted(() => {
  document.addEventListener('keydown', handleKeydown, true)
  void nextTick(positionMenu)
})

onBeforeUnmount(() => {
  document.removeEventListener('keydown', handleKeydown, true)
})

async function positionMenu(): Promise<void> {
  if (!menu.value) return
  const coords = props.editor.view.coordsAtPos(props.trigger.start)
  const virtualElement = {
    getBoundingClientRect: () => ({
      x: coords.left,
      y: coords.top,
      top: coords.top,
      right: coords.right,
      bottom: coords.bottom,
      left: coords.left,
      width: Math.max(1, coords.right - coords.left),
      height: Math.max(1, coords.bottom - coords.top),
    }),
    contextElement: props.editor.view.dom,
  }
  const { x, y, strategy } = await computePosition(virtualElement, menu.value, {
    placement: 'bottom-start',
    strategy: 'fixed',
    middleware: [offset(8), flip({ padding: 8 }), shift({ padding: 8 })],
  })
  menu.value.style.position = strategy
  menu.value.style.left = `${x}px`
  menu.value.style.top = `${y}px`
}

function handleKeydown(event: KeyboardEvent): void {
  if (event.isComposing) return
  if (event.key === 'Escape') {
    event.preventDefault()
    emit('close')
    return
  }
  if (!items.value.length) return
  if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
    event.preventDefault()
    const delta = event.key === 'ArrowDown' ? 1 : -1
    selectedIndex.value = (selectedIndex.value + delta + items.value.length) % items.value.length
    void nextTick(() => menu.value?.querySelector<HTMLElement>('.is-selected')?.scrollIntoView({ block: 'nearest' }))
    return
  }
  if (event.key === 'Enter' || event.key === 'Tab') {
    event.preventDefault()
    const item = items.value[selectedIndex.value]
    if (item) emit('select', item)
  }
}
</script>

<template>
  <div ref="menu" class="wiki-menu" role="listbox" :aria-label="t('wiki.menuAria')">
    <div class="wiki-heading">
      <span>{{ t('wiki.heading') }}</span>
      <kbd>[[</kbd>
    </div>
    <div v-if="items.length" class="wiki-items">
      <button
        v-for="(item, index) in items"
        :key="`${item.kind}:${item.id}`"
        type="button"
        role="option"
        :aria-selected="selectedIndex === index"
        :class="{ 'is-selected': selectedIndex === index }"
        @mousedown.prevent
        @mouseenter="selectedIndex = index"
        @click="emit('select', item)"
      >
        <span class="wiki-icon"><AppIcon :name="item.kind === 'journal' ? 'journal' : 'library'" :size="16" /></span>
        <span class="wiki-copy">
          <strong>{{ item.title }}</strong>
          <small>{{ item.kind === 'journal' ? t('wiki.journal') : t('wiki.document') }}</small>
        </span>
      </button>
    </div>
    <div v-else class="wiki-empty">{{ t('wiki.noResults') }}</div>
  </div>
</template>

<style scoped>
.wiki-menu {
  position: fixed;
  z-index: 91;
  width: 270px;
  padding: 6px;
  border: 1px solid var(--border-soft);
  border-radius: 12px;
  background: var(--panel-strong);
  box-shadow: var(--shadow-float);
}

.wiki-heading {
  display: flex;
  align-items: center;
  justify-content: space-between;
  padding: 5px 8px 7px;
  color: var(--text-tertiary);
  font-size: 9px;
}

.wiki-heading span {
  color: var(--text-secondary);
  font-weight: 700;
  letter-spacing: 0.04em;
}

.wiki-heading kbd {
  font: inherit;
}

.wiki-items {
  max-height: 280px;
  overflow-y: auto;
}

.wiki-items button {
  display: flex;
  width: 100%;
  min-height: 40px;
  align-items: center;
  gap: 9px;
  padding: 5px 8px;
  border: 0;
  border-radius: 8px;
  background: transparent;
  color: var(--text-primary);
  cursor: pointer;
  text-align: left;
}

.wiki-items button:hover,
.wiki-items button.is-selected {
  background: var(--accent-faint);
}

.wiki-icon {
  display: grid;
  width: 28px;
  height: 28px;
  flex: 0 0 auto;
  place-items: center;
  border: 1px solid var(--border-soft);
  border-radius: 8px;
  background: var(--panel-muted);
  color: var(--accent-strong);
}

.wiki-copy {
  display: flex;
  min-width: 0;
  flex-direction: column;
  gap: 2px;
}

.wiki-copy strong {
  overflow: hidden;
  font-size: 11px;
  font-weight: 650;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.wiki-copy small {
  color: var(--text-tertiary);
  font-size: 9px;
}

.wiki-empty {
  padding: 18px 10px;
  color: var(--text-tertiary);
  font-size: 10px;
  text-align: center;
}
</style>