import { readFile } from 'node:fs/promises'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createPinia, setActivePinia } from 'pinia'
import { useUiStore } from '../src/renderer/src/stores/ui'

class MemoryStorage {
  private readonly values = new Map<string, string>()

  getItem(key: string): string | null {
    return this.values.get(key) ?? null
  }

  setItem(key: string, value: string): void {
    this.values.set(key, String(value))
  }

  removeItem(key: string): void {
    this.values.delete(key)
  }

  clear(): void {
    this.values.clear()
  }

  key(index: number): string | null {
    return [...this.values.keys()][index] ?? null
  }

  get length(): number {
    return this.values.size
  }
}

let storage: MemoryStorage

beforeEach(() => {
  storage = new MemoryStorage()
  vi.stubGlobal('localStorage', storage)
  vi.stubGlobal('document', { documentElement: { dataset: {} as Record<string, string> } })
  setActivePinia(createPinia())
})

afterEach(() => {
  vi.unstubAllGlobals()
})

describe('companion room memories', () => {
  it('persists plant care, reading and stargazing memories independently', () => {
    const ui = useUiStore()
    ui.recordCompanionRoomActivity('watering')
    ui.recordCompanionRoomActivity('reading')
    ui.recordCompanionRoomActivity('reading')
    ui.recordCompanionRoomActivity('stargazing')
    expect(ui.companionPlantCare).toBe(1)
    expect(ui.companionReadingCount).toBe(2)
    expect(ui.companionStargazingCount).toBe(1)
    expect(storage.getItem('shizhi.room.plant-care')).toBe('1')
    expect(storage.getItem('shizhi.room.reading-count')).toBe('2')
    expect(storage.getItem('shizhi.room.stargazing-count')).toBe('1')
  })

  it('restores room memories after recreating the UI store', () => {
    const first = useUiStore()
    first.recordCompanionRoomActivity('watering')
    first.recordCompanionRoomActivity('watering')
    setActivePinia(createPinia())
    const restored = useUiStore()
    expect(restored.companionPlantCare).toBe(2)
  })
})

