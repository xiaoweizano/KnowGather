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
  /** Increment to play a one-shot celebration without requiring a click. */
  celebrationKey?: number
}>(), {
  compact: false,
  variant: 'cat',
  src: '',
  mood: 'idle',
})

/** Every built-in variant's artwork, keyed by the stored style name. */
const COMPANION_IMAGES: Record<Exclude<CompanionStyle, 'custom'>, string> = {
  cat, dog, rabbit, hamster, hedgehog,
  fox, panda, bear, sheep, penguin,
  chick, seal, dino, dragon, robot,
}

const happy = ref(false)
const visible = ref(true)
const mascotElement = ref<HTMLImageElement | null>(null)
let visibilityObserver: IntersectionObserver | null = null

function playHappy(): void {
  if (window.matchMedia('(prefers-reduced-motion: reduce)').matches
    || document.documentElement.dataset.motion === 'off'
    || document.documentElement.dataset.motion === 'reduced'
    || happy.value) return
  happy.value = true
}

function finishHappy(event: AnimationEvent): void {
  if (event.animationName === 'mascot-happy') happy.value = false
}

watch(() => props.celebrationKey, (value, previous) => {
  if (value !== undefined && previous !== undefined && value !== previous) playHappy()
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
    :class="{ 'is-compact': compact, 'is-custom': variant === 'custom', 'is-happy': happy, 'is-visible': visible, [`mood-${mood}`]: !happy }"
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
