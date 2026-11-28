<script setup lang="ts">
import { computed, nextTick, ref, watch } from 'vue'
import { organIds, organInfo, type OrganId } from '../three/anatomyOrgans'
import { markerById, markerDefs, markerGroups, type MarkerDef } from '../three/bodyMarkers'
import { markerInfo } from '../three/markerInfo'
import { regionLabels } from '../three/humanViewerConfig'
import { organMetrics, sparkPath } from './organMetrics'
import type { RegionId } from '../types'
import type { PatientSide } from '../data/bodyParts'
import type { ScanState } from '../three/bodyMarkers'
import { t } from '../i18n'

const props = withDefaults(defineProps<{
  organ: OrganId | null
  reducedMotion?: boolean
  /** Anatomical selection points, External/Internal toggle and scan are available. */
  twin?: boolean
  marker?: string | null
  twinView?: 'external' | 'internal'
  scan?: ScanState
}>(), { twin: false, marker: null, twinView: 'external', scan: () => ({ phase: 'idle', progress: 0, step: 0 }) })
const emit = defineEmits<{
  select: [id: OrganId | null]; region: [id: RegionId, side?: PatientSide]
  marker: [id: string | null]; view: [value: 'external' | 'internal']; scan: []; cancelScan: []; dismissScan: []
}>()
const root = ref<HTMLElement>()
const markerDef = computed<MarkerDef | null>(() => props.marker ? markerById.get(props.marker) ?? null : null)
/** What the information panel shows: the selected point wins over the organ chip. */
const topic = computed(() => {
  const def = markerDef.value
  if (def) {
    const info = markerInfo(def)
    return { key: def.id, name: def.label, region: def.region, side: def.side, summary: info.summary, facts: info.facts,
      metrics: def.kind === 'organ' && def.organ ? organMetrics[def.organ] : [], kind: def.kind, point: true,
      context: def.group.toLowerCase() === def.region ? t(def.group) : t('{group} · {region}', { group: t(def.group), region: t(regionLabels[def.region]) }) }
  }
  if (props.organ) {
    const info = organInfo[props.organ]
    return { key: props.organ, name: info.name, region: info.region, side: undefined, summary: info.summary, facts: info.facts,
      metrics: organMetrics[props.organ], kind: 'organ' as const, point: false,
      context: t('{region} · reference anatomy', { region: t(regionLabels[info.region]) }) }
  }
  return null
})
const summary = computed(() => topic.value ? t(topic.value.summary) : '')
const lead = computed(() => summary.value.split(/(?<=[.؟!])\s/)[0] ?? '')
const more = computed(() => summary.value.slice(lead.value.length).trim())
const regionName = computed(() => topic.value ? t(regionLabels[topic.value.region]) : '')
const fmt = (v: number, d: number) => v.toFixed(d)
const announcement = ref('')
watch(() => [props.organ, props.marker] as const, ([id, point], [previous, previousPoint]) => {
  const name = point ? t(markerById.get(point)?.label ?? '') : id ? t(organInfo[id].name) : ''
  const before = previousPoint ? t(markerById.get(previousPoint)?.label ?? '') : previous ? t(organInfo[previous].name) : ''
  announcement.value = name ? t('{organ} selected. Information panel open.', { organ: name }) : before ? t('{organ} information closed.', { organ: before }) : ''
})
function toggle(id: OrganId) { emit('select', props.organ === id ? null : id) }
async function close() {
  const previousOrgan = props.organ, previousPoint = props.marker, hadFocus = !!root.value?.contains(document.activeElement)
  if (previousPoint) emit('marker', null); else emit('select', null)
  // Keep keyboard users in place: return focus to the chip or list entry that was open.
  if (!hadFocus) return
  await nextTick()
  const selector = previousPoint ? `[data-marker="${previousPoint}"]` : previousOrgan ? `[data-organ="${previousOrgan}"]` : ''
  const target = selector ? root.value?.querySelector<HTMLButtonElement>(selector) : null
  ;(target ?? root.value?.querySelector<HTMLButtonElement>('.twin-points-toggle'))?.focus()
}
function escape(event: KeyboardEvent) {
  if (listOpen.value && !props.marker && !props.organ) { event.preventDefault(); event.stopPropagation(); listOpen.value = false; return }
  if (!props.organ && !props.marker) return
  event.preventDefault(); event.stopPropagation()
  void close()
}

