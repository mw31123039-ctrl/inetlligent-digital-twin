<script setup lang="ts">
import { computed, onBeforeUnmount, reactive, ref, watch } from 'vue'
import './dashboard.css'
import { Activity, Droplet, Footprints, HeartPulse, Info, Moon, Thermometer, Wind } from '@lucide/vue'
import { t } from '../i18n'
import CountUp from './CountUp.vue'
import HealthScan from './HealthScan.vue'
import ProgressRing from './ProgressRing.vue'
import TrendChart from './TrendChart.vue'
import { usePageVisible, useReducedMotion } from './motion'
import { pointLabel, unitLabel } from './labels'
import { METRICS, RANGES, TICKABLE, average, generateDashboard, generateSeries, hashSeed, mulberry32, sampleStatus, tickValue } from './sampleData'
import type { MetricId, RangeId, SamplePoint, SampleStatus } from './sampleData'

const props = defineProps<{ reducedMotion: boolean }>()

const root = ref<HTMLElement | null>(null)
const reduce = useReducedMotion(() => props.reducedMotion, root)
const visible = usePageVisible()

const range = ref<RangeId>('daily')
const rangeSpec = computed(() => RANGES.find(r => r.id === range.value)!)
const data = computed(() => generateDashboard(range.value))

// --- Simulated live variation (clearly labelled, off when motion is reduced) ---
const liveEnabled = ref(true)
const liveActive = computed(() => liveEnabled.value && !reduce.value)
const ticked = reactive<Partial<Record<MetricId, number>>>({})
const tickRand = mulberry32(hashSeed('live-tick'))
let timer: ReturnType<typeof setInterval> | undefined

const latest = (id: MetricId) => data.value[id][data.value[id].length - 1].value
const current = (id: MetricId) => ticked[id] ?? latest(id)

function tick() {
  for (const id of TICKABLE) {
    // Drift around the latest sample point, never wandering further than a couple of units.
    const next = tickValue(id, current(id), tickRand)
    ticked[id] = Math.abs(next - latest(id)) > 3 ? latest(id) : next
  }
}
function resetTicks() { for (const id of TICKABLE) delete ticked[id] }
function stopTimer() { if (timer !== undefined) { clearInterval(timer); timer = undefined } }

watch([liveActive, visible], ([live, vis]) => {
  stopTimer()
  if (live && vis) timer = setInterval(tick, 4000)
  if (!live) resetTicks()
}, { immediate: true })
watch(range, resetTicks)
onBeforeUnmount(stopTimer)

// --- Card model ---
interface Card {
  id: string
  title: string
  unit: string
  decimals: number
  values: { metric: MetricId; value: number }[]
  series: SamplePoint[][]
  names?: string[]
  minSpan: number
  status: SampleStatus
  statusText: string
  ring?: { value: number; label: string; tone: 'ai' | 'success' }
  ticks: boolean
  latestLabel: string
  shortLabel: string
}

const STATUS_TEXT: Record<SampleStatus, string> = {
  within: 'Within typical range',
  outside: 'Outside typical range',
  'meets-goal': 'Meets sample goal',
  'below-goal': 'Below sample goal',
}

// Stable series references so charts only animate when the range really changes.
const seriesFor = computed(() => {
  const d = data.value
  return {
    heartRate: [d.heartRate], spo2: [d.spo2], bp: [d.bpSystolic, d.bpDiastolic],
    respiratoryRate: [d.respiratoryRate], sleep: [d.sleep], steps: [d.steps],
    temperature: [d.temperature], glucose: [d.glucose],
  }
})

// Sample health history: weekly averages over the four sample weeks of the monthly series.
const history = (() => {
  const month = { hr: generateSeries('heartRate', 'monthly'), sys: generateSeries('bpSystolic', 'monthly'), dia: generateSeries('bpDiastolic', 'monthly'), glucose: generateSeries('glucose', 'monthly'), temp: generateSeries('temperature', 'monthly') }
  const week = (points: SamplePoint[], w: number) => average(points.slice(w * 7, w * 7 + 7))
  return [3, 2, 1, 0].map(w => ({
    weeksAgo: 3 - w,
    heartRate: Math.round(week(month.hr, w)), bp: `${Math.round(week(month.sys, w))}/${Math.round(week(month.dia, w))}`,
    glucose: Math.round(week(month.glucose, w)), temperature: week(month.temp, w).toFixed(1),
  }))
})()

