import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import { reactive } from 'vue'
import { act, debrief, grade, isClosed, nextStep, POINTS, score, start, vitals, visibleZones, type GameState, type Mode } from '../../src/surgery/engine'
import { COMPLICATIONS, PROCEDURES, SOURCES, TOOLS, procedureById, type Procedure, type Step } from '../../src/surgery/procedures'
import surgeryLocale from '../../src/i18n/locales/surgery'

const allLocales: Record<string, { ar: string; ckb: string }> = Object.assign({}, ...Object.values(import.meta.glob<{ default: Record<string, { ar: string; ckb: string }> }>('../../src/i18n/locales/*.ts', { eager: true })).map(module => module.default))

let clock = 0
const tick = () => (clock += 1000)

/** Perform a step the way a player would: tick it, answer it correctly, or pick the right tool and click its zone. */
function doStep(state: GameState, step: Step, choiceId?: string): GameState {
  if (step.action.type === 'check') return act(state, { type: 'check', stepId: step.id, now: tick() })
  if (step.action.type === 'choice') {
    const opened = act(state, { type: 'open', stepId: step.id, now: tick() })
    return act(opened, { type: 'choose', stepId: step.id, choiceId: choiceId ?? step.action.choices.find(choice => choice.correct)!.id, now: tick() })
  }
  const holding = act(state, { type: 'tool', tool: step.action.tool, now: tick() })
  return act(holding, { type: 'use', zone: step.action.zone, now: tick() })
}
const step = (proc: Procedure, id: string) => proc.steps.find(item => item.id === id)!
function run(proc: Procedure, mode: Mode, ids: string[]) {
  clock = 0
  let state = start(proc.id, mode, 0)
  for (const id of ids) state = doStep(state, step(proc, id))
  return state
}
const until = (proc: Procedure, id: string) => proc.steps.slice(0, proc.steps.findIndex(item => item.id === id)).map(item => item.id)
const without = (ids: string[], ...drop: string[]) => ids.filter(id => !drop.includes(id))

describe('procedure data', () => {
  it.each(PROCEDURES)('$id is consistent', proc => {
    const ids = proc.steps.map(item => item.id)
    expect(new Set(ids).size).toBe(ids.length)
    for (const item of proc.steps) {
      expect(proc.phases.some(phase => phase.id === item.phase)).toBe(true)
      for (const need of item.after ?? []) expect(ids.indexOf(need), `${item.id} needs ${need}`).toBeGreaterThanOrEqual(0)
      for (const need of item.after ?? []) expect(ids.indexOf(need), `${item.id} must come after ${need}`).toBeLessThan(ids.indexOf(item.id))
      for (const risk of item.risks ?? []) expect(item.after, `${item.id}: a risk must also be a prerequisite so guided mode blocks it`).toContain(risk.missing)
      if (item.action.type === 'tool') {
        expect(TOOLS.some(tool => tool.id === (item.action as { tool: string }).tool)).toBe(true)
        expect(proc.zones.some(zone => zone.id === (item.action as { zone: string }).zone)).toBe(true)
      }
      if (item.action.type === 'choice') expect(item.action.choices.filter(choice => choice.correct)).toHaveLength(1)
      expect(SOURCES[item.source]).toBeTruthy()
    }
    for (const zone of proc.zones) if (zone.parent) expect(proc.zones.some(other => other.id === zone.parent)).toBe(true)
  })
  it('lists every complication used', () => {
    for (const proc of PROCEDURES) for (const item of proc.steps) {
      for (const risk of item.risks ?? []) expect(COMPLICATIONS[risk.complication]).toBeTruthy()
      if (item.action.type === 'choice') for (const choice of item.action.choices) if (choice.complication) expect(COMPLICATIONS[choice.complication]).toBeTruthy()
    }
  })
})

describe('a perfect operation', () => {
  it.each(PROCEDURES)('$id in guided mode follows the assistant to a clean finish', proc => {
    clock = 0
    let state = start(proc.id, 'guided', 0)
    for (let guard = 0; guard < 80 && state.finishedAt === null; guard++) {
      const next = nextStep(proc, state)!
      if (next.action.type === 'tool') expect(visibleZones(proc, state).map(zone => zone.id), next.id).toContain(next.action.zone)
      state = doStep(state, next)
    }
    expect(state.finishedAt).not.toBeNull()
    expect(proc.steps.every(item => state.outcomes[item.id] === 'done')).toBe(true)
    expect(state.events.filter(event => event.points < 0)).toEqual([])
    expect(score(state)).toBe(POINTS.start + POINTS.timeBonus)
    expect(grade(proc, state)).toBe('A')
    expect(state.messages.some(message => message.tone === 'stop' || message.tone === 'alarm')).toBe(false)
  })
})

