import { describe, expect, it } from 'vitest'
import { advise, why } from '../../src/sim/assistant'
import { CASES } from '../../src/sim/cases'
import { DRUGS } from '../../src/sim/drugs'
import { act, advance, applyTheatre, createSim, debrief, forecast, fork, hint, type Plan } from '../../src/sim/engine'
import { derive } from '../../src/sim/physiology'
import type { CaseId, DrugId, Mode, RouteId, SimState } from '../../src/sim/types'

const MIN = 60
const drug = (id: DrugId, dose: number, route: RouteId): Plan => ({ kind: 'drug', id, dose, route })
const oxygen = (id: 'air' | 'nasal' | 'mask' | 'reservoir'): Plan => ({ kind: 'oxygen', id })
const saline = (dose: number): Plan => ({ kind: 'fluid', id: 'saline', dose })
const blood = (dose: number): Plan => ({ kind: 'fluid', id: 'blood', dose })
const toggle = (id: 'pressure' | 'bag' | 'cpr' | 'anaesthesia'): Plan => ({ kind: 'toggle', id })
const procedure = (id: 'washout' | 'stitch' | 'appendicectomy' | 'laparotomy' | 'chest_drain'): Plan => ({ kind: 'procedure', id })
const test = (id: 'examine' | 'finger_prick' | 'blood_test' | 'ultrasound' | 'xray'): Plan => ({ kind: 'test', id })

/** Play a case: `plans` maps a minute to the things done at that minute. Stops early when the patient dies. */
function play(id: CaseId, minutes: number, plans: Record<number, Plan[]> = {}, mode: Mode = 'exam'): SimState {
  const s = createSim(id, mode)
  const times = Object.keys(plans).map(Number).sort((a, b) => a - b)
  for (const at of times) {
    if (at * MIN > s.t) advance(s, at * MIN - s.t)
    for (const plan of plans[at]) act(s, plan)
  }
  if (minutes * MIN > s.t) advance(s, minutes * MIN - s.t)
  return s
}
const harmed = (s: SimState, key: string) => s.harms.some(item => item.key === key)
const said = (s: SimState, text: string) => s.log.some(event => event.lines.some(line => line.text.includes(text)))
/** The minute at which a message first appeared, or null. */
const minuteOf = (s: SimState, text: string) => { const event = s.log.find(item => item.lines.some(line => line.text.includes(text))); return event ? event.t / MIN : null }

/** The treatment that saves each patient. */
const RESCUE: Record<Exclude<CaseId, 'healthy'>, { minutes: number; plans: Record<number, Plan[]> }> = {
  laceration: { minutes: 60, plans: { 0: [toggle('pressure'), drug('lidocaine', 100, 'local')], 10: [procedure('washout')], 20: [procedure('stitch')] } },
  hypo: { minutes: 60, plans: { 0: [test('finger_prick'), drug('dextrose', 15, 'iv')], 15: [drug('meal', 50, 'oral')] } },
  asthma: { minutes: 45, plans: { 0: [oxygen('mask'), drug('salbutamol', 5, 'inhaled'), drug('prednisolone', 40, 'oral')] } },
  anaphylaxis: { minutes: 100, plans: { 0: [drug('adrenaline', 0.5, 'im'), oxygen('reservoir'), saline(1000)] } },
  opioid: { minutes: 520, plans: { 0: [toggle('bag'), oxygen('reservoir'), drug('naloxone', 0.4, 'iv')], 120: [drug('naloxone', 0.4, 'iv')], 240: [drug('naloxone', 0.4, 'iv')] } },
  pneumothorax: { minutes: 60, plans: { 0: [oxygen('mask'), test('examine')], 5: [procedure('chest_drain')] } },
  appendicitis: { minutes: 180, plans: { 0: [test('examine'), test('ultrasound'), drug('antibiotic_alt', 1000, 'iv'), drug('morphine', 5, 'iv')], 15: [toggle('anaesthesia')], 20: [procedure('appendicectomy')], 70: [toggle('anaesthesia')] } },
  trauma: { minutes: 180, plans: { 0: [oxygen('mask'), test('ultrasound'), blood(2), drug('txa', 1000, 'iv')], 10: [toggle('anaesthesia'), blood(2)], 15: [procedure('laparotomy')], 80: [blood(2), toggle('anaesthesia')] } },
}

