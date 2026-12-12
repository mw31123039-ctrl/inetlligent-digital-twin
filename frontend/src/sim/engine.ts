/**
 * The twin simulator's engine: it starts a case, applies what the player does (medicines, fluids, oxygen,
 * procedures, tests), lets time pass through the body model, raises alarms, and writes the debrief.
 * No timers and no randomness: the same actions at the same times always give the same patient, which is what
 * makes "what if I had done something else?" a fair comparison.
 * Every visible text is English and is translated by the screen through src/i18n.
 */
import { advise, avpu, mainCause, VITALS, type VitalId } from './assistant'
import { caseById } from './cases'
import { drugById, fluidById, oxygenById, ROUTES } from './drugs'
import { clamp, derive, DT, pressureFor, restingVitals, settle, step, type Derived, type StepNotes } from './physiology'
import type { CaseId, DrugId, FindingId, FluidId, Line, Mode, OxygenId, ProcedureId, Profile, RouteId, SimState, TestId, ToggleId, Tone, Vitals } from './types'

const MIN = 60
const HOUR = 3600

export interface Procedure { id: ProcedureId; label: string; minutes: number; needs: 'general' | 'local' | 'none'; what: string; caution: string; theatre?: 'appendix' | 'laceration' }
export const PROCEDURES: Procedure[] = [
  { id: 'washout', label: 'Wash out the wound', minutes: 3, needs: 'local', what: 'Rinses dirt, germs and glass out of a wound before it is closed.', caution: 'It hurts unless the wound is numbed first.' },
  { id: 'stitch', label: 'Stitch the wound closed', minutes: 10, needs: 'local', theatre: 'laceration', what: 'Closes the wound, which stops the bleeding and lets it heal.', caution: 'Closing a dirty wound seals the infection inside.' },
  { id: 'chest_drain', label: 'Release the air and put in a chest drain', minutes: 5, needs: 'none', what: 'Lets trapped air out of the chest so a collapsed lung can open again.', caution: 'It makes a hole in the chest wall: only for a collapsed lung.' },
  { id: 'appendicectomy', label: 'Remove the appendix', minutes: 45, needs: 'general', theatre: 'appendix', what: 'Takes out the inflamed appendix: the source of the infection.', caution: 'It needs a general anaesthetic, and an antibiotic just before the cut protects the wound.' },
  { id: 'laparotomy', label: 'Open the tummy (emergency operation)', minutes: 60, needs: 'general', what: 'Finds and stops bleeding inside, washes out infection and removes anything left behind.', caution: 'A big operation: it needs a general anaesthetic and costs blood.' },
]
export const procedureById = (id: ProcedureId) => PROCEDURES.find(item => item.id === id)!

export const TOGGLES: Record<ToggleId, { on: string; off: string; what: string }> = {
  pressure: { on: 'Press on the wound', off: 'Stop pressing on the wound', what: 'Direct pressure slows bleeding from a wound you can see.' },
  bag: { on: 'Help the breathing with a bag and mask', off: 'Stop the bag and mask', what: 'Pushes air into the lungs of someone who is not breathing enough.' },
  cpr: { on: 'Start chest compressions', off: 'Stop chest compressions', what: 'Pumps blood by hand when the heart has stopped.' },
  anaesthesia: { on: 'Start the general anaesthetic', off: 'Stop the anaesthetic and wake the patient', what: 'The patient sleeps and feels nothing, and a machine does the breathing. It lowers the blood pressure.' },
}
export const TESTS: Record<TestId, { label: string; minutes: number; what: string }> = {
  examine: { label: 'Examine the patient', minutes: 0, what: 'Look, listen and feel: skin, pupils, chest, tummy and any wound.' },
  finger_prick: { label: 'Finger-prick blood sugar', minutes: 0, what: 'A drop of blood gives the sugar level in seconds.' },
  blood_test: { label: 'Blood tests', minutes: 15, what: 'Blood count, infection markers, lactate and liver tests. Results take 15 minutes.' },
  ultrasound: { label: 'Ultrasound scan of the tummy', minutes: 10, what: 'Shows blood, pus or a swollen appendix inside the tummy. Takes 10 minutes.' },
  xray: { label: 'Chest X-ray', minutes: 10, what: 'Shows a collapsed lung or fluid in the lungs. Takes 10 minutes.' },
}

export type Plan =
  | { kind: 'drug'; id: DrugId; dose: number; route: RouteId }
  | { kind: 'fluid'; id: FluidId; dose: number }
  | { kind: 'oxygen'; id: OxygenId }
  | { kind: 'toggle'; id: ToggleId }
  | { kind: 'procedure'; id: ProcedureId }
  | { kind: 'test'; id: TestId }

const num = (value: number, digits = 0) => value.toFixed(digits)
const line = (text: string, params?: Record<string, string>): Line => (params ? { text, params } : { text })

function say(s: SimState, tone: Tone, lines: Line[]) {
  s.log.push({ id: s.nextId++, t: s.t, tone, lines })
  if (s.log.length > 160) s.log.splice(0, s.log.length - 160)
}
function once(s: SimState, key: string) {
  if (s.shown.includes(key)) return false
  s.shown.push(key)
  return true
}
function harm(s: SimState, key: string, points: number, text: Line) {
  if (s.harms.some(item => item.key === key)) return false
  s.harms.push({ key, t: s.t, points, text })
  return true
}
function find(s: SimState, ...ids: FindingId[]) { for (const id of ids) if (!s.known.includes(id)) s.known.push(id) }
function record(s: SimState, kind: SimState['actions'][number]['kind'], id: string, label: Line) { s.actions.push({ t: s.t, kind, id, label, before: { ...s.v } }) }
const sample = (s: SimState) => { const v = s.v; s.history.push({ t: s.t, hr: v.hr, sys: v.sys, dia: v.dia, spo2: v.spo2, rr: v.rr, temp: v.temp, glucose: v.glucose, pain: v.pain, awake: v.awake }) }

export function createSim(caseId: CaseId, mode: Mode, profile?: Profile): SimState {
  const def = caseById(caseId)
  // A personal profile (from Apple Health) keeps the case's allergies, which belong to the story.
  const person: Profile = profile ? { ...profile, allergies: [...def.profile.allergies] } : { ...def.profile, allergies: [...def.profile.allergies] }
  const vol0 = person.weightKg * (person.sex === 'male' ? 70 : 65)
  const s: SimState = {
    caseId, mode, profile: person, t: 0, vol0,
    mismatch0: pressureFor(person.spo2 / 100) / (0.21 * 713 - 40 * 1.25 - 5),
    v: restingVitals({ profile: person, vol0 }), symp: 0,
    body: { bleedExternal: 0, bleedInternal: 0, lost: 0, leakable: 0, infection: 0, inflammation: 0, focus: 'none', rupture: 0, allergen: 0, mast: 0, bronch: 0, bronchTrigger: 0, fatigue: 0,
      collapse: 0, tension: 0, lungLeak: false, sugar: [], woundOpen: false, woundClean: false, postOp: null, paracetamol: [], toxAt: null, antidoteAt: null, glucagonAt: null, aspiration: 0, ribs: false,
      damage: { brain: 0, heart: 0, kidney: 0, liver: 0 } },
    care: { oxygen: 'air', pressure: false, bag: false, cpr: false, cprSince: null, anaesthesia: false, depth: 0, infusions: [], chestDrain: false },
    drugs: {}, operation: null, operated: [], arrest: null, dead: null, strain: { pressure: 0, oxygen: 0, co2: 0 }, restartedAt: null, stableSince: null, outcome: null,
    known: [], pending: [], reports: [], log: [], shown: [], alarms: {}, harms: [], actions: [], hints: 0, tally: { danger: 0, pain: 0 }, history: [], sampleEvery: 10, nextId: 1,
  }
  def.setup(s)
  settle(s)
  sample(s)
  say(s, 'info', mode === 'guided'
    ? [line('I am the twin’s assistant.'), line('I read the body model directly, so I can tell you why each number changes. I will warn you about danger and suggest the next step.'), line('Start by examining the patient.')]
    : [line('Exam mode.'), line('I only sound the alarms. No reasons and no suggestions until the debrief.')])
  monitor(s, derive(s, false))
  return s
}

