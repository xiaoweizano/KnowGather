<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, ref, watch } from 'vue'
import type { Editor } from '@tiptap/core'
import AppIcon from '../../components/AppIcon.vue'
import { useI18n } from '../../i18n/useI18n'
import { collectTextSegments, findMatches, replaceMatches, type FindMatch } from '../core/findReplace'
import { setFindHighlights } from '../extensions/findHighlights'

/**
 * The find-and-replace bar over the editor canvas.
 *
 * Match positions are recomputed against the live document on every query
 * change and after each replacement, rather than cached: an edit anywhere in
 * the document invalidates every position after it, and a stale range would
 * select the wrong text.
 */
const props = defineProps<{ editor: Editor | null }>()
const emit = defineEmits<{ close: [] }>()

const { t } = useI18n()
const query = ref('')
const replacement = ref('')
const caseSensitive = ref(false)
const wholeWord = ref(false)
const showReplace = ref(false)
const activeIndex = ref(0)
const queryInput = ref<HTMLInputElement | null>(null)

const matches = ref<FindMatch[]>([])

const count = computed(() => matches.value.length)
const activeLabel = computed(() => (count.value ? `${activeIndex.value + 1}/${count.value}` : '0/0'))

/** Recomputes matches and keeps the active one pointing at a real hit. */
function refresh(): void {
  const editor = props.editor
  if (!editor || editor.isDestroyed) {
    matches.value = []
    return
  }
  matches.value = findMatches(collectTextSegments(editor.state.doc), {
    query: query.value,
    caseSensitive: caseSensitive.value,
    wholeWord: wholeWord.value,
  })
  if (activeIndex.value >= matches.value.length) activeIndex.value = 0
  setFindHighlights(editor, matches.value, activeIndex.value)
}

/** Selects the active match and scrolls it into view. */
function focusActive(): void {
  const editor = props.editor
  const match = matches.value[activeIndex.value]
  // The editor can be destroyed while the bar is still mounted (navigation);
  // `commands` throws once that has happened.
  if (!editor || editor.isDestroyed) return
  setFindHighlights(editor, matches.value, activeIndex.value)
  if (!match) return
  editor.commands.setTextSelection({ from: match.from, to: match.to })
  editor.view.dispatch(editor.state.tr.scrollIntoView())
}

function step(direction: 1 | -1): void {
  if (!matches.value.length) return
  activeIndex.value = (activeIndex.value + direction + matches.value.length) % matches.value.length
  focusActive()
}

function replaceActive(): void {
  const editor = props.editor
  const match = matches.value[activeIndex.value]
  if (!editor || editor.isDestroyed || !match) return
  editor.commands.insertContentAt({ from: match.from, to: match.to }, replacement.value)
  // The insert invalidates every later position; recompute before advancing.
  refresh()
  focusActive()
  queryInput.value?.focus()
}

function replaceAll(): void {
  const editor = props.editor
  if (!editor || editor.isDestroyed || !matches.value.length) return
  // Bottom-up replacement keeps positions stable and a single transaction
  // makes the whole operation one predictable undo step.
  replaceMatches(editor, matches.value, replacement.value)
  refresh()
  queryInput.value?.focus()
}

/** Keeps the match list in step with the document while the bar is open. */
function handleEditorUpdate(): void {
  refresh()
}

let boundEditor: Editor | null = null
function bindEditor(editor: Editor | null): void {
  if (boundEditor && !boundEditor.isDestroyed) {
    setFindHighlights(boundEditor, [], 0)
    boundEditor.off('update', handleEditorUpdate)
  }
  boundEditor = editor
  boundEditor?.on('update', handleEditorUpdate)
  refresh()
}

function close(): void {
  if (props.editor && !props.editor.isDestroyed) setFindHighlights(props.editor, [], 0)
  emit('close')
  // A destroyed editor throws from `commands`, so the focus is best-effort.
  if (props.editor && !props.editor.isDestroyed) props.editor.commands.focus()
}

function handleKeydown(event: KeyboardEvent): void {
  // Some Windows IME/browser combinations report keyCode 229 while committing
  // a composition even when isComposing is already false.
  if (event.isComposing || event.keyCode === 229) return
  if (event.key === 'Escape') {
    event.preventDefault()
    close()
    return
  }
  if (event.key === 'Enter') {
    event.preventDefault()
    step(event.shiftKey ? -1 : 1)
    return
  }
  if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === 'h') {
    event.preventDefault()
    showReplace.value = !showReplace.value
  }
}

watch(query, () => {
  activeIndex.value = 0
  refresh()
  void nextTick(() => {
    if (matches.value.length) focusActive()
  })
})
watch([caseSensitive, wholeWord], () => {
  activeIndex.value = 0
  refresh()
})

watch(() => props.editor, bindEditor, { immediate: true })

