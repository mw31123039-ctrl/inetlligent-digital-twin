<script setup lang="ts">
/**
 * Trends of the twin's vital signs: one small strip per sign, all on the same time axis (never two scales in
 * one plot). A crosshair reads every strip at once, the danger limit of each sign is a dashed reference line,
 * and the same numbers are available as a table.
 */
import { computed, ref } from 'vue'
import { t } from '../i18n'
import type { Sample } from './types'

const props = defineProps<{
  history: Sample[]
  /** The run that was abandoned by rewinding, drawn dashed for comparison. */
  ghost: Sample[]
  marks: { t: number; label: string }[]
  showGlucose: boolean
  clock: (seconds: number) => string
}>()

interface Strip { key: 'hr' | 'bp' | 'spo2' | 'rr' | 'temp' | 'glucose'; label: string; unit: string; digits: number; floor: number; ceiling: number; limits: { value: number; label: string }[] }
const STRIPS: Strip[] = [
  { key: 'hr', label: 'Heart rate', unit: '/min', digits: 0, floor: 50, ceiling: 120, limits: [{ value: 130, label: 'Racing above {value}' }] },
  { key: 'bp', label: 'Blood pressure', unit: 'mmHg', digits: 0, floor: 50, ceiling: 140, limits: [{ value: 90, label: 'Low below {value}' }] },
  { key: 'spo2', label: 'Oxygen', unit: '%', digits: 0, floor: 85, ceiling: 100, limits: [{ value: 90, label: 'Low below {value}' }] },
  { key: 'rr', label: 'Breathing rate', unit: '/min', digits: 0, floor: 6, ceiling: 26, limits: [{ value: 8, label: 'Slow below {value}' }, { value: 30, label: 'Fast above {value}' }] },
  { key: 'temp', label: 'Temperature', unit: '°C', digits: 1, floor: 36, ceiling: 38.5, limits: [{ value: 38, label: 'Fever above {value}' }] },
  { key: 'glucose', label: 'Blood sugar', unit: 'mmol/L', digits: 1, floor: 2, ceiling: 9, limits: [{ value: 4, label: 'Low below {value}' }] },
]
const W = 600, H = 64

const table = ref(false)
const cursor = ref<number | null>(null)
const plot = ref<HTMLElement | null>(null)

const end = computed(() => Math.max(600, props.history.at(-1)?.t ?? 0, props.ghost.at(-1)?.t ?? 0))
const feverish = computed(() => props.history.some(point => point.temp >= 37.6) || props.ghost.some(point => point.temp >= 37.6))
const strips = computed(() => STRIPS.filter(strip => (strip.key === 'temp' ? feverish.value : strip.key === 'glucose' ? props.showGlucose : true)))
const top = (strip: Strip, point: Sample) => (strip.key === 'bp' ? point.sys : point[strip.key])
const bottom = (strip: Strip, point: Sample) => (strip.key === 'bp' ? point.dia : point[strip.key])

const drawn = computed(() => strips.value.map(strip => {
  const all = [...props.history, ...props.ghost]
  let lo = strip.floor, hi = strip.ceiling
  for (const point of all) { lo = Math.min(lo, bottom(strip, point)); hi = Math.max(hi, top(strip, point)) }
  const pad = (hi - lo) * 0.08
  lo -= pad; hi += pad
  const x = (seconds: number) => (seconds / end.value) * W
  const y = (value: number) => H - ((value - lo) / (hi - lo)) * H
  const line = (points: Sample[], pick: (strip: Strip, point: Sample) => number) => points.map(point => `${x(point.t).toFixed(1)},${y(pick(strip, point)).toFixed(1)}`).join(' ')
  const band = strip.key === 'bp' && props.history.length > 1 ? `${line(props.history, top)} ${[...props.history].reverse().map(point => `${x(point.t).toFixed(1)},${y(point.dia).toFixed(1)}`).join(' ')}` : ''
  const last = props.history.at(-1)
  return {
    strip, band,
    line: line(props.history, top), under: strip.key === 'bp' ? line(props.history, bottom) : '',
    ghost: props.ghost.length > 1 ? line(props.ghost, top) : '',
    limits: strip.limits.filter(limit => limit.value > lo && limit.value < hi).map(limit => ({ ...limit, y: (y(limit.value) / H) * 100 })),
    now: last ? (strip.key === 'bp' ? `${last.sys.toFixed(0)}/${last.dia.toFixed(0)}` : last[strip.key].toFixed(strip.digits)) : '',
    y,
  }
}))

const nearest = (seconds: number) => {
  const list = props.history
  if (!list.length) return null
  let lo = 0, hi = list.length - 1
  while (hi - lo > 1) { const mid = (lo + hi) >> 1; if (list[mid].t < seconds) lo = mid; else hi = mid }
  return Math.abs(list[lo].t - seconds) <= Math.abs(list[hi].t - seconds) ? lo : hi
}
const read = computed(() => {
  if (cursor.value === null || !props.history.length) return null
  const point = props.history[Math.min(cursor.value, props.history.length - 1)]
  const span = Math.max(30, end.value / 80)
  return {
    point, left: (point.t / end.value) * 100,
    rows: strips.value.map(strip => ({ label: strip.label, unit: strip.unit, value: strip.key === 'bp' ? `${point.sys.toFixed(0)}/${point.dia.toFixed(0)}` : point[strip.key].toFixed(strip.digits) })),
    done: props.marks.filter(mark => Math.abs(mark.t - point.t) <= span).map(mark => mark.label),
  }
})