describe('a healthy twin', () => {
  it('rests at its own vital signs and stays there for a day', () => {
    const s = play('healthy', 24 * 60)
    const p = s.profile
    expect(Math.abs(s.v.hr - p.restingHr)).toBeLessThan(2)
    expect(Math.abs(s.v.sys - p.sys)).toBeLessThan(3)
    expect(s.v.spo2).toBeGreaterThanOrEqual(97)
    expect(Math.abs(s.v.temp - p.temp)).toBeLessThan(0.1)
    expect(s.harms).toEqual([])
    expect(s.log.filter(event => event.tone === 'alarm')).toEqual([])
    expect(Object.values(s.body.damage).every(value => value === 0)).toBe(true)
  })

  it('is deterministic: the same actions at the same times give the same patient', () => {
    const run = () => play('trauma', 40, { 0: [saline(500)], 7: [drug('morphine', 5, 'iv')], 12: [oxygen('mask')] })
    expect(JSON.stringify(run())).toBe(JSON.stringify(run()))
  })

  it('takes a personal profile but keeps the allergies of the story', () => {
    const base = CASES.find(item => item.id === 'appendicitis')!.profile
    const s = createSim('appendicitis', 'exam', { ...base, name: 'You', restingHr: 52, weightKg: 90, allergies: [], source: 'apple-health' })
    expect(s.profile.allergies).toEqual(['penicillin'])
    expect(s.profile.source).toBe('apple-health')
    expect(s.vol0).toBe(90 * 70)
    expect(s.v.hr).toBeLessThan(75)
  })
})

describe('left untreated, each patient gets worse the way the disease does', () => {
  it('opioid overdose: breathing fails and the heart stops within half an hour', () => {
    const s = play('opioid', 40)
    expect(s.dead).not.toBeNull()
    expect(minuteOf(s, 'The heart has stopped.')!).toBeLessThan(30)
    expect(said(s, 'The oxygen was too low for too long')).toBe(true)
  })
  it('severe allergic reaction: the pressure collapses within the hour', () => {
    const s = play('anaphylaxis', 90)
    expect(minuteOf(s, 'Blood pressure is dangerously low')!).toBeLessThan(15)
    expect(minuteOf(s, 'The heart has stopped.')!).toBeLessThan(90)
  })
  it('collapsed lung: trapped air squeezes the heart until it stops', () => {
    const s = play('pneumothorax', 70)
    expect(said(s, 'The neck veins are bulging')).toBe(true)
    expect(minuteOf(s, 'The heart has stopped.')!).toBeLessThan(60)
  })
  it('bleeding inside: the heart races first, then the pressure falls, then it stops', () => {
    const s = play('trauma', 150)
    const racing = minuteOf(s, 'The heart is racing')!, low = minuteOf(s, 'Blood pressure is dangerously low')!, stopped = minuteOf(s, 'The heart has stopped.')!
    expect(racing).toBeLessThan(low)
    expect(low).toBeLessThan(stopped)
    expect(stopped).toBeGreaterThan(60)
    expect(s.v.lactate).toBeGreaterThan(8)
  })
  it('asthma: the patient tires and the oxygen falls over two hours', () => {
    const s = play('asthma', 180)
    expect(said(s, 'exhausted from the effort of breathing')).toBe(true)
    expect(s.dead).not.toBeNull()
  })
  it('low sugar: unconscious within the hour, with brain damage building', () => {
    const s = play('hypo', 120)
    expect(s.v.glucose).toBeLessThan(1.5)
    expect(s.v.awake).toBeLessThan(0.25)
    expect(s.body.damage.brain).toBeGreaterThan(0)
  })
  it('appendicitis: the appendix bursts within about a day, then sepsis, then death', () => {
    const s = play('appendicitis', 60 * 60)
    const burst = minuteOf(s, 'The appendix has burst.')!
    expect(burst).toBeGreaterThan(8 * 60)
    expect(burst).toBeLessThan(30 * 60)
    expect(minuteOf(s, '(sepsis)')!).toBeGreaterThan(burst)
    expect(s.v.temp > 39.5 || s.dead !== null).toBe(true)
    expect(s.dead).not.toBeNull()
  })
  it('a small cut stops bleeding by itself but stays an open wound', () => {
    const s = play('laceration', 240)
    expect(s.body.bleedExternal).toBe(0)
    expect(s.body.woundOpen).toBe(true)
    expect(s.outcome).toBeNull()
    expect(s.dead).toBeNull()
  })
})

