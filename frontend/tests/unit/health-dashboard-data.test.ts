import { describe, expect, it } from 'vitest'
import { METRICS, RANGES, TICKABLE, generateDashboard, generateSeries, mulberry32, resample, sampleStatus, tickValue } from '../../src/dashboard/sampleData'
import type { MetricId } from '../../src/dashboard/sampleData'

const ids = Object.keys(METRICS) as MetricId[]

describe('health dashboard sample data', () => {
  it('is deterministic for the same metric, range and seed', () => {
    expect(generateDashboard('weekly')).toEqual(generateDashboard('weekly'))
    expect(generateSeries('heartRate', 'daily', 7)).toEqual(generateSeries('heartRate', 'daily', 7))
    expect(generateSeries('heartRate', 'daily', 7)).not.toEqual(generateSeries('heartRate', 'daily', 8))
  })

  it('produces the expected number of labelled points per range', () => {
    for (const range of RANGES) {
      const data = generateDashboard(range.id)
      for (const id of ids) {
        expect(data[id]).toHaveLength(range.count)
        for (const p of data[id]) { expect(p.label).toBeTruthy(); expect(p.detail).toContain('sample') }
      }
    }
  })

  it('keeps values physiologically plausible and within sample bounds', () => {
    for (const range of RANGES) {
      const d = generateDashboard(range.id)
      for (const id of ids) for (const p of d[id]) {
        expect(p.value).toBeGreaterThanOrEqual(METRICS[id].min)
        expect(p.value).toBeLessThanOrEqual(METRICS[id].max)
      }
      for (const p of d.heartRate) expect(p.value).toBeGreaterThanOrEqual(58)
      d.bpSystolic.forEach((p, i) => expect(p.value).toBeGreaterThan(d.bpDiastolic[i].value + 20))
    }
  })

  it('makes daily sleep and steps cumulative', () => {
    for (const id of ['sleep', 'steps'] as const) {
      const s = generateSeries(id, 'daily').map(p => p.value)
      s.slice(1).forEach((v, i) => expect(v).toBeGreaterThanOrEqual(s[i]))
    }
  })

  it('ticks gently and stays in range', () => {
    const rand = mulberry32(1)
    for (const id of TICKABLE) {
      let v = METRICS[id].max
      for (let i = 0; i < 200; i++) {
        const next = tickValue(id, v, rand)
        expect(Math.abs(next - v)).toBeLessThanOrEqual(2)
        expect(next).toBeGreaterThanOrEqual(METRICS[id].min)
        expect(next).toBeLessThanOrEqual(METRICS[id].max)
        v = next
      }
    }
  })

  it('labels sample values against reference bands and goals', () => {
    expect(sampleStatus('heartRate', 70)).toBe('within')
    expect(sampleStatus('spo2', 93)).toBe('outside')
    expect(sampleStatus('steps', 9000)).toBe('meets-goal')
    expect(sampleStatus('sleep', 6)).toBe('below-goal')
  })

  it('resamples series for range transitions', () => {
    expect(resample([0, 10], 3)).toEqual([0, 5, 10])
    expect(resample([1, 2, 3], 1)).toEqual([3])
    expect(resample([], 2)).toEqual([0, 0])
  })
})
