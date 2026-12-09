<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref, watch } from 'vue'
import AppIcon from './AppIcon.vue'
import ShizhiMascot from './ShizhiMascot.vue'
import ActivityHeatmap from './ActivityHeatmap.vue'
import { useDocumentStore, countDocumentCharacters } from '../stores/document'
import { useSettingsStore } from '../stores/settings'
import { useUiStore } from '../stores/ui'
import { useI18n } from '../i18n/useI18n'
import { formatKnowledgeUpdatedAt } from '../app/knowledgeView'
import { countJournalsForLocalDate, journalDaysSet, journalStreak, journalsForLocalDate, todayDayKey } from '../app/knowledgeNavigation'
import { formatJournalDay } from '../app/journalView'

const emit = defineEmits<{
  openDocument: [id: string]
  openJournal: [id: string]
  openJournalDay: [dayKey: string]
  importDocuments: []
  goToLibrary: []
  goToJournal: []
}>()

const documentStore = useDocumentStore()
const settingsStore = useSettingsStore()
const ui = useUiStore()
const { t, locale } = useI18n()

const activity = computed(() => documentStore.activity)
const activityLoaded = computed(() => documentStore.activityLoaded)
const companionPanelOpen = ref(false)
const roomWeather = ref<'sunny' | 'rainy' | 'starry'>('sunny')
const roomShelfOpen = ref(false)
const companionResting = ref(false)
const autonomousActivity = ref<'idle' | 'reading' | 'watering' | 'stargazing' | 'drawing'>('idle')
let lastAutonomousActivity: Exclude<typeof autonomousActivity.value, 'idle'> | undefined
const companionInteraction = ref<'idle' | 'pet' | 'focus' | 'rest' | 'encourage' | 'celebrate'>('idle')
const companionMemory = ref<{ action: Exclude<typeof companionInteraction.value, 'idle'>; at: number } | null>(null)
const ambientMood = ref<'awake' | 'curious' | 'thinking' | 'sleepy' | 'welcome' | 'welcomeLong' | 'celebrate' | 'steady'>('awake')
const ambientMessage = computed(() => {
  if (ambientMood.value === 'sleepy') return t('home.mascot.ambientSleepy')
  if (ambientMood.value === 'welcome') return t('home.mascot.ambientWelcome')
  if (ambientMood.value === 'welcomeLong') return t('home.mascot.ambientWelcomeLong')
  if (ambientMood.value === 'steady') return t('home.mascot.ambientSteady')
  if (ambientMood.value === 'celebrate') return t('home.mascot.ambientCelebrate')
  if (ambientMood.value === 'curious') return t('home.mascot.ambientCurious')
  if (ambientMood.value === 'thinking') return t('home.mascot.ambientThinking')
  return ''
})
let idleSince = Date.now()
const localHour = ref(new Date().getHours())
let routineClockTimer: ReturnType<typeof setInterval> | undefined
let ambientTimer: ReturnType<typeof setTimeout> | undefined
let ambientResetTimer: ReturnType<typeof setTimeout> | undefined
let companionMemoryTimer: ReturnType<typeof setTimeout> | undefined
let hiddenAt: number | undefined
let lastWelcomeAt = 0
let lastActivityAt = Date.now()
let activeNudgeTimer: ReturnType<typeof setTimeout> | undefined
let observedTodayCount = 0
let hasObservedInitialCount = false

const recentDocuments = computed(() => [...documentStore.documents]
  .sort((left, right) => right.updatedAt.localeCompare(left.updatedAt))
  .slice(0, 5))
const recentJournals = computed(() => documentStore.journals.slice(0, 3))
const todayCount = computed(() => countJournalsForLocalDate(documentStore.journals))
const dayPhase = computed<'morning' | 'lateMorning' | 'middayRest' | 'afternoon' | 'evening' | 'night'>(() => {
  const hour = localHour.value
  if (hour >= 6 && hour < 9) return 'morning'
  if (hour >= 9 && hour < 12) return 'lateMorning'
  if (hour >= 12 && hour < 14) return 'middayRest'
  if (hour >= 14 && hour < 18) return 'afternoon'
  if (hour >= 18 && hour < 22) return 'evening'
  return 'night'
})
const routineMessage = computed(() => t(`home.mascot.routine.${dayPhase.value}` as 'home.mascot.routine.morning' | 'home.mascot.routine.lateMorning' | 'home.mascot.routine.middayRest' | 'home.mascot.routine.afternoon' | 'home.mascot.routine.evening' | 'home.mascot.routine.night'))
const goalRows = computed(() => {
  const settings = settingsStore.settings
  const todayJournals = journalsForLocalDate(documentStore.journals)
  const todayChars = todayJournals.reduce((total, journal) => total + countDocumentCharacters(journal.content), 0)
  const rows: Array<{ label: string; done: number; goal: number }> = []
  if (settings.goalDailyChars > 0) {
    rows.push({ label: t('home.goal.chars'), done: todayChars, goal: settings.goalDailyChars })
  }
  if (settings.goalDailyEntries > 0) {
    rows.push({ label: t('home.goal.entries'), done: todayJournals.length, goal: settings.goalDailyEntries })
  }
  if (settings.goalStreak > 0) {
    rows.push({ label: t('home.goal.streak'), done: journalStreak(documentStore.journals), goal: settings.goalStreak })
  }
  return rows
})
const favoriteDocuments = computed(() => documentStore.documents.filter((document) => document.favorite))
const isEmpty = computed(() =>
  documentStore.documents.length === 0 && documentStore.journals.length === 0 && documentStore.categories.length === 0)

const journalDays = computed(() => journalDaysSet(documentStore.journals))

const plantGrowthStage = computed(() => Math.min(3, Math.floor(ui.companionPlantCare / 3)))
const shelfCollectionStage = computed(() => Math.min(3, Math.floor(ui.companionReadingCount / 4)))

const companionStage = computed(() => ui.companionLevel >= 5
  ? t('home.mascot.stage4')
  : ui.companionLevel >= 3
    ? t('home.mascot.stage3')
    : ui.companionLevel >= 2
      ? t('home.mascot.stage2')
      : t('home.mascot.stage1'))

const companionPersonality = computed(() => {
  const action = ui.favoriteCompanionInteraction
  if (!action || ui.companionInteractionCounts[action] < 3) return null
  return action
})

const companionPersonalityLabel = computed(() => {
  const personality = companionPersonality.value
  return personality ? t(`home.mascot.personality.${personality}` as 'home.mascot.personality.pet' | 'home.mascot.personality.focus' | 'home.mascot.personality.rest' | 'home.mascot.personality.encourage' | 'home.mascot.personality.celebrate') : ''
})

const favoriteInteractionLabel = computed(() => {
  const action = ui.favoriteCompanionInteraction
  if (!action) return ''
  const labels = {
    pet: t('home.mascot.actionPet'),
    focus: t('home.mascot.actionFocus'),
    rest: t('home.mascot.actionRest'),
    encourage: t('home.mascot.actionEncourage'),
    celebrate: t('home.mascot.actionCelebrate'),
  }
  return t('home.mascot.room.favoriteInteraction', { action: labels[action] })
})

const companionTip = computed(() => {
  if (companionInteraction.value === 'focus') return t('home.mascot.tip2')
  if (companionInteraction.value === 'rest') return t('home.mascot.tip1')
  return t('home.mascot.tip3')
})

const companionMemoryHint = computed(() => {
  const memory = companionMemory.value
  if (!memory) return ''
  const actionLabel = memory.action === 'pet' ? t('home.mascot.actionPet')
    : memory.action === 'focus' ? t('home.mascot.actionFocus')
      : memory.action === 'rest' ? t('home.mascot.actionRest')
        : memory.action === 'encourage' ? t('home.mascot.actionEncourage')
          : t('home.mascot.actionCelebrate')
  return t('home.mascot.memoryHint', { action: actionLabel })
})

const autonomousMessage = computed(() => {
  if (autonomousActivity.value === 'reading') return t('home.mascot.autonomousReading')
  if (autonomousActivity.value === 'watering') return t('home.mascot.autonomousWatering')
  if (autonomousActivity.value === 'stargazing') return t('home.mascot.autonomousStargazing')
  if (autonomousActivity.value === 'drawing') return t('home.mascot.autonomousDrawing')
  return ''
})