describe('focus, theme and companion preferences', () => {
  it('applies focus mode through the shell class contract', () => {
    const ui = useUiStore()
    expect(ui.shellClasses['is-focus-mode']).toBe(false)
    ui.toggleFocusMode()
    expect(ui.focusMode).toBe(true)
    expect(ui.shellClasses['is-focus-mode']).toBe(true)
  })

  it('persists and restores the dark theme', () => {
    const ui = useUiStore()
    ui.setTheme('dark')

    expect(document.documentElement.dataset.theme).toBe('dark')
    expect(storage.getItem('shizhi.theme')).toBe('dark')

    setActivePinia(createPinia())
    const restored = useUiStore()
    expect(restored.theme).toBe('dark')
    expect(document.documentElement.dataset.theme).toBe('dark')
  })

  it('toggles companion visibility and content width with persistence', () => {
    const ui = useUiStore()
    ui.toggleCompanion()
    ui.toggleContentWidth()

    expect(ui.companionVisible).toBe(false)
    expect(ui.contentWidth).toBe('wide')
    expect(storage.getItem('shizhi.companion-visible')).toBe('false')
    expect(storage.getItem('shizhi.content-width')).toBe('wide')

    setActivePinia(createPinia())
    const restored = useUiStore()
    expect(restored.companionVisible).toBe(false)
    expect(restored.contentWidth).toBe('wide')
  })

  it('unlocks companion accessories by level and persists the selected look', () => {
    storage.setItem('shizhi.companion-xp', '200')
    const ui = useUiStore()

    expect(ui.companionLevel).toBe(3)
    ui.setCompanionAccessory('scarf')
    ui.setCompanionAccessory('bow')

    expect(ui.companionAccessory).toBe('bow')
    expect(storage.getItem('shizhi.companion-accessory')).toBe('bow')

    setActivePinia(createPinia())
    const restored = useUiStore()
    expect(restored.companionAccessory).toBe('bow')
  })

  it('does not allow equipping accessories before their unlock level', () => {
    const ui = useUiStore()
    ui.setCompanionAccessory('scarf')

    expect(ui.companionLevel).toBe(1)
    expect(ui.companionAccessory).toBe('none')
    expect(storage.getItem('shizhi.companion-accessory')).toBeNull()
  })

  it('clamps and persists zoom steps', () => {
    const ui = useUiStore()
    for (let index = 0; index < 8; index += 1) ui.adjustZoom(10)
    expect(ui.zoom).toBe(140)
    expect(storage.getItem('shizhi.zoom')).toBe('140')

    for (let index = 0; index < 10; index += 1) ui.adjustZoom(-10)
    expect(ui.zoom).toBe(80)
    expect(storage.getItem('shizhi.zoom')).toBe('80')
  })

  it('renders a small time-aware companion room with day and rest props', async () => {
    const home = await readFile(new URL('../src/renderer/src/components/HomePage.vue', import.meta.url), 'utf8')
    expect(home).toContain('`scene-${dayPhase}`')
    expect(home).toContain('class="home-companion-room"')
    expect(home).toContain('class="room-window"')
    expect(home).toContain('class="room-desk"')
    expect(home).toContain('class="room-bed"')
    expect(home).toContain('.home-companion-art.scene-night .room-window')
  })

  it('shows small room events for autonomous companion activities', async () => {
    const home = await readFile(new URL('../src/renderer/src/components/HomePage.vue', import.meta.url), 'utf8')
    expect(home).toContain("'is-stargazing': autonomousActivity === 'stargazing'")
    expect(home).toContain('class="room-shooting-star"')
    expect(home).toContain("'is-watered': autonomousActivity === 'watering'")
    expect(home).toContain("autonomousActivity.value === 'drawing'")
    expect(home).toContain("candidates.push('drawing')")
    expect(home).toContain('class="room-sketchpad"')
    expect(home).toContain('.home-companion-art.pose-drawing .home-companion-avatar')
    expect(home).toContain('class="room-constellation"')
    expect(home).toContain('ui.companionLevel >= 5')
    expect(home).toContain("'is-reading': autonomousActivity === 'reading'")
    expect(home).toContain('@keyframes room-plant-bloom')
    expect(home).toContain('@keyframes room-shooting-star')
    expect(home).toContain('.room-window.is-stargazing .room-shooting-star')
  })

  it('lets the companion choose quiet room activities when the user is idle', async () => {
    const home = await readFile(new URL('../src/renderer/src/components/HomePage.vue', import.meta.url), 'utf8')
    expect(home).toContain("const autonomousActivity = ref<'idle' | 'reading' | 'watering' | 'stargazing' | 'drawing'>('idle')")
    expect(home).toContain('idleFor >= 60 * 1000 && !ui.focusMode')
    expect(home).toContain("const candidates: Array<Exclude<typeof autonomousActivity.value, 'idle'>>")
    expect(home).toContain("candidates.push('watering')")
    expect(home).toContain("candidates.push('drawing')")
    expect(home).toContain('const alternatives = candidates.filter((candidate) => candidate !== lastAutonomousActivity)')
    expect(home).toContain('const personalityActivities: Record<NonNullable<typeof companionPersonality.value>, string[]>')
    expect(home).toContain('Math.random() < 0.65 ? preferred : alternatives')
    expect(home).toContain('}, 9000)')
    expect(home).toContain("autonomousActivity.value = 'idle'")
    expect(home).toContain('lastAutonomousActivity = activity')
    expect(home).toContain('const autonomousMessage = computed')
    expect(home).toContain('if (autonomousMessage.value) return autonomousMessage.value')
    expect(home).toContain('.home-companion-art.pose-watering')
    expect(home).toContain('.home-companion-art.pose-stargazing')
    expect(home).toContain('.home-companion-art.pose-drawing')
  })

  it('adds lightweight reading, focus, rest and weather ambience', async () => {
    const home = await readFile(new URL('../src/renderer/src/components/HomePage.vue', import.meta.url), 'utf8')
    expect(home).toContain('companion-page-turn')
    expect(home).toContain('companion-focus-glance')
    expect(home).toContain('companion-soft-breath')
    expect(home).toContain('companion-snooze')
    expect(home).toContain('room-rain-drift')
    expect(home).toContain('room-stars-twinkle')
    expect(home).toContain('.home-companion-art.stage-4.weather-starry')
    expect(home).toContain('home-companion-art.pose-resting .home-companion-avatar')
    expect(home).toContain('prefers-reduced-motion: reduce')
  })

  it('moves the companion to the active room activity and respects reduced motion', async () => {
    const home = await readFile(new URL('../src/renderer/src/components/HomePage.vue', import.meta.url), 'utf8')
    expect(home).toContain('pose-${companionPose}')
    expect(home).toContain("if (roomShelfOpen.value) return 'reading'")
    expect(home).toContain("if (companionInteraction.value === 'focus') return 'focusing'")
    expect(home).toContain("return 'resting'")
    expect(home).toContain('.home-companion-art.pose-reading .home-companion-avatar')
    expect(home).toContain('.home-companion-art.pose-focusing .home-companion-avatar')
    expect(home).toContain('.home-companion-art.pose-resting .home-companion-avatar')
    expect(home).toContain('@media (prefers-reduced-motion: reduce)')
  })

  it('provides accessible interactive room controls and level-based decor', async () => {
    const home = await readFile(new URL('../src/renderer/src/components/HomePage.vue', import.meta.url), 'utf8')
    for (const control of ['room-window-hotspot', 'room-shelf-hotspot', 'room-bed-hotspot', 'room-desk-hotspot']) {
      expect(home).toContain(control)
    }
    expect(home).toContain('function cycleRoomWeather()')
    expect(home).toContain('function toggleRoomRest()')
    expect(home).toContain('ui.companionLevel >= 8')
    expect(home).toContain('room-collection')
    expect(home).toContain('room-hotspot:focus-visible')
  })

  it('follows a local-time daily routine and avoids premature sleepy states', async () => {
    const home = await readFile(new URL('../src/renderer/src/components/HomePage.vue', import.meta.url), 'utf8')
    expect(home).toContain('new Date().getHours()')
    expect(home).toContain("if (hour >= 12 && hour < 14) return 'middayRest'")
    expect(home).toContain("if (hour >= 18 && hour < 22) return 'evening'")
    expect(home).toContain('idleFor >= 8 * 60 * 1000')
    expect(home).toContain('clearInterval(routineClockTimer)')
    expect(home).toContain('routineMessage.value')
  })

  it('uses different companion responses for short and long absences', async () => {
    const home = await readFile(new URL('../src/renderer/src/components/HomePage.vue', import.meta.url), 'utf8')
    expect(home).toContain('awayFor >= 5 * 60 * 1000')
    expect(home).toContain("awayFor >= 30 * 60 * 1000 ? 'welcomeLong' : 'welcome'")
    expect(home).toContain('Date.now() - lastWelcomeAt >= 10 * 60 * 1000')
  })

  it('offers one gentle focus nudge during a continuous active stretch', async () => {
    const home = await readFile(new URL('../src/renderer/src/components/HomePage.vue', import.meta.url), 'utf8')
    expect(home).toContain('}, 12 * 60 * 1000)')
    expect(home).toContain('Date.now() - lastActivityAt < 2 * 60 * 1000')
    expect(home).toContain("ambientMood.value = 'steady'")
    expect(home).toContain('if (activeNudgeTimer) clearTimeout(activeNudgeTimer)')
  })

  it('celebrates a newly added daily journal without interrupting an active interaction', async () => {
    const home = await readFile(new URL('../src/renderer/src/components/HomePage.vue', import.meta.url), 'utf8')
    expect(home).toContain('watch([activityLoaded, todayCount]')
    expect(home).toContain("ambientMood.value = 'celebrate'")
    expect(home).toContain("if (count <= previousCount || companionMemory.value || companionPanelOpen.value || document.hidden) return")
    expect(home).toContain("ambientMood.value === 'celebrate'")
  })

  it('keeps a short-lived companion mood memory after interactions', async () => {
    const home = await readFile(new URL('../src/renderer/src/components/HomePage.vue', import.meta.url), 'utf8')
    expect(home).toContain('companionMemory.value = { action, at: Date.now() }')
    expect(home).toContain('4 * 60 * 1000')
    expect(home).toContain('if (!companionMemory.value && !['welcome', 'welcomeLong'].includes(ambientMood.value))')
    expect(home).toContain('v-if="companionMemoryHint"')
    expect(home).not.toContain("companionInteraction.value = 'idle'\n    markCompanionActivity()")
  })

  it('wires distinct one-shot mascot reactions to home interactions', async () => {
    const home = await readFile(new URL('../src/renderer/src/components/HomePage.vue', import.meta.url), 'utf8')
    const mascot = await readFile(new URL('../src/renderer/src/components/ShizhiMascot.vue', import.meta.url), 'utf8')

    expect(home).toContain(':reaction="companionInteraction"')
    expect(home).toContain(':reaction-key="companionReactionKey"')
    for (const reaction of ['pet', 'focus', 'rest', 'encourage', 'celebrate']) {
      expect(mascot).toContain(`reaction-${reaction}`)
      expect(mascot).toContain(`mascot-${reaction === 'pet' ? 'petted' : reaction}`)
    }
    expect(mascot).toContain("document.documentElement.dataset.motion === 'reduced'")
    expect(mascot).toContain("document.documentElement.dataset.motion === 'off'")
  })

  it('keeps a global reduced-motion contract', async () => {
    const css = await readFile(new URL('../src/renderer/src/styles/base.css', import.meta.url), 'utf8')
    expect(css).toContain('@media (prefers-reduced-motion: reduce)')
    expect(css).toContain('animation-duration: 0.01ms !important')
    expect(css).toContain('transition-duration: 0.01ms !important')
  })
})


