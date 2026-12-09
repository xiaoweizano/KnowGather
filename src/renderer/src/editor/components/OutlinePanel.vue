<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, ref, shallowRef, watch } from 'vue'
import type { Editor } from '@tiptap/core'
import AppIcon from '../../components/AppIcon.vue'
import { useI18n } from '../../i18n/useI18n'
import { activeHeadingIndex, collectOutline, outlineLabel, type OutlineItem } from '../../app/outline'

const props = defineProps<{ editor: Editor | null }>()
const emit = defineEmits<{ close: [] }>()

const { t } = useI18n()
const outline = shallowRef<OutlineItem[]>([])
const activeIndex = ref(-1)
let boundEditor: Editor | null = null
let timer: ReturnType<typeof setTimeout> | null = null

const hasOutline = computed(() => outline.value.length > 0)

function handleTransaction({ transaction }: { transaction: { docChanged: boolean } }): void {
  // Selection-only transactions are handled by selectionUpdate below. Avoid
  // serializing the entire editor document for cursor movement and formatting
  // transactions that do not change the document.
  if (transaction.docChanged) scheduleRefresh()
}

function scheduleRefresh(): void {
  if (timer) return
  timer = setTimeout(() => {
    timer = null
    refresh()
  }, 120)
}

function refresh(): void {
  const editor = props.editor
  if (!editor) {
    outline.value = []
    return
  }
  outline.value = collectOutline(editor.getJSON())
  activeIndex.value = activeHeadingIndex(outline.value, editor.state.selection.from)
}

function bindEditor(editor: Editor | null): void {
  if (boundEditor) {
    boundEditor.off('transaction', handleTransaction)
    boundEditor.off('selectionUpdate', handleSelection)
  }
  if (timer) {
    clearTimeout(timer)
    timer = null
  }
  boundEditor = editor
  if (boundEditor) {
    boundEditor.on('transaction', handleTransaction)
    boundEditor.on('selectionUpdate', handleSelection)
  }
  refresh()
}

function handleSelection(): void {
  if (!props.editor) return
  activeIndex.value = activeHeadingIndex(outline.value, props.editor.state.selection.from)
}

watch(() => props.editor, bindEditor, { immediate: true })

onBeforeUnmount(() => {
  bindEditor(null)
  if (timer) clearTimeout(timer)
})

/**
 * Jumps to a heading. `scrollIntoView` is used rather than computing a scroll
 * offset from caret coordinates because the paper is CSS-zoomed, which makes
 * viewport maths unreliable.
 */
async function jumpTo(item: OutlineItem): Promise<void> {
  const editor = props.editor
  if (!editor) return
  const docSize = editor.state.doc.content.size
  const target = Math.min(item.pos + 1, docSize)
  editor.chain().focus().setTextSelection(target).run()
  await nextTick()
  const dom = editor.view.nodeDOM(item.pos)
  if (dom instanceof HTMLElement) dom.scrollIntoView({ block: 'start', behavior: 'smooth' })
}

defineExpose({ refresh })
</script>

<template>
  <aside class="outline-panel" :aria-label="t('editor.outline.title')">
    <header class="outline-header">
      <h2>{{ t('editor.outline.title') }}</h2>
      <button type="button" class="outline-close" :title="t('editor.outline.hide')" @click="emit('close')">
        <AppIcon name="x" :size="13" />
      </button>
    </header>

    <nav v-if="hasOutline" class="outline-list" role="navigation">
      <button
        v-for="(item, index) in outline"
        :key="`${item.pos}-${item.text}`"
        type="button"
        class="outline-item"
        :class="[`level-${item.level}`, { active: index === activeIndex }]"
        :style="{ '--depth': String(item.level - 1) }"
        :title="outlineLabel(item, t('common.unnamed'))"
        @click="jumpTo(item)"
      >
        <span class="outline-marker"><span class="outline-dot" /></span>
        <span class="outline-text">{{ outlineLabel(item, t('common.unnamed')) }}</span>
      </button>
    </nav>
    <p v-else class="outline-empty">{{ t('editor.outline.empty') }}</p>
  </aside>