const mascotMessage = computed(() => {
  if (companionInteraction.value === 'celebrate') return t('home.mascot.responseCelebrate')
  if (companionInteraction.value === 'encourage') return t('home.mascot.responseEncourage')
  if (companionInteraction.value === 'pet') return t('home.mascot.responsePet')
  if (companionInteraction.value === 'focus') return t('home.mascot.responseFocus')
  if (companionInteraction.value === 'rest') return t('home.mascot.responseRest')
  if (autonomousMessage.value) return autonomousMessage.value
  if (ambientMessage.value) return ambientMessage.value
  return todayCount.value > 0
    ? t('home.mascot.todayOne', { count: todayCount.value })
    : routineMessage.value
})
const wardrobeItems = computed(() => [
  { value: 'none' as const, unlockLevel: 1, label: t('home.mascot.accessoryNone'), symbol: '' },
  { value: 'scarf' as const, unlockLevel: 2, label: t('home.mascot.accessoryScarf'), symbol: '🧣' },
  { value: 'bow' as const, unlockLevel: 3, label: t('home.mascot.accessoryBow'), symbol: '🎀' },
  { value: 'glasses' as const, unlockLevel: 5, label: t('home.mascot.accessoryGlasses'), symbol: '👓' },
  { value: 'crown' as const, unlockLevel: 8, label: t('home.mascot.accessoryCrown'), symbol: '👑' },
])

const companionReactionKey = ref(0)

const mascotMood = computed<'idle' | 'happy' | 'curious' | 'thinking' | 'sleepy'>(() => {
  if (companionResting.value) return 'sleepy'
  if (companionInteraction.value === 'pet' || companionInteraction.value === 'encourage' || companionInteraction.value === 'celebrate') return 'happy'
  if (companionInteraction.value === 'focus') return 'thinking'
  if (companionInteraction.value === 'rest') return 'sleepy'
  if (ambientMood.value === 'sleepy') return 'sleepy'
  if (ambientMood.value === 'welcome' || ambientMood.value === 'welcomeLong' || ambientMood.value === 'celebrate') return 'happy'
  if (dayPhase.value === 'middayRest' || dayPhase.value === 'night') return 'sleepy'
  if (ambientMood.value === 'steady') return 'happy'
  if (ambientMood.value === 'thinking') return 'thinking'
  if (ambientMood.value === 'curious') return 'curious'
  return todayCount.value > 0 ? 'happy' : 'curious'
})

// The companion moves to the room feature currently being used.
const companionPose = computed<'idle' | 'reading' | 'focusing' | 'resting' | 'watering' | 'stargazing' | 'drawing'>(() => {
  if (companionResting.value || companionInteraction.value === 'rest') return 'resting'
  if (roomShelfOpen.value) return 'reading'
  if (companionInteraction.value === 'focus') return 'focusing'
  if (autonomousActivity.value !== 'idle') return autonomousActivity.value
  return 'idle'
})

function clearAmbientTimers(): void {
  if (ambientTimer) clearTimeout(ambientTimer)
  if (ambientResetTimer) clearTimeout(ambientResetTimer)
  ambientTimer = undefined
  ambientResetTimer = undefined
}

function scheduleAmbientBeat(): void {
  if (ambientTimer) clearTimeout(ambientTimer)
  if (document.hidden || companionPanelOpen.value || !ui.companionVisible || companionMemory.value) return
  const delay = 24000 + Math.round(Math.random() * 16000)
  ambientTimer = setTimeout(() => {
    if (companionMemory.value) return
    const idleFor = Date.now() - idleSince
    if (idleFor >= 8 * 60 * 1000) {
      autonomousActivity.value = 'idle'
      ambientMood.value = 'sleepy'
    } else if (idleFor >= 60 * 1000 && !ui.focusMode) {
      // Quiet, occasional room activity; never competes with an active writing session.
      const candidates: Array<Exclude<typeof autonomousActivity.value, 'idle'>> = dayPhase.value === 'night' || roomWeather.value === 'starry'
        ? ['stargazing', 'reading']
        : roomWeather.value === 'rainy'
          ? ['reading', 'stargazing']
          : ['reading', 'stargazing']
      if (ui.companionLevel >= 2 && dayPhase.value !== 'night' && roomWeather.value !== 'rainy') candidates.push('watering')
      if (ui.companionLevel >= 3 && dayPhase.value !== 'night') candidates.push('drawing')
      const alternatives = candidates.filter((candidate) => candidate !== lastAutonomousActivity)
      const personalityActivities: Record<NonNullable<typeof companionPersonality.value>, string[]> = {
        pet: ['watering', 'reading'],
        focus: ['reading', 'drawing'],
        rest: ['reading', 'stargazing'],
        encourage: ['drawing', 'watering'],
        celebrate: ['watering', 'stargazing'],
      }
      const preferred = alternatives.filter((candidate) => personalityActivities[companionPersonality.value ?? 'pet'].includes(candidate))
      const pool = companionPersonality.value && preferred.length && Math.random() < 0.65 ? preferred : alternatives
      const activity = pool[Math.floor(Math.random() * pool.length)] ?? candidates[0]
      lastAutonomousActivity = activity
      if (activity === 'watering' || activity === 'reading' || activity === 'stargazing') {
        ui.recordCompanionRoomActivity(activity)
      }
      autonomousActivity.value = activity
      ambientMood.value = activity === 'watering' ? 'celebrate' : activity === 'reading' || activity === 'drawing' ? 'thinking' : 'curious'
      if (ambientResetTimer) clearTimeout(ambientResetTimer)
      ambientResetTimer = setTimeout(() => {
        if (autonomousActivity.value === activity) autonomousActivity.value = 'idle'
        if (['curious', 'thinking', 'celebrate'].includes(ambientMood.value)) ambientMood.value = 'awake'
        ambientResetTimer = undefined
      }, 9000)
    } else {
      ambientMood.value = Math.random() > 0.5 ? 'curious' : 'thinking'
      if (ambientResetTimer) clearTimeout(ambientResetTimer)
      ambientResetTimer = setTimeout(() => {
        if (ambientMood.value === 'curious' || ambientMood.value === 'thinking') ambientMood.value = 'awake'
      }, 4200)
    }
    scheduleAmbientBeat()
  }, delay)
}

function scheduleActiveNudge(): void {
  if (activeNudgeTimer) clearTimeout(activeNudgeTimer)
  if (document.hidden || !ui.companionVisible || companionPanelOpen.value || companionMemory.value) return
  activeNudgeTimer = setTimeout(() => {
    activeNudgeTimer = undefined
    const stillActive = Date.now() - lastActivityAt < 2 * 60 * 1000
    if (!stillActive || document.hidden || companionPanelOpen.value || companionMemory.value) return
    ambientMood.value = 'steady'
    if (ambientResetTimer) clearTimeout(ambientResetTimer)
    ambientResetTimer = setTimeout(() => {
      if (ambientMood.value === 'steady') ambientMood.value = 'awake'
      ambientResetTimer = undefined
      scheduleAmbientBeat()
    }, 6000)
  }, 12 * 60 * 1000)
}

function markCompanionActivity(): void {
  const now = Date.now()
  const wasAway = now - lastActivityAt >= 2 * 60 * 1000
  lastActivityAt = now
  idleSince = now
  autonomousActivity.value = 'idle'
  if (!companionMemory.value && !['welcome', 'welcomeLong'].includes(ambientMood.value)) ambientMood.value = 'awake'
  if (ambientResetTimer) clearTimeout(ambientResetTimer)
  if (wasAway) scheduleActiveNudge()
  scheduleAmbientBeat()
}

function handleVisibilityChange(): void {
  if (document.hidden) {
    hiddenAt = Date.now()
    autonomousActivity.value = 'idle'
    clearAmbientTimers()
    if (activeNudgeTimer) clearTimeout(activeNudgeTimer)
    activeNudgeTimer = undefined
    return
  }
  const awayFor = hiddenAt === undefined ? 0 : Date.now() - hiddenAt
  hiddenAt = undefined
  if (!companionMemory.value && awayFor >= 5 * 60 * 1000 && Date.now() - lastWelcomeAt >= 10 * 60 * 1000) {
    ambientMood.value = awayFor >= 30 * 60 * 1000 ? 'welcomeLong' : 'welcome'
    lastWelcomeAt = Date.now()
    if (ambientResetTimer) clearTimeout(ambientResetTimer)
    const welcomeMood = ambientMood.value
    ambientResetTimer = setTimeout(() => {
      if (ambientMood.value === welcomeMood) ambientMood.value = 'awake'
      ambientResetTimer = undefined
    }, 6500)
  } else {
    markCompanionActivity()
  }
  scheduleActiveNudge()
  scheduleAmbientBeat()
}

watch([activityLoaded, todayCount], ([loaded, count]) => {
  if (!loaded) return
  if (!hasObservedInitialCount) {
    observedTodayCount = count
    hasObservedInitialCount = true
    return
  }
  const previousCount = observedTodayCount
  observedTodayCount = count
  if (count <= previousCount || companionMemory.value || companionPanelOpen.value || document.hidden) return
  ambientMood.value = 'celebrate'
  if (ambientResetTimer) clearTimeout(ambientResetTimer)
  ambientResetTimer = setTimeout(() => {
    if (ambientMood.value === 'celebrate') ambientMood.value = 'awake'
    ambientResetTimer = undefined
    scheduleAmbientBeat()
  }, 6500)
  scheduleAmbientBeat()
})

