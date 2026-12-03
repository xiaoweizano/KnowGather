<script setup lang="ts">
import { computed, ref } from 'vue'
import AppIcon from './AppIcon.vue'
import { useI18n } from '../i18n/useI18n'
import { localDateKey, monthMatrix, shiftMonth } from '../app/calendarMonth'

/**
 * One month of the journal on a grid.
 *
 * Days with an entry light up and open it on click; empty past days open the
 * backdated editor, which is the same behaviour the heatmap offers.
 */
const props = defineProps<{
  /** Local day keys that already have a journal entry. */
  days: Record<string, true>
  /** Day highlighted as chosen; today when absent. */
  selected?: string
}>()

const emit = defineEmits<{
  'open-day': [dayKey: string]
}>()

const { t, locale } = useI18n()

const now = new Date()
const year = ref(now.getFullYear())
const month = ref(now.getMonth())
const todayKey = localDateKey(now)

const cells = computed(() => monthMatrix(year.value, month.value))
const monthLabel = computed(() =>
  new Intl.DateTimeFormat(locale.value, { year: 'numeric', month: 'long' }).format(new Date(year.value, month.value, 1)))
const weekdayLabels = computed(() => {
  const formatter = new Intl.DateTimeFormat(locale.value, { weekday: 'narrow' })
  // 2023-01-02 was a Monday; six labels, Monday first.
  return Array.from({ length: 7 }, (_, index) => formatter.format(new Date(2023, 0, 2 + index)))
})

function shift(delta: number): void {
  const next = shiftMonth(year.value, month.value, delta)
  year.value = next.year
  month.value = next.month
}

function backToToday(): void {
  year.value = now.getFullYear()
  month.value = now.getMonth()
}
</script>

<template>
  <div class="calendar-month" role="grid" :aria-label="monthLabel">
    <header class="calendar-head">
      <button type="button" class="calendar-nav" :aria-label="t('calendar.prevMonth')" @click="shift(-1)">
        <AppIcon name="chevronLeft" :size="14" />
      </button>
      <strong>{{ monthLabel }}</strong>
      <button type="button" class="calendar-nav" :aria-label="t('calendar.nextMonth')" @click="shift(1)">
        <AppIcon name="chevronRight" :size="14" />
      </button>
    </header>

    <div class="calendar-weekdays" aria-hidden="true">
      <span v-for="label in weekdayLabels" :key="label">{{ label }}</span>
    </div>

    <div class="calendar-grid">
      <button
        v-for="cell in cells"
        :key="cell.dayKey"
        type="button"
        class="calendar-day"
        :class="{
          out: !cell.inMonth,
          filled: props.days[cell.dayKey] === true,
          today: cell.dayKey === todayKey,
          selected: cell.dayKey === props.selected,
        }"
        @click="emit('open-day', cell.dayKey)"
      >
        {{ Number(cell.dayKey.slice(8)) }}
      </button>
    </div>

    <button type="button" class="calendar-today" @click="backToToday">
      {{ t('calendar.backToToday') }}
    </button>
  </div>
</template>

<style scoped>
.calendar-month {
  display: flex;
  flex-direction: column;
  gap: 8px;
}

.calendar-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
}

.calendar-head strong {
  color: var(--text-primary);
  font-size: 13px;
}

.calendar-nav {
  display: grid;
  width: 24px;
  height: 24px;
  place-items: center;
  border: 1px solid var(--border-soft);
  border-radius: 7px;
  background: var(--panel-muted);
  color: var(--text-secondary);
  cursor: pointer;
}

.calendar-nav:hover {
  color: var(--accent-strong);
}

.calendar-weekdays {
  display: grid;
  grid-template-columns: repeat(7, 1fr);
  gap: 2px;
}

.calendar-weekdays span {
  color: var(--text-tertiary);
  font-size: 10px;
  text-align: center;
}

.calendar-grid {
  display: grid;
  grid-template-columns: repeat(7, 1fr);
  gap: 2px;
}

.calendar-day {
  display: grid;
  height: 28px;
  place-items: center;
  border: 1px solid transparent;
  border-radius: 7px;
  background: transparent;
  color: var(--text-secondary);
  cursor: pointer;
  font: inherit;
  font-size: 11px;
  font-variant-numeric: tabular-nums;
  padding: 0;
}

.calendar-day.out {
  color: var(--text-tertiary);
  opacity: 0.55;
}

.calendar-day:hover {
  background: var(--panel-muted);
  color: var(--text-primary);
}

.calendar-day.filled {
  background: var(--accent-soft);
  color: var(--accent-strong);
  font-weight: 650;
}

.calendar-day.today {
  border-color: var(--accent);
}

.calendar-day.selected {
  background: var(--accent);
  color: white;
}

.calendar-today {
  padding: 5px 0;
  border: 1px solid var(--border-soft);
  border-radius: 8px;
  background: var(--panel-muted);
  color: var(--text-secondary);
  cursor: pointer;
  font: inherit;
  font-size: 11px;
}

.calendar-today:hover {
  border-color: var(--accent);
  color: var(--accent-strong);
}
</style>