const CARD_ICONS: Record<string, unknown> = { heartRate: HeartPulse, bp: Activity, spo2: Droplet, temperature: Thermometer, glucose: Droplet, respiratoryRate: Wind, sleep: Moon, steps: Footprints }
const WIDE = new Set(['heartRate', 'bp'])
// Translated at render time so the labels follow the selected language.
const historyLabel = (weeksAgo: number) => weeksAgo === 0 ? t('This sample week') : weeksAgo === 1 ? t('1 sample week ago') : t('{count} sample weeks ago', { count: weeksAgo })

const cards = computed<Card[]>(() => {
  const s = seriesFor.value
  const last = data.value.heartRate[data.value.heartRate.length - 1]
  const shortWhen = range.value === 'daily' ? last.label : range.value === 'weekly' ? pointLabel('Sun') : pointLabel('D30')
  const when = range.value === 'daily' ? t('Latest sample hour · {time}', { time: last.label }) : t('Latest sample day · {day}', { day: shortWhen })
  const sleepLatest = latest('sleep')
  const stepsLatest = latest('steps')
  const sys = current('bpSystolic')
  const dia = current('bpDiastolic')
  const bpStatus: SampleStatus = sampleStatus('bpSystolic', sys) === 'within' && sampleStatus('bpDiastolic', dia) === 'within' ? 'within' : 'outside'
  const single = (id: MetricId, title: string, minSpan: number, extra: Partial<Card> = {}): Card => {
    const value = current(id)
    const status = sampleStatus(id, value)
    return { id, title: t(title), unit: unitLabel(METRICS[id].unit), decimals: METRICS[id].decimals, values: [{ metric: id, value }], series: s[id as keyof typeof s],
      minSpan, status, statusText: t(STATUS_TEXT[status]), ticks: TICKABLE.includes(id), latestLabel: when, shortLabel: shortWhen, ...extra }
  }
  return [
    single('heartRate', 'Heart rate', 10),
    single('spo2', 'Oxygen saturation (SpO2)', 3, { ring: { value: current('spo2') / 100, label: t('Sample SpO2 {value}%', { value: current('spo2') }), tone: 'ai' } }),
    { id: 'bp', title: t('Blood pressure'), unit: 'mmHg', decimals: 0, values: [{ metric: 'bpSystolic', value: sys }, { metric: 'bpDiastolic', value: dia }],
      series: s.bp, names: [t('Systolic'), t('Diastolic')], minSpan: 20, status: bpStatus, statusText: t(STATUS_TEXT[bpStatus]), ticks: true, latestLabel: when, shortLabel: shortWhen },
    single('temperature', 'Body temperature', 1),
    single('glucose', 'Blood glucose', 30),
    single('respiratoryRate', 'Respiratory rate', 4),
    single('sleep', 'Sleep', 2, {
      latestLabel: range.value === 'daily' ? t('Last night (sample), by hour') : t('Latest sample night · {day}', { day: shortWhen }),
      shortLabel: range.value === 'daily' ? t('Last night') : shortWhen,
      ring: { value: sleepLatest / METRICS.sleep.goal!, label: t('Sample sleep {value} of {goal} hour goal', { value: sleepLatest, goal: METRICS.sleep.goal! }), tone: 'ai' },
    }),
    single('steps', 'Steps', 2000, {
      latestLabel: range.value === 'daily' ? t('Sample day so far, cumulative') : when,
      shortLabel: range.value === 'daily' ? t('Today so far') : shortWhen,
      ring: { value: stepsLatest / METRICS.steps.goal!, label: t('Sample steps {value} of {goal} goal', { value: stepsLatest.toLocaleString('en-US'), goal: METRICS.steps.goal!.toLocaleString('en-US') }), tone: 'ai' },
    }),
  ]
})

const statusClass = (s: SampleStatus) => (s === 'within' || s === 'meets-goal' ? 'hd-chip--ok' : s === 'outside' ? 'hd-chip--warn' : 'hd-chip--neutral')
</script>