onBeforeUnmount(() => bindEditor(null))
</script>

<template>
  <section class="find-bar" role="search" :aria-label="t('find.aria')" @keydown="handleKeydown">
    <div class="find-row">
      <AppIcon name="search" :size="14" class="find-icon" />
      <input
        ref="queryInput"
        v-model="query"
        class="find-input"
        type="text"
        :placeholder="t('find.placeholder')"
        :aria-label="t('find.placeholder')"
        spellcheck="false"
        autofocus
      />
      <span class="find-count" aria-live="polite">{{ activeLabel }}</span>
      <button type="button" class="find-nav" :title="t('find.prev')" :aria-label="t('find.prev')" :disabled="!count" @click="step(-1)">
        <AppIcon name="chevronUp" :size="14" />
      </button>
      <button type="button" class="find-nav" :title="t('find.next')" :aria-label="t('find.next')" :disabled="!count" @click="step(1)">
        <AppIcon name="chevronDown" :size="14" />
      </button>
      <button
        type="button"
        class="find-toggle"
        :class="{ active: caseSensitive }"
        :title="t('find.caseSensitive')"
        :aria-pressed="caseSensitive"
        @click="caseSensitive = !caseSensitive"
      >Aa</button>
      <button
        type="button"
        class="find-toggle"
        :class="{ active: wholeWord }"
        :title="t('find.wholeWord')"
        :aria-pressed="wholeWord"
        @click="wholeWord = !wholeWord"
      ><span class="whole-word">ab</span></button>
      <button
        type="button"
        class="find-toggle"
        :class="{ active: showReplace }"
        :title="t('find.toggleReplace')"
        :aria-pressed="showReplace"
        @click="showReplace = !showReplace"
      >
        <AppIcon name="edit" :size="13" />
      </button>
      <button type="button" class="find-nav" :title="t('find.close')" :aria-label="t('find.close')" @click="close">
        <AppIcon name="x" :size="14" />
      </button>
    </div>

    <div v-if="showReplace" class="find-row replace-row">
      <AppIcon name="edit" :size="14" class="find-icon" />
      <input
        v-model="replacement"
        class="find-input"
        type="text"
        :placeholder="t('find.replacePlaceholder')"
        :aria-label="t('find.replacePlaceholder')"
        spellcheck="false"
      />
      <button type="button" class="find-action" :disabled="!count" @click="replaceActive">
        {{ t('find.replace') }}
      </button>
      <button type="button" class="find-action" :disabled="!count" @click="replaceAll">
        {{ t('find.replaceAll') }}
      </button>
    </div>
  </section>
</template>

<style scoped>
.find-bar {
  position: absolute;
  top: 10px;
  right: 22px;
  z-index: 40;
  display: flex;
  flex-direction: column;
  gap: 6px;
  padding: 8px 10px;
  border: 1px solid var(--border-soft);
  border-radius: 10px;
  background: var(--panel-strong);
  box-shadow: var(--shadow-float);
}

.find-row {
  display: flex;
  align-items: center;
  gap: 4px;
}

.find-icon {
  color: var(--text-tertiary);
}

.find-input {
  width: 210px;
  padding: 5px 7px;
  border: 1px solid var(--border-soft);
  border-radius: 7px;
  background: var(--surface-input, var(--panel-muted));
  color: var(--text-primary);
  font: inherit;
  font-size: 12px;
}

.find-input:focus {
  outline: none;
  border-color: var(--accent);
}

.find-count {
  min-width: 42px;
  color: var(--text-tertiary);
  font-size: 11px;
  font-variant-numeric: tabular-nums;
  text-align: center;
}

.find-nav,
.find-toggle {
  display: grid;
  width: 26px;
  height: 26px;
  place-items: center;
  border: 0;
  border-radius: 6px;
  background: transparent;
  color: var(--text-secondary);
  cursor: pointer;
  font-size: 11px;
  font-weight: 600;
}

.find-nav:hover,
.find-toggle:hover {
  background: var(--panel-muted);
  color: var(--text-primary);
}

.find-nav:disabled,
.find-action:disabled {
  cursor: default;
  opacity: 0.4;
}

.find-toggle.active {
  background: var(--accent-soft);
  color: var(--accent-strong);
}

.whole-word {
  text-decoration: underline;
  text-underline-offset: 2px;
}

.replace-row {
  padding-top: 2px;
}

.find-action {
  padding: 5px 9px;
  border: 1px solid var(--border-soft);
  border-radius: 7px;
  background: var(--panel-muted);
  color: var(--text-primary);
  cursor: pointer;
  font: inherit;
  font-size: 11px;
  white-space: nowrap;
}

.find-action:hover:not(:disabled) {
  border-color: var(--accent);
  color: var(--accent-strong);
}
</style>