// Searchable, grouped list of points: the keyboard and screen-reader route to every point.
const listOpen = ref(false), query = ref('')
/** The list and the information panel only fit side by side on a wide stage. */
const narrow = () => (root.value?.clientWidth ?? 0) < 760
const grouped = computed(() => {
  const q = query.value.trim().toLowerCase()
  return markerGroups.map(group => ({ group, items: markerDefs.filter(def => def.group === group && (!q || t(def.label).toLowerCase().includes(q) || def.label.toLowerCase().includes(q) || t(group).toLowerCase().includes(q))) }))
    .filter(entry => entry.items.length)
})
function choose(id: string) {
  emit('marker', props.marker === id ? null : id)
  if (narrow()) listOpen.value = false
}
async function toggleList() {
  listOpen.value = !listOpen.value
  if (listOpen.value) { await nextTick(); root.value?.querySelector<HTMLInputElement>('.twin-points input')?.focus() }
}
const scanning = computed(() => props.scan.phase === 'running')
const scanSteps = ['Head', 'Chest', 'Abdomen', 'Legs']
const kindLabel = (kind: MarkerDef['kind']) => kind === 'organ' ? 'Organ point' : kind === 'joint' ? 'Joint point' : 'Surface point'
</script>

<template>
  <div ref="root" class="organ-explorer" :class="{ 'has-twin': twin, 'is-internal': twinView === 'internal' }" @keydown.esc="escape">
    <div v-if="twin" class="twin-toolbar">
      <!-- Glass body with organs only (no External/Internal switch or scan); the clickable points stay. -->
      <div class="twin-toolbar-end">
      <button type="button" class="twin-tool twin-points-toggle" :aria-expanded="listOpen" aria-controls="twin-points-list" @click="toggleList">
        {{ t('Body points') }}<span class="twin-count">{{ markerDefs.length }}</span>
      </button>
      </div>
    </div>
    <div v-if="!twin" class="organ-chips" role="group" :aria-label="t('Select an organ to learn about it')">
      <button v-for="id in organIds" :key="id" type="button" :data-organ="id" :aria-pressed="organ === id && !marker" @click="toggle(id)">{{ t(organInfo[id].name) }}</button>
    </div>

    <div v-if="twin && scan.phase !== 'idle' && scan.phase !== 'cancelled'" class="twin-scan-status" :class="{ 'is-done': scan.phase === 'done' }" role="status">
      <template v-if="scan.phase === 'running'">
        <div class="twin-scan-row">
          <span>{{ reducedMotion ? t('Step {step} of 4 · {part}', { step: Math.min(4, scan.step + 1), part: t(scanSteps[Math.min(3, scan.step)]!) }) : t('Scanning body') }}</span>
          <strong class="twin-scan-percent">{{ scan.progress }}%</strong>
        </div>
        <div class="twin-scan-bar" aria-hidden="true"><i :style="{ transform: `scaleX(${scan.progress / 100})` }"></i></div>
      </template>
      <template v-else>
        <div class="twin-scan-row"><strong>{{ t('Scan complete') }}</strong><button type="button" class="twin-scan-dismiss" :aria-label="t('Dismiss')" @click="emit('dismissScan')">×</button></div>
      </template>
      <p>{{ t('Visual demonstration — no data is collected.') }}</p>
    </div>

    <section v-if="twin && listOpen" id="twin-points-list" class="twin-points" :aria-label="t('Anatomical points')">
      <header><h3>{{ t('Anatomical points') }}</h3><button type="button" class="organ-close" :aria-label="t('Close list')" @click="listOpen = false">×</button></header>
      <input v-model="query" type="search" :placeholder="t('Search points')" :aria-label="t('Search points')" />
      <div class="twin-points-groups">
        <div v-for="entry in grouped" :key="entry.group" class="twin-points-group" role="group" :aria-labelledby="`twin-group-${entry.group.replace(' ', '-')}`">
          <h4 :id="`twin-group-${entry.group.replace(' ', '-')}`">{{ t(entry.group) }}</h4>
          <button v-for="def in entry.items" :key="def.id" type="button" :data-marker="def.id" :aria-pressed="marker === def.id" :class="'kind-' + def.kind" @click="choose(def.id)">
            <span class="twin-point-dot" aria-hidden="true"></span>{{ t(def.label) }}
          </button>
        </div>
        <p v-if="!grouped.length" class="twin-points-empty">{{ t('No matching points') }}</p>
      </div>
    </section>

    <section v-if="topic" :key="topic.key" class="organ-panel" :class="{ 'no-motion': reducedMotion }" :aria-labelledby="`organ-title-${topic.key}`" tabindex="-1">
      <header>
        <span class="organ-dot" :class="{ 'is-joint': topic.kind !== 'organ' }" aria-hidden="true"></span>
        <div><h3 :id="`organ-title-${topic.key}`">{{ t(topic.name) }}</h3><span>{{ topic.context }}</span></div>
        <button type="button" class="organ-close" :aria-label="t('Close {organ} information', { organ: t(topic.name) })" @click="close">×</button>
      </header>
      <span v-if="topic.point" class="twin-kind">{{ t(kindLabel(topic.kind)) }}</span>
      <p class="organ-summary">{{ lead }}</p>
      <div v-if="topic.metrics.length" class="organ-metrics" :aria-label="t('Demonstration measurements')">
        <div class="organ-metrics-head"><span>{{ t('Health measurements') }}</span><span class="organ-demo">{{ t('Demonstration data') }}</span></div>
        <div v-for="m in topic.metrics" :key="m.label" class="organ-metric">
          <div class="organ-metric-top"><span class="organ-metric-label">{{ t(m.label) }}</span><span class="organ-metric-value">{{ fmt(m.values[m.values.length - 1], m.decimals) }}<small> {{ t(m.unit) }}</small></span></div>
          <svg class="organ-spark" viewBox="0 0 120 34" preserveAspectRatio="none" role="img" :aria-label="t(m.period) + ': ' + m.values.map(v => fmt(v, m.decimals)).join(', ') + ' ' + t(m.unit)"><path :d="sparkPath(m.values)" /></svg>
          <div class="organ-metric-foot"><span>{{ t(m.period) }}</span><span>{{ t(m.typical) }}</span></div>
        </div>
      </div>
      <details v-if="more" class="organ-more"><summary>{{ t('Read more') }}</summary><p>{{ more }}</p></details>
      <ul class="organ-facts" :aria-label="t('Quick facts')"><li v-for="fact in topic.facts" :key="fact">{{ t(fact) }}</li></ul>
      <button type="button" class="organ-region" @click="emit('region', topic.region, topic.side)">{{ t('Explore the {region} area and symptoms', { region: regionName.toLowerCase() }) }}</button>
      <p v-if="topic.point" class="organ-note twin-honesty">{{ t('Anatomical selection point — not a sensor or a measurement.') }}</p>
      <p class="organ-note">{{ t('Educational reference anatomy, not your scan.') }}</p>
    </section>
    <span class="sr-only" role="status" aria-live="polite">{{ announcement }}</span>
  </div>