describe('the right treatment saves each patient', () => {
  it.each(Object.entries(RESCUE))('%s', (id, { minutes, plans }) => {
    const s = play(id as CaseId, minutes, plans)
    expect(s.dead, 'alive').toBeNull()
    expect(s.outcome, 'out of danger').not.toBeNull()
    expect(s.harms.map(item => item.key), 'no harm done').toEqual([])
    const result = debrief(s)
    expect(result.outcome).toBe('out_of_danger')
    expect(result.after.died).toBe(false)
    expect(result.score).toBeGreaterThanOrEqual(900)
    expect(result.grade).toBe('A')
  })

  it('guided mode lets the same rescue through and explains each medicine once', () => {
    const { minutes, plans } = RESCUE.appendicitis
    const s = play('appendicitis', minutes, plans, 'guided')
    expect(s.outcome).not.toBeNull()
    expect(said(s, 'Kills bacteria over hours.')).toBe(true)
    expect(said(s, 'stop the anaesthetic to wake the patient')).toBe(true)
  })
})

describe('medicines act by dose, route and time', () => {
  it('more morphine means less pain and slower breathing', () => {
    const at = (dose: number) => { const s = play('appendicitis', 15, { 0: [drug('morphine', dose, 'iv')] }); return { pain: s.v.pain, rr: s.v.rr } }
    const small = at(2.5), usual = at(5), large = at(20)
    expect(small.pain).toBeGreaterThan(usual.pain)
    expect(usual.pain).toBeGreaterThan(large.pain)
    expect(large.rr).toBeLessThan(usual.rr)
  })
  it('into a vein acts sooner than into a muscle', () => {
    const at = (route: RouteId) => play('appendicitis', 4, { 0: [drug('morphine', 10, route)] }).v.pain
    expect(at('iv')).toBeLessThan(at('im'))
  })
  it('paracetamol lowers a fever but not the infection behind it', () => {
    const before = play('appendicitis', 90)
    const after = play('appendicitis', 90, { 0: [drug('paracetamol', 1000, 'iv')] })
    expect(after.v.temp).toBeLessThan(before.v.temp - 0.3)
    expect(after.body.infection).toBeCloseTo(before.body.infection, 5)
  })
  it('adrenaline into a muscle hardly moves a healthy circulation; the same medicine into a vein is dangerous', () => {
    const muscle = play('healthy', 20, { 0: [drug('adrenaline', 0.5, 'im')] })
    expect(muscle.harms).toEqual([])
    expect(Math.max(...muscle.history.map(point => point.sys))).toBeLessThan(150)
    const vein = play('healthy', 20, { 0: [drug('adrenaline', 1, 'iv')] })
    expect(harmed(vein, 'adrenaline_surge')).toBe(true)
    expect(Math.max(...vein.history.map(point => point.sys))).toBeGreaterThan(180)
    expect(vein.body.damage.heart).toBeGreaterThan(0)
  })
  it('naloxone wakes an overdose within minutes, then wears off before the tablets do', () => {
    const s = play('opioid', 10, { 0: [toggle('bag'), drug('naloxone', 0.4, 'iv')] })
    expect(s.v.rr).toBeGreaterThanOrEqual(12)
    expect(s.v.awake).toBeGreaterThan(0.85)
    expect(s.care.bag, 'the bag is put down once he is awake').toBe(false)
    advance(s, 230 * MIN)
    expect(s.v.spo2).toBeLessThan(90)
    expect(s.outcome).toBeNull()
  })
  it('glucose into a vein fixes a low sugar within minutes, but only food keeps it fixed', () => {
    const quick = play('hypo', 12, { 0: [drug('dextrose', 15, 'iv')] })
    expect(quick.v.glucose).toBeGreaterThan(4.5)
    const alone = play('hypo', 150, { 0: [drug('dextrose', 15, 'iv')] })
    const withFood = play('hypo', 150, { 0: [drug('dextrose', 15, 'iv')], 15: [drug('meal', 50, 'oral')] })
    expect(Math.min(...alone.history.map(point => point.glucose).slice(60))).toBeLessThan(3.6)
    expect(Math.min(...withFood.history.filter(point => point.t > 15 * MIN).map(point => point.glucose))).toBeGreaterThan(4)
  })
  it('salbutamol opens the airways; a steroid stops the wheeze coming back hours later', () => {
    const relief = play('asthma', 15, { 0: [drug('salbutamol', 5, 'inhaled')] })
    expect(derive(relief).bronch).toBeLessThan(0.35)
    const alone = play('asthma', 8 * 60, { 0: [drug('salbutamol', 5, 'inhaled')] })
    const covered = play('asthma', 8 * 60, { 0: [drug('salbutamol', 5, 'inhaled'), drug('prednisolone', 40, 'oral')] })
    expect(said(alone, 'The wheeze is coming back')).toBe(true)
    expect(said(covered, 'The wheeze is coming back')).toBe(false)
    expect(derive(covered).bronch).toBeLessThan(derive(alone).bronch - 0.1)
  })
  it('salt water buys time in bleeding but does not stop it; it thins the blood', () => {
    const none = play('trauma', 60)
    const fluid = play('trauma', 60, { 0: [saline(1000)], 20: [saline(1000)] })
    expect(fluid.v.map).toBeGreaterThan(none.v.map)
    expect(fluid.v.hb).toBeLessThan(none.v.hb - 1)
    expect(fluid.body.bleedInternal).toBeGreaterThan(0)
    expect(debrief(fluid).after.died).toBe(true)
  })
  it('a blood transfusion raises the haemoglobin, salt water lowers it', () => {
    const start = createSim('trauma', 'exam').v.hb
    expect(play('trauma', 15, { 0: [blood(2)] }).v.hb).toBeGreaterThan(start)
    expect(play('trauma', 15, { 0: [saline(1000)] }).v.hb).toBeLessThan(start)
  })
  it('oxygen raises a low saturation without fixing the cause', () => {
    const air = play('asthma', 20), mask = play('asthma', 20, { 0: [oxygen('mask')] })
    expect(mask.v.spo2).toBeGreaterThan(air.v.spo2 + 3)
    expect(derive(mask).bronch).toBeCloseTo(derive(air).bronch, 1)
  })
  it('every medicine in the cabinet can be given by each of its routes at each of its doses', () => {
    for (const item of DRUGS.filter(entry => !entry.hidden)) for (const route of Object.keys(item.routes) as RouteId[]) for (const dose of item.doses) {
      const s = createSim('healthy', 'exam')
      expect(act(s, drug(item.id, dose, route)), `${item.id} ${dose} ${route}`).toBe(true)
      advance(s, 30 * MIN)
      for (const value of Object.values(s.v)) expect(Number.isFinite(value), `${item.id} ${dose}`).toBe(true)
    }
  })
})

