<script setup lang="ts">
import { onMounted, ref } from 'vue'
import { getShizhiApi } from '../services/api'
import { useSettingsStore } from '../stores/settings'
import { useI18n } from '../i18n/useI18n'

const emit = defineEmits<{ notify: [message: string] }>()
const { t } = useI18n()
const settingsStore = useSettingsStore()
const api = getShizhiApi()
const captureState = ref<{ shortcut: string; registered: boolean }>({ shortcut: '', registered: false })
const busy = ref(false)
const error = ref<string | null>(null)
const organizing = ref(false)
const organizeNote = ref<{ ok: boolean; text: string } | null>(null)

async function organizeNow(): Promise<void> {
  if (organizing.value) return
  organizing.value = true
  organizeNote.value = null
  try {
    const result = await api.ai.organizeNow()
    if (result.status === 'written') {
      organizeNote.value = { ok: true, text: t('settings.writing.organizeDone', { title: result.title ?? '' }) }
    } else if (result.status === 'idle') {
      organizeNote.value = { ok: true, text: t('settings.writing.organizeIdle') }
    } else {
      organizeNote.value = { ok: false, text: t('settings.writing.organizeFailed', { message: result.message ?? '' }) }
    }
  } catch (cause) {
    organizeNote.value = {
      ok: false,
      text: t('settings.writing.organizeFailed', { message: cause instanceof Error ? cause.message : String(cause) }),
    }
  } finally {
    organizing.value = false
  }
}

async function refreshCaptureState(): Promise<void> {
  try {
    captureState.value = await api.app.getCaptureState()
  } catch {
    captureState.value = { shortcut: '', registered: false }
  }
}

onMounted(refreshCaptureState)

async function apply(patch: Parameters<typeof settingsStore.update>[0]): Promise<void> {
  if (busy.value) return
  busy.value = true
  error.value = null
  try {
    const ok = await settingsStore.update(patch)
    if (!ok) error.value = settingsStore.error
    else if ('captureShortcut' in patch) {
      await refreshCaptureState()
      emit('notify', t('settings.writing.saved'))
    }
  } finally {
    busy.value = false
  }
}

function numberValue(event: Event): number {
  const value = Number((event.target as HTMLInputElement).value)
  return Number.isFinite(value) && value > 0 ? Math.round(value) : 0
}
</script>

