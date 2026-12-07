import type { RegionId } from '../types'
import { activeObservations, appendObservation, type Observation, type TwinDocument } from './model'

/** How far back a pain score still colours the body at the chosen moment. */
export const TIMELINE_WINDOW_HOURS = 24
const HOUR = 3600000
const SIDED: readonly RegionId[] = ['eyes', 'arms', 'legs']

export interface PaintedArea {
  /** `region` for the whole area, or `region-left` / `region-right` for one side of a paired area. */
  key: string
  region: RegionId
  side: 'left' | 'right' | null
  value: number
  colour: string
  observation: Observation
  hours_before: number
}
export interface BodyMoment {
  at: string
  areas: PaintedArea[]
  /** Whole-body readings (heart rate, temperature) most recently observed within the window. */
  systemic: Observation[]
}

/** Every distinct time with an active observation, oldest first. */
export function timelineMoments(document: TwinDocument): string[] {
  return [...new Set(activeObservations(document).map(item => item.observed_at))].sort((a, b) => Date.parse(a) - Date.parse(b))
}

/**
 * Self-reported pain score 0–10 as a colour, from pale yellow to deep red. It describes the number the
 * subject gave; it is not a clinical grade and has no "normal" band.
 */
export function painColour(value: number) {
  const stops: [number, [number, number, number]][] = [[0, [253, 230, 138]], [5, [245, 140, 50]], [10, [200, 30, 45]]]
  const score = Math.min(10, Math.max(0, value))
  const upper = stops.findIndex(([at]) => score <= at)
  const [fromAt, from] = stops[Math.max(0, upper - 1)]!, [toAt, to] = stops[Math.max(0, upper)]!
  const mix = toAt === fromAt ? 0 : (score - fromAt) / (toAt - fromAt)
  return '#' + from.map((channel, index) => Math.round(channel + (to[index]! - channel) * mix).toString(16).padStart(2, '0')).join('')
}

function areaKeys(item: Observation): { key: string; side: 'left' | 'right' | null }[] {
  const region = item.region as RegionId
  if (!SIDED.includes(region)) return [{ key: region, side: null }]
  if (item.side === 'left' || item.side === 'right') return [{ key: `${region}-${item.side}`, side: item.side }]
  // "Both" or an unstated side colours both sides of the pair.
  return [{ key: `${region}-left`, side: 'left' }, { key: `${region}-right`, side: 'right' }]
}

/** What the body looked like at one moment: the latest active pain score per area within the window. */
export function bodyAt(document: TwinDocument, at: string, windowHours = TIMELINE_WINDOW_HOURS): BodyMoment {
  const moment = Date.parse(at), start = moment - windowHours * HOUR
  const inWindow = activeObservations(document).filter(item => { const time = Date.parse(item.observed_at); return time <= moment && time >= start })
  const latest = new Map<string, { item: Observation; side: 'left' | 'right' | null }>(), systemic = new Map<string, Observation>()
  // activeObservations is ordered oldest first, so later readings replace earlier ones.
  for (const item of inWindow) {
    if (item.metric === 'pain') for (const area of areaKeys(item)) latest.set(area.key, { item, side: area.side })
    else systemic.set(item.metric, item)
  }
  const areas = [...latest.entries()].map(([key, { item, side }]) => ({ key, region: item.region as RegionId, side, value: item.value,
    colour: painColour(item.value), observation: item, hours_before: (moment - Date.parse(item.observed_at)) / HOUR }))
  return { at, areas: areas.sort((a, b) => a.key.localeCompare(b.key)), systemic: [...systemic.values()].sort((a, b) => a.metric.localeCompare(b.metric)) }
}

/** The colours handed to the 3D body: area key → colour. */
export function paintMap(moment: BodyMoment | null): Record<string, string> {
  return Object.fromEntries((moment?.areas ?? []).map(area => [area.key, area.colour]))
}

/**
 * Explicitly synthetic pain scores over the last day, so the body timeline can be tried with the example twin.
 * They go through the normal ledger (appendObservation), labelled as synthetic, and can be corrected like any reading.
 */
export function withExamplePain(document: TwinDocument, now = new Date().toISOString()): TwinDocument {
  const current = Date.parse(now)
  const readings: [number, RegionId, Observation['side'], number][] = [[-20, 'chest', 'unspecified', 2], [-16, 'abdomen', 'unspecified', 5], [-12, 'chest', 'unspecified', 4], [-8, 'legs', 'left', 7], [-4, 'abdomen', 'unspecified', 3], [-1, 'legs', 'left', 4]]
  return readings.reduce((record, [hours, region, side, value]) => appendObservation(record, { metric: 'pain', value, region, side, method: 'self-report',
    observed_at: new Date(Math.floor((current + hours * HOUR) / 60000) * 60000).toISOString(), source: { kind: 'manual', label: 'Explicit synthetic research example' } }, now), document)
}