</template>

<style scoped>
.organ-explorer { position: absolute; inset: 0; z-index: 3; pointer-events: none }
.organ-chips { position: absolute; top: 10px; left: 12px; right: 12px; display: flex; flex-wrap: wrap; gap: 6px; pointer-events: none }
/* With the twin toolbar the chips form a compact column at the side, clear of the body. */
.has-twin .organ-chips { top: 58px; right: auto; flex-direction: column; align-items: flex-start; flex-wrap: nowrap; max-height: calc(100% - 100px); overflow-y: auto; scrollbar-width: none; padding: 2px; pointer-events: auto }
[dir="rtl"] .has-twin .organ-chips { align-items: flex-start }
.organ-chips button { pointer-events: auto; min-height: 36px; padding: 6px 12px; border: 1px solid var(--ht-line); border-radius: 999px; background: var(--ht-surface); color: var(--ht-ink); font-size: var(--ht-fs-xs); font-weight: 600; box-shadow: var(--ht-card-shadow); touch-action: manipulation; cursor: pointer }
.has-twin .organ-chips { gap: 4px }
.has-twin .organ-chips button { min-height: 30px; padding: 3px 11px; box-shadow: none; font-size: 12.5px }
.organ-chips button:hover { border-color: var(--ht-ai); color: var(--ht-ai-text) }
.organ-chips button[aria-pressed="true"] { border-color: var(--ht-ai); background: var(--ht-ai-soft); color: var(--ht-ai-text) }
.organ-explorer button:focus-visible, .organ-panel:focus-visible, .twin-points input:focus-visible { outline: 3px solid var(--ht-accent); outline-offset: 2px }