describe('mistakes harm the twin', () => {
  it('penicillin to an allergic patient: exam mode lets it happen, guided mode stops it', () => {
    const exam = play('appendicitis', 30, { 0: [drug('antibiotic_pen', 1200, 'iv')] })
    expect(harmed(exam, 'allergy_drug')).toBe(true)
    expect(exam.body.mast).toBeGreaterThan(0.4)
    expect(exam.v.map).toBeLessThan(70)
    const guided = createSim('appendicitis', 'guided')
    expect(act(guided, drug('antibiotic_pen', 1200, 'iv'))).toBe(false)
    expect(guided.drugs.antibiotic_pen).toBeUndefined()
    expect(said(guided, 'The record shows a penicillin allergy.')).toBe(true)
  })
  it('too much morphine stops the breathing of a healthy adult', () => {
    const s = play('healthy', 40, { 0: [drug('morphine', 40, 'iv')] })
    expect(harmed(s, 'opioid_overdose')).toBe(true)
    expect(s.dead).not.toBeNull()
  })
  it('insulin without food drives the sugar down, more with a larger dose', () => {
    const lowest = (units: number) => Math.min(...play('healthy', 240, { 0: [drug('insulin', units, 'sc')] }).history.map(point => point.glucose))
    expect(lowest(4)).toBeGreaterThan(4)
    expect(lowest(20)).toBeLessThan(2.6)
    expect(lowest(40)).toBeLessThan(lowest(20))
    expect(harmed(play('healthy', 240, { 0: [drug('insulin', 20, 'sc')] }), 'insulin_low')).toBe(true)
  })
  it('one litre of salt water is harmless; four litres flood the lungs', () => {
    expect(play('healthy', 30, { 0: [saline(1000)] }).harms).toEqual([])
    const flooded = play('healthy', 30, { 0: [saline(2000), saline(2000)] })
    expect(harmed(flooded, 'fluid_overload')).toBe(true)
    expect(flooded.v.spo2).toBeLessThan(92)
    const drained = play('healthy', 90, { 0: [saline(2000), saline(2000)], 12: [drug('furosemide', 40, 'iv')] })
    const waited = play('healthy', 90, { 0: [saline(2000), saline(2000)] })
    expect(drained.v.volume).toBeLessThan(waited.v.volume)
  })
  it('a paracetamol overdose looks like nothing today and kills days later; the antidote in time prevents it', () => {
    const s = play('healthy', 60, { 0: [drug('paracetamol', 12000, 'oral')] })
    expect(harmed(s, 'paracetamol_overdose')).toBe(true)
    expect(s.log.filter(event => event.tone === 'alarm')).toEqual([])
    const untreated = debrief(s)
    expect(untreated.after.died).toBe(true)
    expect(untreated.headline).toBe('The patient died after you left')
    expect(untreated.after.events.some(event => event.line.text === 'The liver is failing.')).toBe(true)
    const treated = debrief(play('healthy', 180, { 0: [drug('paracetamol', 12000, 'oral')], 120: [drug('acetylcysteine', 10, 'iv')] }))
    expect(treated.after.died).toBe(false)
  })
  it('an operation on an awake patient is refused in guided mode and is a serious harm in exam mode', () => {
    const guided = createSim('appendicitis', 'guided')
    expect(act(guided, procedure('appendicectomy'))).toBe(false)
    expect(guided.operation).toBeNull()
    const exam = play('appendicitis', 10, { 0: [procedure('appendicectomy')] })
    expect(harmed(exam, 'awake_operation')).toBe(true)
    expect(exam.v.pain).toBeGreaterThan(8)
  })
  it('removing a healthy appendix, or draining a healthy chest, costs points', () => {
    const appendix = play('healthy', 70, { 0: [toggle('anaesthesia')], 5: [procedure('appendicectomy')], 55: [toggle('anaesthesia')] })
    expect(harmed(appendix, 'needless_appendix')).toBe(true)
    const drain = play('healthy', 10, { 0: [procedure('chest_drain')] })
    expect(harmed(drain, 'needless_drain')).toBe(true)
    expect(drain.body.collapse).toBeGreaterThan(0)
  })
  it('stitching a dirty wound seals in an infection that shows days later', () => {
    const s = play('laceration', 40, { 0: [drug('lidocaine', 100, 'local')], 8: [procedure('stitch')] })
    expect(harmed(s, 'dirty_closure')).toBe(true)
    const result = debrief(s)
    expect(result.after.events.some(event => event.line.text === 'The wound has become red, swollen and painful.')).toBe(true)
    expect(result.rows.some(row => row.label === 'New trouble started after you left')).toBe(true)
    expect(result.score).toBeLessThan(900)
  })
  it('no antibiotic before the cut leaves a wound infection behind', () => {
    const s = play('appendicitis', 120, { 0: [toggle('anaesthesia')], 5: [procedure('appendicectomy')], 55: [toggle('anaesthesia')] })
    expect(harmed(s, 'no_cover')).toBe(true)
    expect(s.body.focus).toBe('wound')
  })
  it('chest compressions on a beating heart are refused in guided mode', () => {
    const s = createSim('healthy', 'guided')
    expect(act(s, toggle('cpr'))).toBe(false)
    expect(s.care.cpr).toBe(false)
    const exam = createSim('healthy', 'exam')
    act(exam, toggle('cpr'))
    expect(harmed(exam, 'cpr_beating')).toBe(true)
  })
  it('a drowsy patient cannot swallow: guided mode refuses, exam mode lets him choke', () => {
    const guided = createSim('opioid', 'guided')
    advance(guided, 4 * MIN)
    expect(act(guided, drug('glucose_oral', 15, 'oral'))).toBe(false)
    const exam = createSim('opioid', 'exam')
    advance(exam, 4 * MIN)
    act(exam, drug('glucose_oral', 15, 'oral'))
    expect(harmed(exam, 'oral_drowsy')).toBe(true)
    expect(exam.body.aspiration).toBeGreaterThan(0)
  })
  it('a beta blocker tightens the airways of an asthmatic', () => {
    const s = play('asthma', 10, { 0: [drug('beta_blocker', 15, 'iv')] })
    expect(harmed(s, 'beta_blocker_asthma')).toBe(true)
  })
})

