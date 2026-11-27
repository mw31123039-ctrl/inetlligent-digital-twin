/**
 * Render-time translation of the dashboard's sample axis and tooltip labels.
 * sampleData.ts keeps its English labels as stable data (tests rely on them); these helpers translate
 * them for display only, so they react to language changes when called inside computed values or templates.
 */
import { t } from '../i18n'

const WEEKDAY = /^(Mon|Tue|Wed|Thu|Fri|Sat|Sun)$/

/** Short axis label: "08:00" stays, "Mon" and "D12" are translated. */
export function pointLabel(label: string): string {
  if (WEEKDAY.test(label)) return t(label)
  const day = label.match(/^D(\d+)$/)
  if (day) return t('D{n}', { n: day[1]! })
  return label
}

/** Tooltip description, e.g. "08:00 · sample hour", "Mon · sample day 1 of 7", "Day 3 of 30 · sample". */
export function pointDetail(detail: string): string {
  let match = detail.match(/^(\d{2}:\d{2}) · sample hour$/)
  if (match) return t('{time} · sample hour', { time: match[1]! })
  match = detail.match(/^(\w{3}) · sample day (\d+) of 7$/)
  if (match) return t('{day} · sample day {n} of 7', { day: t(match[1]!), n: match[2]! })
  match = detail.match(/^Day (\d+) of 30 · sample$/)
  if (match) return t('Day {n} of 30 · sample', { n: match[1]! })
  return t(detail)
}

/** Units that are words are translated; standard symbols (bpm, mmHg, mg/dL, °C, %) are kept. */
export function unitLabel(unit: string): string {
  return unit === 'breaths/min' || unit === 'steps' || unit === 'h' ? t(unit) : unit
}
