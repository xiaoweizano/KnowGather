<script setup lang="ts">
import { ref, watch } from 'vue'
import AppIcon from './AppIcon.vue'
import { getShizhiApi } from '../services/api'
import { htmlToDocument } from '../services/importService'
import { useDocumentStore } from '../stores/document'
import { useI18n } from '../i18n/useI18n'

const props = defineProps<{ open: boolean }>()
const emit = defineEmits<{
  saved: [title: string]
  close: []
}>()

const { t } = useI18n()
const api = getShizhiApi()
const store = useDocumentStore()
const url = ref('')
const busy = ref(false)
const error = ref<string | null>(null)
const warnings = ref<string[]>([])

watch(() => props.open, (open) => {
  if (!open) return
  url.value = ''
  error.value = null
  warnings.value = []
})

async function submit(): Promise<void> {
  if (busy.value) return
  const target = url.value.trim()
  if (!target) {
    error.value = t('clip.emptyUrl')
    return
  }
  busy.value = true
  error.value = null
  warnings.value = []
  try {
    const page = await api.clipper.fetch(target)
    const parsed = htmlToDocument(page.html)
    const created = await store.createDocument({
      title: page.title || t('clip.untitled'),
      content: parsed.document,
      tags: [t('clip.tag')],
      sourceUrl: page.url,
    })
    if (!created) {
      error.value = store.error ?? t('clip.failed')
      return
    }
    warnings.value = page.warnings
    emit('saved', created.title)
    emit('close')
  } catch (cause) {
    error.value = cause instanceof Error ? cause.message : t('clip.failed')
  } finally {
    busy.value = false
  }
}
</script>

<template>
  <Teleport to="body">
    <Transition name="fade">
      <div v-if="props.open" class="clip-backdrop" role="presentation" @mousedown.self="emit('close')">
        <form class="clip-dialog" role="dialog" aria-modal="true" aria-labelledby="clip-title" @submit.prevent="submit">
          <header>
            <span class="clip-icon"><AppIcon name="external" :size="16" /></span>
            <h2 id="clip-title">{{ t('clip.title') }}</h2>
          </header>
          <p class="clip-copy">{{ t('clip.description') }}</p>
          <input
            v-model="url"
            class="clip-input"
            type="url"
            spellcheck="false"
            :placeholder="t('clip.placeholder')"
            :disabled="busy"
          />
          <p v-if="error" class="clip-error" role="alert">{{ error }}</p>
          <p v-if="warnings.length" class="clip-warning">{{ warnings.join('；') }}</p>
          <div class="clip-actions">
            <button type="button" class="clip-cancel" :disabled="busy" @click="emit('close')">{{ t('common.cancel') }}</button>
            <button type="submit" class="clip-save" :disabled="busy || !url.trim()">
              {{ busy ? t('clip.saving') : t('clip.save') }}
            </button>
          </div>
        </form>
      </div>
    </Transition>
  </Teleport>
</template>

<style scoped>
.clip-backdrop {
  position: fixed;
  z-index: 320;
  inset: 0;
  display: grid;
  place-items: center;
  padding: 24px;
  background: rgba(28, 24, 44, 0.32);
  backdrop-filter: blur(2px);
}

.clip-dialog {
  display: flex;
  width: min(460px, 100%);
  flex-direction: column;
  gap: 9px;
  padding: 20px;
  border: 1px solid var(--border-soft);
  border-radius: 14px;
  background: var(--panel-strong);
  box-shadow: var(--shadow-float);
}

.clip-dialog header {
  display: flex;
  align-items: center;
  gap: 9px;
}

.clip-icon {
  display: grid;
  width: 32px;
  height: 32px;
  place-items: center;
  border-radius: 9px;
  background: var(--accent-faint);
  color: var(--accent);
}

.clip-dialog h2 {
  margin: 0;
  font-size: 15px;
}

.clip-copy {
  margin: 0;
  color: var(--text-secondary);
  font-size: 11px;
  line-height: 1.6;
}

.clip-input {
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

.clip-input:focus {
  border-color: var(--accent);
  box-shadow: 0 0 0 2px var(--accent-faint);
}

.clip-error {
  margin: 0;
  color: var(--state-danger-fg);
  font-size: 10.5px;
}

.clip-warning {
  margin: 0;
  color: var(--text-tertiary);
  font-size: 10px;
}

.clip-actions {
  display: flex;
  justify-content: flex-end;
  gap: 8px;
  margin-top: 2px;
}

.clip-actions button {
  height: 32px;
  padding: 0 14px;
  border-radius: 8px;
  cursor: pointer;
  font: inherit;
  font-size: 11.5px;
  font-weight: 600;
}

.clip-cancel {
  border: 1px solid var(--border-strong);
  background: var(--panel-strong);
  color: var(--text-secondary);
}

.clip-save {
  border: 1px solid var(--accent);
  background: var(--accent);
  color: white;
}

.clip-save:disabled {
  cursor: default;
  opacity: 0.55;
}
</style>