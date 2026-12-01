<script setup lang="ts">
import AppIcon from './AppIcon.vue'
import { useI18n } from '../i18n/useI18n'
import type { ReviewPeriod } from '../app/journalReview'

const props = defineProps<{ open: boolean; busy?: boolean }>()
const emit = defineEmits<{
  choose: [period: ReviewPeriod]
  close: []
}>()
const { t } = useI18n()

const options: Array<{ period: ReviewPeriod; labelKey: string; hintKey: string; icon: string }> = [
  { period: 'week', labelKey: 'journal.review.week', hintKey: 'journal.review.weekHint', icon: 'journal' },
  { period: 'month', labelKey: 'journal.review.month', hintKey: 'journal.review.monthHint', icon: 'library' },
  { period: 'year', labelKey: 'journal.review.year', hintKey: 'journal.review.yearHint', icon: 'star' },
]
</script>

<template>
  <Teleport to="body">
    <Transition name="fade">
      <div v-if="props.open" class="review-backdrop" role="presentation" @mousedown.self="emit('close')">
        <div class="review-dialog" role="dialog" aria-modal="true" aria-labelledby="review-title">
          <header>
            <span class="review-icon"><AppIcon name="sparkles" :size="16" /></span>
            <h2 id="review-title">{{ t('journal.review.title') }}</h2>
          </header>
          <p class="review-copy">{{ t('journal.review.description') }}</p>
          <div class="review-options">
            <button
              v-for="option in options"
              :key="option.period"
              type="button"
              :disabled="props.busy"
              @click="emit('choose', option.period)"
            >
              <span class="review-option-icon"><AppIcon :name="option.icon" :size="16" /></span>
              <span class="review-option-copy">
                <strong>{{ t(option.labelKey) }}</strong>
                <small>{{ t(option.hintKey) }}</small>
              </span>
            </button>
          </div>
          <div class="review-actions">
            <button type="button" class="review-cancel" :disabled="props.busy" @click="emit('close')">
              {{ t('common.cancel') }}
            </button>
          </div>
        </div>
      </div>
    </Transition>
  </Teleport>
</template>

<style scoped>
.review-backdrop {
  position: fixed;
  z-index: 320;
  inset: 0;
  display: grid;
  place-items: center;
  padding: 24px;
  background: rgba(28, 24, 44, 0.32);
  backdrop-filter: blur(2px);
}

.review-dialog {
  display: flex;
  width: min(440px, 100%);
  flex-direction: column;
  gap: 10px;
  padding: 20px;
  border: 1px solid var(--border-soft);
  border-radius: 14px;
  background: var(--panel-strong);
  box-shadow: var(--shadow-float);
}

.review-dialog header {
  display: flex;
  align-items: center;
  gap: 9px;
}

.review-icon {
  display: grid;
  width: 32px;
  height: 32px;
  place-items: center;
  border-radius: 9px;
  background: var(--accent-faint);
  color: var(--accent);
}

.review-dialog h2 {
  margin: 0;
  font-size: 15px;
}

.review-copy {
  margin: 0;
  color: var(--text-secondary);
  font-size: 11px;
  line-height: 1.6;
}

.review-options {
  display: flex;
  flex-direction: column;
  gap: 6px;
}

.review-options button {
  display: flex;
  align-items: center;
  gap: 10px;
  padding: 9px 10px;
  border: 1px solid var(--border-soft);
  border-radius: 10px;
  background: var(--panel-muted);
  color: var(--text-primary);
  cursor: pointer;
  font: inherit;
  text-align: left;
}

.review-options button:hover {
  border-color: var(--accent);
}

.review-option-icon {
  display: grid;
  width: 30px;
  height: 30px;
  flex: 0 0 auto;
  place-items: center;
  border-radius: 8px;
  background: var(--panel-strong);
  color: var(--accent-strong);
}

.review-option-copy {
  display: flex;
  flex-direction: column;
  gap: 2px;
}

.review-option-copy strong {
  font-size: 11.5px;
}

.review-option-copy small {
  color: var(--text-tertiary);
  font-size: 9.5px;
}

.review-actions {
  display: flex;
  justify-content: flex-end;
}

.review-cancel {
  height: 32px;
  padding: 0 14px;
  border: 1px solid var(--border-strong);
  border-radius: 8px;
  background: var(--panel-strong);
  color: var(--text-secondary);
  cursor: pointer;
  font: inherit;
  font-size: 11.5px;
  font-weight: 600;
}
</style>