/**
 * Deterministic SAMPLE data for the HumanTwin health dashboard.
 *
 * Everything here is simulated. It does not come from a connected device or a
 * real patient, and the "typical range" helpers only describe the sample
 * numbers for illustration; they are not a clinical assessment.
 */

export type RangeId = 'daily' | 'weekly' | 'monthly'
export type MetricId = 'heartRate' | 'spo2' | 'bpSystolic' | 'bpDiastolic' | 'respiratoryRate' | 'sleep' | 'steps' | 'temperature' | 'glucose'

export interface SamplePoint {
  /** Short axis label, e.g. "08:00", "Mon", "D12". */
  label: string
  /** Longer description used in tooltips, e.g. "08:00 · sample hour". */
  detail: string
  value: number
}

export type SampleDashboard = Record<MetricId, SamplePoint[]>

export interface RangeSpec { id: RangeId; label: string; count: number; caption: string }

export const RANGES: readonly RangeSpec[] = [
  { id: 'daily', label: 'Daily', count: 24, caption: 'Sample day, hourly' },
  { id: 'weekly', label: 'Weekly', count: 7, caption: 'Sample week, daily values' },
  { id: 'monthly', label: 'Monthly', count: 30, caption: 'Sample month, daily values' },
]

export interface MetricSpec {
  /** Hard bounds every generated or ticked sample value stays within. */
  min: number
  max: number
  decimals: number
  unit: string
  /** Commonly cited adult reference band, used only to label sample values. */
  typical?: readonly [number, number]
  /** Sample goal for goal-type metrics (sleep, steps). */
  goal?: number
}

export const METRICS: Record<MetricId, MetricSpec> = {
  heartRate: { min: 58, max: 78, decimals: 0, unit: 'bpm', typical: [50, 100] },
  spo2: { min: 95, max: 99, decimals: 0, unit: '%', typical: [95, 100] },
  bpSystolic: { min: 110, max: 128, decimals: 0, unit: 'mmHg', typical: [90, 129] },
  bpDiastolic: { min: 70, max: 84, decimals: 0, unit: 'mmHg', typical: [60, 84] },
  respiratoryRate: { min: 12, max: 18, decimals: 0, unit: 'breaths/min', typical: [12, 20] },
  sleep: { min: 0, max: 9, decimals: 1, unit: 'h', goal: 8 },
  steps: { min: 0, max: 13000, decimals: 0, unit: 'steps', goal: 8000 },
  temperature: { min: 36.2, max: 37.2, decimals: 1, unit: '°C', typical: [36.1, 37.2] },
  glucose: { min: 78, max: 138, decimals: 0, unit: 'mg/dL', typical: [70, 140] },
}

export const DEFAULT_SEED = 0x48545749 // "HTWI"

/** Small, fast, deterministic PRNG (mulberry32). Returns floats in [0, 1). */
export function mulberry32(seed: number): () => number {
  let a = seed >>> 0
  return () => {
    a = (a + 0x6d2b79f5) >>> 0
    let t = a
    t = Math.imul(t ^ (t >>> 15), t | 1)
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61)
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}

/** FNV-1a string hash, used to derive a stable seed per metric and range. */
export function hashSeed(text: string): number {
  let h = 0x811c9dc5
  for (let i = 0; i < text.length; i++) {
    h ^= text.charCodeAt(i)
    h = Math.imul(h, 0x01000193)
  }
  return h >>> 0
}

export const clamp = (v: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, v))
const round = (v: number, decimals: number) => { const f = 10 ** decimals; return Math.round(v * f) / f }

const WEEKDAYS = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun']

export function rangeLabels(range: RangeId): { label: string; detail: string }[] {
  if (range === 'daily') {
    return Array.from({ length: 24 }, (_, h) => {
      const label = `${String(h).padStart(2, '0')}:00`
      return { label, detail: `${label} · sample hour` }
    })
  }
  if (range === 'weekly') return WEEKDAYS.map((d, i) => ({ label: d, detail: `${d} · sample day ${i + 1} of 7` }))
  return Array.from({ length: 30 }, (_, i) => ({ label: `D${i + 1}`, detail: `Day ${i + 1} of 30 · sample` }))
}

/** Is a sample hour "night" (asleep) in the simulated day? */
const isNight = (h: number) => h < 6 || h >= 23