describe('state handling', () => {
  it('accepts a Vue reactive state and leaves the input unchanged', () => {
    const proc = procedureById('laceration')
    const input = reactive(start(proc.id, 'guided', 0)) as GameState
    const next = act(input, { type: 'check', stepId: 'l-identity', now: 1 })
    expect(next.outcomes['l-identity']).toBe('done')
    expect(input.outcomes['l-identity']).toBeUndefined()
  })
})

describe('the assistant stops unsafe steps in guided mode', () => {
  const proc = procedureById('appendix')
  it('blocks the first cut until the Time Out is complete, and charges once', () => {
    const ids = without(until(proc, 'a-incision'), 'a-antibiotic')
    let state = run(proc, 'guided', ids)
    state = doStep(state, step(proc, 'a-incision'))
    expect(isClosed(state, 'a-incision')).toBe(false)
    const last = state.messages.at(-1)!
    expect(last.tone).toBe('stop')
    expect(last.stepId).toBe('a-antibiotic')
    const charged = score(state)
    state = act(state, { type: 'use', zone: 'rlq', now: tick() })
    expect(score(state)).toBe(charged)
    expect(state.events.filter(event => event.kind === 'stopped')).toHaveLength(1)
  })
  it('warns when the scalpel is picked up too early, before any penalty', () => {
    let state = run(proc, 'guided', ['a-identity'])
    state = act(state, { type: 'tool', tool: 'scalpel', now: tick() })
    expect(state.messages.at(-1)!.tone).toBe('hint')
    expect(state.events).toEqual([])
  })
  it('stops a mark on the wrong side', () => {
    let state = run(proc, 'guided', ['a-identity'])
    state = act(state, { type: 'tool', tool: 'marker', now: tick() })
    state = act(state, { type: 'use', zone: 'llq', now: tick() })
    expect(isClosed(state, 'a-mark')).toBe(false)
    expect(state.events.at(-1)).toMatchObject({ kind: 'wrong_site', points: -POINTS.wrongSiteGuided })
    state = act(state, { type: 'use', zone: 'rlq', now: tick() })
    expect(state.outcomes['a-mark']).toBe('done')
  })
  it('lets the player retry a wrong answer', () => {
    let state = run(proc, 'guided', until(proc, 'a-antibiotic'))
    state = doStep(state, step(proc, 'a-antibiotic'), 'penicillin')
    expect(isClosed(state, 'a-antibiotic')).toBe(false)
    expect(state.complications).toEqual([])
    expect(state.pendingChoice).toBe('a-antibiotic')
    state = act(state, { type: 'choose', stepId: 'a-antibiotic', choiceId: 'safe', now: tick() })
    expect(state.outcomes['a-antibiotic']).toBe('done')
  })
  it('reminds about an earlier phase that was skipped', () => {
    const lac = procedureById('laceration')
    const state = run(lac, 'guided', ['l-identity', 'l-allergy', 'l-hands', 'l-assess'])
    expect(state.messages.some(message => message.tone === 'hint' && message.stepId === 'l-tetanus')).toBe(true)
  })
  it('will not finish while steps remain', () => {
    let state = run(proc, 'guided', ['a-identity'])
    state = act(state, { type: 'finish', now: tick() })
    expect(state.finishedAt).toBeNull()
    expect(state.messages.at(-1)!.tone).toBe('warn')
  })
})

describe('exam mode lets mistakes happen and shows the consequences', () => {
  const proc = procedureById('appendix')
  it('cutting before tying the vessels causes bleeding, and suction controls it', () => {
    let state = run(proc, 'exam', until(proc, 'a-vessels'))
    expect(vitals(proc, state)!.alarm).toBe(false)
    state = doStep(state, step(proc, 'a-base'))
    state = doStep(state, step(proc, 'a-remove'))
    expect(state.outcomes['a-vessels']).toBe('missed')
    expect(state.complications.map(item => item.id)).toEqual(['bleeding'])
    expect(vitals(proc, state)).toMatchObject({ alarm: true })
    state = doStep(state, step(proc, 'a-haemostasis'))
    expect(vitals(proc, state)!.alarm).toBe(false)
    expect(grade(proc, state)).not.toBe('A')
  })
  it('closing without a count leaves a swab inside', () => {
    let state = run(proc, 'exam', without(until(proc, 'a-close'), 'a-count'))
    state = doStep(state, step(proc, 'a-close'))
    expect(state.outcomes['a-count']).toBe('missed')
    expect(state.complications.map(item => item.id)).toContain('retained_swab')
  })
  it('a wrong antibiotic causes an allergic reaction on the monitor', () => {
    let state = run(proc, 'exam', until(proc, 'a-antibiotic'))
    state = doStep(state, step(proc, 'a-antibiotic'), 'penicillin')
    expect(state.outcomes['a-antibiotic']).toBe('wrong')
    expect(state.complications.map(item => item.id)).toEqual(['allergy_reaction'])
    expect(vitals(proc, state)).toMatchObject({ alarm: true, connected: true })
  })
  it('finishing early marks the rest as missed and gives no time bonus', () => {
    let state = run(proc, 'exam', ['a-identity'])
    state = act(state, { type: 'finish', now: tick() })
    expect(state.finishedAt).not.toBeNull()
    const report = debrief(proc, state)
    expect(report.missed.length).toBe(proc.steps.length - 1)
    expect(report.timeBonus).toBe(0)
    expect(report.grade).toBe('D')
    expect(score(state)).toBe(0)
  })
  it('the laceration checks nerves before numbing and respects the latex allergy', () => {
    const lac = procedureById('laceration')
    let state = run(lac, 'exam', ['l-identity'])
    state = doStep(state, step(lac, 'l-allergy'), 'latex')
    expect(state.complications.map(item => item.id)).toEqual(['latex_reaction'])
    state = doStep(state, step(lac, 'l-hands'))
    state = doStep(state, step(lac, 'l-anaesthetic'))
    expect(state.outcomes['l-assess']).toBe('missed')
    expect(state.complications.map(item => item.id)).toContain('masked_nerve')
    expect(grade(lac, state)).not.toBe('A')
  })
})

