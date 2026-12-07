import { describe, expect, it } from 'vitest'
import { recogniseSymptoms } from '../../src/game/recognise'
import { checkPhrase, clearGaps, dangerousMiss, game, gapsExport, judge, loadGaps, pickRounds, points, saveGap, summarise, type GameCase } from '../../src/game/triage'

const key = (f: { id: string; status: string; temporal: string; start: number; end: number }) => `${f.id}|${f.status}|${f.temporal}|${f.start}|${f.end}`

function seeded(seed: number) {
  return () => { seed = (seed * 1664525 + 1013904223) % 4294967296; return seed / 4294967296 }
}

class MemoryStorage {
  data = new Map<string, string>()
  getItem(k: string) { return this.data.get(k) ?? null }
  setItem(k: string, v: string) { this.data.set(k, v) }
  removeItem(k: string) { this.data.delete(k) }
}

describe('browser symptom recognition matches the Python engine', () => {
  const stories = game.cases.flatMap(item => Object.entries(item.stories).map(([lang, story]) => ({ id: `${item.id}:${lang}`, story: story! })))
  it('covers every story in the game', () => expect(stories.length).toBeGreaterThan(60))
  it.each(stories)('$id', ({ story }) => {
    expect(recogniseSymptoms(story.text).map(key)).toEqual(story.found.map(key))
  })
  it('keeps negation and past tense', () => {
    expect(recogniseSymptoms('I have no headache').map(f => `${f.id}:${f.status}`)).toContain('headache:absent')
    expect(recogniseSymptoms('Years ago I had a cough').every(f => f.temporal === 'past')).toBe(true)
  })
})

describe('triage scoring', () => {
  const answer: GameCase['answer'] = { best: 'same_day', min: 'same_day', max: 'emergency', basis: 'red_flag', rule_ids: [], explanation: null, pathway: null }
  it('judges against the answer range', () => {
    expect(judge(answer, 'same_day')).toBe('perfect')
    expect(judge(answer, 'emergency')).toBe('safe')
    expect(judge(answer, 'soon')).toBe('missed')
    expect(judge({ ...answer, best: 'routine', min: 'routine', max: 'soon' }, 'emergency')).toBe('over')
  })
  it('flags dangerous misses only for urgent stories', () => {
    expect(dangerousMiss(answer, 'routine')).toBe(true)
    expect(dangerousMiss({ ...answer, best: 'soon', min: 'soon', max: 'soon' }, 'routine')).toBe(false)
  })
  it('rewards speed and streaks only for perfect answers', () => {
    expect(points('perfect', 2)).toBe(150)
    expect(points('perfect', 30)).toBe(100)
    expect(points('perfect', 30, 4)).toBe(130)
    expect(points('safe', 1, 9)).toBe(60)
    expect(points('missed', 1)).toBe(0)
    expect(summarise([{ verdict: 'perfect', points: 100, dangerous: false }, { verdict: 'missed', points: 0, dangerous: true }])).toMatchObject({ points: 100, correct: 1, dangerous: 1 })
  })
  it('picks distinct cases with a mix of levels, in the player language first', () => {
    const rounds = pickRounds('ar', 10, seeded(7))
    expect(rounds).toHaveLength(10)
    expect(new Set(rounds.map(r => r.item.id)).size).toBe(10)
    expect(new Set(rounds.map(r => r.item.answer.best)).size).toBe(4)
    expect(rounds.filter(r => r.lang === 'ar').length).toBeGreaterThanOrEqual(8)
  })
  it('records the engine answer inside every answer range', () => {
    for (const item of game.cases) for (const story of Object.values(item.stories)) expect(judge(item.answer, story!.ai.level)).not.toBe('missed')
  })
})

describe('stump the AI', () => {
  it('recognises, negates and finds gaps', () => {
    expect(checkPhrase('I get a burning feeling in my chest after meals', 'heartburn').kind).toBe('understood')
    expect(checkPhrase('I do not have heartburn at all', 'heartburn').kind).toBe('negated')
    expect(checkPhrase('there is a volcano behind my ribs', 'heartburn').kind).toBe('gap')
    expect(checkPhrase('hi', 'heartburn').kind).toBe('too-short')
  })
  it('stores gaps locally without duplicates and exports them as unreviewed', () => {
    const storage = new MemoryStorage() as unknown as Storage
    let gaps = saveGap(storage, [], ' volcano behind my ribs ', 'heartburn', new Date('2026-12-07T00:00:00Z'))
    gaps = saveGap(storage, gaps, 'volcano behind my ribs', 'heartburn')
    expect(gaps).toHaveLength(1)
    expect(loadGaps(storage)).toEqual(gaps)
    expect(gapsExport(gaps).review_status).toMatch(/unreviewed/)
    clearGaps(storage)
    expect(loadGaps(storage)).toEqual([])
  })
})