describe('a stopped heart', () => {
  it('restarts with compressions, breaths and the cause treated', () => {
    const s = createSim('opioid', 'exam')
    while (!s.arrest && s.t < 30 * MIN) advance(s, 30)
    expect(s.arrest).not.toBeNull()
    for (const plan of [toggle('cpr'), toggle('bag'), oxygen('reservoir'), drug('naloxone', 0.8, 'iv'), drug('adrenaline', 1, 'iv')]) expect(act(s, plan)).toBe(true)
    advance(s, 10 * MIN)
    expect(s.arrest).toBeNull()
    expect(s.dead).toBeNull()
    expect(said(s, 'The heart is beating again')).toBe(true)
    expect(harmed(s, 'adrenaline_surge'), 'adrenaline given during the arrest is not a mistake').toBe(false)
    expect(s.v.spo2).toBeGreaterThan(90)
  })
  it('does not restart without breaths, and the patient dies', () => {
    const s = createSim('opioid', 'exam')
    while (!s.arrest && s.t < 30 * MIN) advance(s, 30)
    act(s, toggle('cpr'))
    advance(s, 60 * MIN)
    expect(s.dead).not.toBeNull()
  })
  it('caused by trapped air does not restart until the air is let out', () => {
    const s = createSim('pneumothorax', 'exam')
    while (!s.arrest && s.t < 70 * MIN) advance(s, 30)
    expect(s.arrest).not.toBeNull()
    act(s, toggle('cpr')); act(s, toggle('bag')); act(s, oxygen('reservoir'))
    advance(s, 5 * MIN)
    expect(s.arrest).not.toBeNull()
    expect(act(s, procedure('chest_drain'))).toBe(true)
    advance(s, 12 * MIN)
    expect(s.arrest).toBeNull()
  })
})

