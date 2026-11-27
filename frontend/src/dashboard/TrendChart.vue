<script setup lang="ts">
import { computed, onBeforeUnmount, ref, watch } from 'vue'
import { t } from '../i18n'
import { easeInOutCubic } from './motion'
import { pointDetail, pointLabel } from './labels'
import { resample } from './sampleData'
import type { SamplePoint } from './sampleData'

const props = withDefaults(defineProps<{
  /** One or two series of equal length (e.g. systolic + diastolic). */
  series: SamplePoint[][]
  names?: string[]
  title: string
  unit: string
  decimals?: number
  rangeLabel: string
  reduce: boolean
  /** Minimum span of the y-axis so flat sample series don't look dramatic. */
  minSpan?: number
}>(), { names: () => [], decimals: 0, minSpan: 4 })

const DURATION = 420
const uid = `hd-chart-${Math.random().toString(36).slice(2, 9)}`

function domainFor(lines: number[][]): [number, number] {
  const all = lines.flat()
  const dataLo = Math.min(...all)
  const dataHi = Math.max(...all)
  const span = Math.max(props.minSpan, dataHi - dataLo)
  const mid = (dataLo + dataHi) / 2
  let rawLo = mid - span * 0.55
  const rawHi = mid + span * 0.55
  if (dataLo >= 0 && rawLo < 0) rawLo = 0
  // Snap to "nice" numbers so the three y-axis labels read cleanly (e.g. 60 / 70 / 80).
  const nice = (x: number) => {
    const p = 10 ** Math.floor(Math.log10(x))
    return ([1, 2, 2.5, 5, 10].find(m => m * p >= x) ?? 10) * p
  }
  let step = nice((rawHi - rawLo) / 2)
  for (let guard = 0; guard < 8; guard++) {
    const lo = Math.floor(rawLo / step) * step
    if (lo + 2 * step >= rawHi) return [lo, lo + 2 * step]
    step = nice(step * 1.01)
  }
  return [rawLo, rawHi]
}

const targetLines = () => props.series.map(s => s.map(p => p.value))
const drawn = ref<number[][]>(targetLines())
const domain = ref<[number, number]>(domainFor(drawn.value))
let raf = 0

watch(() => props.series, () => {
  cancelAnimationFrame(raf)
  const to = targetLines()
  const toDomain = domainFor(to)
  if (props.reduce || typeof requestAnimationFrame === 'undefined') { drawn.value = to; domain.value = toDomain; return }
  const from = to.map((line, i) => resample(drawn.value[i] ?? line, line.length))
  const fromDomain = domain.value
  const start = performance.now()
  const step = (now: number) => {
    const t = easeInOutCubic(Math.min(1, (now - start) / DURATION))
    drawn.value = to.map((line, i) => line.map((v, j) => from[i][j] + (v - from[i][j]) * t))
    domain.value = [fromDomain[0] + (toDomain[0] - fromDomain[0]) * t, fromDomain[1] + (toDomain[1] - fromDomain[1]) * t]
    if (t < 1) raf = requestAnimationFrame(step)
  }
  raf = requestAnimationFrame(step)
}, { deep: true })
onBeforeUnmount(() => cancelAnimationFrame(raf))

const count = computed(() => props.series[0]?.length ?? 0)
const xPct = (i: number, n = count.value) => (n <= 1 ? 50 : (i / (n - 1)) * 100)
const yPct = (v: number) => { const [lo, hi] = domain.value; return 100 - ((v - lo) / (hi - lo || 1)) * 100 }

const paths = computed(() => drawn.value.map(line => line.map((v, i) => `${i ? 'L' : 'M'}${xPct(i, line.length).toFixed(2)} ${yPct(v).toFixed(2)}`).join(' ')))
const area = computed(() => (paths.value[0] ? `${paths.value[0]} L100 100 L0 100 Z` : ''))

const fmt = (v: number) => v.toLocaleString('en-US', { minimumFractionDigits: props.decimals, maximumFractionDigits: props.decimals })
const yTicks = computed(() => {
  const [lo, hi] = domain.value
  return [hi, (lo + hi) / 2, lo].map((v, i) => ({ v, top: i * 50, text: fmt(Math.round(v * 10 ** props.decimals) / 10 ** props.decimals) }))
})
const xTicks = computed(() => {
  const n = count.value
  if (!n) return []
  const idx = n > 12 ? [0, Math.round((n - 1) / 3), Math.round(((n - 1) * 2) / 3), n - 1] : n > 4 ? [0, Math.floor((n - 1) / 2), n - 1] : [...Array(n).keys()]
  return [...new Set(idx)].map(i => ({ left: xPct(i), text: pointLabel(props.series[0][i].label), i }))
})

// Interaction: hover with a pointer, or focus and use arrow keys.
const active = ref<number | null>(null)
const focused = ref(false)
const plot = ref<HTMLElement | null>(null)