onMounted(() => {
  // Shared with the journal page; a failed read only leaves the heatmap empty.
  void documentStore.refreshActivity()
  document.addEventListener('visibilitychange', handleVisibilityChange)
  routineClockTimer = setInterval(() => {
    localHour.value = new Date().getHours()
  }, 60 * 1000)
  scheduleActiveNudge()
  window.addEventListener('pointerdown', markCompanionActivity, { passive: true })
  window.addEventListener('keydown', markCompanionActivity)
  scheduleAmbientBeat()
})

onBeforeUnmount(() => {
  clearAmbientTimers()
  if (routineClockTimer) clearInterval(routineClockTimer)
  if (activeNudgeTimer) clearTimeout(activeNudgeTimer)
  if (companionMemoryTimer) clearTimeout(companionMemoryTimer)
  document.removeEventListener('visibilitychange', handleVisibilityChange)
  window.removeEventListener('pointerdown', markCompanionActivity)
  window.removeEventListener('keydown', markCompanionActivity)
})

function toggleCompanionPanel(): void {
  companionPanelOpen.value = !companionPanelOpen.value
  if (!companionPanelOpen.value) {
    markCompanionActivity()
    scheduleActiveNudge()
  } else {
    autonomousActivity.value = 'idle'
    clearAmbientTimers()
    if (activeNudgeTimer) clearTimeout(activeNudgeTimer)
    activeNudgeTimer = undefined
  }
}

function cycleRoomWeather(): void {
  roomWeather.value = roomWeather.value === 'sunny' ? 'rainy' : roomWeather.value === 'rainy' ? 'starry' : 'sunny'
  markCompanionActivity()
}

function toggleRoomRest(): void {
  companionResting.value = !companionResting.value
  if (companionResting.value) {
    interactWithCompanion('rest')
  } else {
    companionInteraction.value = 'idle'
    companionMemory.value = null
    if (companionMemoryTimer) clearTimeout(companionMemoryTimer)
    companionMemoryTimer = undefined
    markCompanionActivity()
  }
}

function interactWithCompanion(action: 'pet' | 'focus' | 'rest' | 'encourage' | 'celebrate'): void {
  if (action === 'focus') companionResting.value = false
  if (action === 'rest') companionResting.value = true
  ui.recordCompanionInteraction(action)
  companionInteraction.value = action
  companionMemory.value = { action, at: Date.now() }
  if (companionMemoryTimer) clearTimeout(companionMemoryTimer)
  companionMemoryTimer = setTimeout(() => {
    companionMemory.value = null
    companionInteraction.value = 'idle'
    ambientMood.value = 'awake'
    companionMemoryTimer = undefined
    scheduleActiveNudge()
    scheduleAmbientBeat()
  }, 4 * 60 * 1000)
  companionReactionKey.value += 1
  markCompanionActivity()
}

/** The home page is about today, so its primary action writes today's entry. */
function writeToday(): void {
  emit('openJournalDay', todayDayKey())
}

function updatedAt(value: string): string {
  return formatKnowledgeUpdatedAt(value, new Date(), locale.value)
}

function journalDate(value: string): string {
  // Entries belong to the day they were written, not the last edit.
  return formatJournalDay(value, locale.value)
}
</script>