const halfLifeOf = (id: DrugId) => drugById(id).halfLifeMin

/** Let `seconds` of simulated time pass. `dt` is the size of one step: larger is faster and a little coarser (used for long projections). */
export function advance(s: SimState, seconds: number, dt = DT) {
  let left = seconds
  while (left > 0 && !s.dead) {
    const notes = step(s, dt, halfLifeOf)
    left -= dt
    react(s, notes)
    monitor(s, notes.derived, dt)
    if (s.t - s.history[s.history.length - 1].t >= s.sampleEvery) {
      sample(s)
      if (s.history.length > 1400) { s.history = s.history.filter((_, i) => i % 2 === 0); s.sampleEvery *= 2 }
    }
  }
}

/** Turn what just happened inside the body into messages and consequences. */
function react(s: SimState, notes: StepNotes) {
  const b = s.body
  if (notes.perforated) {
    say(s, 'alarm', [line('The appendix has burst.'), line('Infected fluid is spreading through the tummy. The pain is now everywhere and a severe infection is starting. It needs an operation and antibiotics.')])
  }
  if (notes.bleedingControlled) say(s, 'good', [line('The surgeon has found the bleeding point and clamped it.'), line('The bleeding inside has stopped. Now refill what was lost.')])
  if (notes.operationDone && s.operation) finishOperation(s)
  if (notes.arrested) {
    const causes: Record<NonNullable<StepNotes['arrested']>, Line> = {
      pressure: line('The blood pressure was too low for too long: the heart had nothing to pump.'),
      oxygen: line('The oxygen was too low for too long: the heart muscle ran out of oxygen.'),
      acid: line('Carbon dioxide built up until the blood was too acid for the heart to beat.'),
      heart: line('The heart muscle is too damaged to keep beating.'),
      liver: line('The liver has failed completely and the other organs are failing with it.'),
    }
    s.arrest = { at: s.t, cause: causes[notes.arrested] }
    s.care.cprSince = null
    harm(s, `arrest:${s.harms.filter(item => item.key.startsWith('arrest')).length}`, 200, line('The heart stopped.'))
    say(s, 'alarm', [line('The heart has stopped.'), causes[notes.arrested], ...(s.mode === 'guided' ? [line('Start chest compressions and give breaths now. Then fix the cause.')] : [])])
    if (s.operation) { say(s, 'warn', [line('The operation is abandoned.')]); s.operation = null }
  }
  if (notes.restarted && s.arrest) {
    const minutes = Math.max(1, Math.round((s.t - s.arrest.at) / MIN))
    s.arrest = null
    s.care.cpr = false
    s.care.cprSince = null
    s.strain = { pressure: 0, oxygen: 0, co2: 0 }
    s.restartedAt = s.t
    // The first beats: a pulse comes back before the monitor settles, so the alarms start again from here.
    Object.assign(s.v, { spo2: Math.max(s.v.spo2, 82), map: Math.max(s.v.map, 62), sys: Math.max(s.v.sys, 84), dia: Math.max(s.v.dia, 51), hr: Math.max(s.v.hr, 70), rr: Math.max(s.v.rr, 10) })
    s.alarms = {}
    b.damage.heart = clamp(b.damage.heart + 0.08, 0, 1)
    say(s, 'good', [line('The heart is beating again after {minutes} minutes.', { minutes: String(minutes) }), line('Stop the compressions. Keep helping the breathing and keep treating the cause, or it will stop again.')])
  }
  if (notes.died) {
    const cause = notes.died === 'liver' ? line('The liver failed after a paracetamol overdose.') : notes.died === 'heart' ? line('The heart was too damaged to restart.') : s.arrest?.cause ?? line('The brain went too long without oxygen.')
    s.dead = { at: s.t, cause }
    s.operation = null
    say(s, 'alarm', [line('The patient has died.'), cause])
  }
}

