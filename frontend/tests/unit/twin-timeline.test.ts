import { describe, expect, it } from 'vitest'
import { appendObservation, newTwin, syntheticExample, type ObservationInput } from '../../src/twin/model'
import { bodyAt, painColour, paintMap, timelineMoments, withExamplePain } from '../../src/twin/timeline'
import twin from '../../src/i18n/locales/twin'

const NOW = '2026-11-20T12:00:00.000Z'
const at = (hours: number) => new Date(Date.parse(NOW) + hours * 3600000).toISOString()
const pain = (value: number, region: ObservationInput['region'], side: ObservationInput['side'], hours: number): ObservationInput =>
  ({ metric: 'pain', value, region, side, method: 'self-report', observed_at: at(hours), source: { kind: 'manual', label: 'Test' } })

function record(...inputs: ObservationInput[]) {
  return inputs.reduce((document, input) => appendObservation(document, input, NOW), newTwin('TIMELINE-1', at(-48)))
}

describe('twin body timeline', () => {
  it('colours each area with its latest pain score up to the chosen time', () => {
    const document = record(pain(2, 'chest', 'unspecified', -10), pain(6, 'chest', 'unspecified', -5), pain(4, 'legs', 'left', -3))
    expect(timelineMoments(document)).toEqual([at(-10), at(-5), at(-3)])
    const early = bodyAt(document, at(-10))
    expect(early.areas.map(area => [area.key, area.value])).toEqual([['chest', 2]])
    const late = bodyAt(document, at(-3))
    expect(late.areas.map(area => [area.key, area.value, area.hours_before])).toEqual([['chest', 6, 2], ['legs-left', 4, 0]])
    expect(paintMap(late)).toEqual({ chest: painColour(6), 'legs-left': painColour(4) })
  })

  it('forgets scores older than the 24-hour window and ignores readings from the future', () => {
    const document = record(pain(8, 'head', 'unspecified', -30), pain(3, 'abdomen', 'unspecified', -1))
    expect(bodyAt(document, at(-1)).areas.map(area => area.key)).toEqual(['abdomen'])
    expect(bodyAt(document, at(-30)).areas.map(area => area.key)).toEqual(['head'])
    expect(bodyAt(document, at(-29)).areas.map(area => area.key)).toEqual(['head'])
  })

  it('colours both sides when the side is both or not stated, and one side otherwise', () => {
    const document = record(pain(5, 'arms', 'both', -2), pain(1, 'eyes', 'unspecified', -2), pain(7, 'legs', 'right', -2))
    expect(Object.keys(paintMap(bodyAt(document, at(-2))))).toEqual(['arms-left', 'arms-right', 'eyes-left', 'eyes-right', 'legs-right'])
  })

  it('uses the corrected value, never the superseded one', () => {
    let document = record(pain(9, 'chest', 'unspecified', -4))
    document = appendObservation(document, { ...pain(3, 'chest', 'unspecified', -4), supersedes: document.observations[0]!.id }, NOW)
    expect(bodyAt(document, at(-4)).areas.map(area => area.value)).toEqual([3])
  })

  it('lists whole-body readings beside the body instead of colouring an area', () => {
    const document = syntheticExample(NOW)
    const moment = bodyAt(document, timelineMoments(document).at(-1)!)
    expect(moment.areas).toEqual([])
    expect(moment.systemic.map(item => [item.metric, item.value])).toEqual([['resting_heart_rate', 72]])
  })

  it('maps scores 0–10 to a pale-to-deep colour scale and clamps outside it', () => {
    expect(painColour(0)).toBe('#fde68a')
    expect(painColour(5)).toBe('#f58c32')
    expect(painColour(10)).toBe('#c81e2d')
    expect(painColour(-3)).toBe(painColour(0))
    expect(painColour(14)).toBe(painColour(10))
  })

  it('adds the example pain scores through the normal ledger, labelled synthetic', () => {
    const before = syntheticExample(NOW)
    const after = withExamplePain(before, NOW)
    const added = after.observations.slice(before.observations.length)
    expect(added).toHaveLength(6)
    expect(added.every(item => item.metric === 'pain' && item.source.label === 'Explicit synthetic research example' && item.recorded_at === NOW)).toBe(true)
    expect(before.observations).toHaveLength(7)
    expect(bodyAt(after, timelineMoments(after).at(-1)!).areas.length).toBeGreaterThan(0)
  })

  it('has Sorani and Arabic text for every timeline sentence', () => {
    const source = ['BODY TIMELINE', 'Reported pain on the body over time', 'Play the timeline', 'Pause the timeline', 'Time on the body timeline', 'Moment {n} of {total}',
      'reported at this time', 'reported {count} min earlier', 'reported {count} h earlier', 'Whole-body readings:', 'Add example pain scores']
    for (const key of source) {
      const entry = (twin as Record<string, { ckb: string; ar: string }>)[key]
      expect(entry, key).toBeDefined()
      expect(entry!.ckb.trim() && entry!.ar.trim()).toBeTruthy()
    }
  })
})