/* Toolbar: External / Internal, scan, list of points */
.twin-toolbar { position: absolute; top: 10px; left: 12px; right: 12px; display: flex; flex-wrap: wrap; align-items: flex-start; justify-content: space-between; gap: 8px; pointer-events: none }
.organ-explorer .twin-toolbar { margin: 0 }
.twin-toolbar-end { display: flex; flex-direction: column; align-items: flex-end; gap: 8px; pointer-events: none }
.twin-segmented { pointer-events: auto; display: inline-flex; padding: 3px; border: 1px solid var(--ht-line); border-radius: 999px; background: var(--ht-surface); box-shadow: var(--ht-card-shadow) }
.twin-segmented button { min-height: 32px; padding: 4px 14px; border: 0; border-radius: 999px; background: transparent; color: var(--ht-muted); font-size: var(--ht-fs-xs); font-weight: 600; cursor: pointer; touch-action: manipulation; transition: background-color .2s, color .2s }
.twin-segmented button[aria-pressed="true"] { background: var(--ht-ink); color: var(--ht-surface) }
.twin-tool { pointer-events: auto; display: inline-flex; align-items: center; gap: 7px; min-height: 38px; padding: 4px 14px; border: 1px solid var(--ht-line); border-radius: 999px; background: var(--ht-surface); color: var(--ht-ink); font-size: var(--ht-fs-xs); font-weight: 600; box-shadow: var(--ht-card-shadow); cursor: pointer; touch-action: manipulation }
.twin-tool:hover { border-color: var(--ht-accent); color: var(--ht-accent-text) }
.twin-tool-icon { position: relative; width: 14px; height: 14px; border: 1.5px solid currentColor; border-radius: 4px; opacity: .85 }
.twin-tool-icon::after { content: ""; position: absolute; left: -3px; right: -3px; top: 50%; height: 1.5px; margin-top: -.75px; background: var(--ht-ai) }
.twin-scan-button.is-running { border-color: var(--ht-ai); background: var(--ht-ai-soft); color: var(--ht-ai-text) }
.twin-scan-button.is-running .twin-tool-icon::after { animation: twin-scan-icon 1.2s ease-in-out infinite alternate }
@keyframes twin-scan-icon { from { transform: translateY(-5px) } to { transform: translateY(5px) } }
.twin-count { min-width: 22px; padding: 1px 6px; border-radius: 999px; background: var(--ht-surface-2); color: var(--ht-muted); font-size: 12px; font-variant-numeric: tabular-nums; text-align: center }

