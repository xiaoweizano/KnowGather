<script setup lang="ts">
import { onMounted, ref } from 'vue'
import AppIcon from './AppIcon.vue'
import type { SyncStatus } from '../../../shared/api'
import { getShizhiApi } from '../services/api'
import { useDocumentStore } from '../stores/document'
import { useSettingsStore } from '../stores/settings'
import { useI18n } from '../i18n/useI18n'

const { t } = useI18n()
const api = getShizhiApi()
const settingsStore = useSettingsStore()
const documentStore = useDocumentStore()
const status = ref<SyncStatus | null>(null)
const busy = ref(false)
const message = ref<string | null>(null)
const error = ref<string | null>(null)

async function refresh(): Promise<void> {
  try {
    status.value = await api.sync.status()
  } catch (cause) {
    error.value = cause instanceof Error ? cause.message : String(cause)
  }
}

onMounted(refresh)

async function chooseFolder(): Promise<void> {
  const folder = await api.sync.pickFolder()
  if (!folder) return
  const ok = await settingsStore.update({ syncFolder: folder })
  if (ok) await refresh()
  else error.value = settingsStore.error
}

async function toggleEnabled(event: Event): Promise<void> {
  const enabled = (event.target as HTMLInputElement).checked
  const ok = await settingsStore.update({ syncEnabled: enabled })
  if (ok) await refresh()
  else error.value = settingsStore.error
}

async function setInterval(event: Event): Promise<void> {
  const minutes = Number((event.target as HTMLInputElement).value)
  if (!Number.isFinite(minutes)) return
  const ok = await settingsStore.update({ syncIntervalMinutes: Math.round(minutes) })
  if (ok) await refresh()
  else error.value = settingsStore.error
}

async function setDeviceName(event: Event): Promise<void> {
  const name = (event.target as HTMLInputElement).value
  const ok = await settingsStore.update({ deviceName: name })
  if (ok) await refresh()
  else error.value = settingsStore.error
}

async function runNow(): Promise<void> {
  if (busy.value) return
  busy.value = true
  message.value = null
  error.value = null
  try {
    const result = await api.sync.run()
    message.value = t('sync.runResult', {
      applied: result.applied,
      conflicts: result.conflicts,
      deleted: result.deleted,
      pushed: result.pushed,
    })
    await Promise.all([refresh(), documentStore.refreshLists()])
  } catch (cause) {
    error.value = cause instanceof Error ? cause.message : String(cause)
    await refresh()
  } finally {
    busy.value = false
  }
}
</script>

<template>
  <div class="sect-rows">
    <div class="sync-row">
      <div class="sync-copy">
        <strong>{{ t('sync.enabled') }}</strong>
        <small>{{ t('sync.enabledHint') }}</small>
      </div>
      <input type="checkbox" :checked="settingsStore.settings.syncEnabled" @change="toggleEnabled" />
    </div>
    <div class="sync-row">
      <div class="sync-copy">
        <strong>{{ t('sync.folder') }}</strong>
        <small>{{ settingsStore.settings.syncFolder || t('sync.notConfigured') }}</small>
      </div>
      <button type="button" class="sync-button" @click="chooseFolder">
        <AppIcon name="folder" :size="13" /> {{ t('vault.choose') }}
      </button>
    </div>
    <div class="sync-row">
      <div class="sync-copy"><strong>{{ t('sync.interval') }}</strong></div>
      <input
        class="sync-input"
        type="number"
        min="5"
        max="1440"
        step="5"
        :value="settingsStore.settings.syncIntervalMinutes"
        @change="setInterval"
      />
    </div>
    <div class="sync-row">
      <div class="sync-copy"><strong>{{ t('sync.deviceName') }}</strong></div>
      <input
        class="sync-input"
        type="text"
        maxlength="80"
        :value="settingsStore.settings.deviceName"
        :placeholder="status?.deviceName"
        @change="setDeviceName"
      />
    </div>
    <div class="sync-row">
      <div class="sync-copy">
        <small>{{ status?.lastSyncAt ? t('sync.lastSync', { time: new Date(status.lastSyncAt).toLocaleString() }) : t('sync.never') }}</small>
        <small v-if="status?.peers.length">
          {{ t('sync.peers', { names: status.peers.map((peer) => peer.deviceName).join('、') }) }}
        </small>
      </div>
      <button
        type="button"
        class="sync-button primary"
        :disabled="busy || !settingsStore.settings.syncEnabled || !settingsStore.settings.syncFolder"
        @click="runNow"
      >{{ busy ? t('sync.running') : t('sync.run') }}</button>
    </div>
    <p v-if="message" class="sync-note">{{ message }}</p>
    <p v-if="error || status?.lastError" class="sync-note error">{{ error || status?.lastError }}</p>
  </div>
</template>

<style scoped>
.sync-row {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 14px;
}

.sync-copy {
  display: flex;
  min-width: 0;
  flex-direction: column;
  gap: 2px;
}

.sync-copy strong {
  font-size: 12px;
}

.sync-copy small {
  overflow: hidden;
  color: var(--text-tertiary);
  font-size: 10px;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.sync-input {
  width: 150px;
  height: 30px;
  padding: 0 8px;
  border: 1px solid var(--border-strong);
  border-radius: 8px;
  background: var(--panel-muted);
  color: var(--text-primary);
  font: inherit;
  font-size: 11px;
}

.sync-button {
  display: inline-flex;
  flex: 0 0 auto;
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

.sync-button.primary {
  border-color: var(--accent);
  background: var(--accent);
  color: white;
}

.sync-button:disabled {
  cursor: default;
  opacity: 0.5;
}

.sync-note {
  margin: 0;
  color: var(--text-tertiary);
  font-size: 10px;
}

.sync-note.error {
  color: var(--state-danger-fg);
}
</style>