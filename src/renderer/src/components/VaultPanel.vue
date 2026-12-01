<script setup lang="ts">
import { ref } from 'vue'
import AppIcon from './AppIcon.vue'
import { getShizhiApi } from '../services/api'
import { useSettingsStore } from '../stores/settings'
import { useI18n } from '../i18n/useI18n'

const { t } = useI18n()
const api = getShizhiApi()
const settingsStore = useSettingsStore()
const busy = ref(false)
const message = ref<string | null>(null)
const error = ref<string | null>(null)

async function chooseFolder(): Promise<void> {
  const folder = await api.vault.pick()
  if (!folder) return
  const ok = await settingsStore.update({ vaultFolder: folder })
  message.value = ok ? t('vault.folderSaved') : null
  error.value = ok ? null : settingsStore.error
}

async function run(kind: 'export' | 'import'): Promise<void> {
  if (busy.value) return
  busy.value = true
  message.value = null
  error.value = null
  try {
    if (kind === 'export') {
      const result = await api.vault.exportAll()
      message.value = t('vault.exported', { count: result.exported, attachments: result.attachments })
      if (result.warnings.length) error.value = result.warnings.join('；')
    } else {
      const result = await api.vault.importAll()
      message.value = t('vault.imported', {
        created: result.created,
        updated: result.updated,
        conflicts: result.conflicts,
      })
      if (result.failures.length) error.value = result.failures.map((entry) => `${entry.path}：${entry.reason}`).join('；')
    }
  } catch (cause) {
    error.value = cause instanceof Error ? cause.message : String(cause)
  } finally {
    busy.value = false
  }
}
</script>

<template>
  <div class="sect-rows">
    <div class="vault-row">
      <div class="vault-copy">
        <strong>{{ t('vault.title') }}</strong>
        <small>{{ settingsStore.settings.vaultFolder || t('vault.notConfigured') }}</small>
      </div>
      <button type="button" class="vault-button" :disabled="busy" @click="chooseFolder">
        <AppIcon name="folder" :size="13" /> {{ t('vault.choose') }}
      </button>
    </div>
    <div class="vault-row">
      <div class="vault-copy">
        <small>{{ t('vault.hint') }}</small>
      </div>
      <div class="vault-actions">
        <button
          type="button"
          class="vault-button"
          :disabled="busy || !settingsStore.settings.vaultFolder"
          @click="run('export')"
        >{{ busy ? t('common.loading') : t('vault.export') }}</button>
        <button
          type="button"
          class="vault-button"
          :disabled="busy || !settingsStore.settings.vaultFolder"
          @click="run('import')"
        >{{ busy ? t('common.loading') : t('vault.import') }}</button>
      </div>
    </div>
    <p v-if="message" class="vault-note">{{ message }}</p>
    <p v-if="error" class="vault-note error">{{ error }}</p>
  </div>
</template>

<style scoped>
.vault-row {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 14px;
}

.vault-copy {
  display: flex;
  min-width: 0;
  flex-direction: column;
  gap: 2px;
}

.vault-copy strong {
  font-size: 12px;
}

.vault-copy small {
  overflow: hidden;
  color: var(--text-tertiary);
  font-size: 10px;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.vault-actions {
  display: flex;
  flex: 0 0 auto;
  gap: 6px;
}

.vault-button {
  display: inline-flex;
  align-items: center;
  gap: 4px;
  height: 30px;
  padding: 0 10px;
  border: 1px solid var(--border-strong);
  border-radius: 8px;
  background: var(--panel-muted);
  color: var(--text-secondary);
  cursor: pointer;
  font: inherit;
  font-size: 10.5px;
}

.vault-button:hover:not(:disabled) {
  border-color: var(--accent);
  color: var(--accent-strong);
}

.vault-button:disabled {
  cursor: default;
  opacity: 0.5;
}

.vault-note {
  margin: 0;
  color: var(--text-tertiary);
  font-size: 10px;
}

.vault-note.error {
  color: var(--state-danger-fg);
}
</style>