.twin-scan-status { pointer-events: auto; position: absolute; right: 12px; bottom: 14px; width: min(260px, calc(100% - 24px)); padding: 10px 14px; border: 1px solid var(--ht-line); border-radius: var(--ht-radius); background: var(--ht-surface); color: var(--ht-ink); box-shadow: var(--ht-card-shadow); font-size: var(--ht-fs-xs) }
.twin-scan-status p { margin: 4px 0 0; color: var(--ht-muted); font-size: 12px; line-height: 1.45 }
.twin-scan-row { display: flex; align-items: center; justify-content: space-between; gap: 8px; font-weight: 600 }
.twin-scan-percent { font-variant-numeric: tabular-nums; color: var(--ht-ai-text) }
.twin-scan-bar { height: 4px; margin-top: 7px; border-radius: 999px; background: var(--ht-surface-2); overflow: hidden }
.twin-scan-bar i { display: block; height: 100%; border-radius: inherit; background: linear-gradient(90deg, var(--ht-accent), var(--ht-ai)); transform-origin: left; transition: transform .12s linear }
[dir="rtl"] .twin-scan-bar i { transform-origin: right }
.twin-scan-status.is-done { border-color: color-mix(in srgb, var(--ht-ai) 45%, var(--ht-line)) }
.twin-scan-dismiss { display: grid; place-items: center; width: 32px; height: 32px; margin: -6px -8px -6px 0; border: 0; border-radius: 50%; background: transparent; color: var(--ht-muted); font-size: var(--ht-fs-lg); cursor: pointer }

/* Searchable grouped list */
.twin-points { pointer-events: auto; position: absolute; top: 58px; left: 12px; width: min(260px, 44%); max-height: calc(100% - 72px); display: flex; flex-direction: column; padding: 12px 12px 8px; border: 1px solid var(--ht-line); border-radius: var(--ht-radius); background: var(--ht-surface); color: var(--ht-ink); box-shadow: var(--ht-card-shadow); z-index: 2 }
.twin-points header { display: flex; align-items: center; justify-content: space-between; gap: 8px }
.twin-points h3 { margin: 0; font-size: var(--ht-fs-sm, 15px); font-weight: 650 }
.twin-points input { margin-top: 8px; width: 100%; min-height: 36px; padding: 6px 12px; border: 1px solid var(--ht-line); border-radius: 10px; background: var(--ht-surface-2); color: var(--ht-ink); font: inherit; font-size: var(--ht-fs-xs) }
.twin-points-groups { margin-top: 6px; overflow-y: auto; overscroll-behavior: contain }
.twin-points-group h4 { margin: 10px 4px 4px; font-size: 12px; font-weight: 650; letter-spacing: .02em; text-transform: uppercase; color: var(--ht-muted) }
.twin-points-group button { display: flex; align-items: center; gap: 9px; width: 100%; min-height: 34px; padding: 5px 8px; border: 0; border-radius: 8px; background: transparent; color: var(--ht-ink); font-size: var(--ht-fs-xs); text-align: start; cursor: pointer; touch-action: manipulation }
.twin-points-group button:hover { background: var(--ht-surface-2) }
.twin-points-group button[aria-pressed="true"] { background: var(--ht-ai-soft); color: var(--ht-ai-text); font-weight: 600 }
.twin-point-dot { flex: none; width: 8px; height: 8px; border-radius: 50%; background: var(--ht-accent); box-shadow: 0 0 0 3px color-mix(in srgb, var(--ht-accent) 18%, transparent) }
.kind-organ .twin-point-dot { background: var(--ht-ai); box-shadow: 0 0 0 3px var(--ht-ai-soft) }
.twin-points-empty { margin: 10px 4px; color: var(--ht-muted); font-size: var(--ht-fs-xs) }

