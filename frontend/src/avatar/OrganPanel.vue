<script setup lang="ts">
import { computed, nextTick, ref, watch } from 'vue'
import { organIds, organInfo, type OrganId } from '../three/anatomyOrgans'
import { regionLabels } from '../three/humanViewerConfig'
import { organMetrics, sparkPath } from './organMetrics'
import type { RegionId } from '../types'
import { t } from '../i18n'

const props = defineProps<{ organ: OrganId | null; reducedMotion?: boolean }>()
const emit = defineEmits<{ select: [id: OrganId | null]; region: [id: RegionId] }>()
const root = ref<HTMLElement>()
const info = computed(() => props.organ ? organInfo[props.organ] : null)
const summary = computed(() => info.value ? t(info.value.summary) : '')
const lead = computed(() => summary.value.split(/(?<=[.؟!])\s/)[0] ?? '')
const more = computed(() => summary.value.slice(lead.value.length).trim())
const regionName = computed(() => info.value ? t(regionLabels[info.value.region]) : '')
const metrics = computed(() => props.organ ? organMetrics[props.organ] : [])
const fmt = (v: number, d: number) => v.toFixed(d)
const announcement = ref('')
watch(() => props.organ, (id, previous) => {
  announcement.value = id ? t('{organ} selected. Information panel open.', { organ: t(organInfo[id].name) }) : previous ? t('{organ} information closed.', { organ: t(organInfo[previous].name) }) : ''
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
    <div class="organ-chips" role="group" :aria-label="t('Select an organ to learn about it')">
      <button v-for="id in organIds" :key="id" type="button" :data-organ="id" :aria-pressed="organ === id" @click="toggle(id)">{{ t(organInfo[id].name) }}</button>
    </div>
    <section v-if="info && organ" :key="organ" class="organ-panel" :class="{ 'no-motion': reducedMotion }" :aria-labelledby="`organ-title-${organ}`" tabindex="-1">
      <header>
        <span class="organ-dot" aria-hidden="true"></span>
        <div><h3 :id="`organ-title-${organ}`">{{ t(info.name) }}</h3><span>{{ t('{region} · reference anatomy', { region: regionName }) }}</span></div>
        <button type="button" class="organ-close" :aria-label="t('Close {organ} information', { organ: t(info.name) })" @click="close">×</button>
      </header>
      <p class="organ-summary">{{ lead }}</p>
      <div v-if="metrics.length" class="organ-metrics" :aria-label="t('Demonstration measurements')">
        <div class="organ-metrics-head"><span>{{ t('Health measurements') }}</span><span class="organ-demo">{{ t('Demonstration data') }}</span></div>
        <div v-for="m in metrics" :key="m.label" class="organ-metric">
          <div class="organ-metric-top"><span class="organ-metric-label">{{ t(m.label) }}</span><span class="organ-metric-value">{{ fmt(m.values[m.values.length - 1], m.decimals) }}<small> {{ t(m.unit) }}</small></span></div>
          <svg class="organ-spark" viewBox="0 0 120 34" preserveAspectRatio="none" role="img" :aria-label="t(m.period) + ': ' + m.values.map(v => fmt(v, m.decimals)).join(', ') + ' ' + t(m.unit)"><path :d="sparkPath(m.values)" /></svg>
          <div class="organ-metric-foot"><span>{{ t(m.period) }}</span><span>{{ t(m.typical) }}</span></div>
        </div>
      </div>
      <details v-if="more" class="organ-more"><summary>{{ t('Read more') }}</summary><p>{{ more }}</p></details>
      <ul class="organ-facts" :aria-label="t('Quick facts')"><li v-for="fact in info.facts" :key="fact">{{ t(fact) }}</li></ul>
      <button type="button" class="organ-region" @click="emit('region', info.region)">{{ t('Explore the {region} area and symptoms', { region: regionName.toLowerCase() }) }}</button>
      <p class="organ-note">{{ t('Educational reference anatomy, not your scan.') }}</p>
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
.organ-panel { pointer-events: auto; position: absolute; top: 104px; right: 10px; width: min(280px, 46%); max-height: calc(100% - 116px); overflow-y: auto; overscroll-behavior: contain; padding: 14px 16px; border: 1px solid var(--ht-line); border-radius: var(--ht-radius); background: var(--ht-surface); color: var(--ht-ink); box-shadow: var(--ht-card-shadow); animation: organ-panel-in .24s ease-out }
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
.organ-metrics { margin-top: 12px; padding: 10px 12px; border-radius: 12px; background: var(--ht-surface-2) }
.organ-metrics-head { display: flex; flex-wrap: wrap; justify-content: space-between; align-items: center; gap: 6px 8px; font-size: var(--ht-fs-xs); font-weight: 650; color: var(--ht-ink) }
.organ-demo { padding: 2px 8px; border-radius: 999px; background: var(--ht-ai-soft); color: var(--ht-ai-text); font-size: 12px; font-weight: 600; white-space: nowrap }
.organ-metric { padding-top: 10px; margin-top: 10px; border-top: 1px solid var(--ht-line) }
.organ-metric:first-of-type { border-top: 0; margin-top: 4px; padding-top: 4px }
.organ-metric-top { display: flex; justify-content: space-between; align-items: baseline; gap: 8px }
.organ-metric-label { font-size: var(--ht-fs-xs); color: var(--ht-muted) }
.organ-metric-value { font-size: var(--ht-fs-lg); font-weight: 650; letter-spacing: -.01em; color: var(--ht-ink); font-variant-numeric: tabular-nums; white-space: nowrap }
.organ-metric-value small { font-size: var(--ht-fs-xs); font-weight: 500; color: var(--ht-muted) }
.organ-spark { display: block; width: 100%; height: 34px; margin-top: 4px; overflow: visible }
.organ-spark path { fill: none; stroke: var(--ht-ai); stroke-width: 2; stroke-linecap: round; stroke-linejoin: round; vector-effect: non-scaling-stroke; stroke-dasharray: 400; stroke-dashoffset: 0; animation: organ-spark-draw .7s ease-out }
.organ-metric-foot { display: flex; justify-content: space-between; gap: 8px; flex-wrap: wrap; font-size: 12px; color: var(--ht-muted) }
@keyframes organ-spark-draw { from { stroke-dashoffset: 400 } }
@media (prefers-reduced-motion: reduce) { .organ-spark path { animation: none } }
.organ-panel.no-motion .organ-spark path { animation: none }
.organ-more { margin-top: 10px; font-size: var(--ht-fs-xs); color: var(--ht-ink) }
.organ-more summary { cursor: pointer; font-weight: 600; color: var(--ht-accent-text) }
.organ-more p { margin: 6px 0 0; line-height: 1.6 }
.organ-note { margin: 10px 0 0; font-size: var(--ht-fs-xs); color: var(--ht-muted) }
@keyframes organ-panel-in { from { opacity: 0; transform: translateY(6px) } to { opacity: 1; transform: none } }
@media (prefers-reduced-motion: reduce) { .organ-panel { animation: none } }
.organ-panel.no-motion { animation: none }
:global([dir="rtl"]) .organ-panel { right: auto; left: 10px }
:global([dir="rtl"]) .organ-close { margin: -6px 0 0 -8px }
:global([dir="rtl"]) .organ-facts li { padding: 7px 24px 7px 10px }
:global([dir="rtl"]) .organ-facts li::before { left: auto; right: 10px }
@media (max-width: 540px) {
  .organ-chips { left: 8px; right: 8px; flex-wrap: nowrap; overflow-x: auto; scrollbar-width: none; padding-bottom: 4px; pointer-events: auto }
  .organ-chips button { flex: none }
  .organ-panel { top: auto; left: 0; right: 0; bottom: 0; width: auto; max-height: 62%; border-radius: var(--ht-radius) var(--ht-radius) 0 0; padding: 12px 14px 14px }
}
</style>