describe('trying a treatment on a copy of the twin', () => {
  it('forecasts with and without the plan and leaves the real twin untouched', () => {
    const s = createSim('anaphylaxis', 'guided')
    advance(s, 3 * MIN)
    const before = JSON.stringify(s)
    const result = forecast(s, drug('adrenaline', 0.5, 'im'), 30)
    expect(JSON.stringify(s)).toBe(before)
    expect(result.with.lowestMap).toBeGreaterThan(result.without.lowestMap + 10)
    expect(result.with.v.spo2).toBeGreaterThan(result.without.v.spo2)
    expect(result.with.refused).toBeNull()
  })
  it('shows a harmful plan as harmful before it is given', () => {
    const s = createSim('healthy', 'guided')
    const result = forecast(s, drug('morphine', 40, 'iv'), 30)
    expect(result.with.arrest).toBe(true)
    expect(result.without.arrest).toBe(false)
    expect(s.drugs.morphine).toBeUndefined()
  })
  it('reports why a plan cannot be done', () => {
    const s = createSim('healthy', 'exam')
    const result = forecast(s, procedure('stitch'), 10)
    expect(result.with.refused?.[0].text).toBe('There is no open wound to treat.')
  })
  it('a fork is independent of the twin it was copied from', () => {
    const s = createSim('trauma', 'exam')
    const copy = fork(s)
    advance(copy, 20 * MIN)
    act(copy, saline(1000))
    expect(s.t).toBe(0)
    expect(s.care.infusions).toEqual([])
    expect(copy.v.volume).not.toBe(s.v.volume)
  })
})