.organ-panel { pointer-events: auto; position: absolute; top: 104px; right: 10px; width: min(280px, 46%); max-height: calc(100% - 116px); overflow-y: auto; overflow-x: hidden; overscroll-behavior: contain; padding: 14px 16px; border: 1px solid var(--ht-line); border-radius: var(--ht-radius); background: var(--ht-surface); color: var(--ht-ink); box-shadow: var(--ht-card-shadow); animation: organ-panel-in .24s ease-out }
.has-twin .organ-panel { top: 104px; max-height: calc(100% - 116px) }
.organ-panel header { display: flex; align-items: flex-start; gap: 10px }
.organ-panel header > div { flex: 1; min-width: 0 }
.organ-panel h3 { margin: 0; font-size: var(--ht-fs-lg); font-weight: 650; line-height: 1.25 }
.organ-panel header span:not(.organ-dot) { font-size: var(--ht-fs-xs); color: var(--ht-muted) }
.organ-dot { flex: none; width: 12px; height: 12px; margin-top: 7px; border-radius: 50%; background: var(--ht-ai); box-shadow: 0 0 0 4px var(--ht-ai-soft) }
.organ-dot.is-joint { background: var(--ht-accent); box-shadow: 0 0 0 4px color-mix(in srgb, var(--ht-accent) 16%, transparent) }
.twin-kind { display: inline-block; margin-top: 8px; padding: 2px 9px; border-radius: 999px; background: var(--ht-surface-2); color: var(--ht-muted); font-size: 12px; font-weight: 600 }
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
@media (prefers-reduced-motion: reduce) { .organ-spark path { animation: none } .twin-scan-button.is-running .twin-tool-icon::after { animation: none } .twin-scan-bar i { transition: none } }
.organ-panel.no-motion .organ-spark path { animation: none }
.organ-more { margin-top: 10px; font-size: var(--ht-fs-xs); color: var(--ht-ink) }
.organ-more summary { cursor: pointer; font-weight: 600; color: var(--ht-accent-text) }
.organ-more p { margin: 6px 0 0; line-height: 1.6 }
.organ-note { margin: 10px 0 0; font-size: var(--ht-fs-xs); color: var(--ht-muted) }
.twin-honesty { padding: 8px 10px; border-radius: 8px; border: 1px dashed var(--ht-line); color: var(--ht-ink) }
@keyframes organ-panel-in { from { opacity: 0; transform: translateY(6px) } to { opacity: 1; transform: none } }
@media (prefers-reduced-motion: reduce) { .organ-panel { animation: none } }
.organ-panel.no-motion { animation: none }
@media (min-width: 541px) {
  [dir="rtl"] .twin-scan-status { right: auto; left: 12px }
  [dir="rtl"] .organ-panel { right: auto; left: 10px }
  [dir="rtl"] .twin-points { left: auto; right: 12px }
}
[dir="rtl"] .organ-close { margin: -6px 0 0 -8px }
[dir="rtl"] .twin-scan-dismiss { margin: -6px 0 -6px -8px }
[dir="rtl"] .organ-facts li { padding: 7px 24px 7px 10px }
[dir="rtl"] .organ-facts li::before { left: auto; right: 10px }
[dir="rtl"] .has-twin .organ-chips { right: 12px; left: auto }
@media (max-width: 540px) {
  .organ-chips { left: 8px; right: 8px; flex-wrap: nowrap; overflow-x: auto; scrollbar-width: none; padding-bottom: 4px; pointer-events: auto }
  .has-twin .organ-chips { top: 54px; left: 8px; right: 8px; max-width: none; flex-direction: row; max-height: none; overflow-x: auto; overflow-y: hidden }
  [dir="rtl"] .has-twin .organ-chips { left: 8px; right: 8px }
  .organ-chips button { flex: none }
  .twin-toolbar { left: 8px; right: 8px; gap: 6px }
  .twin-segmented button { padding: 4px 11px }
  .twin-tool { padding: 4px 11px }
  .organ-panel, .has-twin .organ-panel, .twin-points { top: auto; left: 0; right: 0; bottom: 0; width: auto; max-height: 62%; border-radius: var(--ht-radius) var(--ht-radius) 0 0; padding: 12px 14px 14px }
  .twin-scan-status { bottom: 10px; right: 8px; left: 8px; width: auto }
}
</style>