function finishOperation(s: SimState) {
  const op = s.operation!, b = s.body, proc = procedureById(op.id)
  s.operation = null
  if (!s.operated.includes(op.id)) s.operated.push(op.id)
  switch (op.id) {
    case 'washout':
      b.woundClean = true
      say(s, 'good', [line('The wound is washed out.'), line('Two small pieces of glass and the dirt are gone. It is ready to close.')])
      break
    case 'stitch':
      b.woundOpen = false
      b.bleedExternal = 0
      s.care.pressure = false
      b.postOp = { at: s.t, pain: 3 }
      if (b.woundClean) say(s, 'good', [line('The wound is stitched closed and dressed.'), line('The bleeding has stopped. The stitches come out in 7 to 10 days.')])
      else {
        b.focus = 'wound'
        b.infection = Math.max(b.infection, 0.03)
        harm(s, 'dirty_closure', 80, line('A dirty wound was stitched closed without washing it out.'))
        say(s, 'warn', [line('The wound is stitched closed, but it was never washed out.'), line('Dirt and glass are sealed inside. Watch for redness, swelling and fever over the next days.')])
      }
      break
    case 'chest_drain':
      if (b.collapse > 0.1 || b.lungLeak) {
        b.lungLeak = false
        s.care.chestDrain = true
        b.postOp = { at: s.t, pain: 3 }
        say(s, 'good', [line('Air hisses out of the chest and the drain is in.'), line('The lung will open again over the next few minutes and the pressure on the heart is released.')])
        find(s, 'pneumothorax')
      } else {
        b.collapse = Math.max(b.collapse, 0.25)
        s.care.chestDrain = true
        b.postOp = { at: s.t, pain: 5 }
        harm(s, 'needless_drain', 100, line('A chest drain was put into a healthy chest.'))
        say(s, 'warn', [line('The drain is in, but there was no trapped air.'), line('The hole let some air in and part of a healthy lung has collapsed. It will recover, with pain.')])
      }
      break
    case 'appendicectomy': {
      const burst = b.focus === 'peritoneum'
      const diseased = b.focus === 'appendix' || burst
      b.rupture = 0
      b.postOp = { at: s.t, pain: 6 }
      if (!diseased) {
        harm(s, 'needless_appendix', 120, line('A healthy appendix was removed.'))
        say(s, 'warn', [line('The appendix is out, but it was healthy.'), line('The patient now has the wound, the blood loss and the risks of an operation that was not needed.')])
      } else if (burst) {
        b.infection *= 0.35
        say(s, 'good', [line('The burst appendix is out and the tummy has been washed.'), line('Infection is still inside the tummy. It needs antibiotics for days, or it will come back.')])
      } else {
        b.focus = 'none'
        say(s, 'good', [line('The appendix is out.'), line('The source of the infection is gone. The fever and pain will settle over the next day or two.')])
      }
      if (!op.covered && b.focus === 'none') {
        b.focus = 'wound'
        b.infection = Math.max(b.infection * 0.2, 0.03)
        harm(s, 'no_cover', 80, line('No antibiotic was given before the cut.'))
        say(s, 'warn', [line('No antibiotic was in the blood at the first cut.'), line('Germs from the bowel have settled in the wound. Watch for a wound infection in two to three days.')])
      }
      break
    }
    case 'laparotomy': {
      b.postOp = { at: s.t, pain: 7 }
      const found: Line[] = []
      if (op.controlled && s.shown.includes('bleed-fixed')) found.push(line('The bleeding point was tied off.'))
      if (b.focus === 'swab') { b.focus = 'peritoneum'; b.infection *= 0.3; found.push(line('A swab left inside at the first operation was found and removed, with the pus around it.')) }
      else if (b.focus === 'peritoneum') { b.infection *= 0.4; found.push(line('The infected fluid was washed out of the tummy.')) }
      else if (b.focus === 'appendix') found.push(line('The surgeon sees an inflamed appendix, but this operation did not remove it.'))
      if (!found.length) {
        harm(s, 'needless_laparotomy', 150, line('The tummy was opened and nothing was wrong inside.'))
        say(s, 'warn', [line('The tummy is closed again. Nothing was wrong inside.'), line('The patient now has a large wound, blood loss and pain from an operation that was not needed.')])
      } else say(s, 'good', [line('The emergency operation is finished.'), ...found])
      break
    }
  }
  if (proc.needs === 'general' && s.mode === 'guided') say(s, 'hint', [line('The operation is finished: stop the anaesthetic to wake the patient.')])
}

const ALARMS: { key: string; vital: VitalId; on: (v: Vitals) => boolean; off: (v: Vitals) => boolean; text: (v: Vitals) => Line; direction: 'up' | 'down' }[] = [
  { key: 'spo2', vital: 'spo2', direction: 'down', on: v => v.spo2 < 90, off: v => v.spo2 >= 93, text: v => line('Oxygen is low: {value}%.', { value: num(v.spo2) }) },
  { key: 'bp', vital: 'bp', direction: 'down', on: v => v.map < 60, off: v => v.map >= 68, text: v => line('Blood pressure is dangerously low: {sys}/{dia}.', { sys: num(v.sys), dia: num(v.dia) }) },
  { key: 'bp_high', vital: 'bp', direction: 'up', on: v => v.sys > 180, off: v => v.sys < 160, text: v => line('Blood pressure is dangerously high: {sys}/{dia}.', { sys: num(v.sys), dia: num(v.dia) }) },
  { key: 'rr_low', vital: 'rr', direction: 'down', on: v => v.rr < 8, off: v => v.rr >= 10, text: v => line('Breathing is very slow: {value} a minute.', { value: num(v.rr) }) },
  { key: 'rr_high', vital: 'rr', direction: 'up', on: v => v.rr > 30, off: v => v.rr <= 26, text: v => line('Breathing is very fast: {value} a minute.', { value: num(v.rr) }) },
  { key: 'hr_high', vital: 'hr', direction: 'up', on: v => v.hr > 130, off: v => v.hr < 115, text: v => line('The heart is racing: {value} a minute.', { value: num(v.hr) }) },
  { key: 'hr_low', vital: 'hr', direction: 'down', on: v => v.hr < 45, off: v => v.hr > 50, text: v => line('The heart is very slow: {value} a minute.', { value: num(v.hr) }) },
  { key: 'temp', vital: 'temp', direction: 'up', on: v => v.temp >= 39, off: v => v.temp < 38.5, text: v => line('High fever: {value} °C.', { value: num(v.temp, 1) }) },
  { key: 'glucose', vital: 'glucose', direction: 'down', on: v => v.glucose < 3.3, off: v => v.glucose >= 4, text: v => line('Blood sugar is low: {value} mmol/L.', { value: num(v.glucose, 1) }) },
  { key: 'awake', vital: 'awake', direction: 'down', on: v => v.awake < 0.55, off: v => v.awake >= 0.8, text: v => line('The patient is hard to wake: {level}.', { level: avpu(v.awake) }) },
  { key: 'pain', vital: 'pain', direction: 'up', on: v => v.pain >= 7, off: v => v.pain < 5, text: v => line('Severe pain: {value} out of 10.', { value: num(v.pain) }) },
]

