/**
 * DEMONSTRATION measurements shown in the organ information panel.
 * Everything here is simulated sample data (deterministic, from the dashboard generator). It is not from a
 * device, a lab or the user, and the typical ranges are general adult references for illustration only.
 */
import { generateSeries, hashSeed, mulberry32, type MetricId } from '../dashboard/sampleData'
import type { OrganId } from '../three/anatomyOrgans'

export interface OrganMetric {
  label: string
  unit: string
  decimals: number
  values: number[]
  /** e.g. "7-day sample trend". */
  period: string
  /** Plain-language typical range for adults, illustrative only. */
  typical: string
}

const weekly = (metric: MetricId) => generateSeries(metric, 'weekly').map(p => p.value)

/** Six deterministic sample "check-ups" for lab-style values (not tracked daily at home). */
function checks(name: string, lo: number, hi: number, decimals = 0) {
  const rand = mulberry32(hashSeed(`organ-check:${name}`))
  const f = 10 ** decimals
  return Array.from({ length: 6 }, () => Math.round((lo + rand() * (hi - lo)) * f) / f)
}

const WEEK = '7-day sample trend', CHECKS = 'Last 6 sample check-ups'

export const organMetrics: Record<OrganId, OrganMetric[]> = {
  brain: [
    { label: 'Sleep', unit: 'h', decimals: 1, values: weekly('sleep'), period: WEEK, typical: 'Adults: about 7–9 hours' },
  ],
  heart: [
    { label: 'Resting heart rate', unit: 'bpm', decimals: 0, values: weekly('heartRate'), period: WEEK, typical: 'Adults: about 60–100 bpm' },
    { label: 'Blood pressure (upper)', unit: 'mmHg', decimals: 0, values: weekly('bpSystolic'), period: WEEK, typical: 'Healthy: below 120–130 mmHg' },
  ],
  lungs: [
    { label: 'Oxygen saturation', unit: '%', decimals: 0, values: weekly('spo2'), period: WEEK, typical: 'Usually 95–100%' },
    { label: 'Breathing rate', unit: '/min', decimals: 0, values: weekly('respiratoryRate'), period: WEEK, typical: 'Adults at rest: 12–20' },
  ],
  liver: [
    { label: 'ALT (liver enzyme)', unit: 'U/L', decimals: 0, values: checks('alt', 16, 32), period: CHECKS, typical: 'Often below about 40 U/L' },
  ],
  stomach: [
    { label: 'Blood glucose', unit: 'mg/dL', decimals: 0, values: weekly('glucose'), period: WEEK, typical: 'Fasting: about 70–100 mg/dL' },
  ],
  intestines: [],
  pancreas: [
    { label: 'Blood glucose', unit: 'mg/dL', decimals: 0, values: weekly('glucose'), period: WEEK, typical: 'Fasting: about 70–100 mg/dL' },
  ],
  spleen: [],
  bladder: [],
  thyroid: [],
  eyes: [],
  jaw: [],
  spine: [],
  kidneys: [
    { label: 'Kidney function (eGFR)', unit: 'mL/min', decimals: 0, values: checks('egfr', 92, 108), period: CHECKS, typical: 'Usually 90 or higher' },
    { label: 'Blood pressure (upper)', unit: 'mmHg', decimals: 0, values: weekly('bpSystolic'), period: WEEK, typical: 'Healthy: below 120–130 mmHg' },
  ],
}

/** SVG path for a small sparkline in a width×height box. */
export function sparkPath(values: number[], width = 120, height = 34, pad = 3) {
  if (values.length < 2) return ''
  const lo = Math.min(...values), hi = Math.max(...values), span = hi - lo || 1
  return values.map((v, i) => {
    const x = pad + (i / (values.length - 1)) * (width - pad * 2)
    const y = height - pad - ((v - lo) / span) * (height - pad * 2)
    return `${i ? 'L' : 'M'}${x.toFixed(1)} ${y.toFixed(1)}`
  }).join(' ')
}