describe('companion interaction preferences', () => {
  it('persists explicit interaction counts and restores the favorite action', () => {
    const ui = useUiStore()
    ui.recordCompanionInteraction('focus')
    ui.recordCompanionInteraction('focus')
    ui.recordCompanionInteraction('pet')

    expect(ui.companionInteractionCounts).toEqual({ pet: 1, focus: 2, rest: 0, encourage: 0, celebrate: 0 })
    expect(ui.favoriteCompanionInteraction).toBe('focus')
    expect(storage.getItem('shizhi.companion-interaction-counts')).toBe(JSON.stringify(ui.companionInteractionCounts))

    setActivePinia(createPinia())
    const restored = useUiStore()
    expect(restored.companionInteractionCounts.focus).toBe(2)
    expect(restored.favoriteCompanionInteraction).toBe('focus')
  })

  it('keeps interaction actions independent and has no favorite before an interaction', () => {
    const ui = useUiStore()
    expect(ui.favoriteCompanionInteraction).toBeNull()
    ui.recordCompanionInteraction('rest')
    expect(ui.companionInteractionCounts).toEqual({ pet: 0, focus: 0, rest: 1, encourage: 0, celebrate: 0 })
    expect(ui.favoriteCompanionInteraction).toBe('rest')
    expect(storage.getItem('shizhi.companion-interaction-counts')).not.toContain('document')
  })

  it('recovers safely from malformed or out-of-range stored interaction data', () => {
    storage.setItem('shizhi.companion-interaction-counts', '{broken')
    expect(useUiStore().favoriteCompanionInteraction).toBeNull()

    setActivePinia(createPinia())
    storage.setItem('shizhi.companion-interaction-counts', JSON.stringify({ focus: 12000, pet: -4, rest: 2.8 }))
    const restored = useUiStore()
    expect(restored.companionInteractionCounts).toEqual({ pet: 0, focus: 9999, rest: 2, encourage: 0, celebrate: 0 })
  })
})