/** Alarms, the consequences of mistakes, test results, effect reports and the "out of danger" check. */
function monitor(s: SimState, d: Derived, dt = 0) {
  if (s.dead) return
  const v = s.v, b = s.body, fx = d.fx
  // Asleep, or still waking from the anaesthetic: being hard to wake is expected, not an alarm.
  const asleep = s.care.depth > 0.25
  if (s.care.bag && !s.arrest && v.awake > 0.75) {
    s.care.bag = false
    say(s, 'info', [line('The patient is awake and breathing by himself: the bag and mask are put down.')])
  }

  if (!s.arrest) {
    for (const alarm of ALARMS) {
      if (alarm.key === 'awake' && asleep) continue
      if (alarm.key === 'glucose' && !s.known.includes('low_sugar')) continue      // the monitor does not measure sugar: it needs a test
      const active = !!s.alarms[alarm.key]
      if (!active && alarm.on(v)) {
        s.alarms[alarm.key] = true
        const lines = [alarm.text(v)]
        if (s.mode === 'guided') {
          const cause = mainCause(s, alarm.vital, alarm.direction)
          if (cause) lines.push(line('Main cause: {cause}.', { cause }))
          const next = advise(s, d)[0]
          if (next && next.key !== 'watch') lines.push(line('Next: {step}', { step: next.line.text }))
        }
        say(s, 'alarm', lines)
      } else if (active && alarm.off(v)) {
        s.alarms[alarm.key] = false
        say(s, 'good', [line('{vital} is back in a safe range.', { vital: VITALS[alarm.vital] })])
      }
    }
    if (v.spo2 < 90 || v.map < 60) s.tally.danger += dt
    if (v.pain >= 7 && v.awake > 0.5) s.tally.pain += dt
  }

  // Mistakes that the body has now paid for.
  const gave = (id: string) => s.actions.some(action => action.id === id)
  if (gave('morphine') && fx.opioidResp > 0.5 && harm(s, 'opioid_overdose', 150, line('Too much morphine slowed the breathing dangerously.'))) say(s, 'alarm', [line('Too much morphine: the breathing is failing.'), ...(s.mode === 'guided' ? [line('Help the breathing and give naloxone.')] : [])])
  if (b.toxAt !== null && harm(s, 'paracetamol_overdose', 150, line('More paracetamol than the liver can handle was given in one day.')) && s.mode === 'guided') say(s, 'warn', [line('That is a paracetamol overdose.'), line('Nothing will show for a day. Then the liver starts to fail. The antidote, acetylcysteine, protects it if started within about 8 hours.')])
  if (fx.lidoTox > 0.3 && harm(s, 'lidocaine_toxic', 100, line('So much local anaesthetic was injected that it poisoned the brain and heart.'))) say(s, 'alarm', [line('Too much local anaesthetic has reached the blood.'), line('It is slowing the heart and clouding the brain. It will wear off slowly.')])
  if (v.volume / s.vol0 > 1.25 && harm(s, 'fluid_overload', 80, line('So much fluid was given that it flooded the lungs.'))) { find(s, 'fluid_overload'); say(s, 'alarm', [line('Too much fluid: the lungs are filling with water.'), ...(s.mode === 'guided' ? [line('Stop the fluids. A water tablet into a vein helps the kidneys clear it.')] : [])]) }
  if (gave('insulin') && v.glucose < 3 && harm(s, 'insulin_low', 120, line('Insulin without food drove the blood sugar dangerously low.'))) { find(s, 'low_sugar'); say(s, 'alarm', [line('The insulin has driven the blood sugar too low: {value} mmol/L.', { value: num(v.glucose, 1) })]) }
  if (fx.adrenaline > 0.6 && v.map > 125 && (s.restartedAt === null || s.t - s.restartedAt > 10 * MIN) && harm(s, 'adrenaline_surge', 80, line('Too much adrenaline for a beating heart caused a dangerous surge in blood pressure.'))) say(s, 'alarm', [line('The adrenaline has caused a surge: the heart is racing and the pressure is very high.'), line('This strains the heart. It wears off in a few minutes.')])
  if (fx.betaBlock > 0.3 && b.bronch > 0.3 && harm(s, 'beta_blocker_asthma', 100, line('A beta blocker tightened the airways of a patient with asthma.'))) say(s, 'alarm', [line('The beta blocker is tightening the airways.'), line('Beta blockers block the same signal that salbutamol uses to open them.')])
  if (b.damage.liver > 0.25 && once(s, 'liver-failing')) { find(s, 'liver'); say(s, 'alarm', [line('The liver is failing.'), line('The skin and eyes are turning yellow. This is the paracetamol overdose from earlier.')]) }
  if (b.damage.kidney > 0.4 && once(s, 'kidney-failing')) say(s, 'warn', [line('The kidneys have been short of blood for too long and are no longer making urine.')])
  if (d.sepsis > 0.3 && once(s, 'sepsis')) { find(s, 'infection'); say(s, 'alarm', [line('The infection is now affecting the whole body (sepsis).'), ...(s.mode === 'guided' ? [line('The blood vessels are opening up and leaking. It needs antibiotics, fluid, and the source dealt with.')] : [])]) }
  if ((b.focus === 'wound' || b.focus === 'swab') && b.infection > 0.15 && once(s, `infected:${b.focus}`)) { find(s, 'infection'); say(s, 'warn', [line(b.focus === 'swab' ? 'Fever and tummy pain are back, days after the operation.' : 'The wound has become red, swollen and painful.'), ...(s.mode === 'guided' ? [line(b.focus === 'swab' ? 'Something is wrong inside. Get a scan.' : 'It is infected. It needs an antibiotic.')] : [])]) }
  if (s.outcome && d.bronch > 0.4 && b.bronchTrigger > 0.3 && once(s, 'wheeze-back')) say(s, 'warn', [line('The wheeze is coming back as the salbutamol wears off.'), ...(s.mode === 'guided' ? [line('The attack itself is not over. Repeat the salbutamol, and give a steroid to calm the airways.')] : [])])
  if (b.fatigue > 0.5 && once(s, 'tiring')) say(s, 'alarm', [line('The patient is exhausted from the effort of breathing.'), line('The breathing is getting weaker, not better. This is the most dangerous stage of an asthma attack.')])
  if (b.tension > 0.4 && once(s, 'tension')) say(s, 'alarm', [line('The neck veins are bulging and the windpipe is pushed to one side.'), ...(s.mode === 'guided' ? [line('Trapped air is pressing on the heart. It must be released now.')] : [])])
  if (b.mast > 0.5 && once(s, 'throat')) say(s, 'alarm', [line('The tongue and throat are swelling and the voice is hoarse.')])
  if (s.operation && !s.operation.anaesthetised && s.care.depth < 0.5 && procedureById(s.operation.id).needs === 'general' && harm(s, 'awake_operation', 200, line('The patient was awake during an operation.'))) say(s, 'alarm', [line('The patient is awake and feels the operation.')])

  // Test results that are now ready.
  for (const item of s.pending.filter(item => item.at <= s.t)) { find(s, ...item.finds); say(s, 'result', item.lines) }
  s.pending = s.pending.filter(item => item.at > s.t)

  // What changed since a treatment.
  for (const report of s.reports.filter(item => item.at <= s.t)) {
    const changes = changed(report.before, v, s.care.depth > 0.25)
    say(s, 'result', [line('{minutes} minutes after {treatment}:', { minutes: String(Math.round((s.t - report.since) / MIN)), treatment: report.label.text }), ...(changes.length ? changes : [line('No clear change in the vital signs yet.')])])
  }
  s.reports = s.reports.filter(item => item.at > s.t)

  // Out of danger?
  const def = caseById(s.caseId)
  const safe = !s.arrest && !s.operation && def.resolved(s, d) && v.map >= 65 && v.spo2 >= 92 && v.rr >= 9 && v.rr <= 26 && v.awake >= 0.8 && v.glucose >= 4
  s.stableSince = safe ? s.stableSince ?? s.t : null
  if (safe && !s.outcome && s.t - s.stableSince! >= 15 * MIN) {
    s.outcome = { at: s.t }
    say(s, 'good', [line('The patient is out of danger.'), line(def.goal), line('End the case to see the debrief, or keep watching the recovery.')])
  }
}

const SHOWN: { vital: VitalId; value: (v: Vitals) => string; differs: (a: Vitals, b: Vitals) => boolean }[] = [
  { vital: 'hr', value: v => num(v.hr), differs: (a, b) => Math.abs(a.hr - b.hr) >= 6 },
  { vital: 'bp', value: v => `${num(v.sys)}/${num(v.dia)}`, differs: (a, b) => Math.abs(a.sys - b.sys) >= 8 },
  { vital: 'spo2', value: v => `${num(v.spo2)}%`, differs: (a, b) => Math.abs(a.spo2 - b.spo2) >= 2 },
  { vital: 'rr', value: v => num(v.rr), differs: (a, b) => Math.abs(a.rr - b.rr) >= 3 },
  { vital: 'temp', value: v => `${num(v.temp, 1)} °C`, differs: (a, b) => Math.abs(a.temp - b.temp) >= 0.3 },
  { vital: 'pain', value: v => `${num(v.pain)}/10`, differs: (a, b) => Math.abs(a.pain - b.pain) >= 1 },
  { vital: 'glucose', value: v => `${num(v.glucose, 1)} mmol/L`, differs: (a, b) => Math.abs(a.glucose - b.glucose) >= 0.5 },
  { vital: 'awake', value: v => avpu(v.awake), differs: (a, b) => avpu(a.awake) !== avpu(b.awake) },
]
/** The vital signs that moved noticeably between two moments, as "Heart rate: 128 → 96" lines. Under an anaesthetic, sleep and no pain are not news. */
export function changed(before: Vitals, after: Vitals, asleep = false): Line[] {
  return SHOWN.filter(item => item.differs(before, after) && !(asleep && (item.vital === 'awake' || item.vital === 'pain'))).map(item => line('{vital}: {from} → {to}', { vital: VITALS[item.vital], from: item.value(before), to: item.value(after) }))
}