<template>
  <section class="settings-panel" :aria-label="t('settings.nav.journal')">
    <div class="settings-sect">
      <div class="sect-head"><h2>{{ t('settings.writing.captureTitle') }}</h2></div>
      <div class="sect-rows">
        <div class="settings-row stacked">
          <div class="settings-copy">
            <strong>{{ t('settings.writing.captureShortcut') }}</strong>
            <small>{{ t('settings.writing.captureShortcutHint') }}</small>
            <small v-if="captureState.shortcut" :class="captureState.registered ? 'ok' : 'bad'">
              {{ captureState.registered ? t('settings.writing.captureRegistered') : t('settings.writing.captureUnavailable') }}
            </small>
          </div>
          <input
            class="settings-input"
            type="text"
            spellcheck="false"
            :value="settingsStore.settings.captureShortcut"
            placeholder="CommandOrControl+Shift+Space"
            @change="apply({ captureShortcut: ($event.target as HTMLInputElement).value })"
          />
        </div>

        <div class="settings-row">
          <div class="settings-copy">
            <strong>{{ t('settings.writing.captureTarget') }}</strong>
          </div>
          <select
            class="settings-input"
            :value="settingsStore.settings.captureTarget"
            @change="apply({ captureTarget: ($event.target as HTMLSelectElement).value as 'today-journal' | 'new-document' })"
          >
            <option value="today-journal">{{ t('settings.writing.targetJournal') }}</option>
            <option value="new-document">{{ t('settings.writing.targetDocument') }}</option>
          </select>
        </div>
      </div>
    </div>

    <div class="settings-sect">
      <div class="sect-head"><h2>{{ t('settings.writing.reminderTitle') }}</h2></div>
      <div class="sect-rows">
        <div class="settings-row">
          <div class="settings-copy">
            <strong>{{ t('settings.writing.reminderEnabled') }}</strong>
            <small>{{ t('settings.writing.reminderHint') }}</small>
          </div>
          <input
            type="checkbox"
            :checked="settingsStore.settings.reminderEnabled"
            @change="apply({ reminderEnabled: ($event.target as HTMLInputElement).checked })"
          />
        </div>
        <div class="settings-row">
          <div class="settings-copy"><strong>{{ t('settings.writing.reminderTime') }}</strong></div>
          <input
            class="settings-input"
            type="time"
            :value="settingsStore.settings.reminderTime"
            :disabled="!settingsStore.settings.reminderEnabled"
            @change="apply({ reminderTime: ($event.target as HTMLInputElement).value })"
          />
        </div>
      </div>
    </div>

    <div class="settings-sect">
      <div class="sect-head"><h2>{{ t('settings.writing.organizeTitle') }}</h2></div>
      <div class="sect-rows">
        <div class="settings-row">
          <div class="settings-copy">
            <strong>{{ t('settings.writing.organizeEnabled') }}</strong>
            <small>{{ t('settings.writing.organizeHint') }}</small>
          </div>
          <input
            type="checkbox"
            :checked="settingsStore.settings.aiAutoOrganize"
            @change="apply({ aiAutoOrganize: ($event.target as HTMLInputElement).checked })"
          />
        </div>
        <div class="settings-row">
          <div class="settings-copy"><strong>{{ t('settings.writing.organizeTime') }}</strong></div>
          <input
            class="settings-input"
            type="time"
            :value="settingsStore.settings.aiAutoOrganizeTime"
            :disabled="!settingsStore.settings.aiAutoOrganize"
            @change="apply({ aiAutoOrganizeTime: ($event.target as HTMLInputElement).value })"
          />
        </div>
        <div class="settings-row">
          <div class="settings-copy">
            <strong>{{ t('settings.writing.organizeNow') }}</strong>
            <small>{{ t('settings.writing.organizeNeedsAi') }}</small>
          </div>
          <button type="button" class="organize-now" :disabled="organizing" @click="organizeNow()">
            {{ organizing ? t('settings.writing.organizeBusy') : t('settings.writing.organizeNow') }}
          </button>
        </div>
        <p v-if="organizeNote" class="settings-note" :class="organizeNote.ok ? '' : 'error'">
          {{ organizeNote.text }}
        </p>
      </div>
    </div>

    <div class="settings-sect">
      <div class="sect-head"><h2>{{ t('settings.writing.goalsTitle') }}</h2></div>
      <div class="sect-rows">
        <div class="settings-row">
          <div class="settings-copy"><strong>{{ t('settings.writing.goalChars') }}</strong></div>
          <input
            class="settings-input"
            type="number"
            min="0"
            step="50"
            :value="settingsStore.settings.goalDailyChars || ''"
            placeholder="0"
            @change="apply({ goalDailyChars: numberValue($event) })"
          />
        </div>
        <div class="settings-row">
          <div class="settings-copy"><strong>{{ t('settings.writing.goalEntries') }}</strong></div>
          <input
            class="settings-input"
            type="number"
            min="0"
            step="1"
            :value="settingsStore.settings.goalDailyEntries || ''"
            placeholder="0"
            @change="apply({ goalDailyEntries: numberValue($event) })"
          />
        </div>
        <div class="settings-row">
          <div class="settings-copy"><strong>{{ t('settings.writing.goalStreak') }}</strong></div>
          <input
            class="settings-input"
            type="number"
            min="0"
            step="1"
            :value="settingsStore.settings.goalStreak || ''"
            placeholder="0"
            @change="apply({ goalStreak: numberValue($event) })"
          />
        </div>
        <p class="settings-note">{{ t('settings.writing.goalHint') }}</p>
      </div>
    </div>

    <p v-if="error" class="settings-note error">{{ error }}</p>
  </section>
</template>

<style scoped>
.settings-panel {
  display: flex;
  flex-direction: column;
  gap: 18px;
}

.settings-sect {
  padding: 16px 18px;
  border: 1px solid var(--border-soft);
  border-radius: 12px;
  background: var(--panel-strong);
}

.sect-head h2 {
  margin: 0 0 10px;
  font-size: 13px;
}

.sect-rows {
  display: flex;
  flex-direction: column;
  gap: 10px;
}

.settings-row {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 16px;
}

.settings-row.stacked {
  flex-direction: column;
  align-items: stretch;
}

.settings-copy {
  display: flex;
  min-width: 0;
  flex-direction: column;
  gap: 3px;
}

.settings-copy strong {
  font-size: 12px;
}

.settings-copy small {
  color: var(--text-tertiary);
  font-size: 10.5px;
}

.settings-copy small.ok {
  color: var(--state-success-fg);
}

.settings-copy small.bad {
  color: var(--state-danger-fg);
}

.settings-input {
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

.settings-row:not(.stacked) .settings-input {
  width: 180px;
}

.settings-note {
  margin: 0;
  color: var(--text-tertiary);
  font-size: 10px;
}

.settings-note.error {
  color: var(--state-danger-fg);
}

.organize-now {
  padding: 6px 14px;
  border: 1px solid color-mix(in srgb, var(--accent) 26%, var(--border-soft));
  border-radius: 8px;
  background: var(--accent);
  color: white;
  cursor: pointer;
  font: inherit;
  font-size: 11.5px;
  font-weight: 650;
}

.organize-now:disabled {
  cursor: wait;
  opacity: 0.6;
}
</style>