<template>
  <section class="home-page" aria-labelledby="home-heading">
    <header class="home-hero">
      <div class="home-hero-copy">
        <span class="home-eyebrow">{{ t('home.eyebrow') }}</span>
        <h1 id="home-heading">{{ t('home.heading') }}</h1>
        <p>{{ t('home.subtitle') }}</p>
        <div class="home-actions">
          <button type="button" class="home-primary" @click="writeToday">
            <AppIcon name="journal" :size="16" /> {{ t('home.writeJournal') }}
          </button>
          <button type="button" class="home-secondary" @click="emit('importDocuments')">
            <AppIcon name="attachment" :size="16" /> {{ t('home.importDocuments') }}
          </button>
          <button type="button" class="home-secondary" @click="emit('goToJournal')">
            <AppIcon name="journal" :size="16" /> {{ t('home.openJournal') }}
          </button>
        </div>
      </div>
      <div v-if="ui.companionVisible" class="home-companion">
        <div class="home-companion-scene">
          <div class="home-companion-art" :class="[`stage-${Math.min(4, ui.companionLevel >= 5 ? 4 : ui.companionLevel >= 3 ? 3 : ui.companionLevel >= 2 ? 2 : 1)}`, `scene-${dayPhase}`, `weather-${roomWeather}`, `pose-${companionPose}`, companionPersonality ? `personality-${companionPersonality}` : 'personality-none']">
            <span class="home-companion-room" aria-hidden="true">
              <span class="room-window" :class="{ 'is-stargazing': autonomousActivity === 'stargazing' }"><span>{{ roomWeather === 'rainy' ? '☂' : roomWeather === 'starry' ? '✦' : dayPhase === 'night' ? '☾' : '☀' }}</span><i v-if="autonomousActivity === 'stargazing'" class="room-shooting-star" /><i v-if="autonomousActivity === 'stargazing' && ui.companionLevel >= 5" class="room-constellation" /></span>
              <span class="room-shelf" :class="[`collection-stage-${shelfCollectionStage}`, { 'is-reading': autonomousActivity === 'reading' }]"><i /><i /><i /></span>
              <span class="room-plant" :class="[`garden-stage-${plantGrowthStage}`, { 'is-watered': autonomousActivity === 'watering' }]">✿</span>
              <span v-if="dayPhase === 'night' || dayPhase === 'middayRest' || companionResting" class="room-bed"><i /></span>
              <span v-else class="room-desk"><i /></span>
              <span v-if="autonomousActivity === 'drawing' && ui.companionLevel >= 3" class="room-sketchpad" aria-hidden="true"><i /></span>
              <span v-if="ui.companionLevel >= 2" class="room-wall-lamp" aria-hidden="true">✧</span>
              <span v-if="ui.companionLevel >= 3" class="room-picture" aria-hidden="true">♡</span>
              <span v-if="ui.companionLevel >= 5" class="room-star-light" aria-hidden="true">✦</span>
              <span v-if="ui.companionLevel >= 8" class="room-garland" aria-hidden="true">✧ · ✦ · ✧</span>
              <span v-if="companionPersonality" class="room-personality-detail" :class="`detail-${companionPersonality}`" aria-hidden="true">{{ companionPersonality === 'pet' ? '♡' : companionPersonality === 'focus' ? '⌁' : companionPersonality === 'rest' ? '☁' : companionPersonality === 'encourage' ? '✿' : '✧' }}</span>
            </span>
            <button type="button" class="room-hotspot room-window-hotspot" :aria-label="t('home.mascot.room.weather')" :title="t('home.mascot.room.weather')" @click="cycleRoomWeather">
              <span class="sr-only">{{ t('home.mascot.room.weather') }}</span>
            </button>
            <button type="button" class="room-hotspot room-shelf-hotspot" :aria-label="t('home.mascot.room.collection')" :title="t('home.mascot.room.collection')" :aria-expanded="roomShelfOpen" @click="roomShelfOpen = !roomShelfOpen">
              <span class="sr-only">{{ t('home.mascot.room.collection') }}</span>
            </button>
            <button v-if="dayPhase === 'night' || dayPhase === 'middayRest' || companionResting" type="button" class="room-hotspot room-bed-hotspot" :aria-label="companionResting ? t('home.mascot.room.wake') : t('home.mascot.room.sleep')" @click="toggleRoomRest">
              <span class="sr-only">{{ companionResting ? t('home.mascot.room.wake') : t('home.mascot.room.sleep') }}</span>
            </button>
            <button v-else type="button" class="room-hotspot room-desk-hotspot" :aria-label="t('home.mascot.room.focus')" :title="t('home.mascot.room.focus')" @click="interactWithCompanion('focus')">
              <span class="sr-only">{{ t('home.mascot.room.focus') }}</span>
            </button>
            <button type="button" class="home-companion-avatar" :aria-expanded="companionPanelOpen" :aria-label="t('home.mascot.interact')" @click="toggleCompanionPanel">
              <ShizhiMascot compact :variant="ui.companionStyle" :src="ui.customCompanionUrl" :mood="mascotMood" :reaction="companionInteraction" :reaction-key="companionReactionKey" :personality="companionPersonality ?? undefined" />
              <span v-if="ui.companionAccessory !== 'none'" :key="companionReactionKey" class="home-companion-accessory is-reacting" :class="`accessory-${ui.companionAccessory}`" aria-hidden="true">{{ wardrobeItems.find((item) => item.value === ui.companionAccessory)?.symbol }}</span>
              <span class="home-companion-sparkle sparkle-one" aria-hidden="true">✦</span>
              <span class="home-companion-sparkle sparkle-two" aria-hidden="true">✧</span>
              <span class="home-companion-stage-mark" aria-hidden="true">✦</span>
            </button>
            <div v-if="roomShelfOpen" class="room-collection" role="status">
              <strong>{{ t('home.mascot.room.collectionTitle') }}</strong>
              <span>{{ t('home.mascot.room.collectionBody', { level: ui.companionLevel, xp: ui.companionExperience }) }}</span>
              <small>{{ t('home.mascot.room.plantMemory', { count: ui.companionPlantCare }) }}</small>
              <small>{{ t('home.mascot.room.readingMemory', { count: ui.companionReadingCount }) }}</small>
              <small>{{ t('home.mascot.room.stargazingMemory', { count: ui.companionStargazingCount }) }}</small>
              <small v-if="favoriteInteractionLabel">{{ favoriteInteractionLabel }}</small>
              <small v-if="companionPersonalityLabel">{{ t('home.mascot.room.personalityLabel', { personality: companionPersonalityLabel }) }}</small>
              <small v-else-if="ui.favoriteCompanionInteraction">{{ t('home.mascot.room.personalityGrowing') }}</small>
              <small>{{ t('home.mascot.room.collectionUnlocks') }}</small>
            </div>
          </div>
          <div class="home-companion-bubble">{{ mascotMessage }}</div>
          <small>{{ companionTip }}</small>
        </div>
        <div v-if="companionPanelOpen" class="home-companion-panel">
          <span class="home-companion-panel-title">{{ t('home.mascot.panelTitle') }}</span>
          <p v-if="companionMemoryHint" class="home-companion-memory" aria-live="polite">{{ companionMemoryHint }}</p>
          <div class="home-companion-growth">
            <div class="home-companion-growth-heading">
              <strong>{{ t('home.mascot.level', { level: ui.companionLevel }) }}</strong>
              <span>{{ companionStage }}</span>
              <span>{{ ui.companionExperience }} XP</span>
            </div>
            <div
              class="home-companion-growth-track"
              role="progressbar"
              :aria-label="t('home.mascot.progress')"
              :aria-valuemin="0"
              :aria-valuemax="100"
              :aria-valuenow="ui.companionExperienceProgress"
            >
              <span :style="{ width: `${ui.companionExperienceProgress}%` }" />
            </div>
            <small>{{ t('home.mascot.nextLevel', { xp: ui.companionExperienceRemaining }) }}</small>
          </div>
          <section class="home-companion-wardrobe" :aria-label="t('home.mascot.wardrobeTitle')">
            <div class="home-companion-wardrobe-heading"><strong>{{ t('home.mascot.wardrobeTitle') }}</strong><small>{{ t('home.mascot.wardrobeHint') }}</small></div>
            <div class="home-companion-wardrobe-grid">
              <button v-for="item in wardrobeItems" :key="item.value" type="button"
                :class="{ selected: ui.companionAccessory === item.value, locked: ui.companionLevel < item.unlockLevel }"
                :disabled="ui.companionLevel < item.unlockLevel" :aria-pressed="ui.companionAccessory === item.value"
                :title="ui.companionLevel < item.unlockLevel ? t('home.mascot.accessoryLocked', { level: item.unlockLevel }) : item.label"
                @click="ui.setCompanionAccessory(item.value)">
                <span class="wardrobe-symbol" aria-hidden="true">{{ item.symbol || '✕' }}</span><span>{{ item.label }}</span>
                <small v-if="ui.companionLevel < item.unlockLevel">Lv.{{ item.unlockLevel }}</small>
              </button>
            </div>
          </section>
          <div class="home-companion-actions">
            <button type="button" @click="interactWithCompanion('pet')">{{ t('home.mascot.actionPet') }}</button>
            <button type="button" @click="interactWithCompanion('focus')">{{ t('home.mascot.actionFocus') }}</button>
            <button type="button" @click="interactWithCompanion('rest')">{{ t('home.mascot.actionRest') }}</button>
            <button v-if="ui.companionLevel >= 2" type="button" @click="interactWithCompanion('encourage')">{{ t('home.mascot.actionEncourage') }}</button>
            <button v-if="ui.companionLevel >= 3" type="button" @click="interactWithCompanion('celebrate')">{{ t('home.mascot.actionCelebrate') }}</button>
          </div>
          <button type="button" class="home-companion-close" @click="toggleCompanionPanel">{{ t('common.close') }}</button>
        </div>
      </div>
    </header>

    <div class="home-stats">
      <article class="home-stat">
        <span>{{ t('home.stats.documents') }}</span>
        <strong>{{ documentStore.documents.length }}</strong>
        <small>{{ t('home.stats.documentsHint') }}</small>
      </article>
      <article class="home-stat">
        <span>{{ t('home.stats.journals') }}</span>
        <strong>{{ documentStore.journals.length }}</strong>
        <small>{{ t('home.stats.journalsHint', { count: todayCount }) }}</small>
      </article>
      <article class="home-stat">
        <span>{{ t('home.stats.favorites') }}</span>
        <strong>{{ favoriteDocuments.length }}</strong>
        <small>{{ t('home.stats.favoritesHint') }}</small>
      </article>
      <article class="home-stat">
        <span>{{ t('home.stats.categories') }}</span>
        <strong>{{ documentStore.categories.length }}</strong>
        <small>{{ t('home.stats.categoriesHint') }}</small>
      </article>
    </div>

    <div v-if="goalRows.length" class="home-goals">
      <div v-for="row in goalRows" :key="row.label" class="home-goal">
        <span>{{ row.label }}</span>
        <div class="home-goal-track">
          <div class="home-goal-fill" :style="{ width: `${Math.min(100, Math.round((row.done / row.goal) * 100))}%` }" />
        </div>
        <small>{{ row.done }} / {{ row.goal }}</small>
      </div>
    </div>

    <div v-if="isEmpty" class="home-empty">
      <span class="home-empty-mark">{{ t('document.brandLetter') }}</span>
      <strong>{{ t('home.empty.title') }}</strong>
      <span>{{ t('home.empty.body') }}</span>
    </div>

    <template v-else>
      <ActivityHeatmap
        v-if="activityLoaded"
        class="home-heatmap"
        :days="activity.days"
        :journal-days="journalDays"
        @select-day="emit('openJournalDay', $event)"
      />

      <div class="home-columns">
        <section class="home-column" aria-labelledby="home-recent-heading">
          <header class="home-column-heading">
            <h2 id="home-recent-heading">{{ t('home.recent.heading') }}</h2>
            <button type="button" @click="emit('goToLibrary')">{{ t('home.recent.viewAll') }}</button>
          </header>
          <ul v-if="recentDocuments.length" class="home-list">
            <li v-for="document in recentDocuments" :key="document.id">
              <button type="button" class="home-entry" @click="emit('openDocument', document.id)">
                <span class="home-entry-icon"><AppIcon :name="document.favorite ? 'star' : 'file'" :size="16" /></span>
                <span class="home-entry-copy">
                  <strong>{{ document.title }}</strong>
                  <small>{{ updatedAt(document.updatedAt) }}</small>
                </span>
              </button>
            </li>
          </ul>
          <p v-else class="home-empty-note">{{ t('home.recent.empty') }}</p>
        </section>

        <section class="home-column" aria-labelledby="home-journal-heading">
          <header class="home-column-heading">
            <h2 id="home-journal-heading">{{ t('home.journals.heading') }}</h2>
            <button type="button" @click="emit('goToJournal')">{{ t('home.journals.viewAll') }}</button>
          </header>
          <ul v-if="recentJournals.length" class="home-list">
            <li v-for="journal in recentJournals" :key="journal.id">
              <button type="button" class="home-entry" @click="emit('openJournal', journal.id)">
                <span class="home-entry-icon journal"><AppIcon name="journal" :size="16" /></span>
                <span class="home-entry-copy">
                  <strong>{{ journal.title }}</strong>
                  <small>{{ journalDate(journal.createdAt) }}</small>
                </span>
              </button>
            </li>
          </ul>
          <p v-else class="home-empty-note">{{ t('home.journals.empty') }}</p>
        </section>
      </div>
    </template>
  </section>
</template>

<style scoped>
.home-page {
  display: flex;
  min-width: 0;
  flex: 1;
  flex-direction: column;
  gap: 20px;
  overflow: auto;
  padding: 34px clamp(24px, 5vw, 72px) 48px;
  background: var(--panel-bg);
  scrollbar-width: thin;
}

.home-hero {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 24px;
  padding: 28px 32px;
  border: 1px solid var(--border-soft);
  border-radius: 18px;
  background: linear-gradient(135deg, var(--accent-faint), var(--panel-strong) 62%);
  animation: home-rise var(--motion-slow) var(--ease-out) both;
}

.home-hero-copy {
  min-width: 0;
}

.home-eyebrow {
  color: var(--accent);
  font-size: 9px;
  font-weight: 750;
  letter-spacing: 0.2em;
}

.home-hero h1 {
  margin: 8px 0 6px;
  color: var(--text-primary);
  font-size: 28px;
  letter-spacing: -0.02em;
}

.home-hero p {
  margin: 0;
  color: var(--text-secondary);
  font-size: 13px;
  line-height: 1.65;
}

.home-actions {
  display: flex;
  flex-wrap: wrap;
  gap: 9px;
  margin-top: 16px;
}