/** Do one thing to the patient. Returns false when it was refused (the reason is in the log). */
export function act(s: SimState, plan: Plan): boolean {
  if (s.dead) return false
  switch (plan.kind) {
    case 'drug': return give(s, plan.id, plan.dose, plan.route)
    case 'fluid': return infuse(s, plan.id, plan.dose)
    case 'oxygen': return setOxygen(s, plan.id)
    case 'toggle': return toggle(s, plan.id)
    case 'procedure': return startProcedure(s, plan.id)
    case 'test': return runTest(s, plan.id)
  }
}

function give(s: SimState, id: DrugId, dose: number, route: RouteId): boolean {
  const drug = drugById(id), b = s.body
  const halfAbs = drug.routes[route]
  if (halfAbs === undefined || !(dose > 0)) return false
  const guided = s.mode === 'guided'
  if (route === 'oral' && s.v.awake < 0.5) {
    if (guided) { say(s, 'warn', [line('Stop. The patient is too drowsy to swallow safely.'), line('Anything by mouth now can go into the lungs. Use a vein or a muscle instead.')]); return false }
    b.aspiration = clamp(b.aspiration + 0.15, 0, 0.4)
    harm(s, 'oral_drowsy', 100, line('Something was given by mouth to a patient too drowsy to swallow.'))
    say(s, 'alarm', [line('The patient choked: most of it went into the lungs.')])
    dose *= 0.2
  }
  if (id === 'antibiotic_pen' && s.profile.allergies.includes('penicillin')) {
    if (guided) { say(s, 'warn', [line('Stop. The record shows a penicillin allergy.'), line('Choose the antibiotic that is not a penicillin.')]); return false }
    b.allergen = Math.min(1.5, b.allergen + 1)
    harm(s, 'allergy_drug', 150, line('A penicillin antibiotic was given to a patient allergic to penicillin.'))
  }
  const label = line('{amount} {unit} of {drug} ({route})', { amount: String(dose), unit: drug.unit, drug: drug.label, route: ROUTES[route] })
  record(s, 'drug', id, line(drug.label))
  say(s, 'action', [line('Gave {amount} {unit} of {drug} ({route}).', label.params), ...(guided && once(s, `what:${id}`) ? [line(drug.what), line(drug.caution)] : [])])

  if (id === 'glucose_oral' || id === 'meal' || id === 'dextrose') b.sugar.push({ grams: dose * (id === 'dextrose' ? 1.3 : id === 'meal' ? 0.6 : 1), halfMin: halfAbs })
  else if (id === 'glucagon') {
    const fresh = b.glucagonAt === null || s.t - b.glucagonAt > 3 * HOUR
    b.sugar.push({ grams: dose * 14 * (fresh ? 1 : 0.2) * (1 - clamp(b.damage.liver, 0, 1)), halfMin: halfAbs })
    b.glucagonAt = s.t
  } else if (id === 'acetylcysteine') {
    if (b.toxAt !== null && b.antidoteAt === null) { b.antidoteAt = s.t; say(s, 'good', [line('The antidote is running, {hours} hours after the overdose.', { hours: num((s.t - b.toxAt) / HOUR, 1) })]) }
  } else {
    const level = s.drugs[id] ?? (s.drugs[id] = { depot: 0, body: 0, halfAbs })
    level.depot += dose
    level.halfAbs = halfAbs
    if (id === 'paracetamol') b.paracetamol.push({ t: s.t, mgPerKg: dose / s.profile.weightKg })
  }
  s.reports.push({ at: s.t + drug.reportMin * MIN, since: s.t, label: line(drug.label), before: { ...s.v } })
  return true
}

function infuse(s: SimState, id: FluidId, dose: number): boolean {
  const fluid = fluidById(id)
  if (!(dose > 0)) return false
  const ml = dose * fluid.mlPerDose
  s.care.infusions.push({ kind: id, left: ml, rate: ml / fluid.minutes })
  record(s, 'fluid', id, line(fluid.label))
  say(s, 'action', [line('Started {amount} {unit} of {fluid}.', { amount: String(dose), unit: fluid.unit, fluid: fluid.label }), ...(s.mode === 'guided' && once(s, `what:${id}`) ? [line(fluid.what), line(fluid.caution)] : [])])
  s.reports.push({ at: s.t + (fluid.minutes + 5) * MIN, since: s.t, label: line(fluid.label), before: { ...s.v } })
  return true
}

function setOxygen(s: SimState, id: OxygenId): boolean {
  if (s.care.oxygen === id) return false
  s.care.oxygen = id
  record(s, 'oxygen', id, line('Oxygen'))
  say(s, 'action', [id === 'air' ? line('Oxygen removed: breathing room air.') : line('Oxygen through: {device}.', { device: oxygenById(id).label })])
  if (id !== 'air') s.reports.push({ at: s.t + 4 * MIN, since: s.t, label: line('Oxygen'), before: { ...s.v } })
  return true
}

function toggle(s: SimState, id: ToggleId): boolean {
  const care = s.care, b = s.body, guided = s.mode === 'guided'
  const turningOn = !care[id]
  if (id === 'pressure') {
    if (turningOn && !b.woundOpen && b.bleedExternal === 0) { say(s, 'info', [line('There is no bleeding wound to press on.')]); return false }
    care.pressure = turningOn
    say(s, 'action', [line(turningOn ? 'Pressing firmly on the wound.' : 'Stopped pressing on the wound.')])
  } else if (id === 'bag') {
    if (turningOn && s.v.awake > 0.6 && !s.arrest) { say(s, 'info', [line('The patient is awake and breathing, and pushes the mask away.')]); return false }
    care.bag = turningOn
    say(s, 'action', [line(turningOn ? 'Giving breaths with the bag and mask.' : 'Stopped the bag and mask.')])
  } else if (id === 'cpr') {
    if (turningOn && !s.arrest) {
      if (guided) { say(s, 'warn', [line('Stop. The heart is beating.'), line('Chest compressions on a beating heart do nothing useful and can break ribs.')]); return false }
      b.ribs = true
      harm(s, 'cpr_beating', 60, line('Chest compressions were given to a patient whose heart was beating.'))
      say(s, 'warn', [line('The heart was beating: the compressions bruised the ribs for nothing.')])
      return false
    }
    care.cpr = turningOn
    care.cprSince = turningOn ? s.t : null
    say(s, 'action', [line(turningOn ? 'Chest compressions started.' : 'Chest compressions stopped.')])
  } else {
    if (turningOn && s.arrest) { say(s, 'info', [line('The heart has stopped: restart it before anything else.')]); return false }
    if (!turningOn && s.operation && procedureById(s.operation.id).needs === 'general') {
      if (guided) { say(s, 'warn', [line('Stop. The operation is not finished.'), line('Waking the patient now means they feel the rest of it.')]); return false }
      s.operation.anaesthetised = false
    }
    care.anaesthesia = turningOn
    if (turningOn) care.bag = false
    say(s, 'action', turningOn
      ? [line('The general anaesthetic is started.'), ...(guided && once(s, 'what:anaesthesia') ? [line('The patient sleeps and feels nothing, and a machine does the breathing. It lowers the blood pressure.')] : [])]
      : [line('The anaesthetic is stopped. The patient will wake over the next few minutes.')])
    if (turningOn && guided && s.v.volume / s.vol0 < 0.85 && once(s, 'empty-sleep')) say(s, 'warn', [line('The circulation is short of blood. The anaesthetic will drop the pressure further: keep fluid or blood running.')])
  }
  record(s, 'toggle', `${id}:${turningOn ? 'on' : 'off'}`, line(turningOn ? TOGGLES[id].on : TOGGLES[id].off))
  return true
}

