<script setup lang="ts">
import { computed, nextTick, ref, watch } from 'vue'
import { organIds, organInfo, type OrganId } from '../three/anatomyOrgans'
import { regionLabels } from '../three/humanViewerConfig'
import type { RegionId } from '../types'

const props = defineProps<{ organ: OrganId | null; reducedMotion?: boolean }>()
const emit = defineEmits<{ select: [id: OrganId | null]; region: [id: RegionId] }>()
const root = ref<HTMLElement>()
const info = computed(() => props.organ ? organInfo[props.organ] : null)
const announcement = ref('')
watch(() => props.organ, (id, previous) => {
  announcement.value = id ? `${organInfo[id].name} selected. Information panel open.` : previous ? `${organInfo[previous].name} information closed.` : ''
})
function toggle(id: OrganId) { emit('select', props.organ === id ? null : id) }
async function close() {
  const previous = props.organ, hadFocus = !!root.value?.contains(document.activeElement)
  emit('select', null)
  // Keep keyboard users in place: return focus to the chip for the organ that was open.
  if (hadFocus && previous) { await nextTick(); root.value?.querySelector<HTMLButtonElement>(`[data-organ="${previous}"]`)?.focus() }
}
function escape(event: KeyboardEvent) {
  if (!props.organ) return
  event.preventDefault(); event.stopPropagation()
  void close()
}
</script>

<template>
  <div ref="root" class="organ-explorer" @keydown.esc="escape">
    <div class="organ-chips" role="group" aria-label="Select an organ to learn about it">
      <button v-for="id in organIds" :key="id" type="button" :data-organ="id" :aria-pressed="organ === id" @click="toggle(id)">{{ organInfo[id].name }}</button>
    </div>
    <section v-if="info && organ" :key="organ" class="organ-panel" :class="{ 'no-motion': reducedMotion }" :aria-labelledby="`organ-title-${organ}`" tabindex="-1">
      <header>
        <span class="organ-dot" aria-hidden="true"></span>
        <div><h3 :id="`organ-title-${organ}`">{{ info.name }}</h3><span>{{ regionLabels[info.region] }} · reference anatomy</span></div>
        <button type="button" class="organ-close" :aria-label="`Close ${info.name} information`" @click="close">×</button>
      </header>
      <p class="organ-summary">{{ info.summary }}</p>
      <ul class="organ-facts" aria-label="Quick facts"><li v-for="fact in info.facts" :key="fact">{{ fact }}</li></ul>
      <button type="button" class="organ-region" @click="emit('region', info.region)">Explore the {{ regionLabels[info.region].toLowerCase() }} area and symptoms</button>
      <p class="organ-note">Educational reference anatomy, not your scan.</p>
    </section>
    <span class="sr-only" role="status" aria-live="polite">{{ announcement }}</span>
  </div>
</template>

<style scoped>
.organ-explorer { position: absolute; inset: 0; z-index: 3; pointer-events: none }
.organ-chips { position: absolute; top: 10px; left: 12px; right: 12px; display: flex; flex-wrap: wrap; gap: 6px; pointer-events: none }
.organ-chips button { pointer-events: auto; min-height: 36px; padding: 6px 12px; border: 1px solid var(--ht-line); border-radius: 999px; background: var(--ht-surface); color: var(--ht-ink); font-size: var(--ht-fs-xs); font-weight: 600; box-shadow: var(--ht-card-shadow); touch-action: manipulation; cursor: pointer }
.organ-chips button:hover { border-color: var(--ht-ai); color: var(--ht-ai-text) }
.organ-chips button[aria-pressed="true"] { border-color: var(--ht-ai); background: var(--ht-ai-soft); color: var(--ht-ai-text) }
.organ-explorer button:focus-visible, .organ-panel:focus-visible { outline: 3px solid var(--ht-accent); outline-offset: 2px }
.organ-panel { pointer-events: auto; position: absolute; top: 104px; right: 10px; width: min(250px, 44%); max-height: calc(100% - 116px); overflow-y: auto; overscroll-behavior: contain; padding: 14px 16px; border: 1px solid var(--ht-line); border-radius: var(--ht-radius); background: var(--ht-surface); color: var(--ht-ink); box-shadow: var(--ht-card-shadow); animation: organ-panel-in .24s ease-out }
.organ-panel header { display: flex; align-items: flex-start; gap: 10px }
.organ-panel header > div { flex: 1; min-width: 0 }
.organ-panel h3 { margin: 0; font-size: var(--ht-fs-lg); font-weight: 650; line-height: 1.25 }
.organ-panel header span:not(.organ-dot) { font-size: var(--ht-fs-xs); color: var(--ht-muted) }
.organ-dot { flex: none; width: 12px; height: 12px; margin-top: 7px; border-radius: 50%; background: var(--ht-ai); box-shadow: 0 0 0 4px var(--ht-ai-soft) }
.organ-close { flex: none; display: grid; place-items: center; width: 36px; height: 36px; margin: -6px -8px 0 0; border: 0; border-radius: 50%; background: transparent; color: var(--ht-muted); font-size: var(--ht-fs-xl); line-height: 1; cursor: pointer }
.organ-close:hover { background: var(--ht-surface-2); color: var(--ht-ink) }
.organ-summary { margin: 10px 0 0; font-size: var(--ht-fs-xs); line-height: 1.6; color: var(--ht-ink) }
.organ-facts { margin: 10px 0 0; padding: 0; list-style: none; display: grid; gap: 6px }
.organ-facts li { position: relative; padding: 7px 10px 7px 24px; border-radius: 8px; background: var(--ht-surface-2); font-size: var(--ht-fs-xs); line-height: 1.5; color: var(--ht-ink) }
.organ-facts li::before { content: ""; position: absolute; left: 10px; top: calc(.75em + 4px); width: 6px; height: 6px; border-radius: 50%; background: var(--ht-ai) }
.organ-region { margin-top: 12px; width: 100%; min-height: 40px; padding: 8px 12px; border: 1px solid var(--ht-accent); border-radius: 8px; background: var(--ht-accent-soft); color: var(--ht-accent-text); font-size: var(--ht-fs-xs); font-weight: 600; cursor: pointer; touch-action: manipulation }
.organ-region:hover { background: var(--ht-surface-2) }
.organ-note { margin: 10px 0 0; font-size: var(--ht-fs-xs); color: var(--ht-muted) }
@keyframes organ-panel-in { from { opacity: 0; transform: translateY(6px) } to { opacity: 1; transform: none } }
@media (prefers-reduced-motion: reduce) { .organ-panel { animation: none } }
.organ-panel.no-motion { animation: none }
@media (max-width: 540px) {
  .organ-chips { left: 8px; right: 8px; flex-wrap: nowrap; overflow-x: auto; scrollbar-width: none; padding-bottom: 4px; pointer-events: auto }
  .organ-chips button { flex: none }
  .organ-panel { top: auto; left: 0; right: 0; bottom: 0; width: auto; max-height: 62%; border-radius: var(--ht-radius) var(--ht-radius) 0 0; padding: 12px 14px 14px }
}
</style>
