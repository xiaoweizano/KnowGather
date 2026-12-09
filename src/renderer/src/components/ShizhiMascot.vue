<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref, watch } from 'vue'
import { translate } from '../i18n'
import type { CompanionStyle } from '../stores/ui'

/**
 * Renders the companion mascot.
 *
 * The artwork is a set of fifteen illustrated PNGs shipped in
 * `assets/companions`; `custom` swaps in whatever image the user uploaded. The
 * earlier version drew four animals as SVG in this file, which never matched
 * the illustrated set well enough to keep both.
 *
 * Images are imported rather than referenced by URL string: Vite only emits a
 * file into the bundle when the import is visible to it, and a template-built
 * path would silently 404 in a production build.
 */
import cat from '../assets/companions/cat.png'
import dog from '../assets/companions/dog.png'
import penguin from '../assets/companions/penguin.png'
import rabbit from '../assets/companions/rabbit.png'
import fox from '../assets/companions/fox.png'
import panda from '../assets/companions/panda.png'
import dragon from '../assets/companions/dragon.png'
import bear from '../assets/companions/bear.png'
import hamster from '../assets/companions/hamster.png'
import hedgehog from '../assets/companions/hedgehog.png'
import sheep from '../assets/companions/sheep.png'
import chick from '../assets/companions/chick.png'
import seal from '../assets/companions/seal.png'
import dino from '../assets/companions/dino.png'
import robot from '../assets/companions/robot.png'

const props = withDefaults(defineProps<{
  compact?: boolean
  /** Built-in variant, or `custom` to render the uploaded image. */
  variant?: CompanionStyle
  /** Attachment URL for the custom companion. */
  src?: string
  mood?: 'idle' | 'happy' | 'curious' | 'thinking' | 'sleepy'
  reaction?: 'idle' | 'pet' | 'focus' | 'rest' | 'encourage' | 'celebrate'
  /** Formed interaction personality, used for subtle signature reactions. */
  personality?: 'pet' | 'focus' | 'rest' | 'encourage' | 'celebrate'
  /** Increment to play a one-shot reaction when an interaction occurs. */
  reactionKey?: number
  /** Backward-compatible alias for a celebration reaction. */
  celebrationKey?: number
}>(), {
  compact: false,
  variant: 'cat',
  src: '',
  mood: 'idle',
  reaction: 'idle',
  reactionKey: 0,
})

/** Every built-in variant's artwork, keyed by the stored style name. */
const COMPANION_IMAGES: Record<Exclude<CompanionStyle, 'custom'>, string> = {
  cat, dog, rabbit, hamster, hedgehog,
  fox, panda, bear, sheep, penguin,
  chick, seal, dino, dragon, robot,
}

const happy = ref(false)
const activeReaction = ref<'pet' | 'focus' | 'rest' | 'encourage' | 'celebrate' | null>(null)
const visible = ref(true)
let reactionResetTimer: ReturnType<typeof setTimeout> | undefined
const mascotElement = ref<HTMLImageElement | null>(null)
let visibilityObserver: IntersectionObserver | null = null

function motionIsReduced(): boolean {
  return window.matchMedia('(prefers-reduced-motion: reduce)').matches
    || document.documentElement.dataset.motion === 'off'
    || document.documentElement.dataset.motion === 'reduced'
}

function playHappy(): void {
  if (motionIsReduced() || happy.value) return
  activeReaction.value = null
  happy.value = true
}

function playReaction(): void {
  if (motionIsReduced() || props.reaction === 'idle') return
  const reaction = props.reaction
  if (reactionResetTimer) clearTimeout(reactionResetTimer)
  happy.value = false
  activeReaction.value = reaction
  reactionResetTimer = setTimeout(() => {
    activeReaction.value = null
    reactionResetTimer = undefined
  }, 900)
}

function finishHappy(event: AnimationEvent): void {
  if (event.animationName === 'mascot-happy') happy.value = false
}

watch(() => props.reactionKey, (value, previous) => {
  if (value !== undefined && previous !== undefined && value !== previous) playReaction()
})

watch(() => props.celebrationKey, (value, previous) => {
  if (value !== undefined && previous !== undefined && value !== previous) {
    activeReaction.value = null
    playHappy()
  }
})

onMounted(() => {
  if (typeof IntersectionObserver === 'undefined') return
  visibilityObserver = new IntersectionObserver(([entry]) => {
    visible.value = Boolean(entry?.isIntersecting)
  }, { threshold: 0.05 })
  if (mascotElement.value) visibilityObserver.observe(mascotElement.value)
})

onBeforeUnmount(() => {
  visibilityObserver?.disconnect()
  visibilityObserver = null
  if (reactionResetTimer) clearTimeout(reactionResetTimer)
})

const label = computed(() =>
  props.variant === 'custom'
    ? translate('mascot.customAlt')
    : translate(`mascot.${props.variant}Name`))