function startProcedure(s: SimState, id: ProcedureId): boolean {
  const proc = procedureById(id), b = s.body, guided = s.mode === 'guided'
  if (s.operation) { say(s, 'info', [line('Another procedure is still in progress.')]); return false }
  if (s.arrest && id !== 'chest_drain') { say(s, 'info', [line('The heart has stopped: restart it before anything else.')]); return false }
  if ((id === 'washout' || id === 'stitch') && !b.woundOpen) { say(s, 'info', [line('There is no open wound to treat.')]); return false }
  if (id === 'appendicectomy' && s.operated.includes('appendicectomy')) { say(s, 'info', [line('The appendix is already out.')]); return false }
  const fx = derive(s).fx
  const anaesthetised = s.care.anaesthesia
  const numbed = fx.numb >= 0.5 || anaesthetised
  if (proc.needs === 'general' && !anaesthetised) {
    if (guided) { say(s, 'warn', [line('Stop. The patient is awake.'), line('This operation needs a general anaesthetic first.')]); return false }
  } else if (proc.needs === 'local' && !numbed) {
    if (guided) { say(s, 'warn', [line('Not yet. Numb the wound first.'), line('Local anaesthetic around the wound makes this painless.')]); return false }
    harm(s, 'no_numbing', 60, line('A wound was treated without numbing it first.'))
    say(s, 'warn', [line('The wound is not numb: the patient feels all of it.')])
  }
  if (guided && id === 'stitch' && !b.woundClean) { say(s, 'warn', [line('Not yet. Wash out the wound first.'), line('Closing a dirty wound seals the infection inside.')]); return false }
  s.operation = { id, startedAt: s.t, endsAt: s.t + proc.minutes * MIN, done: 0, controlled: false, anaesthetised, numbed, covered: fx.antibiotic >= 0.3 }
  if (id === 'laparotomy' && b.bleedInternal > 0) once(s, 'bleed-fixed')
  record(s, 'procedure', id, line(proc.label))
  say(s, 'action', [line('Started: {procedure}. It takes {minutes} minutes.', { procedure: proc.label, minutes: String(proc.minutes) })])
  return true
}

function runTest(s: SimState, id: TestId): boolean {
  const test = TESTS[id], v = s.v, b = s.body, d = derive(s)
  const lines: Line[] = [], finds: FindingId[] = []
  const vf = v.volume / s.vol0
  if (id === 'examine') {
    lines.push(line('Examination:'))
    lines.push(line(s.arrest ? 'No pulse and no breathing.' : s.care.depth > 0.5 ? 'Asleep under the anaesthetic.' : ['The patient is alert and talking.', 'The patient is drowsy but answers your voice.', 'The patient only groans when you press hard.', 'The patient does not respond at all.'][['Alert', 'Responds to voice', 'Responds only to pain', 'Unresponsive'].indexOf(avpu(v.awake))]))
    if (b.mast > 0.15) { lines.push(line('Skin: an itchy raised rash, flushed, with swollen lips and tongue.')); finds.push('allergy') }
    else if (b.damage.liver > 0.3) { lines.push(line('Skin and eyes: yellow.')); finds.push('liver') }
    else if (v.spo2 < 85) lines.push(line('Lips and fingertips: blue.'))
    else if (v.map < 70 || (vf < 0.85 && s.symp > 0.3)) { lines.push(line('Skin: pale, cold and clammy. The pulse at the wrist is weak and fast.')); finds.push('shock') }
    else if (v.glucose < 3.6) lines.push(line('Skin: sweaty and trembling.'))
    else if (v.temp >= 38) lines.push(line('Skin: hot and flushed.'))
    else lines.push(line('Skin: warm, dry and a normal colour.'))
    if (d.fx.opioidSed > 0.12 || d.fx.opioidResp > 0.2) { lines.push(line('Pupils: pinpoint.')); finds.push('opioid') }
    if (b.collapse > 0.3) {
      lines.push(line('Chest: no breath sounds on the left, and the left side hardly moves.'))
      if (b.tension > 0.3) lines.push(line('The windpipe is pushed to the right and the neck veins are full.'))
      finds.push('pneumothorax')
    } else if (d.bronch > 0.25) { lines.push(line('Chest: a wheeze on both sides, and breathing out takes a long time.')); if (b.mast < 0.15) finds.push('asthma') }
    else if (vf > 1.2 || b.aspiration > 0.05) lines.push(line('Chest: wet crackles at the bottom of both lungs.'))
    else lines.push(line('Chest: air moves well on both sides.'))
    if (b.focus === 'peritoneum' || b.focus === 'swab') { lines.push(line('Tummy: hard as a board and tender everywhere.')); finds.push('peritonitis') }
    else if (b.focus === 'appendix') { lines.push(line('Tummy: very tender low on the right. Letting go after pressing hurts even more.')); finds.push('appendicitis') }
    else if (b.bleedInternal > 0) { lines.push(line('Tummy: tender in the upper left and slowly swelling. A seat-belt bruise crosses it.')); finds.push('internal_bleeding') }
    else lines.push(line('Tummy: soft and not tender.'))
    if (b.woundOpen) lines.push(line(b.bleedExternal > 1 ? 'Forearm: a 4 cm cut, bleeding steadily.' : 'Forearm: a 4 cm cut. The bleeding has almost stopped.'))
    if (b.focus === 'wound' && b.infection > 0.1) { lines.push(line('The wound is red, hot, swollen and leaking pus.')); finds.push('infection') }
    else if (b.postOp && !b.woundOpen) lines.push(line('The repaired wound is clean and dry.'))
    if (v.glucose < 3.6 && !s.known.includes('low_sugar')) lines.push(line('Sweating and confusion can mean a low blood sugar: a finger-prick test will tell.'))
  } else if (id === 'finger_prick') {
    lines.push(line('Finger-prick blood sugar: {value} mmol/L (normal is about 4 to 8).', { value: num(v.glucose, 1) }))
    if (v.glucose < 4) finds.push('low_sugar')
  } else if (id === 'blood_test') {
    lines.push(line('Blood test results:'))
    lines.push(line('Haemoglobin {value} g/dL (normal is about 12 to 17). It carries the oxygen.', { value: num(v.hb, 1) }))
    lines.push(line('White cells {value} (normal is 4 to 11). They rise with infection.', { value: num(4 + 3 * (1 - b.inflammation) + 24 * b.inflammation, 1) }))
    lines.push(line('Lactate {value} mmol/L (normal is below 2). It rises when the organs are short of oxygen.', { value: num(v.lactate, 1) }))
    lines.push(line(b.damage.liver > 0.1 ? 'Liver tests: very high. The liver is being damaged.' : b.toxAt !== null ? 'Liver tests: normal so far. Paracetamol level: dangerously high.' : 'Liver tests: normal.'))
    if (b.damage.liver > 0.1 || b.toxAt !== null) finds.push('liver')
    if (b.inflammation > 0.3) finds.push('infection')
  } else if (id === 'ultrasound') {
    if (b.bleedInternal > 0) { lines.push(line('Ultrasound: free blood in the tummy, around the spleen.')); finds.push('internal_bleeding') }
    else if (b.focus === 'swab') { lines.push(line('Ultrasound: a pocket of pus around something left inside the tummy.')); finds.push('peritonitis', 'infection') }
    else if (b.focus === 'peritoneum') { lines.push(line('Ultrasound: infected fluid spread between the loops of bowel.')); finds.push('peritonitis') }
    else if (b.focus === 'appendix') { lines.push(line('Ultrasound: a swollen, inflamed appendix. It has not burst.')); finds.push('appendicitis') }
    else lines.push(line('Ultrasound of the tummy: normal.'))
  } else {
    if (b.collapse > 0.15) { lines.push(line('Chest X-ray: the left lung has collapsed and air fills the space around it.')); finds.push('pneumothorax') }
    else if (vf > 1.2) { lines.push(line('Chest X-ray: fluid in both lungs.')); finds.push('fluid_overload') }
    else if (b.aspiration > 0.05) lines.push(line('Chest X-ray: a patch of inflammation where something was breathed into the lung.'))
    else lines.push(line('Chest X-ray: clear lungs.'))
  }
  record(s, 'test', id, line(test.label))
  if (test.minutes === 0) { find(s, ...finds); say(s, 'result', lines) }
  else { say(s, 'action', [line('Requested: {test}. The result takes {minutes} minutes.', { test: test.label, minutes: String(test.minutes) })]); s.pending.push({ id, at: s.t + test.minutes * MIN, lines, finds }) }
  return true
}