</template>

<style scoped>
.outline-panel {
  display: flex;
  width: clamp(220px, 22vw, 264px);
  flex: 0 0 clamp(220px, 22vw, 264px);
  flex-direction: column;
  min-height: 0;
  border-left: 1px solid var(--divider-soft);
  background: var(--panel-strong);
}

.outline-header {
  display: flex;
  height: 38px;
  align-items: center;
  justify-content: space-between;
  padding: 0 8px 0 14px;
}

.outline-header h2 {
  margin: 0;
  color: var(--text-secondary);
  font-size: 10.5px;
  font-weight: 700;
  letter-spacing: 0.06em;
  text-transform: uppercase;
}

.outline-close {
  display: grid;
  width: 22px;
  height: 22px;
  place-items: center;
  border: 0;
  border-radius: 6px;
  background: transparent;
  color: var(--text-tertiary);
  cursor: pointer;
}

.outline-close:hover {
  background: var(--panel-muted);
  color: var(--text-primary);
}

.outline-list {
  display: flex;
  min-height: 0;
  flex: 1;
  flex-direction: column;
  gap: 1px;
  overflow-y: auto;
  padding: 4px 8px 16px;
  scrollbar-width: thin;
  scrollbar-color: var(--scrollbar-thumb) transparent;
}

.outline-item {
  display: flex;
  align-items: center;
  gap: 7px;
  padding: 5px 8px 5px calc(8px + var(--depth, 0) * 13px);
  border: 0;
  border-radius: 7px;
  background: transparent;
  color: var(--text-row);
  cursor: pointer;
  font-size: 11.5px;
  text-align: left;
  transition: background var(--motion-fast) var(--ease-out), color var(--motion-fast) var(--ease-out);
}

.outline-item:hover {
  background: var(--panel-muted);
  color: var(--text-primary);
}

.outline-item.level-1 {
  font-size: 12px;
  font-weight: 640;
  color: var(--text-primary);
}

.outline-item.level-2 {
  font-size: 11.5px;
}

.outline-item.level-3 {
  font-size: 11px;
  color: var(--text-secondary);
}

.outline-item.level-4 {
  font-size: 10.5px;
  color: var(--text-secondary);
}

.outline-item.level-5 {
  font-size: 10.5px;
  color: var(--text-row);
}

.outline-item.level-6 {
  font-size: 10px;
  color: var(--text-row);
}

.outline-item.active {
  background: var(--accent-faint);
  color: var(--accent-strong);
  font-weight: 620;
}

.outline-marker {
  display: grid;
  width: 10px;
  flex: 0 0 10px;
  place-items: center;
}

.outline-dot {
  width: 4px;
  height: 4px;
  border-radius: 50%;
  background: currentColor;
  opacity: 0.45;
}

.outline-item.level-1 .outline-dot {
  width: 6px;
  height: 6px;
  opacity: 0.9;
}

.outline-item.level-4 .outline-dot,
.outline-item.level-5 .outline-dot,
.outline-item.level-6 .outline-dot {
  width: 3px;
  height: 3px;
  opacity: 0.4;
}

.outline-item.level-3 .outline-dot {
  opacity: 0.55;
}

.outline-text {
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.outline-empty {
  margin: 8px 14px;
  color: var(--text-tertiary);
  font-size: 10.5px;
  line-height: 1.6;
}

/* On compact windows the outline becomes an overlay instead of disappearing.
   The status-bar toggle remains available, while the writing canvas keeps its
   full width underneath the panel. */
@media (max-width: 1180px) {
  .outline-panel {
    position: absolute;
    top: 0;
    right: 0;
    bottom: 0;
    z-index: 12;
    width: min(264px, 42vw);
    min-width: 208px;
    flex: 0 0 auto;
    border-left: 1px solid var(--border-soft);
    box-shadow: var(--shadow-float);
  }
}

@media (max-width: 640px) {
  .outline-panel {
    width: min(248px, 62vw);
    min-width: 190px;
  }
}
</style>