/** Raw (unrounded) value generator for one point. `noise` is centred on 0 in [-1, 1). */
function rawValue(metric: MetricId, range: RangeId, i: number, noise: number, ctx: { sleepTotal: number; stepsSoFar: number }): number {
  const daily = range === 'daily'
  const wave = daily ? Math.sin(((i - 9) / 24) * Math.PI * 2) : Math.sin((i / (range === 'weekly' ? 7 : 10)) * Math.PI * 2)
  switch (metric) {
    case 'heartRate':
      return daily ? (isNight(i) ? 60 : 68) + wave * 5 + noise * 3 : 65 + wave * 2.5 + noise * 3.5
    case 'spo2':
      return daily ? (isNight(i) ? 96.4 : 97.6) + noise * 1.1 : 97.2 + wave * 0.5 + noise * 1.2
    case 'bpSystolic':
      return daily ? (isNight(i) ? 113 : 120) + wave * 4 + noise * 3 : 119 + wave * 3 + noise * 4
    case 'bpDiastolic':
      return daily ? (isNight(i) ? 73 : 78) + wave * 2.5 + noise * 2 : 77 + wave * 2 + noise * 3
    case 'respiratoryRate':
      return daily ? (isNight(i) ? 13.4 : 15.2) + noise * 1.3 : 14.8 + wave * 0.6 + noise * 1.5
    case 'sleep':
      // Daily: cumulative hours asleep through the sample day (asleep from 23:00 the evening before).
      if (daily) return i <= 6 ? Math.min(ctx.sleepTotal, i + 1) : ctx.sleepTotal
      return 7.2 + wave * 0.4 + noise * 0.9
    case 'steps': {
      if (daily) {
        const hourly = isNight(i) ? 0 : 380 + (wave + 1) * 180 + noise * 160
        ctx.stepsSoFar += Math.max(0, hourly)
        return ctx.stepsSoFar
      }
      return 8000 + wave * 1200 + noise * 2300
    }
    case 'temperature':
      // Body temperature is a little lower in the early morning and higher in the late afternoon.
      return daily ? 36.7 + Math.sin(((i - 10) / 24) * Math.PI * 2) * 0.3 + noise * 0.1 : 36.7 + wave * 0.1 + noise * 0.15
    case 'glucose': {
      // Sample glucose rises for about two hours after meals at 08:00, 13:00 and 19:00.
      if (!daily) return 96 + wave * 4 + noise * 6
      const meal = [8, 13, 19].map(m => i - m).filter(d => d >= 0 && d <= 2)
      const rise = meal.length ? [26, 18, 6][meal[0]] : 0
      return (isNight(i) ? 88 : 94) + rise + noise * 4
    }
  }
}

/** Generate a deterministic sample series for one metric and range. */
export function generateSeries(metric: MetricId, range: RangeId, seed = DEFAULT_SEED): SamplePoint[] {
  const spec = METRICS[metric]
  const rand = mulberry32(hashSeed(`${metric}:${range}`) ^ seed)
  const ctx = { sleepTotal: round(6.6 + rand() * 1.4, 1), stepsSoFar: 0 }
  return rangeLabels(range).map(({ label, detail }, i) => {
    const raw = rawValue(metric, range, i, rand() * 2 - 1, ctx)
    let value = round(clamp(raw, spec.min, spec.max), spec.decimals)
    if (metric === 'steps') value = Math.round(value / 10) * 10
    return { label, detail, value }
  })
}

export function generateDashboard(range: RangeId, seed = DEFAULT_SEED): SampleDashboard {
  const ids = Object.keys(METRICS) as MetricId[]
  return Object.fromEntries(ids.map(id => [id, generateSeries(id, range, seed)])) as SampleDashboard
}

export const TICKABLE: readonly MetricId[] = ['heartRate', 'spo2', 'bpSystolic', 'bpDiastolic', 'respiratoryRate']

/**
 * A gentle simulated "tick": nudges a sample value by at most one or two units,
 * always staying within the metric's sample bounds.
 */
export function tickValue(metric: MetricId, base: number, rand: () => number): number {
  const spec = METRICS[metric]
  const step = metric === 'bpSystolic' ? 2 : 1
  const delta = Math.round((rand() * 2 - 1) * step)
  return round(clamp(base + delta, spec.min, spec.max), spec.decimals)
}

export type SampleStatus = 'within' | 'outside' | 'meets-goal' | 'below-goal'

/** Describes a SAMPLE value against a reference band or goal. Illustrative only. */
export function sampleStatus(metric: MetricId, value: number): SampleStatus {
  const spec = METRICS[metric]
  if (spec.goal !== undefined) return value >= spec.goal * (metric === 'sleep' ? 7 / 8 : 1) ? 'meets-goal' : 'below-goal'
  const [lo, hi] = spec.typical!
  return value >= lo && value <= hi ? 'within' : 'outside'
}

export const average = (points: SamplePoint[]) => points.reduce((s, p) => s + p.value, 0) / Math.max(1, points.length)

/** Linearly resample a series of numbers to `length` points (used to tween between ranges). */
export function resample(values: number[], length: number): number[] {
  if (length <= 0) return []
  if (values.length === 0) return Array(length).fill(0)
  if (values.length === 1 || length === 1) return Array(length).fill(values[values.length - 1])
  return Array.from({ length }, (_, i) => {
    const pos = (i / (length - 1)) * (values.length - 1)
    const lo = Math.floor(pos)
    const hi = Math.min(values.length - 1, lo + 1)
    return values[lo] + (values[hi] - values[lo]) * (pos - lo)
  })
}