describe('companion personality adaptation', () => {
  it('derives a stable personality only after repeated explicit interactions', async () => {
    const home = await readFile(new URL('../src/renderer/src/components/HomePage.vue', import.meta.url), 'utf8')
    expect(home).toContain('ui.companionInteractionCounts[action] < 3')
    expect(home).toContain('const companionPersonality = computed')
    expect(home).toContain('companionPersonalityLabel')
    expect(home).toContain('home.mascot.room.personalityGrowing')
  })

  it('reflects the formed companion personality in room details without replacing the room layout', async () => {
    const home = await readFile(new URL('../src/renderer/src/components/HomePage.vue', import.meta.url), 'utf8')
    expect(home).toContain('companionPersonality ? `personality-${companionPersonality}` : \'personality-none\'')
    expect(home).toContain('v-if="companionPersonality" class="room-personality-detail"')
    for (const personality of ['pet', 'focus', 'rest', 'encourage', 'celebrate']) {
      expect(home).toContain('.room-personality-detail.detail-' + personality)
      expect(home).toContain('.home-companion-art.personality-' + personality)
    }
    expect(home).toContain('[data-motion="reduced"] .room-personality-detail')
    expect(home).toContain('[data-motion="off"] .room-personality-detail')
    expect(home).toContain('@media (prefers-reduced-motion: reduce)')
  })
  it('passes the formed personality into the mascot and gives each signature action a distinct flourish', async () => {
    const home = await readFile(new URL('../src/renderer/src/components/HomePage.vue', import.meta.url), 'utf8')
    const mascot = await readFile(new URL('../src/renderer/src/components/ShizhiMascot.vue', import.meta.url), 'utf8')
    expect(home).toContain(':personality="companionPersonality ?? undefined"')
    expect(mascot).toContain("personality?: 'pet' | 'focus' | 'rest' | 'encourage' | 'celebrate'")
    for (const personality of ['pet', 'focus', 'rest', 'encourage', 'celebrate']) {
      expect(mascot).toContain('.shizhi-mascot.personality-' + personality + '.reaction-' + personality)
      expect(mascot).toContain('@keyframes mascot-personality-' + personality)
    }
    expect(mascot).toContain(':global(html[data-motion="off"]) .shizhi-mascot')
    expect(mascot).toContain('@media (prefers-reduced-motion: reduce)')
  })
  it('gently biases autonomous room activities toward the companion personality', async () => {
    const home = await readFile(new URL('../src/renderer/src/components/HomePage.vue', import.meta.url), 'utf8')
    expect(home).toContain('const personalityActivities: Record<NonNullable<typeof companionPersonality.value>, string[]>')
    expect(home).toContain('Math.random() < 0.65 ? preferred : alternatives')
    expect(home).toContain('if (document.hidden || companionPanelOpen.value || !ui.companionVisible || companionMemory.value) return')
    expect(home).toContain('!ui.focusMode')
  })
})