describe('help from the assistant', () => {
  const proc = procedureById('appendix')
  it('a hint names the next step and costs points', () => {
    let state = run(proc, 'guided', ['a-identity'])
    state = act(state, { type: 'hint', now: tick() })
    expect(state.messages.at(-1)).toMatchObject({ tone: 'hint', stepId: 'a-mark' })
    expect(state.events.at(-1)).toMatchObject({ kind: 'hint', points: -POINTS.hintGuided })
  })
  it('nudges only after a quiet spell, once per step', () => {
    let state = start(proc.id, 'guided', 0)
    const before = state.messages.length
    state = act(state, { type: 'nudge', now: 5_000 })
    expect(state.messages.length).toBe(before)
    state = act(state, { type: 'nudge', now: 30_000 })
    expect(state.messages.length).toBe(before + 1)
    state = act(state, { type: 'nudge', now: 60_000 })
    expect(state.messages.length).toBe(before + 1)
    expect(state.events).toEqual([])
  })
  it('answers questions by matching the steps', () => {
    let state = start(proc.id, 'guided', 0)
    state = act(state, { type: 'ask', text: 'Why do we count the swabs?', now: 1 })
    expect(state.messages.at(-1)!.stepId).toBe('a-count')
    state = act(state, { type: 'ask', text: 'What does the patient have an allergy to?', now: 2 })
    expect(state.messages.at(-1)!.lines.map(line => line.text)).toContain('Allergy: penicillin (rash and swelling)')
    state = act(state, { type: 'ask', text: 'I forgot, what now?', now: 3 })
    expect(state.messages.at(-1)).toMatchObject({ tone: 'hint', stepId: 'a-identity' })
    state = act(state, { type: 'ask', text: 'Tell me a joke', now: 4 })
    expect(state.messages.at(-1)!.stepId).toBeUndefined()
  })
  it('answers in Arabic through the translated step text', () => {
    const table = surgeryLocale as Record<string, { ar: string; ckb: string }>
    let state = start(proc.id, 'guided', 0)
    state = act(state, { type: 'ask', text: 'لماذا نعدّ الشاش والأدوات؟', now: 1 }, english => table[english]?.ar ?? english)
    expect(state.messages.at(-1)!.stepId).toBe('a-count')
  })
})

describe('translations', () => {
  const table = allLocales
  const texts = new Set<string>()
  for (const proc of PROCEDURES) {
    for (const value of [proc.title, proc.summary, proc.patient, ...proc.record, proc.wrongSite?.message]) if (value) texts.add(value)
    for (const phase of proc.phases) { texts.add(phase.label); texts.add(phase.when) }
    for (const zone of proc.zones) texts.add(zone.label)
    for (const item of proc.steps) {
      texts.add(item.label); texts.add(item.why)
      if (item.action.type === 'choice') { texts.add(item.action.prompt); for (const choice of item.action.choices) { texts.add(choice.label); texts.add(choice.feedback) } }
    }
  }
  for (const tool of TOOLS) texts.add(tool.label)
  for (const item of Object.values(COMPLICATIONS)) { texts.add(item.label); texts.add(item.text) }
  for (const item of Object.values(SOURCES)) texts.add(item.label)
  // Every sentence the assistant can say: the English string literals in engine.ts.
  for (const match of readFileSync(new URL('../../src/surgery/engine.ts', import.meta.url), 'utf8').matchAll(/'([A-Z][^'\n]* [^'\n]*)'/g)) texts.add(match[1])
  it.each([...texts].map(text => [text]))('%s', text => {
    expect(table[text]?.ckb, text).toBeTruthy()
    expect(table[text]?.ar, text).toBeTruthy()
  })
})
