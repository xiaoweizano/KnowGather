<script setup lang="ts">
import { nextTick, ref, watch } from 'vue'
import AppIcon from './AppIcon.vue'
import { useI18n } from '../i18n/useI18n'

const props = defineProps<{
  open: boolean
  defaultTarget: 'today-journal' | 'new-document'
  busy?: boolean
  error?: string | null
}>()
const emit = defineEmits<{
  submit: [payload: { text: string; target: 'today-journal' | 'new-document'; title: string }]
  close: []
}>()

const { t } = useI18n()
const text = ref('')
const title = ref('')
const target = ref<'today-journal' | 'new-document'>('today-journal')
const textarea = ref<HTMLTextAreaElement | null>(null)

watch(() => props.open, async (open) => {
  if (!open) return
  text.value = ''
  title.value = ''
  target.value = props.defaultTarget
  await nextTick()
  textarea.value?.focus()
})

function submit(): void {
  if (props.busy || !text.value.trim()) return
  emit('submit', {
    text: text.value.trim(),
    target: target.value,
    title: title.value.trim(),
  })
}

function handleKeydown(event: KeyboardEvent): void {
  if (!props.open) return
  if (event.key === 'Escape') {
    event.preventDefault()
    emit('close')
    return
  }
  if (event.key === 'Enter' && (event.ctrlKey || event.metaKey)) {
    event.preventDefault()
    submit()
  }
}
</script>

<template>
  <Teleport to="body">
    <Transition name="fade">
      <div v-if="props.open" class="capture-backdrop" role="presentation" @mousedown.self="emit('close')">
        <form
          class="capture-dialog"
          role="dialog"
          aria-modal="true"
          aria-labelledby="capture-title"
          @submit.prevent="submit"
          @keydown="handleKeydown"
        >
          <header>
            <span class="capture-icon"><AppIcon name="sparkles" :size="16" /></span>
            <h2 id="capture-title">{{ t('capture.title') }}</h2>
          </header>

          <textarea
            ref="textarea"
            v-model="text"
            class="capture-text"
            rows="5"
            :placeholder="t('capture.placeholder')"
          />

          <div class="capture-targets" role="radiogroup" :aria-label="t('capture.targetAria')">
            <button
              type="button"
              role="radio"
              :aria-checked="target === 'today-journal'"
              :class="{ active: target === 'today-journal' }"
              @click="target = 'today-journal'"
            >{{ t('capture.toJournal') }}</button>
            <button
              type="button"
              role="radio"
              :aria-checked="target === 'new-document'"
              :class="{ active: target === 'new-document' }"
              @click="target = 'new-document'"
            >{{ t('capture.toDocument') }}</button>
          </div>

          <input
            v-if="target === 'new-document'"
            v-model="title"
            class="capture-title-input"
            type="text"
            :placeholder="t('capture.docTitle')"
            maxlength="120"
          />

          <p v-if="props.error" class="capture-error" role="alert">{{ props.error }}</p>
          <p class="capture-hint">{{ t('capture.hint') }}</p>

          <div class="capture-actions">
            <button type="button" class="capture-cancel" @click="emit('close')">{{ t('common.cancel') }}</button>
            <button type="submit" class="capture-save" :disabled="props.busy || !text.trim()">
              {{ props.busy ? t('capture.saving') : t('capture.save') }}
            </button>
          </div>
        </form>
      </div>
    </Transition>
  </Teleport>
</template>

<style scoped>
.capture-backdrop {
  position: fixed;
  z-index: 320;
  inset: 0;
  display: grid;
  place-items: center;
  padding: 24px;
  background: rgba(28, 24, 44, 0.32);
  backdrop-filter: blur(2px);
}

.capture-dialog {
  display: flex;
  width: min(520px, 100%);
  flex-direction: column;
  gap: 10px;
  padding: 20px;
  border: 1px solid var(--border-soft);
  border-radius: 14px;
  background: var(--panel-strong);
  box-shadow: var(--shadow-float);
}

.capture-dialog header {
  display: flex;
  align-items: center;
  gap: 9px;
}

.capture-icon {
  display: grid;
  width: 32px;
  height: 32px;
  place-items: center;
  border-radius: 9px;
  background: var(--accent-faint);
  color: var(--accent);
}

.capture-dialog h2 {
  margin: 0;
  color: var(--text-primary);
  font-size: 15px;
}

.capture-text {
  min-height: 120px;
  padding: 10px 12px;
  border: 1px solid var(--border-strong);
  border-radius: 10px;
  outline: none;
  background: var(--panel-muted);
  color: var(--text-primary);
  font: inherit;
  font-size: 12.5px;
  line-height: 1.6;
  resize: vertical;
}

.capture-text:focus,
.capture-title-input:focus {
  border-color: var(--accent);
  box-shadow: 0 0 0 2px var(--accent-faint);
}

.capture-targets {
  display: flex;
  gap: 6px;
}

.capture-targets button {
  padding: 5px 10px;
  border: 1px solid var(--border-soft);
  border-radius: 8px;
  background: var(--panel-muted);
  color: var(--text-secondary);
  cursor: pointer;
  font: inherit;
  font-size: 10.5px;
}

.capture-targets button.active {
  border-color: var(--accent);
  background: var(--accent-faint);
  color: var(--accent-strong);
  font-weight: 650;
}

.capture-title-input {
  height: 34px;
  padding: 0 10px;
  border: 1px solid var(--border-strong);
  border-radius: 8px;
  outline: none;
  background: var(--panel-muted);
  color: var(--text-primary);
  font: inherit;
  font-size: 12px;
}

.capture-error {
  margin: 0;
  color: var(--state-danger-fg);
  font-size: 10.5px;
}

.capture-hint {
  margin: 0;
  color: var(--text-hint);
  font-size: 9.5px;
}

.capture-actions {
  display: flex;
  justify-content: flex-end;
  gap: 8px;
  margin-top: 2px;
}

.capture-actions button {
  height: 32px;
  padding: 0 14px;
  border-radius: 8px;
  cursor: pointer;
  font: inherit;
  font-size: 11.5px;
  font-weight: 600;
}

.capture-cancel {
  border: 1px solid var(--border-strong);
  background: var(--panel-strong);
  color: var(--text-secondary);
}

.capture-save {
  border: 1px solid var(--accent);
  background: var(--accent);
  color: white;
}

.capture-save:disabled {
  cursor: default;
  opacity: 0.55;
}
</style>