/**
 * The image to show.
 *
 * A `custom` variant with no upload falls back to the cat rather than rendering
 * a broken image: the style is stored in localStorage, and the uploaded file
 * lives in the attachment store, so the two can disagree after a manual reset.
 */
const source = computed(() => {
  if (props.variant === 'custom') return props.src || COMPANION_IMAGES.cat
  return COMPANION_IMAGES[props.variant] ?? COMPANION_IMAGES.cat
})
</script>

<template>
  <img
    ref="mascotElement"
    class="shizhi-mascot"
    :class="{ 'is-compact': compact, 'is-custom': variant === 'custom', 'is-happy': happy, 'is-visible': visible, [`mood-${mood}`]: !happy && !activeReaction, [`reaction-${activeReaction}`]: Boolean(activeReaction), [`personality-${personality}`]: Boolean(personality) }"
    :src="source"
    :alt="label"
    :role="compact ? undefined : 'button'"
    :tabindex="compact ? undefined : 0"
    @keydown.enter.space.prevent="playHappy"
    draggable="false"
    @click="playHappy"
    @animationend="finishHappy"
  />
</template>

<style scoped>
.shizhi-mascot {
  display: block;
  width: 100%;
  height: auto;
  object-fit: contain;
  filter: drop-shadow(0 8px 10px rgba(88, 72, 132, 0.12));
  user-select: none;
  cursor: pointer;
  transform-origin: 50% 85%;
  animation: mascot-idle 7.8s ease-in-out infinite;
  transition: filter 180ms ease;
}

.shizhi-mascot:not(.is-visible) {
  animation-play-state: paused;
}

.shizhi-mascot.mood-happy:not(.is-happy) {
  animation: mascot-mood-happy 3.2s ease-in-out infinite;
}

.shizhi-mascot.mood-curious:not(.is-happy) {
  animation: mascot-curious 3.8s ease-in-out infinite;
}

.shizhi-mascot.mood-thinking:not(.is-happy) {
  animation: mascot-thinking 4.6s ease-in-out infinite;
}

.shizhi-mascot.mood-sleepy:not(.is-happy) {
  animation: mascot-sleepy 6s ease-in-out infinite;
}

.shizhi-mascot:hover {
  filter: drop-shadow(0 10px 16px rgba(88, 72, 132, 0.2));
  animation: mascot-curious 1.15s ease-in-out;
}

.shizhi-mascot.reaction-pet {
  animation: mascot-petted 560ms ease-in-out;
}

.shizhi-mascot.reaction-focus {
  animation: mascot-focus 680ms ease-in-out;
}

.shizhi-mascot.reaction-rest {
  animation: mascot-rest 760ms ease-in-out;
}

.shizhi-mascot.reaction-encourage {
  animation: mascot-encourage 620ms cubic-bezier(0.2, 0.8, 0.2, 1);
}

.shizhi-mascot.reaction-celebrate {
  animation: mascot-celebrate 820ms cubic-bezier(0.2, 0.8, 0.2, 1);
}