.home-primary,
.home-secondary {
  display: inline-flex;
  height: 34px;
  align-items: center;
  gap: 6px;
  padding: 0 14px;
  border-radius: 9px;
  cursor: pointer;
  font: inherit;
  font-size: 12px;
  font-weight: 620;
  transition: transform var(--motion-fast) var(--ease-out), border-color var(--motion-fast) var(--ease-out);
}

.home-primary:hover,
.home-secondary:hover {
  transform: translateY(-1px);
}

.home-primary {
  border: 1px solid var(--accent);
  background: var(--accent);
  color: white;
}

.home-secondary {
  border: 1px solid var(--border-strong);
  background: var(--panel-strong);
  color: var(--text-secondary);
}

.home-secondary:hover {
  color: var(--text-primary);
  border-color: var(--accent);
}

.home-companion {
  position: relative;
  display: flex;
  width: 190px;
  flex: 0 0 auto;
  flex-direction: column;
  align-items: center;
  gap: 7px;
  padding: 8px 10px 10px;
  border: 1px solid var(--accent-soft-border);
  border-radius: 14px;
  background: color-mix(in srgb, var(--panel-strong) 86%, transparent);
  text-align: center;
}

.home-companion-avatar {
  display: flex;
  width: 100%;
  flex-direction: column;
  align-items: center;
  gap: 4px;
  padding: 0;
  border: 0;
  border-radius: 9px;
  background: transparent;
  cursor: pointer;
  font: inherit;
  text-align: center;
}

.home-companion-avatar:focus-visible,
.home-companion-actions button:focus-visible,
.home-companion-close:focus-visible {
  outline: 2px solid var(--accent);
  outline-offset: 3px;
}

.home-companion :deep(.shizhi-mascot.is-compact) {
  width: 108px;
  height: 108px;
}

.home-companion-bubble {
  color: var(--text-primary);
  font-size: 10.5px;
  font-weight: 600;
  line-height: 1.4;
}

.home-companion-art {
  position: relative;
  display: grid;
  width: 124px;
  height: 116px;
  flex: 0 0 auto;
  place-items: center;
  isolation: isolate;
}