/** Ask the assistant what to do next. Free in guided mode; it costs points in exam mode. */
export function hint(s: SimState) {
  if (s.dead) return
  const next = advise(s)[0]
  if (!next) return
  s.hints++
  say(s, 'hint', [line('Next: {step}', { step: next.line.text }), next.reason])
}

export interface TheatreResult { procedure: 'appendix' | 'laceration'; complications: string[]; done: string[] }
/**
 * The player did the operation by hand in the Operating theatre game. Its result is replayed on the twin:
 * the anaesthetic, the antibiotic and the washing happen only if the player did those steps, and every
 * complication of the game becomes real disease in the body model.
 */
export function applyTheatre(s: SimState, result: TheatreResult) {
  const b = s.body
  const did = (id: string) => result.done.includes(id)
  const went = (id: string) => result.complications.includes(id)
  const quiet = s.mode
  s.mode = 'exam'                                          // the theatre assistant has already coached these steps
  if (result.procedure === 'appendix') {
    if (did('a-induce') && !s.care.anaesthesia) act(s, { kind: 'toggle', id: 'anaesthesia' })
    if (did('a-antibiotic')) act(s, { kind: 'drug', id: went('allergy_reaction') ? 'antibiotic_pen' : 'antibiotic_alt', dose: went('allergy_reaction') ? 1200 : 1000, route: 'iv' })
    advance(s, 4 * MIN)
    if (act(s, { kind: 'procedure', id: 'appendicectomy' })) advance(s, procedureById('appendicectomy').minutes * MIN + DT)
    if (went('bleeding')) { const loss = Math.min(600, s.v.volume * 0.3); s.v.volume -= loss; b.lost += loss; harm(s, 'theatre:bleeding', 150, line('The appendix artery was cut before it was tied.')) }
    if (went('late_bleeding')) { b.bleedInternal = 7; harm(s, 'theatre:late_bleeding', 150, line('The tummy was closed without checking for bleeding.')) }
    if (went('stump_leak')) { b.focus = 'peritoneum'; b.infection = Math.max(b.infection, 0.35); harm(s, 'theatre:stump_leak', 150, line('The base of the appendix was not tied, so the bowel leaks.')) }
    else if (went('retained_swab')) { b.focus = 'swab'; b.infection = Math.max(b.infection, 0.05); harm(s, 'theatre:retained_swab', 300, line('A swab was left inside the patient.')) }
    if (s.care.anaesthesia && !s.dead) act(s, { kind: 'toggle', id: 'anaesthesia' })
  } else {
    if (did('l-anaesthetic')) act(s, { kind: 'drug', id: 'lidocaine', dose: 100, route: 'local' })
    if (went('latex_reaction')) { b.allergen = Math.min(1.5, b.allergen + 0.7); harm(s, 'theatre:latex', 150, line('Latex gloves were used on a patient with a latex allergy.')) }
    if (went('masked_nerve')) harm(s, 'theatre:nerve', 150, line('The wound was numbed before feeling and movement were checked.'))
    advance(s, 3 * MIN)
    if (did('l-irrigate') && did('l-explore')) { if (act(s, { kind: 'procedure', id: 'washout' })) advance(s, procedureById('washout').minutes * MIN + DT) }
    if (did('l-suture') && act(s, { kind: 'procedure', id: 'stitch' })) advance(s, procedureById('stitch').minutes * MIN + DT)
  }
  s.mode = quiet
  say(s, 'info', [line('Back from the operating theatre.'), line(result.complications.length ? 'What went wrong in theatre is now happening inside the twin. Watch the numbers.' : 'A clean operation. Now watch the recovery.')])
}

// ---- Trying a treatment on a copy of the twin first -----------------------------------------------------------

/** An independent copy of the twin, without the chart history, for trying something out. */
export function fork(s: SimState): SimState {
  const copy: SimState = JSON.parse(JSON.stringify({ ...s, history: [], log: [] }))
  copy.history = [{ ...s.history[s.history.length - 1], t: s.t }]
  return copy
}

export interface Outlook { v: Vitals; lowestSpo2: number; lowestMap: number; lowestGlucose: number; arrest: boolean; dead: boolean; refused: Line[] | null; events: Line[] }
export interface Forecast { minutes: number; now: Vitals; without: Outlook; with: Outlook }