function track(event: PointerEvent) {
  const box = plot.value?.getBoundingClientRect()
  if (!box || !box.width) return
  const rtl = getComputedStyle(plot.value!).direction === 'rtl'
  const fraction = Math.min(1, Math.max(0, (event.clientX - box.left) / box.width))
  cursor.value = nearest((rtl ? 1 - fraction : fraction) * end.value)
}
function step(event: KeyboardEvent) {
  if (!props.history.length || (event.key !== 'ArrowLeft' && event.key !== 'ArrowRight' && event.key !== 'Escape')) return
  event.preventDefault()
  if (event.key === 'Escape') { cursor.value = null; return }
  const jump = Math.max(1, Math.round(props.history.length / 40))
  const forward = (event.key === 'ArrowRight') !== (getComputedStyle(plot.value!).direction === 'rtl')
  cursor.value = Math.min(props.history.length - 1, Math.max(0, (cursor.value ?? props.history.length - 1) + (forward ? jump : -jump)))
}

const rows = computed(() => {
  const list = props.history
  if (!list.length) return []
  const count = Math.min(12, list.length)
  return Array.from({ length: count }, (_, i) => list[Math.round((i / Math.max(1, count - 1)) * (list.length - 1))])
})
const ticks = computed(() => [0, 0.25, 0.5, 0.75, 1].map(fraction => ({ left: fraction * 100, label: props.clock(fraction * end.value) })))
</script>

<template>
  <section class="sm-card sm-trends" :aria-label="t('Trends')">
    <header class="sm-trends-head">
      <h3>{{ t('Trends') }}</h3>
      <span v-if="ghost.length > 1" class="sm-legend"><span class="sm-key"></span>{{ t('This run') }}<span class="sm-key ghost"></span>{{ t('Before you rewound') }}</span>
      <button type="button" class="sm-link" :aria-pressed="table" @click="table = !table">{{ t(table ? 'Show as chart' : 'Show as table') }}</button>
    </header>

    <div v-if="!table" ref="plot" class="sm-plot" tabindex="0" :aria-label="t('Trend chart. Use the left and right arrow keys to read a moment.')" @pointermove="track" @pointerdown="track" @pointerleave="cursor = null" @keydown="step" @blur="cursor = null">
      <div v-for="item in drawn" :key="item.strip.key" class="sm-strip">
        <div class="sm-strip-head"><span>{{ t(item.strip.label) }}</span><span class="sm-now"><strong>{{ item.now }}</strong><span class="sm-unit">{{ item.strip.unit }}</span></span><span class="sm-limit-keys"><span v-for="limit in item.limits" :key="limit.value" class="sm-limit-key"><i></i>{{ t(limit.label, { value: limit.value }) }}</span></span></div>
        <div class="sm-strip-plot">
          <svg :viewBox="`0 0 ${W} ${H}`" preserveAspectRatio="none" aria-hidden="true">
            <polygon v-if="item.band" class="sm-band" :points="item.band"/>
            <polyline v-if="item.ghost" class="sm-ghost" :points="item.ghost"/>
            <polyline v-if="item.under" class="sm-trace thin" :points="item.under"/>
            <polyline class="sm-trace" :points="item.line"/>
          </svg>
          <span v-for="limit in item.limits" :key="limit.value" class="sm-limit" :style="{ insetBlockStart: `${limit.y}%` }"></span>
          <span v-if="read" class="sm-dot" :style="{ insetInlineStart: `${read.left}%`, insetBlockStart: `${(item.y(item.strip.key === 'bp' ? read.point.sys : read.point[item.strip.key]) / H) * 100}%` }"></span>
        </div>
      </div>
      <div class="sm-marks" aria-hidden="true"><span v-for="(mark, i) in marks" :key="i" class="sm-mark" :style="{ insetInlineStart: `${(mark.t / end) * 100}%` }" :title="mark.label"></span></div>
      <div class="sm-axis" aria-hidden="true"><span v-for="tick in ticks" :key="tick.left" :style="{ insetInlineStart: `${tick.left}%` }">{{ tick.label }}</span></div>
      <template v-if="read">
        <span class="sm-hair" :style="{ insetInlineStart: `${read.left}%` }"></span>
        <div class="sm-tip" :class="{ flip: read.left > 60 }" :style="{ insetInlineStart: `${read.left}%` }" role="status">
          <span class="sm-tip-time">{{ clock(read.point.t) }}</span>
          <span v-for="row in read.rows" :key="row.label" class="sm-tip-row"><strong>{{ row.value }} <small>{{ row.unit }}</small></strong><span>{{ t(row.label) }}</span></span>
          <span v-for="(label, i) in read.done" :key="i" class="sm-tip-done">{{ label }}</span>
        </div>
      </template>
    </div>

    <div v-else class="sm-table-wrap">
      <table class="sm-table">
        <thead><tr><th scope="col">{{ t('Time') }}</th><th v-for="strip in strips" :key="strip.key" scope="col">{{ t(strip.label) }} <small>{{ strip.unit }}</small></th></tr></thead>
        <tbody>
          <tr v-for="point in rows" :key="point.t"><th scope="row">{{ clock(point.t) }}</th><td v-for="strip in strips" :key="strip.key">{{ strip.key === 'bp' ? `${point.sys.toFixed(0)}/${point.dia.toFixed(0)}` : point[strip.key].toFixed(strip.digits) }}</td></tr>
        </tbody>
      </table>
    </div>
    <p v-if="marks.length && !table" class="sm-small sm-muted">{{ t('The dots under the chart mark what you did. Point at the chart to read every sign at that moment.') }}</p>
  </section>
</template>