describe('the assistant', () => {
  it('explains a vital sign from the causes inside the body model', () => {
    const s = play('anaphylaxis', 8)
    const pressure = why(s, 'bp')
    expect(pressure.rows.find(row => row.tone === 'down')?.cause).toBe('the allergic reaction')
    expect(pressure.rows.some(row => row.cause.startsWith('the body’s emergency response') && row.tone === 'up')).toBe(true)
    const rate = why(s, 'hr')
    expect(rate.rows[0].cause).toContain('emergency response')
    const bleeding = play('trauma', 50)
    expect(why(bleeding, 'bp').rows.find(row => row.tone === 'down')?.cause).toBe('loss of blood volume')
    const overdose = play('opioid', 5)
    expect(why(overdose, 'rr').rows.find(row => row.tone === 'down')?.cause).toBe('the opioid')
    expect(why(overdose, 'spo2').rows.some(row => row.cause === 'the opioid')).toBe(true)
  })
  it('puts the most urgent step first', () => {
    const allergy = play('anaphylaxis', 5, {}, 'guided')
    expect(advise(allergy)[0].key).toBe('adrenaline_im')
    const stopped = createSim('opioid', 'guided')
    while (!stopped.arrest) advance(stopped, 30)
    expect(advise(stopped).map(item => item.key).slice(0, 2)).toEqual(['cpr', 'bag'])
    const cut = createSim('laceration', 'guided')
    expect(advise(cut)[0].key).toBe('pressure')
  })
  it('does not name a hidden cause before it has been found', () => {
    const s = createSim('trauma', 'guided')
    expect(advise(s).some(item => item.key === 'laparotomy' || item.key === 'anaesthesia')).toBe(false)
    expect(advise(s).some(item => item.key === 'ultrasound')).toBe(true)
    act(s, test('ultrasound'))
    advance(s, 11 * MIN)
    expect(s.known).toContain('internal_bleeding')
    expect(advise(s).some(item => item.key === 'anaesthesia')).toBe(true)
  })
  it('stays silent about causes in exam mode, and a hint there costs points', () => {
    const s = play('anaphylaxis', 10)
    expect(said(s, 'Main cause')).toBe(false)
    expect(said(s, 'Next:')).toBe(false)
    hint(s)
    expect(said(s, 'Next:')).toBe(true)
    expect(debrief(s).rows.find(row => row.label === 'Hints')?.points).toBe(-40)
  })
  it('names the main cause and the next step with each alarm in guided mode', () => {
    const s = play('anaphylaxis', 10, {}, 'guided')
    expect(said(s, 'Main cause: {cause}.')).toBe(true)
    expect(said(s, 'Next: {step}')).toBe(true)
  })
  it('reports what changed after a treatment', () => {
    const s = play('asthma', 12, { 0: [drug('salbutamol', 5, 'inhaled')] })
    const report = s.log.find(event => event.tone === 'result' && event.lines[0].text === '{minutes} minutes after {treatment}:')
    expect(report?.lines.some(line => line.params?.vital === 'Oxygen')).toBe(true)
  })
})