function onPointer(e: PointerEvent) {
  const el = plot.value
  if (!el || !count.value) return
  const rect = el.getBoundingClientRect()
  const ratio = Math.min(1, Math.max(0, (e.clientX - rect.left) / rect.width))
  active.value = Math.round(ratio * (count.value - 1))
}
function onLeave() { if (!focused.value) active.value = null }
function onFocus() { focused.value = true; if (active.value === null) active.value = count.value - 1 }
function onBlur() { focused.value = false; active.value = null }
function onKey(e: KeyboardEvent) {
  const n = count.value
  if (!n) return
  const cur = active.value ?? n - 1
  const next = e.key === 'ArrowLeft' || e.key === 'ArrowDown' ? cur - 1 : e.key === 'ArrowRight' || e.key === 'ArrowUp' ? cur + 1 : e.key === 'Home' ? 0 : e.key === 'End' ? n - 1 : null
  if (next === null) { if (e.key === 'Escape') active.value = null; return }
  e.preventDefault()
  active.value = Math.min(n - 1, Math.max(0, next))
}
watch(count, n => { if (active.value !== null && active.value >= n) active.value = n - 1 })

const activeInfo = computed(() => {
  const i = active.value
  if (i === null || !props.series[0]?.[i]) return null
  const rows = props.series.map((s, k) => ({ name: props.names[k] ?? props.title, value: fmt(s[i].value) }))
  const ys = (drawn.value.map(l => l[i]).filter(v => v !== undefined))
  return { i, detail: pointDetail(props.series[0][i].detail), rows, left: xPct(i), tops: ys.map(yPct) }
})
const liveText = computed(() => {
  const a = activeInfo.value
  if (!a || !focused.value) return ''
  return `${a.detail}: ${a.rows.map(r => `${props.series.length > 1 ? `${r.name} ` : ''}${r.value}`).join(', ')} ${props.unit}`
})
const summary = computed(() => {
  const vals = props.series[0]?.map(p => p.value) ?? []
  if (!vals.length) return ''
  return t('{title} sample trend, {range}. Range {min} to {max} {unit}. Use the arrow keys to read each sample point.', { title: props.title, range: props.rangeLabel, min: fmt(Math.min(...vals)), max: fmt(Math.max(...vals)), unit: props.unit })
})
</script>

<template>
  <div class="hd-chart">
    <div class="hd-chart-y" aria-hidden="true">
      <span v-for="t in yTicks" :key="t.top" :style="{ top: `${t.top}%` }">{{ t.text }}</span>
    </div>
    <div ref="plot" class="hd-chart-plot" tabindex="0" role="group" :aria-label="summary" :aria-describedby="`${uid}-live`"
         @pointermove="onPointer" @pointerdown="onPointer" @pointerleave="onLeave" @focus="onFocus" @blur="onBlur" @keydown="onKey">
      <svg viewBox="0 0 100 100" preserveAspectRatio="none" aria-hidden="true" focusable="false">
        <line v-for="t in yTicks" :key="t.top" class="hd-gridline" x1="0" x2="100" :y1="t.top" :y2="t.top" vector-effect="non-scaling-stroke" />
        <defs><linearGradient :id="`${uid}-fill`" x1="0" y1="0" x2="0" y2="1"><stop offset="0" class="hd-fill-top" /><stop offset="1" class="hd-fill-bottom" /></linearGradient></defs>
        <path class="hd-area" :d="area" :style="{ fill: 'url(#' + uid + '-fill)' }" />
        <path v-for="(d, k) in paths" :key="k" class="hd-line" :class="`hd-line--${k}`" :d="d" vector-effect="non-scaling-stroke" />
        <line v-if="activeInfo" class="hd-cursor" :x1="activeInfo.left" :x2="activeInfo.left" y1="0" y2="100" vector-effect="non-scaling-stroke" />
      </svg>
      <template v-if="activeInfo">
        <span v-for="(top, k) in activeInfo.tops" :key="k" class="hd-dot" :class="`hd-dot--${k}`" :style="{ left: `${activeInfo.left}%`, top: `${top}%` }" aria-hidden="true" />
        <div class="hd-tooltip" :style="{ left: `${Math.min(80, Math.max(20, activeInfo.left))}%` }" aria-hidden="true">
          <span class="hd-tooltip-time">{{ activeInfo.detail }}</span>
          <span v-for="r in activeInfo.rows" :key="r.name"><template v-if="series.length > 1">{{ r.name }} </template><strong>{{ r.value }}</strong> {{ unit }}</span>
        </div>
      </template>
      <span :id="`${uid}-live`" class="hd-sr" aria-live="polite">{{ liveText }}</span>
    </div>
    <div class="hd-chart-x" aria-hidden="true">
      <span v-for="t in xTicks" :key="t.i" :style="{ left: `${t.left}%` }">{{ t.text }}</span>
    </div>
  </div>
</template>