function outlook(s: SimState, minutes: number, plan?: Plan): Outlook {
  const twin = fork(s)
  let refused: Line[] | null = null
  // The action follows the player's own mode, so a step the assistant would stop is reported as stopped.
  if (plan && !act(twin, plan)) refused = twin.log.at(-1)?.lines ?? [line('This cannot be done right now.')]
  twin.mode = 'exam'
  const from = twin.log.length
  let lowestSpo2 = twin.v.spo2, lowestMap = twin.v.map, lowestGlucose = twin.v.glucose, arrest = !!twin.arrest
  for (let passed = 0; passed < minutes * MIN && !twin.dead; passed += 30) {
    advance(twin, 30)
    lowestSpo2 = Math.min(lowestSpo2, twin.v.spo2); lowestMap = Math.min(lowestMap, twin.v.map); lowestGlucose = Math.min(lowestGlucose, twin.v.glucose)
    arrest ||= !!twin.arrest
  }
  const events = twin.log.slice(from).filter(event => event.tone === 'alarm' || event.tone === 'good' || event.tone === 'warn').map(event => event.lines[0])
  return { v: { ...twin.v }, lowestSpo2, lowestMap, lowestGlucose, arrest, dead: !!twin.dead, refused, events }
}

/** Run two copies of the twin forward: one with the planned action and one without. Nothing happens to the real twin. */
export function forecast(s: SimState, plan: Plan, minutes: number): Forecast {
  return { minutes, now: { ...s.v }, without: outlook(s, minutes), with: outlook(s, minutes, plan) }
}

// ---- Debrief ---------------------------------------------------------------------------------------------------

export type Grade = 'A' | 'B' | 'C' | 'D' | 'E' | 'F'
export interface Debrief {
  outcome: 'died' | 'out_of_danger' | 'unfinished'
  headline: string
  minutes: number
  score: number
  grade: Grade
  harms: SimState['harms']
  damage: { organ: string; percent: number }[]
  dangerMinutes: number
  painMinutes: number
  hints: number
  rows: { label: string; points: number }[]
  actions: { t: number; label: Line; changes: Line[] }[]
  /** What the twin goes through after the player leaves, with only the current treatment continuing. */
  after: { hours: number; died: boolean; arrest: boolean; events: { t: number; line: Line }[]; v: Vitals }
}

const ORGANS = { brain: 'Brain', heart: 'Heart', kidney: 'Kidneys', liver: 'Liver' } as const

export function debrief(s: SimState): Debrief {
  const def = caseById(s.caseId)
  // What happens next: the twin runs on with nobody treating it.
  const twin = fork(s)
  twin.mode = 'exam'
  const from = twin.log.length
  const hours = def.followHours
  for (let passed = 0; passed < hours * HOUR && !twin.dead; passed += 5 * MIN) advance(twin, 5 * MIN, 30)
  const events = twin.log.slice(from).filter(event => event.tone === 'alarm' || event.tone === 'warn' || (event.tone === 'good' && /out of danger|beating again/.test(event.lines[0].text)))
    .map(event => ({ t: event.t, line: event.lines[0] })).slice(0, 12)
  const late = !s.dead && (!!twin.dead || twin.harms.some(item => item.key.startsWith('arrest') && !s.harms.some(mine => mine.key === item.key)))

  const rows: Debrief['rows'] = []
  const add = (label: string, points: number) => { if (points) rows.push({ label, points }) }
  for (const item of s.harms) add(item.text.text, -item.points)
  const damage = (Object.entries(s.body.damage) as [keyof typeof ORGANS, number][]).filter(([, value]) => value >= 0.05).map(([organ, value]) => ({ organ: ORGANS[organ], percent: Math.round(value * 100) }))
  add('Lasting organ damage', -Math.round(300 * Object.values(s.body.damage).reduce((a, x) => a + x, 0)))
  add('Time in danger (low oxygen or blood pressure)', -Math.min(150, Math.round(s.tally.danger / 20)))
  add('Time left in severe pain', -Math.min(100, Math.round(s.tally.pain / 60)))
  add('Hints', -s.hints * (s.mode === 'guided' ? 10 : 40))
  if (late) add(twin.dead ? 'The patient died after you left' : 'The heart stopped after you left', twin.dead ? -400 : -200)
  else if (s.outcome && twin.log.slice(from).some(event => event.tone === 'alarm' || event.tone === 'warn')) add('New trouble started after you left', -60)
  if (!s.dead && !s.outcome && s.caseId !== 'healthy') add('Left before the patient was out of danger', -150)
  let score = Math.max(0, 1000 + rows.reduce((a, row) => a + row.points, 0))
  if (s.dead) score = Math.min(score, 200)
  const grade: Grade = s.dead ? 'F' : score >= 900 ? 'A' : score >= 750 ? 'B' : score >= 550 ? 'C' : score >= 300 ? 'D' : 'E'

  const actions = s.actions.filter(action => action.kind !== 'test').map((action, index, all) => {
    const until = all[index + 1]?.t ?? s.t
    const at = [...s.history].reverse().find(point => point.t <= Math.min(until, action.t + 20 * MIN)) ?? s.history[0]
    const after: Vitals = { ...action.before, hr: at.hr, sys: at.sys, dia: at.dia, spo2: at.spo2, rr: at.rr, temp: at.temp, glucose: at.glucose, pain: at.pain, awake: at.awake }
    return { t: action.t, label: action.label, changes: at.t > action.t ? changed(action.before, after) : [] }
  })
  const outcome = s.dead ? 'died' : s.outcome ? 'out_of_danger' : 'unfinished'
  const headline = s.dead ? 'The patient died' : late && s.outcome ? 'Out of danger when you left, but it did not last' : late ? (twin.dead ? 'The patient died after you left' : 'The heart stopped after you left') : s.outcome ? (s.harms.length ? 'The patient is out of danger, with harm along the way' : 'The patient is out of danger. Well done!') : s.caseId === 'healthy' ? 'Experiment finished' : 'You left before the patient was out of danger'
  return { outcome, headline, minutes: Math.round(s.t / MIN), score, grade, harms: s.harms, damage, dangerMinutes: Math.round(s.tally.danger / MIN), painMinutes: Math.round(s.tally.pain / MIN), hints: s.hints, rows, actions,
    after: { hours, died: !!twin.dead && !s.dead, arrest: late, events, v: { ...twin.v } } }
}

const BEST_KEY = 'humantwin.sim.best.v1'
export function loadBest(): Record<string, number> {
  try { const value = JSON.parse(localStorage.getItem(BEST_KEY) ?? '{}'); return value && typeof value === 'object' ? value : {} } catch { return {} }
}
export function saveBest(key: string, points: number) {
  const best = loadBest()
  if (points <= (best[key] ?? -1)) return false
  best[key] = points
  try { localStorage.setItem(BEST_KEY, JSON.stringify(best)) } catch { /* storage blocked */ }
  return true
}

/** Simulated clock as "2 h 05 min" parts, for the screen to translate. */
export function clockParts(seconds: number) {
  const total = Math.floor(seconds / MIN)
  return { days: Math.floor(total / 1440), hours: Math.floor((total % 1440) / 60), minutes: total % 60 }
}