<template>
  <div ref="root" class="hd-root" :class="{ 'hd-reduced': reduce }">

    <div class="hd-banner" role="note">
      <Info class="hd-banner-icon" :size="18" aria-hidden="true" />
      <p><strong>{{ $t('Sample data · simulated, not from a connected device or a real patient.') }}</strong> {{ $t('Nothing here is a measurement, assessment or diagnosis.') }}</p>
    </div>

    <div class="hd-toolbar">
      <div class="segmented hd-segmented" role="group" :aria-label="$t('Sample data range')">
        <button v-for="r in RANGES" :key="r.id" type="button" :class="{ chosen: range === r.id }" :aria-pressed="range === r.id" @click="range = r.id">{{ $t(r.label) }}</button>
      </div>
      <span class="hd-range-caption">{{ $t(rangeSpec.caption) }}</span>
      <button type="button" class="hd-live-toggle" :aria-pressed="liveActive" :disabled="reduce" @click="liveEnabled = !liveEnabled">
        <span class="hd-live-dot" :class="{ on: liveActive }" aria-hidden="true" />
        {{ reduce ? $t('Simulated live variation: off (reduced motion)') : liveActive ? $t('Simulated live variation: on') : $t('Simulated live variation: off') }}
      </button>
    </div>

    <div class="hd-grid">
      <article v-for="card in cards" :key="card.id" class="panel hd-card" :class="['hd-card--' + card.id, { 'hd-card--wide': WIDE.has(card.id) }]" :aria-labelledby="'hd-card-' + card.id">
        <header class="hd-card-head">
          <span class="hd-card-icon" aria-hidden="true"><component :is="CARD_ICONS[card.id]" :size="17" :stroke-width="2" /></span>
          <h2 :id="'hd-card-' + card.id">{{ card.title }}</h2>
          <span class="hd-card-when" :title="card.latestLabel">{{ card.shortLabel }}</span>
        </header>
        <div class="hd-card-main">
          <div class="hd-value">
            <span class="hd-value-number">
              <template v-for="(v, i) in card.values" :key="v.metric"><span v-if="i" class="hd-value-sep">/</span><CountUp :value="v.value" :decimals="card.decimals" :reduce="reduce" /></template>
              <span class="hd-value-unit">{{ card.unit }}</span>
            </span>
            <span class="hd-status" :class="statusClass(card.status)"><i class="hd-status-dot" aria-hidden="true" />{{ card.statusText }}<span class="hd-status-note" :title="card.ticks && liveActive ? $t('Simulated sample value that varies gently every few seconds') : $t('Simulated sample value')"> · {{ $t('sample') }}</span></span>
          </div>
          <ProgressRing v-if="card.ring" :value="card.ring.value" :label="card.ring.label" :tone="card.ring.tone" :reduce="reduce" />
        </div>
        <TrendChart :series="card.series" :names="card.names" :title="card.title" :unit="card.unit" :decimals="card.decimals" :range-label="$t(rangeSpec.caption)" :min-span="card.minSpan" :reduce="reduce" />
        <div v-if="card.names" class="hd-legend" aria-hidden="true">
          <span><i class="hd-key hd-key--0" />{{ $t('Systolic') }}</span><span><i class="hd-key hd-key--1" />{{ $t('Diastolic') }}</span>
        </div>
      </article>
    </div>

    <section class="panel hd-history" aria-labelledby="hd-history-title">
      <header class="hd-history-head"><h2 id="hd-history-title">{{ $t('Health history') }}</h2><span class="hd-badge hd-badge--sample">{{ $t('Sample') }}</span></header>
      <p class="hd-history-note">{{ $t('Weekly averages of the sample data above. Demonstration data, not your records.') }}</p>
      <div class="hd-history-scroll"><table class="hd-history-table">
        <thead><tr><th scope="col">{{ $t('Week') }}</th><th scope="col">{{ $t('Heart rate') }}</th><th scope="col">{{ $t('Blood pressure') }}</th><th scope="col">{{ $t('Glucose') }}</th><th scope="col">{{ $t('Temperature') }}</th></tr></thead>
        <tbody><tr v-for="row in history" :key="row.weeksAgo"><th scope="row">{{ historyLabel(row.weeksAgo) }}</th><td>{{ row.heartRate }} <span>bpm</span></td><td>{{ row.bp }} <span>mmHg</span></td><td>{{ row.glucose }} <span>mg/dL</span></td><td>{{ row.temperature }} <span>°C</span></td></tr></tbody>
      </table></div>
    </section>

    <p class="hd-footnote">{{ $t('Range chips describe the sample numbers only, using commonly cited adult reference ranges. They are illustrative, not a medical assessment. Talk to a clinician about your own health.') }}</p>

    <HealthScan :reduce="reduce" />
  </div>
</template>