.home-companion-room {
  position: absolute;
  inset: 8px 2px 4px;
  z-index: 0;
  overflow: hidden;
  border: 1px solid color-mix(in srgb, var(--accent) 14%, var(--border-soft));
  border-radius: 15px;
  background: linear-gradient(180deg, color-mix(in srgb, var(--accent-faint) 72%, var(--panel-bg)) 0%, color-mix(in srgb, var(--panel-bg) 94%, transparent) 72%);
  box-shadow: inset 0 -9px 0 color-mix(in srgb, var(--accent) 5%, transparent);
  transition: background 500ms ease, border-color 500ms ease;
}
.home-companion-room::after {
  position: absolute;
  right: 0;
  bottom: 8px;
  left: 0;
  height: 1px;
  background: color-mix(in srgb, var(--accent) 14%, transparent);
  content: '';
}
.room-window {
  position: absolute;
  top: 10px;
  left: 9px;
  display: grid;
  width: 28px;
  height: 34px;
  place-items: center;
  border: 2px solid color-mix(in srgb, var(--accent) 22%, var(--border-soft));
  border-radius: 7px;
  background: color-mix(in srgb, #fff 62%, var(--accent-faint));
  box-shadow: inset 0 -10px 0 color-mix(in srgb, var(--accent) 7%, transparent);
}
.room-window::before,
.room-window::after {
  position: absolute;
  background: color-mix(in srgb, var(--accent) 17%, transparent);
  content: '';
}
.room-window::before { width: 1px; height: 100%; }
.room-window::after { width: 100%; height: 1px; }
.room-window span { z-index: 1; color: var(--accent-strong); font-size: 12px; line-height: 1; }
.room-hotspot { position: absolute; z-index: 4; display: block; padding: 0; border: 0; border-radius: 7px; background: transparent; cursor: pointer; }
.room-hotspot:hover { background: color-mix(in srgb, var(--accent) 12%, transparent); }
.room-hotspot:focus-visible { outline: 2px solid var(--accent); outline-offset: 1px; }
.room-window-hotspot { top: 16px; left: 7px; width: 32px; height: 38px; }
.room-shelf-hotspot { top: 10px; right: 5px; width: 34px; height: 22px; }
.room-desk-hotspot { bottom: 9px; left: 5px; width: 44px; height: 28px; }
.room-bed-hotspot { right: 3px; bottom: 8px; width: 47px; height: 30px; }
.room-wall-lamp { position: absolute; top: 51px; left: 17px; color: #d7b86c; font-size: 11px; }
.room-picture { position: absolute; top: 53px; right: 15px; display: grid; width: 12px; height: 11px; place-items: center; border: 1px solid color-mix(in srgb, var(--accent) 35%, var(--border-soft)); border-radius: 2px; color: #d58caa; font-size: 8px; }
.room-star-light { position: absolute; top: 40px; left: 52px; color: #d7b86c; font-size: 9px; text-shadow: 0 0 7px #e9d48a; }
.room-garland { position: absolute; top: 2px; left: 43px; color: #c4a7e8; font-size: 6px; letter-spacing: 1px; }
/* A formed personality leaves a small, persistent signature in the room. */
.room-personality-detail { position: absolute; z-index: 1; top: 69px; right: 14px; display: grid; width: 15px; height: 15px; place-items: center; border: 1px solid transparent; border-radius: 6px; font-size: 12px; line-height: 1; opacity: .9; pointer-events: none; transition: color 400ms ease, background 400ms ease, border-color 400ms ease, box-shadow 400ms ease; }
.room-personality-detail.detail-pet { color: #c879a0; background: #f6dce8a8; border-color: #e9b9d0; box-shadow: 0 0 8px #e9b9d044; }
.room-personality-detail.detail-focus { color: #7186bd; background: #e3e9f8b8; border-color: #b9c7e8; box-shadow: 0 0 7px #9baee044; }
.room-personality-detail.detail-rest { color: #8b82b7; background: #ece9f8b8; border-color: #d0c9e9; box-shadow: 0 0 8px #c5bce844; }
.room-personality-detail.detail-encourage { color: #659b78; background: #e2f1e4b8; border-color: #b9dcbf; box-shadow: 0 0 8px #a9d6ae55; }
.room-personality-detail.detail-celebrate { color: #b58a42; background: #f8efd6c7; border-color: #ead49b; box-shadow: 0 0 9px #e8ce8b66; }
.home-companion-art.personality-pet .room-picture { color: #c879a0; text-shadow: 0 0 5px #e9b9d088; }
.home-companion-art.personality-focus .room-desk { box-shadow: 0 0 7px #9baee077; }
.home-companion-art.personality-rest .room-bed { box-shadow: 0 0 8px #c5bce877, 0 3px 0 color-mix(in srgb, var(--accent) 12%, transparent); }
.home-companion-art.personality-encourage .room-plant { filter: saturate(1.25) drop-shadow(0 0 4px #a9d6ae88); }
.home-companion-art.personality-celebrate .room-star-light { text-shadow: 0 0 9px #f0d48b, 0 0 14px #f0d48b77; }
.home-companion-art.weather-rainy .home-companion-room { background-image: linear-gradient(180deg, color-mix(in srgb, #8299bd 28%, var(--panel-bg)), color-mix(in srgb, #a5b2c8 12%, var(--panel-bg))); }
.home-companion-art.weather-rainy .room-window span { color: #6685b3; }
.home-companion-art.weather-starry .room-window { background: color-mix(in srgb, #34385e 42%, var(--panel-bg)); }
.home-companion-art.weather-starry .room-window span { color: #f0df9a; }

/* Small ambient details make the room feel alive without adding a runtime. */
.home-companion-art.weather-rainy .home-companion-room::before {
  position: absolute;
  top: 10px;
  left: 10px;
  width: 26px;
  height: 32px;
  border-radius: 5px;
  background: repeating-linear-gradient(112deg, transparent 0 5px, #7899c966 5px 6px, transparent 6px 10px);
  content: '';
  animation: room-rain-drift 1.8s linear infinite;
  pointer-events: none;
}
.home-companion-art.weather-starry .home-companion-room::before {
  position: absolute;
  top: 13px;
  left: 15px;
  width: 18px;
  height: 22px;
  background: radial-gradient(circle at 20% 25%, #fff1b8 0 1px, transparent 1.7px), radial-gradient(circle at 72% 58%, #fff1b8 0 1px, transparent 1.7px), radial-gradient(circle at 38% 84%, #fff1b8 0 1px, transparent 1.7px);
  content: '';
  animation: room-stars-twinkle 2.4s ease-in-out infinite alternate;
  pointer-events: none;
}
@keyframes room-rain-drift {
  from { background-position: 0 -8px; }
  to { background-position: 0 8px; }
}
@keyframes room-stars-twinkle {
  from { opacity: 0.45; }
  to { opacity: 1; }
}
.home-companion-art.pose-reading .shizhi-mascot {
  filter: drop-shadow(0 3px 5px color-mix(in srgb, var(--accent) 15%, transparent));
}
.home-companion-art.pose-focusing .home-companion-avatar {
  animation: companion-focus-glance 5.2s ease-in-out infinite;
}
.home-companion-art.pose-resting .home-companion-avatar {
  animation: companion-soft-breath 3.8s ease-in-out infinite;
}
.home-companion-art.pose-watering .home-companion-avatar {
  transform: translate(-24px, -2px) scale(0.92) rotate(3deg);
}
.home-companion-art.pose-stargazing .home-companion-avatar {
  transform: translate(18px, -9px) scale(0.94);
}
.home-companion-art.pose-drawing .home-companion-avatar {
  transform: translate(-16px, -3px) scale(0.94) rotate(-2deg);
}
.home-companion-art.pose-watering .home-companion-avatar::after {
  position: absolute; top: 12px; left: 7px; color: #7ba88b;
  content: '✿'; font-size: 12px; animation: companion-focus-spark 2.8s ease-in-out infinite;
}
.home-companion-art.pose-stargazing .home-companion-avatar::after {
  position: absolute; top: 8px; right: 8px; color: #e5ca82;
  content: '✦'; font-size: 13px; animation: companion-focus-spark 2.8s ease-in-out infinite;
}
.home-companion-art.pose-focusing .home-companion-avatar::after {
  position: absolute;
  top: 13px;
  right: 12px;
  color: var(--accent-strong);
  content: '✦';
  font-size: 11px;
  animation: companion-focus-spark 2.6s ease-in-out infinite;
}
.home-companion-art.pose-resting .home-companion-avatar::after {
  position: absolute;
  top: 11px;
  right: 7px;
  color: var(--text-tertiary);
  content: 'z z';
  font-size: 9px;
  letter-spacing: 1px;
  animation: companion-snooze 2.8s ease-in-out infinite;
}
@keyframes companion-focus-glance {
  0%, 72%, 100% { filter: none; }
  78% { filter: brightness(1.08); }
  84% { filter: none; }
}
@keyframes companion-soft-breath {
  0%, 100% { filter: brightness(0.98); }
  50% { filter: brightness(1.04); }
}
@keyframes companion-focus-spark {
  0%, 100% { opacity: 0.35; transform: translateY(1px) scale(0.85); }
  50% { opacity: 1; transform: translateY(-2px) scale(1.1); }
}
@keyframes companion-snooze {
  0%, 100% { opacity: 0.35; transform: translate(0, 2px); }
  50% { opacity: 1; transform: translate(2px, -4px); }
}
/* Higher levels add a little more life to the room's ambient details. */
.home-companion-art.stage-3.weather-starry .room-window { box-shadow: 0 0 9px #f0df9a55; }
.home-companion-art.stage-4.weather-starry .home-companion-room { box-shadow: inset 0 0 18px #e5d18d22, inset 0 -9px 0 color-mix(in srgb, var(--accent) 5%, transparent); }

.room-collection { position: absolute; z-index: 6; top: 37px; right: 2px; display: flex; width: 116px; flex-direction: column; gap: 4px; padding: 8px; border: 1px solid var(--accent-soft-border); border-radius: 9px; background: var(--panel-strong); box-shadow: 0 5px 18px #30244a20; color: var(--text-secondary); font-size: 9px; text-align: left; pointer-events: none; }
.room-collection strong { color: var(--text-primary); font-size: 10px; }
.room-collection small { color: var(--text-tertiary); font-size: 8px; }
.sr-only { position: absolute; width: 1px; height: 1px; overflow: hidden; clip: rect(0, 0, 0, 0); white-space: nowrap; }
.room-shelf {
  position: absolute;
  top: 13px;
  right: 9px;
  display: flex;
  width: 26px;
  height: 13px;
  align-items: end;
  justify-content: center;
  gap: 2px;
  border-bottom: 2px solid color-mix(in srgb, var(--accent) 24%, var(--border-soft));
}
.room-shelf i { width: 5px; height: 9px; border-radius: 2px 2px 0 0; background: color-mix(in srgb, var(--accent) 38%, #d7c9ef); }
.room-shelf i:nth-child(2) { height: 7px; background: color-mix(in srgb, #d4a56a 48%, var(--accent-faint)); }
.room-plant { position: absolute; right: 9px; bottom: 12px; color: #79a98c; font-size: 16px; text-shadow: 0 2px 4px #79a98c33; transform-origin: bottom center; }
.room-plant.garden-stage-1 { font-size: 18px; filter: saturate(1.08); }
.room-plant.garden-stage-2 { font-size: 20px; filter: saturate(1.2) drop-shadow(0 0 2px #9ccfa4); }
.room-plant.garden-stage-3 { font-size: 22px; filter: saturate(1.35) drop-shadow(0 0 4px #9ccfa4); }
.room-shelf.collection-stage-1 i:first-child { background: color-mix(in srgb, #d8a36e 70%, var(--panel-strong)); }
.room-shelf.collection-stage-2 i:nth-child(-n+2) { background: color-mix(in srgb, #d8a36e 70%, var(--panel-strong)); }
.room-shelf.collection-stage-3 i { background: color-mix(in srgb, #d8a36e 70%, var(--panel-strong)); }
.room-plant.is-watered { animation: room-plant-bloom 1.4s ease-in-out 2; }
.room-shelf.is-reading i:first-child { animation: companion-page-turn 1.1s ease-in-out 2; transform-origin: bottom center; }
.room-window.is-stargazing .room-shooting-star { position: absolute; z-index: 2; top: 8px; left: 5px; width: 12px; height: 2px; border-radius: 2px; background: #e9c878; box-shadow: 0 0 5px #e9c878; transform: rotate(-35deg); animation: room-shooting-star 1.2s ease-out 1 both; }
.room-sketchpad { position: absolute; z-index: 2; bottom: 19px; left: 18px; width: 16px; height: 12px; border: 1px solid color-mix(in srgb, #c99e79 58%, var(--border-soft)); border-radius: 2px; background: #fff9e9; transform: rotate(-8deg); box-shadow: 0 2px 3px #00000012; }
.room-sketchpad i { position: absolute; top: 3px; left: 3px; width: 8px; height: 5px; border-top: 1px solid #a99bd8; border-bottom: 1px solid #a99bd8; transform: skewY(-22deg); animation: room-sketch 1.8s ease-in-out infinite; }
.room-window .room-constellation { position: absolute; z-index: 1; right: 4px; bottom: 5px; width: 12px; height: 11px; border: 1px solid #e9dca5; border-left-color: transparent; border-radius: 50%; opacity: .9; transform: rotate(25deg); animation: room-constellation-glow 2.4s ease-in-out infinite alternate; }
.room-window .room-constellation::before, .room-window .room-constellation::after { position: absolute; width: 3px; height: 3px; border-radius: 50%; background: #fff1b8; box-shadow: 0 0 4px #fff1b8; content: ''; }
.room-window .room-constellation::before { top: -2px; left: 1px; }
.room-window .room-constellation::after { right: -2px; bottom: 1px; }
@keyframes room-sketch { 0%, 100% { opacity: .5; transform: translateY(0) skewY(-22deg); } 50% { opacity: 1; transform: translateY(-2px) skewY(-22deg); } }
@keyframes room-constellation-glow { from { opacity: .55; filter: brightness(.9); } to { opacity: 1; filter: brightness(1.3); } }
@keyframes room-plant-bloom { 0%, 100% { transform: scale(1) rotate(0); } 45% { transform: scale(1.22) rotate(-9deg); } 70% { transform: scale(1.12) rotate(7deg); } }
@keyframes room-shooting-star { 0% { opacity: 0; transform: translate(-3px, 4px) rotate(-35deg); } 20% { opacity: 1; } 100% { opacity: 0; transform: translate(15px, -12px) rotate(-35deg); } }
.room-desk {
  position: absolute;
  bottom: 13px;
  left: 8px;
  width: 37px;
  height: 7px;
  border-radius: 3px;
  background: color-mix(in srgb, #c99e79 42%, var(--accent-faint));
}
.room-desk::before,
.room-desk::after { position: absolute; top: 6px; width: 2px; height: 9px; background: color-mix(in srgb, #c99e79 45%, var(--border-soft)); content: ''; }
.room-desk::before { left: 5px; }
.room-desk::after { right: 5px; }
.room-desk i { position: absolute; left: 10px; top: -6px; width: 13px; height: 6px; border-radius: 3px 3px 0 0; background: color-mix(in srgb, var(--accent) 24%, #fff); }
.room-bed {
  position: absolute;
  right: 7px;
  bottom: 13px;
  width: 39px;
  height: 13px;
  border-radius: 7px 7px 3px 3px;
  background: color-mix(in srgb, #a99bd8 30%, var(--panel-strong));
  box-shadow: 0 3px 0 color-mix(in srgb, var(--accent) 12%, transparent);
}
.room-bed i { position: absolute; top: -4px; left: 5px; width: 13px; height: 7px; border-radius: 5px; background: color-mix(in srgb, #fff 82%, var(--accent-faint)); }
.home-companion-art.scene-middayRest .home-companion-room,
.home-companion-art.scene-night .home-companion-room {
  background: linear-gradient(180deg, color-mix(in srgb, #9b91c9 20%, var(--panel-bg)), color-mix(in srgb, #8b82b5 8%, var(--panel-bg)) 75%);
}
.home-companion-art.scene-night .room-window { background: color-mix(in srgb, #35365e 32%, var(--panel-bg)); border-color: color-mix(in srgb, #8c8bc9 42%, var(--border-soft)); }
.home-companion-art.scene-night .room-window span { color: #e6dca8; }
.home-companion-art.scene-middayRest .room-window { background: color-mix(in srgb, #e8c98c 28%, var(--panel-bg)); }

.home-companion-art::before {
  position: absolute;
  z-index: -1;
  width: 94px;
  height: 94px;
  border: 1px solid transparent;
  border-radius: 50%;
  content: '';
  opacity: 0;
  transform: scale(0.88);
  transition: opacity 260ms ease, transform 360ms var(--ease-out), border-color 260ms ease;
}

.home-companion-art.stage-2::before {
  border-color: color-mix(in srgb, var(--accent) 24%, transparent);
  background: radial-gradient(circle, color-mix(in srgb, var(--accent-faint) 72%, transparent), transparent 72%);
  opacity: 1;
  transform: scale(1);
}

.home-companion-art.stage-3::before,
.home-companion-art.stage-4::before {
  width: 104px;
  height: 104px;
  border: 1px solid color-mix(in srgb, var(--accent) 34%, transparent);
  background: radial-gradient(circle, color-mix(in srgb, var(--accent-faint) 86%, transparent), transparent 72%);
  box-shadow: 0 0 0 5px color-mix(in srgb, var(--accent) 5%, transparent), 0 0 24px color-mix(in srgb, var(--accent) 13%, transparent);
  opacity: 1;
  transform: scale(1);
}

.home-companion-art.stage-4::before {
  border-color: color-mix(in srgb, var(--accent) 52%, transparent);
  box-shadow: 0 0 0 6px color-mix(in srgb, var(--accent) 7%, transparent), 0 0 30px color-mix(in srgb, var(--accent) 22%, transparent);
}

.home-companion-art :deep(.shizhi-mascot.is-compact) {
  position: relative;
  z-index: 1;
  width: 108px;
  height: 108px;
}

/* Smoothly move the companion between the room's activity spots. */
.home-companion-avatar {
  transition: transform 720ms cubic-bezier(0.22, 1, 0.36, 1);
  transform-origin: 50% 80%;
}
.home-companion-art.pose-reading .home-companion-avatar {
  transform: translate(30px, -7px) scale(0.91);
}
.home-companion-art.pose-focusing .home-companion-avatar {
  transform: translate(-28px, 7px) scale(0.94);
}
.home-companion-art.pose-resting .home-companion-avatar {
  transform: translate(25px, 9px) scale(0.82) rotate(-5deg);
}
.home-companion-art.pose-reading .home-companion-avatar::after {
  position: absolute;
  right: 7px;
  bottom: 15px;
  color: var(--accent-strong);
  content: '📖';
  font-size: 15px;
  animation: companion-page-turn 1.8s ease-in-out infinite;
}
@keyframes companion-page-turn {
  0%, 100% { transform: rotate(-8deg) translateY(0); }
  50% { transform: rotate(8deg) translateY(-3px); }
}
/* Personality accents remain static when motion is reduced or disabled. */
@media (prefers-reduced-motion: reduce) {
  .room-personality-detail { transition: none; animation: none; }
}
[data-motion="reduced"] .room-personality-detail,
[data-motion="off"] .room-personality-detail {
  transition: none;
  animation: none;
}
@media (prefers-reduced-motion: reduce) {
  .home-companion-avatar { transition: none; }
  .room-sketchpad i,
  .room-window .room-constellation,
  .room-plant.is-watered,
  .room-shelf.is-reading i:first-child,
  .room-window.is-stargazing .room-shooting-star,
  .home-companion-art.pose-reading .home-companion-avatar::after,
  .home-companion-art.pose-focusing .home-companion-avatar::after,
  .home-companion-art.pose-watering .home-companion-avatar::after,
  .home-companion-art.pose-stargazing .home-companion-avatar::after,
  .home-companion-art.pose-resting .home-companion-avatar::after,
  .home-companion-art.weather-rainy .home-companion-room::before,
  .home-companion-art.weather-starry .home-companion-room::before {
    animation: none;
  }
  .home-companion-art.pose-focusing .home-companion-avatar,
  .home-companion-art.pose-resting .home-companion-avatar {
    animation: none;
  }
}

.home-companion-accessory { position: absolute; z-index: 4; pointer-events: none; filter: drop-shadow(0 1px 2px color-mix(in srgb, var(--text-primary) 18%, transparent)); line-height: 1; }
.home-companion-accessory.accessory-scarf { right: 24px; bottom: 12px; font-size: 23px; transform: rotate(-12deg); }
.home-companion-accessory.accessory-bow { top: 8px; right: 21px; font-size: 22px; transform: rotate(12deg); }
.home-companion-accessory.accessory-glasses { top: 40px; left: 50%; font-size: 25px; transform: translateX(-50%); }
.home-companion-accessory.accessory-crown { top: -1px; left: 50%; font-size: 25px; transform: translateX(-50%) rotate(-7deg); }
.home-companion-accessory.is-reacting { animation: companion-accessory-react 520ms var(--ease-out) both; }
.home-companion-accessory.is-reacting.accessory-scarf { animation-name: companion-scarf-react; }
.home-companion-accessory.is-reacting.accessory-bow { animation-name: companion-bow-react; }
.home-companion-accessory.is-reacting.accessory-glasses { animation-name: companion-glasses-react; }
.home-companion-accessory.is-reacting.accessory-crown { animation-name: companion-crown-react; }

:global(html[data-motion="reduced"]) .home-companion-accessory.is-reacting,
:global(html[data-motion="off"]) .home-companion-accessory.is-reacting {
  animation: none;
}

@media (prefers-reduced-motion: reduce) {
  .home-companion-accessory.is-reacting { animation: none; }
}

@keyframes companion-accessory-react {
  0% { scale: 1; }
  32% { scale: 1.24; }
  58% { scale: 0.94; }
  100% { scale: 1; }
}

@keyframes companion-scarf-react {
  0%, 100% { rotate: -12deg; }
  35% { rotate: 8deg; }
  68% { rotate: -20deg; }
}

@keyframes companion-bow-react {
  0%, 100% { scale: 1; }
  38% { scale: 1.3; }
  66% { scale: 0.92; }
}

@keyframes companion-glasses-react {
  0%, 100% { translate: 0 0; }
  35% { translate: 0 -4px; }
  70% { translate: 0 1px; }
}

@keyframes companion-crown-react {
  0%, 100% { translate: 0 0; rotate: -7deg; }
  32% { translate: 0 -7px; rotate: 7deg; }
  62% { translate: 0 1px; rotate: -12deg; }
}

.home-companion-sparkle {
  position: absolute;
  z-index: 2;
  color: var(--accent);
  font-size: 14px;
  opacity: 0;
  pointer-events: none;
  transform: scale(0.5) rotate(-18deg);
  transition: opacity 240ms ease, transform 320ms var(--ease-out);
}

.home-companion-art.stage-2 .sparkle-one,
.home-companion-art.stage-3 .sparkle-one,
.home-companion-art.stage-4 .sparkle-one {
  top: 13px;
  right: 5px;
  opacity: 0.8;
  transform: scale(1) rotate(0);
}

.home-companion-art.stage-3 .sparkle-two,
.home-companion-art.stage-4 .sparkle-two {
  bottom: 13px;
  left: 4px;
  opacity: 0.78;
  transform: scale(1) rotate(12deg);
}

.home-companion-stage-mark {
  position: absolute;
  z-index: 3;
  top: 0;
  left: 50%;
  color: var(--accent-strong);
  font-size: 15px;
  opacity: 0;
  pointer-events: none;
  transform: translate(-50%, 5px) scale(0.65);
  transition: opacity 240ms ease, transform 320ms var(--ease-out);
}

.home-companion-art.stage-4 .home-companion-stage-mark {
  opacity: 1;
  transform: translate(-50%, 0) scale(1);
  text-shadow: 0 1px 10px color-mix(in srgb, var(--accent) 35%, transparent);
}

@media (prefers-reduced-motion: reduce) {
  .home-companion-art::before,
  .home-companion-sparkle,
  .home-companion-stage-mark {
    transition: none;
  }
}



.home-companion small {
  color: var(--text-tertiary);
  font-size: 9px;
  line-height: 1.4;
}

.home-companion-panel {
  display: flex;
  width: 100%;
  flex-direction: column;
  gap: 8px;
  padding: 9px;
  border: 1px solid var(--border-soft);
  border-radius: 10px;
  background: var(--panel-bg);
  text-align: left;
  animation: home-rise 160ms var(--ease-out) both;
}

.home-companion-memory {
  margin: -4px 0 2px;
  color: var(--accent);
  font-size: 11px;
  line-height: 1.5;
}

.home-companion-panel-title {
  color: var(--text-secondary);
  font-size: 10px;
  font-weight: 650;
}

.home-companion-growth {
  display: flex;
  flex-direction: column;
  gap: 5px;
  padding: 8px;
  border-radius: 8px;
  background: var(--panel-muted);
}

.home-companion-growth-heading {
  display: flex;
  align-items: center;
  justify-content: space-between;
  color: var(--text-secondary);
  font-size: 10px;
}

.home-companion-growth-heading strong {
  color: var(--accent-strong);
  font-weight: 650;
}

.home-companion-growth-heading span:nth-child(2) {
  color: var(--accent-strong);
  font-weight: 600;
}

.home-companion-growth-track {
  height: 5px;
  overflow: hidden;
  border-radius: 99px;
  background: var(--border-soft);
}

.home-companion-growth-track span {
  display: block;
  height: 100%;
  border-radius: inherit;
  background: var(--accent);
  transition: width 240ms var(--ease-out);
}

.home-companion-growth small {
  color: var(--text-tertiary);
  font-size: 9px;
}

.home-companion-wardrobe { display: flex; flex-direction: column; gap: 6px; padding: 8px; border: 1px solid var(--border-soft); border-radius: 8px; background: var(--panel-strong); }
.home-companion-wardrobe-heading { display: flex; align-items: baseline; justify-content: space-between; gap: 5px; }
.home-companion-wardrobe-heading strong { color: var(--text-secondary); font-size: 10px; }
.home-companion-wardrobe-heading small { color: var(--text-tertiary); font-size: 8px; }
.home-companion-wardrobe-grid { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 5px; }
.home-companion-wardrobe-grid button { display: flex; min-width: 0; min-height: 43px; flex-direction: column; align-items: center; justify-content: center; gap: 2px; padding: 4px; border: 1px solid var(--border-soft); border-radius: 7px; background: var(--panel-bg); color: var(--text-secondary); cursor: pointer; font: inherit; font-size: 9px; }
.home-companion-wardrobe-grid button.selected { border-color: var(--accent); background: var(--accent-faint); color: var(--accent-strong); }
.home-companion-wardrobe-grid button.locked { opacity: 0.48; cursor: not-allowed; }
.home-companion-wardrobe-grid button:focus-visible { outline: 2px solid var(--accent); outline-offset: 2px; }
.home-companion-wardrobe-grid .wardrobe-symbol { min-height: 16px; font-size: 15px; }
.home-companion-wardrobe-grid button small { color: var(--text-tertiary); font-size: 8px; }

.home-companion-actions {
  display: grid;
  grid-template-columns: 1fr;
  gap: 5px;
}

.home-companion-actions button,
.home-companion-close {
  min-height: 28px;
  padding: 5px 8px;
  border: 1px solid var(--border-soft);
  border-radius: 7px;
  background: var(--panel-strong);
  color: var(--text-secondary);
  cursor: pointer;
  font: inherit;
  font-size: 10px;
  text-align: left;
  transition: background var(--motion-fast) var(--ease-out), border-color var(--motion-fast) var(--ease-out), color var(--motion-fast) var(--ease-out);
}

.home-companion-actions button:hover,
.home-companion-close:hover {
  border-color: var(--accent-soft-border);
  background: var(--accent-faint);
  color: var(--accent-strong);
}

.home-companion-close {
  align-self: flex-end;
  min-height: 24px;
  border-color: transparent;
  background: transparent;
  text-align: center;
}

.home-stats {
  display: grid;
  grid-template-columns: repeat(auto-fit, minmax(120px, 1fr));
  gap: 0;
  overflow: hidden;
  border: 1px solid var(--border-soft);
  border-radius: 12px;
  background: var(--panel-strong);
}

.home-stat {
  display: flex;
  min-width: 0;
  flex-direction: column;
  gap: 2px;
  padding: 10px 15px;
  background: transparent;
  transition: background var(--motion-fast) var(--ease-out);
}

.home-stat + .home-stat {
  border-left: 1px solid var(--divider-soft);
}

.home-stat:hover {
  background: var(--panel-muted);
}

.home-stat span {
  color: var(--text-tertiary);
  font-size: 10px;
}

.home-stat strong {
  color: var(--text-primary);
  font-size: 16px;
  font-weight: 650;
  font-variant-numeric: tabular-nums;
}

.home-stat small {
  color: var(--text-tertiary);
  font-size: 9.5px;
}

@media (max-width: 620px) {
  .home-stats {
    grid-template-columns: repeat(2, minmax(0, 1fr));
  }

  .home-stat {
    padding: 9px 12px;
  }

  .home-stat:nth-child(3) {
    border-left: 0;
    border-top: 1px solid var(--divider-soft);
  }

  .home-stat:nth-child(4) {
    border-top: 1px solid var(--divider-soft);
  }
}

.home-heatmap {
  animation: home-rise var(--motion-slow) var(--ease-out) 60ms both;
}

.home-columns {
  display: grid;
  grid-template-columns: repeat(auto-fit, minmax(280px, 1fr));
  gap: 14px;
  animation: home-rise var(--motion-slow) var(--ease-out) 120ms both;
}

.home-column {
  padding: 14px 16px;
  border: 1px solid var(--border-soft);
  border-radius: 13px;
  background: var(--panel-strong);
}

.home-column-heading {
  display: flex;
  align-items: center;
  justify-content: space-between;
  margin-bottom: 8px;
}

.home-column-heading h2 {
  margin: 0;
  color: var(--text-primary);
  font-size: 12.5px;
}

.home-column-heading button {
  border: 0;
  background: transparent;
  color: var(--accent);
  cursor: pointer;
  font: inherit;
  font-size: 10px;
}

.home-list {
  display: flex;
  flex-direction: column;
  gap: 2px;
  margin: 0;
  padding: 0;
  list-style: none;
}

.home-entry {
  display: flex;
  width: 100%;
  align-items: center;
  gap: 10px;
  padding: 7px 8px;
  border: 0;
  border-radius: 9px;
  background: transparent;
  cursor: pointer;
  text-align: left;
  transition: background var(--motion-fast) var(--ease-out);
}

.home-entry:hover {
  background: var(--panel-muted);
}

.home-entry-icon {
  display: grid;
  width: 28px;
  height: 28px;
  flex: 0 0 auto;
  place-items: center;
  border-radius: 8px;
  background: var(--accent-faint);
  color: var(--accent);
}

.home-entry-icon.journal {
  background: var(--state-success-bg);
  color: var(--state-success-fg);
}

.home-entry-copy {
  display: flex;
  min-width: 0;
  flex-direction: column;
  gap: 2px;
}

.home-entry-copy strong {
  overflow: hidden;
  color: var(--text-primary);
  font-size: 11.5px;
  font-weight: 600;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.home-entry-copy small {
  color: var(--text-tertiary);
  font-size: 9.5px;
}

.home-empty-note {
  margin: 4px 0 0;
  color: var(--text-tertiary);
  font-size: 10.5px;
}

.home-empty {
  display: flex;
  flex: 1;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  gap: 9px;
  color: var(--text-secondary);
  font-size: 11px;
}

.home-empty-mark {
  display: grid;
  width: 44px;
  height: 44px;
  place-items: center;
  border-radius: 12px;
  background: var(--accent-faint);
  color: var(--accent);
  font-size: 18px;
  font-weight: 700;
}

.home-empty strong {
  color: var(--text-primary);
  font-size: 14px;
}

@keyframes home-rise {
  from { opacity: 0; transform: translateY(8px); }
  to { opacity: 1; transform: translateY(0); }
}

@media (prefers-reduced-motion: reduce) {
  .home-hero,
  .home-heatmap,
  .home-columns,
  .home-companion-panel {
    animation: none;
  }
}

@media (max-width: 820px) {
  .home-hero {
    flex-direction: column;
    align-items: flex-start;
  }
}

.home-goals {
  display: flex;
  flex-wrap: wrap;
  gap: 10px 22px;
  margin: 0 0 18px;
  padding: 12px 16px;
  border: 1px solid var(--border-soft);
  border-radius: 12px;
  background: var(--panel-muted);
}

.home-goal {
  display: flex;
  min-width: 180px;
  flex: 1;
  align-items: center;
  gap: 8px;
  color: var(--text-secondary);
  font-size: 10.5px;
}

.home-goal-track {
  flex: 1;
  height: 5px;
  overflow: hidden;
  border-radius: 3px;
  background: var(--border-soft);
}

.home-goal-fill {
  height: 100%;
  border-radius: 3px;
  background: var(--accent);
}

.home-goal small {
  color: var(--text-tertiary);
  font-variant-numeric: tabular-nums;
  white-space: nowrap;
}
</style>
