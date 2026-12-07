<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, onMounted, ref, watch } from 'vue'
import AppIcon from './AppIcon.vue'
import { tourSteps } from './tour'

const props = defineProps<{ step: number }>()
const emit = defineEmits<{ step: [index: number]; close: [] }>()
const card = ref<HTMLElement>()
const current = computed(() => tourSteps[props.step] ?? tourSteps[0])
const last = computed(() => props.step >= tourSteps.length - 1)

function go(index: number) { emit('step', Math.max(0, Math.min(tourSteps.length - 1, index))) }
function onKey(event: KeyboardEvent) { if (event.key === 'Escape') emit('close') }
// The card is not modal: the page behind it stays usable. Focus moves to the card on each step for screen readers.
watch(() => props.step, () => nextTick(() => card.value?.focus()))
onMounted(() => { card.value?.focus(); window.addEventListener('keydown', onKey) })
onBeforeUnmount(() => window.removeEventListener('keydown', onKey))
</script>

<template>
  <section ref="card" class="guided-tour" role="dialog" aria-modal="false" aria-labelledby="guided-tour-title" aria-describedby="guided-tour-text" tabindex="-1">
    <div class="guided-tour-top">
      <span class="guided-tour-count">{{ $t('Step {n} of {total}', { n: step + 1, total: tourSteps.length }) }}</span>
      <button type="button" class="icon-button" :aria-label="$t('Close the tour')" @click="emit('close')"><AppIcon name="x" :size="18" /></button>
    </div>
    <div class="guided-tour-progress" aria-hidden="true"><span :style="{ inlineSize: `${(step + 1) / tourSteps.length * 100}%` }"></span></div>
    <h2 id="guided-tour-title"><span class="guided-tour-icon"><AppIcon :name="current.icon" :size="20" /></span>{{ $t(current.title) }}</h2>
    <p id="guided-tour-text">{{ $t(current.text) }}</p>
    <div class="guided-tour-actions">
      <button v-if="step > 0" type="button" class="button-secondary" @click="go(step - 1)">{{ $t('Back') }}</button>
      <button v-if="!last" type="button" class="button-primary" @click="go(step + 1)">{{ $t('Next') }}<AppIcon name="arrowRight" :size="16" /></button>
      <button v-else type="button" class="button-primary" @click="emit('close')">{{ $t('Finish') }}</button>
    </div>
  </section>
</template>

<style scoped>
.guided-tour {
  position: fixed; inset-block-end: 24px; inset-inline-end: 24px; z-index: 60;
  inline-size: min(400px, calc(100vw - 32px)); padding: 18px 20px 20px;
  background: var(--ht-surface); color: var(--ht-ink); border: 1px solid var(--ht-line); border-radius: 16px;
  box-shadow: 0 18px 48px var(--ht-shadow), 0 2px 8px var(--ht-shadow); outline: none;
}
.guided-tour:focus-visible { box-shadow: 0 0 0 3px var(--ht-focus), 0 18px 48px var(--ht-shadow) }
.guided-tour-top { display: flex; align-items: center; justify-content: space-between; gap: 12px }
.guided-tour-count { font-size: 13px; font-weight: 600; letter-spacing: .02em; color: var(--ht-muted) }
.guided-tour-progress { block-size: 4px; margin: 10px 0 16px; border-radius: 4px; background: var(--ht-accent-soft); overflow: hidden }
.guided-tour-progress span { display: block; block-size: 100%; background: var(--ht-accent); border-radius: inherit; transition: inline-size .3s ease }
.guided-tour h2 { display: flex; align-items: center; gap: 10px; margin: 0 0 8px; font-size: 20px; line-height: 1.3 }
.guided-tour-icon { display: grid; place-items: center; inline-size: 36px; block-size: 36px; flex: none; border-radius: 10px; background: var(--ht-accent-soft); color: var(--ht-accent-text) }
.guided-tour p { margin: 0; font-size: 15px; line-height: 1.6; color: var(--ht-muted) }
.guided-tour-actions { display: flex; justify-content: flex-end; gap: 10px; margin-top: 18px }
.guided-tour-actions button { display: inline-flex; align-items: center; gap: 6px }
@media (max-width: 760px) { .guided-tour { inset-block-end: 86px; inset-inline: 16px; inline-size: auto } }
@media (prefers-reduced-motion: reduce) { .guided-tour-progress span { transition: none } }
</style>