describe('the debrief', () => {
  it('lists what each action changed and runs the twin forward', () => {
    const { minutes, plans } = RESCUE.pneumothorax
    const result = debrief(play('pneumothorax', minutes, plans))
    expect(result.actions.some(action => action.label.text === 'Release the air and put in a chest drain' && action.changes.length > 0)).toBe(true)
    expect(result.after.hours).toBe(12)
    expect(result.after.v.spo2).toBeGreaterThan(95)
  })
  it('penalises leaving early, and names what happens next', () => {
    const result = debrief(play('trauma', 10))
    expect(result.outcome).toBe('unfinished')
    expect(result.after.died).toBe(true)
    expect(result.headline).toBe('The patient died after you left')
    expect(result.rows.some(row => row.label === 'Left before the patient was out of danger')).toBe(true)
    expect(result.grade).not.toBe('A')
  })
  it('caps the score when the patient dies', () => {
    const result = debrief(play('opioid', 40))
    expect(result.outcome).toBe('died')
    expect(result.score).toBeLessThanOrEqual(200)
    expect(result.grade).toBe('F')
  })
  it('a coarse projection agrees with the fine simulation', () => {
    const fine = createSim('appendicitis', 'exam'), coarse = createSim('appendicitis', 'exam')
    advance(fine, 30 * 3600)
    advance(coarse, 30 * 3600, 30)
    expect(Math.abs(minuteOf(fine, 'The appendix has burst.')! - minuteOf(coarse, 'The appendix has burst.')!)).toBeLessThan(5)
    expect(Math.abs(fine.v.hr - coarse.v.hr)).toBeLessThan(4)
    expect(Math.abs(fine.v.temp - coarse.v.temp)).toBeLessThan(0.1)
  })
})

describe('an operation done by hand in the Operating theatre game', () => {
  it('a clean appendix operation cures the twin', () => {
    const s = createSim('appendicitis', 'guided')
    applyTheatre(s, { procedure: 'appendix', complications: [], done: ['a-induce', 'a-antibiotic'] })
    expect(s.operated).toContain('appendicectomy')
    expect(s.body.focus).toBe('none')
    expect(s.harms).toEqual([])
    advance(s, 60 * MIN)
    expect(s.outcome).not.toBeNull()
  })
  it('a swab left inside becomes an infection days later', () => {
    const s = createSim('appendicitis', 'guided')
    applyTheatre(s, { procedure: 'appendix', complications: ['retained_swab'], done: ['a-induce', 'a-antibiotic'] })
    expect(s.body.focus).toBe('swab')
    expect(harmed(s, 'theatre:retained_swab')).toBe(true)
    expect(debrief(s).after.events.some(event => event.line.text === 'Fever and tummy pain are back, days after the operation.')).toBe(true)
  })
  it('latex gloves on a latex-allergic patient start a reaction', () => {
    const s = createSim('laceration', 'guided')
    applyTheatre(s, { procedure: 'laceration', complications: ['latex_reaction'], done: ['l-anaesthetic', 'l-irrigate', 'l-explore', 'l-suture'] })
    expect(s.body.woundOpen).toBe(false)
    expect(harmed(s, 'theatre:latex')).toBe(true)
    expect(Math.max(s.body.mast, s.body.allergen)).toBeGreaterThan(0.05)
  })
})