/* Each established personality adds one recognizable flourish to its signature action. */
.shizhi-mascot.personality-pet.reaction-pet { animation-name: mascot-personality-pet; filter: drop-shadow(0 8px 10px #d98eae55); }
.shizhi-mascot.personality-focus.reaction-focus { animation-name: mascot-personality-focus; filter: drop-shadow(0 8px 10px #8ea5d655); }
.shizhi-mascot.personality-rest.reaction-rest { animation-name: mascot-personality-rest; filter: drop-shadow(0 8px 10px #aaa0d655); }
.shizhi-mascot.personality-encourage.reaction-encourage { animation-name: mascot-personality-encourage; filter: drop-shadow(0 8px 10px #8fca9b66); }
.shizhi-mascot.personality-celebrate.reaction-celebrate { animation-name: mascot-personality-celebrate; filter: drop-shadow(0 8px 12px #e2c16d77); }

.shizhi-mascot.is-happy {
  animation: mascot-happy 620ms cubic-bezier(0.2, 0.8, 0.2, 1);
}

.shizhi-mascot:focus-visible {
  outline: 2px solid var(--accent);
  outline-offset: 5px;
  border-radius: 12px;
}

.shizhi-mascot.is-compact {
  width: 64px;
  height: 64px;
}

/* An uploaded picture is usually not square-cropped, so it gets a rounded
   frame instead of the transparent-background treatment the artwork uses. */
.shizhi-mascot.is-custom {
  border-radius: 10px;
}

@keyframes mascot-idle {
  0%, 100% { transform: translateY(0) rotate(0) scale(1); }
  22% { transform: translateY(-2px) rotate(-1deg) scale(1.008); }
  48% { transform: translateY(0) rotate(0) scale(1); }
  72% { transform: translateY(-1px) rotate(1deg) scale(1.006); }
}

@keyframes mascot-mood-happy {
  0%, 100% { transform: translateY(0) rotate(0) scale(1); }
  35% { transform: translateY(-4px) rotate(-2deg) scale(1.015); }
  65% { transform: translateY(0) rotate(2deg) scale(1); }
}

@keyframes mascot-thinking {
  0%, 100% { transform: rotate(0) translateY(0); }
  35% { transform: rotate(3deg) translateY(-2px); }
  70% { transform: rotate(-2deg) translateY(-1px); }
}

@keyframes mascot-sleepy {
  0%, 100% { transform: translateY(0) scale(1); }
  50% { transform: translateY(2px) scale(0.99); }
}

@keyframes mascot-happy {
  0% { transform: translateY(0) scale(1) rotate(0); }
  28% { transform: translateY(-13px) scale(1.045) rotate(-5deg); }
  52% { transform: translateY(0) scale(0.98) rotate(4deg); }
  76% { transform: translateY(-5px) scale(1.02) rotate(-2deg); }
  100% { transform: translateY(0) scale(1) rotate(0); }
}

@keyframes mascot-petted {
  0%, 100% { transform: rotate(0) translateY(0) scale(1); }
  22% { transform: rotate(-8deg) translateY(-3px) scale(1.025); }
  48% { transform: rotate(7deg) translateY(0) scale(1.015); }
  72% { transform: rotate(-4deg) translateY(-1px); }
}

@keyframes mascot-focus {
  0%, 100% { transform: translateY(0) rotate(0) scale(1); }
  35% { transform: translateY(-2px) rotate(-3deg) scale(1.015); }
  70% { transform: translateY(1px) rotate(2deg) scale(0.995); }
}

@keyframes mascot-rest {
  0%, 100% { transform: translateY(0) scale(1); }
  45% { transform: translateY(3px) scale(0.975); }
  72% { transform: translateY(1px) scale(0.99); }
}

@keyframes mascot-encourage {
  0%, 100% { transform: translateY(0) scale(1); }
  32% { transform: translateY(-10px) scale(1.035); }
  58% { transform: translateY(0) scale(0.985); }
  80% { transform: translateY(-3px) scale(1.015); }
}

@keyframes mascot-celebrate {
  0%, 100% { transform: translateY(0) rotate(0) scale(1); }
  25% { transform: translateY(-12px) rotate(-9deg) scale(1.06); }
  50% { transform: translateY(0) rotate(8deg) scale(0.98); }
  75% { transform: translateY(-6px) rotate(-4deg) scale(1.025); }
}

@keyframes mascot-personality-pet {
  0%, 100% { transform: rotate(0) translateY(0) scale(1); }
  28% { transform: rotate(-10deg) translateY(-4px) scale(1.035); }
  58% { transform: rotate(8deg) translateY(-1px) scale(1.015); }
  82% { transform: rotate(-3deg) translateY(0) scale(1.005); }
}
@keyframes mascot-personality-focus {
  0%, 100% { transform: translateY(0) rotate(0) scale(1); }
  35% { transform: translateY(-3px) rotate(-4deg) scale(1.02); }
  68% { transform: translateY(1px) rotate(1deg) scale(.99); }
}
@keyframes mascot-personality-rest {
  0%, 100% { transform: translateY(0) scale(1); }
  45% { transform: translateY(4px) scale(.97); }
  72% { transform: translateY(2px) scale(.985); }
}
@keyframes mascot-personality-encourage {
  0%, 100% { transform: translateY(0) scale(1); }
  30% { transform: translateY(-8px) scale(1.045); }
  56% { transform: translateY(0) scale(.99); }
  78% { transform: translateY(-4px) scale(1.02); }
}
@keyframes mascot-personality-celebrate {
  0%, 100% { transform: translateY(0) rotate(0) scale(1); }
  24% { transform: translateY(-14px) rotate(-11deg) scale(1.07); }
  49% { transform: translateY(0) rotate(9deg) scale(.98); }
  74% { transform: translateY(-7px) rotate(-5deg) scale(1.035); }
}

@keyframes mascot-curious {
  0%, 100% { transform: rotate(0) translateY(0); }
  35% { transform: rotate(-4deg) translateY(-5px); }
  70% { transform: rotate(3deg) translateY(-2px); }
}

/* Follow the app-level motion preference as well as the operating-system
   preference. Reduced mode keeps a very gentle idle cue; off is fully static. */
:global(html[data-motion="reduced"]) .shizhi-mascot {
  animation-duration: 12s;
}

:global(html[data-motion="off"]) .shizhi-mascot {
  animation: none;
  transition: none;
}

@media (prefers-reduced-motion: reduce) {
  .shizhi-mascot {
    animation: none;
    transition: none;
  }
}
</style>
