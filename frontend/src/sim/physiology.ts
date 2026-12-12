/**
 * The body model of the twin simulator: circulation, breathing, temperature, sugar, pain, consciousness, infection,
 * allergy, bleeding and how medicines act on them. Pure arithmetic: no text, no timers, no randomness.
 *
 * Method: every 5 simulated seconds `derive` works out where each vital sign is heading from its causes
 * (blood volume, medicines in the body, disease), and `step` moves the body toward it at a realistic pace.
 * `derive` also names each cause, which is what lets the assistant explain "why is the heart rate 128?".
 *
 * A simplified teaching model with illustrative constants. It is not validated physiology and not a dosing guide.
 */
import { oxygenById } from './drugs'
import type { DrugId, SimState, Vitals } from './types'

export const DT = 5
const MIN = 60
const HOUR = 3600

export type Cause = 'reflex' | 'fever' | 'pain' | 'low_oxygen' | 'low_sugar' | 'blood_loss' | 'extra_fluid' | 'allergy' | 'infection' | 'anaesthetic' | 'collapsed_lung'
  | 'airway' | 'opioid' | 'adrenaline' | 'salbutamol' | 'beta_blocker' | 'atropine' | 'lidocaine' | 'acid' | 'low_bp' | 'high_co2' | 'tiredness' | 'liver' | 'heart_damage'
  | 'fluid_in_lungs' | 'appendix' | 'peritonitis' | 'wound' | 'wound_infection' | 'operation' | 'after_operation' | 'internal_bleeding' | 'ribs' | 'ventilator' | 'bag' | 'oxygen' | 'insulin' | 'stopped_heart'
export type Parts = Partial<Record<Cause, number>>

export const clamp = (x: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, x))
const lag = (now: number, target: number, dt: number, tau: number) => target + (now - target) * Math.exp(-dt / tau)
const hill = (c: number, ec50: number, n = 1) => { if (c <= 0) return 0; const a = c ** n; return a / (a + ec50 ** n) }
/** 1 at `full` and above, falling in a straight line to `floor` at `none`. */
const ramp = (x: number, none: number, full: number, floor = 0) => floor + (1 - floor) * clamp((x - none) / (full - none), 0, 1)
/** Oxygen saturation (0..1) from the oxygen pressure in arterial blood (mmHg): Severinghaus' equation. */
export const saturation = (pao2: number) => { const p = Math.max(pao2, 1); return 1 / (1 + 23400 / (p ** 3 + 150 * p)) }
/** The oxygen pressure that gives a saturation (inverse of `saturation`, by bisection). */
export function pressureFor(sat: number) {
  let lo = 20, hi = 600
  for (let i = 0; i < 40; i++) { const mid = (lo + hi) / 2; if (saturation(mid) < sat) lo = mid; else hi = mid }
  return (lo + hi) / 2
}

/** How strongly each medicine is acting right now, from 0 (nothing) to 1 (maximal). */
export interface Effects {
  paracetamol: number; ibuprofen: number
  opioidPain: number; opioidResp: number; opioidSed: number
  /** Adrenaline's push on the heart and vessels, and (at far lower doses) its rescue action on allergy and airways. */
  adrenaline: number; adrRescue: number; salbutamol: number; betaBlock: number; atropine: number
  antibiotic: number; txa: number; insulin: number; numb: number; lidoTox: number; diuretic: number; steroid: number
}
export function effects(s: SimState): Effects {
  const kg = s.profile.weightKg
  const c = (id: DrugId) => (s.drugs[id]?.body ?? 0) / kg
  // Naloxone competes with opioids at the same receptor: the more naloxone, the weaker every opioid acts.
  const opioid = (c('morphine') + c('opioid_sr')) / (1 + c('naloxone') / 0.0008)
  return {
    paracetamol: hill(c('paracetamol'), 6), ibuprofen: hill(c('ibuprofen'), 3),
    opioidPain: hill(opioid, 0.05), opioidResp: hill(opioid, 0.25, 2), opioidSed: hill(opioid, 0.32, 2),
    adrenaline: hill(c('adrenaline'), 0.006, 2), adrRescue: hill(c('adrenaline'), 0.0025), salbutamol: hill(c('salbutamol'), 0.02), betaBlock: hill(c('beta_blocker'), 0.07), atropine: hill(c('atropine'), 0.007),
    antibiotic: Math.max(hill(c('antibiotic_alt'), 3), hill(c('antibiotic_pen'), 3)), txa: hill(c('txa'), 7), insulin: hill(c('insulin'), 0.028),
    numb: hill(s.drugs.lidocaine?.depot ?? 0, 15), lidoTox: hill(c('lidocaine'), 4, 3), diuretic: hill(c('furosemide'), 0.3), steroid: hill(c('prednisolone'), 0.2),
  }
}

export interface Derived {
  fx: Effects
  feverDeg: number
  sepsis: number
  mast: number
  bronch: number
  /** Blood filling the heart relative to rest, and how much the heart pumps per beat relative to rest. */
  filling: number; preload: number; stroke: number
  /** Beats per minute added (or removed) by each cause, beyond the resting rate. */
  hrParts: Parts
  /** Factor on blood pressure from each cause (0.7 = lowers it by 30%). */
  bpParts: Parts
  symp: number; hr: number; map: number; sys: number; dia: number; co: number
  /** Factor on the breathing rate from each cause. */
  rrParts: Parts
  rr: number; vent: number; fio2: number; paco2: number
  /** Percentage points of oxygen saturation lost to (or gained from) each cause. */
  spo2Parts: Parts
  spo2: number
  tempParts: Parts; temp: number
  painParts: Parts; relief: number; pain: number
  awakeParts: Parts; awake: number
  /** Oxygen delivered to the organs relative to rest. */
  delivery: number
}

const BARO_GAIN = 5
const SYMP_MIN = -0.25

/** How well the heart fills for a given amount of blood returning to it (1 = at rest). */
const fill = (f: number) => (f >= 1 ? Math.min(1.12, 1 + (f - 1) * 0.6) : clamp((f - 0.5) / 0.5, 0, 1) ** 0.9)

/**
 * Where every vital sign is heading right now, with the causes named. Does not change the state.
 * `detail` adds the cause-by-cause breakdown of blood pressure, oxygen and pain that the assistant shows;
 * the engine's own time steps skip it because it is the slow part.
 */
export function derive(s: SimState, detail = true): Derived {
  const p = s.profile, b = s.body, v = s.v, care = s.care
  const fx = effects(s)
  const map0 = p.dia + (p.sys - p.dia) / 3
  const depth = care.depth
  const feverDeg = Math.max(0, v.temp - (p.temp + 0.3))
  const sepsis = clamp((b.inflammation - 0.45) / 0.55, 0, 1)
  const mast = b.mast * (1 - 0.85 * fx.adrRescue)
  const asthmatic = b.bronchTrigger > 0 || b.bronch > 0.05
  const bronch = clamp(b.bronch * (1 - 0.8 * fx.salbutamol) * (1 - 0.6 * fx.adrRescue) + fx.betaBlock * (asthmatic ? 0.35 : 0.05) + 0.5 * mast, 0, 1)

  // ---- Circulation -------------------------------------------------------------------------------------------
  const vf = v.volume / s.vol0
  const pooling = { allergy: 1 - 0.25 * mast, infection: 1 - 0.12 * sepsis, anaesthetic: 1 - 0.08 * depth, collapsed_lung: 1 - 0.5 * b.tension }
  const pooled = pooling.allergy * pooling.infection * pooling.anaesthetic * pooling.collapsed_lung
  const filling = vf * pooled
  const preload = fill(filling)
  const lateSepsis = clamp((sepsis - 0.6) / 0.4, 0, 1)
  const squeeze = { adrenaline: 1 + 0.4 * fx.adrenaline, beta_blocker: 1 - 0.25 * fx.betaBlock, infection: 1 - 0.3 * lateSepsis, heart_damage: 1 - 0.6 * b.damage.heart, anaesthetic: 1 - 0.1 * depth, lidocaine: 1 - 0.5 * fx.lidoTox }
  const tone = { allergy: 1 - 0.5 * mast, infection: 1 - 0.35 * sepsis, anaesthetic: 1 - 0.2 * depth, fever: 1 - 0.07 * feverDeg, adrenaline: 1 + 0.6 * fx.adrenaline, opioid: 1 - 0.08 * fx.opioidSed, lidocaine: 1 - 0.2 * fx.lidoTox }
  const inotropy = squeeze.adrenaline * squeeze.beta_blocker * squeeze.infection * squeeze.heart_damage * squeeze.anaesthetic * squeeze.lidocaine
  const vaso = tone.allergy * tone.infection * tone.anaesthetic * tone.fever * tone.adrenaline * tone.opioid * tone.lidocaine

  const hrParts: Parts = {
    fever: 11 * feverDeg,
    pain: 1.6 * Math.max(0, v.pain - 2),
    low_oxygen: clamp((92 - v.spo2) * 1.2, 0, 30),
    low_sugar: clamp((3.6 - v.glucose) * 12, 0, 25),
    airway: 38 * bronch,
    salbutamol: 25 * fx.salbutamol, adrenaline: 30 * fx.adrRescue + 30 * fx.adrenaline, atropine: 35 * fx.atropine,
    opioid: -8 * fx.opioidSed, anaesthetic: -5 * depth, lidocaine: -30 * fx.lidoTox,
    reflex: 0, beta_blocker: 0,
  }
  const added = hrParts.fever! + hrParts.pain! + hrParts.low_oxygen! + hrParts.low_sugar! + hrParts.airway! + hrParts.salbutamol! + hrParts.adrenaline! + hrParts.atropine! + hrParts.opioid! + hrParts.anaesthetic! + hrParts.lidocaine!
  // The rate cannot rise without limit: it flattens toward the maximum for the patient's age.
  const room = Math.max(15, 208 - 0.7 * p.age - p.restingHr)
  const reflexGain = 0.9 * (1 - 0.5 * fx.betaBlock), blocked = 1 - 0.2 * fx.betaBlock
  const hrAt = (symp: number) => {
    const over = (p.restingHr * (1 + reflexGain * symp) + added) * blocked - p.restingHr
    return Math.max(25, p.restingHr + (over > 0 ? room * Math.tanh(over / room) : over))
  }
  const strokeAt = (hr: number) => preload * inotropy * (hr > 150 ? 1 - (hr - 150) / 220 : 1)      // a racing heart has less time to fill
  const mapAt = (symp: number, hr: number) => {
    const raw = map0 * (hr / p.restingHr) * strokeAt(hr) * (1 + 0.5 * symp) * vaso
    return raw > 140 ? 140 + 40 * Math.tanh((raw - 140) / 40) : raw      // arteries cannot hold a limitless pressure
  }
  // The pressure reflex: the further the pressure falls below its set point, the harder the body drives the heart and vessels.
  // Distress (pain, struggling to breathe, low sugar) raises the pressure the body aims for, so the heart is not reined in.
  const distress = (hrParts.pain! + hrParts.airway! + hrParts.low_oxygen! + hrParts.low_sugar!) / 100
  const setPoint = map0 * (1 + 0.5 * Math.min(0.5, distress))
  const sympMax = clamp(1 - 0.45 * depth - 0.2 * fx.opioidSed, 0.2, 1)
  const wanted = (symp: number) => clamp(BARO_GAIN * (setPoint - mapAt(symp, hrAt(symp))) / setPoint, SYMP_MIN, sympMax)
  let lo = SYMP_MIN, hi = sympMax
  if (lo - wanted(lo) >= 0) hi = lo
  else if (hi - wanted(hi) <= 0) lo = hi
  else for (let i = 0; i < 16; i++) { const mid = (lo + hi) / 2; if (mid - wanted(mid) < 0) lo = mid; else hi = mid }
  const symp = (lo + hi) / 2

  // The state's own drive lags behind the target, so the numbers below use what the body is doing now.
  let hr = hrAt(s.symp), stroke = strokeAt(hr), map = mapAt(s.symp, hr)
  hrParts.reflex = p.restingHr * reflexGain * s.symp
  hrParts.beta_blocker = -0.2 * fx.betaBlock * (p.restingHr + hrParts.reflex + added)
  const beating = { hr, stroke }
  if (s.arrest) {
    // No heartbeat. Chest compressions move a little blood if there is blood to move.
    hr = 0
    stroke = care.cpr ? 0.28 * preload : 0
    map = care.cpr ? 10 + 24 * preload * Math.min(1.3, vaso) : 0
  }
  const pulse = (p.sys - p.dia) * clamp(stroke, 0, 1.4) * clamp(vaso, 0.5, 1.6) ** -0.25
  const co = s.arrest ? 5 * stroke : 5 * (hr / p.restingHr) * stroke

  const bpParts: Parts = {}
  if (detail) {
    const share = (cause: Cause, factor: number) => { bpParts[cause] = (bpParts[cause] ?? 1) * factor }
    share(vf < 1 ? 'blood_loss' : 'extra_fluid', fill(vf))
    // The fall in filling from pooled blood is split between its causes in proportion to their size.
    const pooledEffect = fill(vf) > 0 ? preload / fill(vf) : 1
    for (const [cause, factor] of Object.entries(pooling) as [Cause, number][]) if (factor < 1 && pooled < 1) share(cause, pooledEffect ** (Math.log(factor) / Math.log(pooled)))
    for (const group of [squeeze, tone]) for (const [cause, factor] of Object.entries(group) as [Cause, number][]) share(cause, factor)
    bpParts.reflex = (beating.hr / p.restingHr) * (1 + 0.5 * s.symp) * (beating.stroke / (preload * inotropy || 1))
    if (s.arrest) bpParts.stopped_heart = 0
  }

  // ---- Breathing and oxygen ----------------------------------------------------------------------------------
  const acid = clamp((v.lactate - 2) / 8, 0, 1)
  const rrParts: Parts = {
    fever: 1 + 0.07 * feverDeg, pain: 1 + 0.025 * Math.max(0, v.pain - 2), acid: 1 + 0.6 * acid,
    low_oxygen: 1 + clamp((93 - v.spo2) * 0.035, 0, 0.7) * (1 - 0.8 * fx.opioidResp), airway: 1 + 0.9 * bronch, collapsed_lung: 1 + 0.7 * b.collapse,
    low_bp: 1 + 0.5 * clamp((70 - v.map) / 40, 0, 1),
    opioid: 1 - 0.75 * fx.opioidResp, tiredness: 1 - 0.5 * b.fatigue, lidocaine: 1 - 0.5 * fx.lidoTox,
    low_sugar: ramp(v.glucose, 0.4, 1, 0.6), high_co2: ramp(v.paco2, 125, 95, 0.5),
  }
  const drive = rrParts.fever! * rrParts.pain! * rrParts.acid! * rrParts.low_oxygen! * rrParts.airway! * rrParts.collapsed_lung! * rrParts.low_bp! * rrParts.opioid! * rrParts.tiredness! * rrParts.lidocaine! * rrParts.low_sugar! * rrParts.high_co2!
  let rr = clamp(p.rr * drive, 0, 46)
  const depthOfBreath = (rr > p.rr ? (p.rr / rr) ** 0.5 : 1) * (1 - 0.45 * fx.opioidResp) * (1 - 0.5 * mast) * (1 - 0.6 * b.fatigue) * (1 - 0.35 * bronch ** 2) * (v.awake < 0.25 ? 0.8 : 1)
  let vent = (rr / p.rr) * depthOfBreath
  const machine = care.anaesthesia || depth > 0.5
  if (machine) { rr = 14; vent = 1.05; rrParts.ventilator = 1 }
  else if (care.bag) { rr = Math.max(rr, 12); vent = Math.max(vent, 0.95); rrParts.bag = 1 }
  else if (s.arrest) { rr = 0; vent = 0; rrParts.stopped_heart = 0 }
  const paco2 = clamp(40 * (1 + 0.1 * feverDeg) / Math.max(vent, 0.04), 18, 140)
  const fio2 = Math.max(oxygenById(care.oxygen).fio2, machine ? 0.5 : 0.21)
  const narrowed = 1 - 0.6 * bronch ** 1.3
  const shuntParts = { collapsed_lung: 0.3 * b.collapse, fluid_in_lungs: clamp((vf - 1.22) * 1.6, 0, 0.3) + b.aspiration, infection: 0.18 * clamp((sepsis - 0.5) / 0.5, 0, 1) }
  const shunt = clamp(shuntParts.collapsed_lung + shuntParts.fluid_in_lungs + shuntParts.infection, 0, 0.7)
  const sat = (f: number, co2: number, match: number, mixed: number) => 100 * (saturation(Math.max(12, (f * 713 - co2 * 1.25 - 5) * s.mismatch0 * match)) * (1 - mixed) + 0.65 * mixed)
  const spo2 = sat(fio2, v.paco2, narrowed, shunt)
  const spo2Parts: Parts = {}
  if (detail) {
    // Attribution: remove one cause at a time and see how much the saturation would improve.
    const without = (value: number) => { const gain = value - spo2; return Math.abs(gain) >= 0.5 ? -gain : 0 }
    spo2Parts.airway = without(sat(fio2, v.paco2, 1, shunt))
    for (const [cause, part] of Object.entries(shuntParts) as [Cause, number][]) if (part > 0) spo2Parts[cause] = without(sat(fio2, v.paco2, narrowed, shunt - part))
    if (v.paco2 > 46) spo2Parts[machine || care.bag ? 'high_co2' : fx.opioidResp > 0.15 ? 'opioid' : b.fatigue > 0.2 ? 'tiredness' : 'high_co2'] = without(sat(fio2, 40, narrowed, shunt))
    if (fio2 > 0.22) spo2Parts.oxygen = -without(sat(0.21, v.paco2, narrowed, shunt))
  }

  // ---- Temperature -------------------------------------------------------------------------------------------
  const antipyretic = Math.min(0.8, 0.6 * fx.paracetamol + 0.5 * fx.ibuprofen)
  const feverDrive = 3.4 * Math.min(1, b.inflammation * 1.6) ** 0.8
  const tempParts: Parts = { infection: feverDrive * (1 - antipyretic) }
  const temp = p.temp + tempParts.infection!

  // ---- Pain --------------------------------------------------------------------------------------------------
  const op = s.operation
  const hoursSinceOp = b.postOp ? (s.t - b.postOp.at) / HOUR : 0
  const sources = {
    appendix: b.focus === 'appendix' ? 4 + 9 * b.infection : 0,
    peritonitis: b.focus === 'peritoneum' ? 5.5 + 4.5 * b.infection : 0,
    wound: b.woundOpen ? 5 * (1 - 0.95 * fx.numb) : 0,
    wound_infection: b.focus === 'wound' || b.focus === 'swab' ? 2 + 12 * b.infection : 0,
    after_operation: b.postOp ? b.postOp.pain * 0.5 ** (hoursSinceOp / 30) * (1 - 0.6 * fx.numb) : 0,
    collapsed_lung: 7 * b.collapse,
    internal_bleeding: b.bleedInternal > 0 ? 6 : 0,
    ribs: b.ribs ? 5 : 0,
    operation: op && !op.anaesthetised && !op.numbed ? (op.id === 'appendicectomy' || op.id === 'laparotomy' ? 10 : 8) : 0,
  }
  let worst = 0, total = 0
  for (const key in sources) { const value = sources[key as keyof typeof sources]; if (value > 0.2) { total += value; if (value > worst) worst = value } }
  const raw = Math.min(10, worst + 0.3 * (total - worst))
  const relief = 1 - (1 - 0.3 * fx.paracetamol) * (1 - 0.3 * fx.ibuprofen) * (1 - 0.85 * fx.opioidPain)
  const pain = raw * (1 - relief) * (1 - depth) * (s.arrest ? 0 : 1)
  const painParts: Parts = {}
  if (detail) for (const [cause, value] of Object.entries(sources) as [Cause, number][]) if (value > 0.2) painParts[cause] = (value / total) * raw

  // ---- Consciousness -----------------------------------------------------------------------------------------
  const awakeParts: Parts = {
    opioid: 1 - 0.95 * fx.opioidSed, low_oxygen: ramp(v.spo2, 55, 85), high_co2: ramp(v.paco2, 115, 70, 0.1), low_sugar: ramp(v.glucose, 1, 3.4),
    low_bp: ramp(v.map, 30, 55), anaesthetic: 1 - depth, lidocaine: 1 - 0.8 * fx.lidoTox, liver: 1 - clamp((b.damage.liver - 0.6) / 0.4, 0, 1),
  }
  const awake = s.arrest ? 0 : awakeParts.opioid! * awakeParts.low_oxygen! * awakeParts.high_co2! * awakeParts.low_sugar! * awakeParts.low_bp! * awakeParts.anaesthetic! * awakeParts.lidocaine! * awakeParts.liver!
  if (s.arrest) awakeParts.stopped_heart = 0

  const delivery = (co / 5) * (v.hb / p.hb) * (clamp(v.spo2, 0, 100) / p.spo2)
  return { fx, feverDeg, sepsis, mast, bronch, filling, preload, stroke, hrParts, bpParts, symp, hr, map, sys: map + (2 / 3) * pulse, dia: Math.max(0, map - pulse / 3), co,
    rrParts, rr, vent, fio2, paco2, spo2Parts, spo2, tempParts, temp, painParts, relief, pain, awakeParts, awake, delivery }
}

/** Move the medicines one step: absorption from where they were given, then removal from the body. */
function pharmacokinetics(s: SimState, dt: number, halfLife: (id: DrugId) => number) {
  for (const [id, level] of Object.entries(s.drugs) as [DrugId, NonNullable<SimState['drugs'][DrugId]>][]) {
    const absorbed = level.depot * (1 - Math.exp(-Math.LN2 * dt / (level.halfAbs * MIN)))
    level.depot -= absorbed
    level.body = level.body * Math.exp(-Math.LN2 * dt / (halfLife(id) * MIN)) + absorbed
    if (level.depot < 1e-6 && level.body < 1e-6) delete s.drugs[id]
  }
}

export interface StepNotes {
  perforated?: boolean
  arrested?: 'pressure' | 'oxygen' | 'acid' | 'heart' | 'liver'
  restarted?: boolean
  died?: 'brain' | 'liver' | 'heart'
  operationDone?: boolean
  bleedingControlled?: boolean
  /** Where the body was heading during this step (without the cause-by-cause detail). */
  derived: Derived
}

/**
 * Advance the body by `dt` simulated seconds (use DT). Returns the notable things that happened in this step;
 * the engine turns them into messages. Changes `s` in place.
 */
export function step(s: SimState, dt: number, halfLife: (id: DrugId) => number): StepNotes {
  const p = s.profile, b = s.body, v = s.v, care = s.care
  const dtMin = dt / MIN, dtHour = dt / HOUR
  const map0 = p.dia + (p.sys - p.dia) / 3

  pharmacokinetics(s, dt, halfLife)
  care.depth = lag(care.depth, care.anaesthesia ? 1 : 0, dt, care.anaesthesia ? 40 : 4 * MIN)
  const d = derive(s, false)
  const fx = d.fx
  const notes: StepNotes = { derived: d }

  // ---- Blood volume: bleeding, drips, seepage, the kidneys --------------------------------------------------
  const pressure = clamp(v.map / map0, 0, 1.4)
  const clotting = (1 - 0.35 * fx.txa) * (1 + 0.15 * fx.ibuprofen) * (1 + 0.5 * clamp((b.damage.liver - 0.4) / 0.6, 0, 1))
  const external = b.bleedExternal * pressure * (care.pressure ? 0.2 : 1) * clotting
  const internal = b.bleedInternal * pressure * clotting
  const surgical = s.operation ? (s.operation.id === 'laparotomy' ? 6 : s.operation.id === 'appendicectomy' ? 2.2 : 0.4) * pressure : 0
  const out = Math.min(v.volume, (external + internal + surgical) * dtMin)
  v.volume -= out
  b.lost += out
  b.bleedExternal *= Math.exp(-Math.LN2 * dtMin / (care.pressure ? 10 : 25))   // a skin wound clots by itself
  if (b.bleedExternal < 0.05) b.bleedExternal = 0
  const dilute = (ml: number, hbOfFluid = 0) => { if (ml <= 0) return; v.hb = (v.hb * v.volume + hbOfFluid * ml) / (v.volume + ml); v.volume += ml }
  const concentrate = (ml: number) => { const take = Math.min(ml, v.volume * 0.5); if (take <= 0) return; v.hb = Math.min(p.hb * 1.25, v.hb * v.volume / (v.volume - take)); v.volume -= take }
  for (const drip of care.infusions) {
    const give = Math.min(drip.left, drip.rate * dtMin)
    drip.left -= give
    if (drip.kind === 'blood') dilute(give, 19)
    else { dilute(give); b.leakable += 0.75 * give }
  }
  care.infusions = care.infusions.filter(drip => drip.left > 0.01)
  const seep = b.leakable * (1 - Math.exp(-dt / (35 * MIN)))
  b.leakable -= seep
  concentrate(seep)
  // Leaky vessels in a severe allergic reaction and in sepsis let plasma escape.
  concentrate((40 * d.mast + 2 * d.sepsis) * dtMin)
  if (v.volume < s.vol0) dilute(0.0025 * (s.vol0 - v.volume) * dtMin)        // tissue fluid slowly refills the circulation
  else concentrate(0.004 * (v.volume - s.vol0) * dtMin)                        // the kidneys pass the excess
  concentrate(9 * fx.diuretic * dtMin)

  // ---- Infection ---------------------------------------------------------------------------------------------
  const growth: Record<SimState['body']['focus'], [rate: number, ceiling: number, floor: number]> = { none: [0, 1, 0], appendix: [0.11, 0.36, 0.02], peritoneum: [s.operated.length ? 0.12 : 0.2, 1, 0], wound: [0.06, 0.32, 0], swab: [0.05, 0.6, 0.02] }
  const [rate, ceiling, floor] = growth[b.focus]
  const grow = b.focus === 'none' ? -0.06 * b.infection : rate * b.infection * (1 - b.infection / ceiling)
  b.infection = clamp(b.infection + (grow - 0.3 * fx.antibiotic * b.infection - 0.012 * b.infection) * dtHour, floor, 1)
  if (b.infection < 0.004 && (b.focus === 'wound' || b.focus === 'peritoneum')) { b.focus = 'none'; b.infection = 0 }
  if (b.focus === 'appendix') {
    b.rupture += dtHour * b.infection / 5.5
    if (b.rupture >= 1) { b.focus = 'peritoneum'; b.infection = Math.max(b.infection, 0.42); notes.perforated = true }
  }
  b.inflammation = lag(b.inflammation, Math.min(1, b.infection * 1.15), dt, 90 * MIN)

  // ---- Allergy, airways, lung --------------------------------------------------------------------------------
  // Adrenaline switches off the cells that release the allergy chemicals, so the reaction burns out sooner.
  b.allergen *= Math.exp(-Math.LN2 * dtMin * (1 + 4 * fx.adrRescue) / 30)
  const mastTarget = Math.min(1, b.allergen * 1.2) * (1 - 0.9 * fx.adrRescue)
  b.mast = lag(b.mast, mastTarget, dt, mastTarget > b.mast ? 150 : 6 * MIN)
  if (b.mast < 0.005 && b.allergen < 0.005) { b.mast = 0; b.allergen = 0 }
  // An asthma attack lasts a day or more by itself; a steroid settles the inflamed airways within hours.
  b.bronchTrigger *= Math.exp(-dt * (1 + 5 * fx.steroid) / (24 * HOUR))
  b.bronch = lag(b.bronch, b.bronchTrigger, dt, 8 * MIN)
  b.fatigue = clamp(b.fatigue + (d.bronch > 0.55 && !care.anaesthesia ? dt / (120 * MIN) : -dt / (60 * MIN)), 0, 1)
  if (b.lungLeak) b.collapse = lag(b.collapse, 1, dt, 20 * MIN)
  else b.collapse = lag(b.collapse, care.chestDrain ? 0.02 : 0, dt, care.chestDrain ? 5 * MIN : 20 * HOUR)
  b.tension = lag(b.tension, clamp((b.collapse - 0.62) / 0.33, 0, 1), dt, 60)
  b.aspiration = lag(b.aspiration, 0, dt, 36 * HOUR)

  // ---- Sugar -------------------------------------------------------------------------------------------------
  for (const dose of b.sugar) {
    const absorbed = dose.grams * (1 - Math.exp(-Math.LN2 * dtMin / dose.halfMin))
    dose.grams -= absorbed
    v.glucose += absorbed * 0.17
  }
  b.sugar = b.sugar.filter(dose => dose.grams > 0.01)
  const liverWorks = 1 - clamp((b.damage.liver - 0.4) / 0.6, 0, 1)
  const back = (p.glucose - v.glucose) * 0.02
  v.glucose = clamp(v.glucose + (back > 0 ? Math.min(0.035, back) * liverWorks : Math.max(-0.06, back)) * dtMin - 0.12 * fx.insulin * dtMin, 0.3, 40)

  // ---- Paracetamol and the liver -----------------------------------------------------------------------------
  b.paracetamol = b.paracetamol.filter(dose => s.t - dose.t < 24 * HOUR)
  if (b.toxAt === null && b.paracetamol.reduce((a, dose) => a + dose.mgPerKg, 0) > 150) b.toxAt = s.t
  if (b.toxAt !== null) {
    const hours = (s.t - b.toxAt) / HOUR
    const delay = b.antidoteAt === null ? Infinity : (b.antidoteAt - b.toxAt) / HOUR
    const unprotected = delay <= 10 ? 0 : delay <= 24 ? 0.5 : 1
    if (hours > 24 && hours < 110) b.damage.liver = clamp(b.damage.liver + unprotected * dtHour / 72, 0, 1)
  }

  // ---- Move the vital signs toward where they are heading ---------------------------------------------------
  s.symp = lag(s.symp, s.arrest ? 1 : d.symp, dt, 20)
  v.hr = lag(v.hr, d.hr, dt, 10)
  v.map = lag(v.map, d.map, dt, 10)
  v.sys = lag(v.sys, d.sys, dt, 10)
  v.dia = lag(v.dia, d.dia, dt, 10)
  v.co = d.co
  v.rr = lag(v.rr, d.rr, dt, 15)
  // Carbon dioxide builds up slowly when breathing fails (a few mmHg a minute) and clears faster.
  v.paco2 = d.paco2 > v.paco2 ? Math.min(d.paco2, v.paco2 + 4.5 * dtMin) : lag(v.paco2, d.paco2, dt, 90)
  const noFlow = s.arrest && !care.cpr
  v.spo2 = clamp(lag(v.spo2, noFlow ? 0 : d.spo2, dt, noFlow ? 90 : 45), 0, 100)
  v.temp = lag(v.temp, d.temp, dt, 40 * MIN)
  v.pain = lag(v.pain, d.pain, dt, 2 * MIN)
  v.awake = lag(v.awake, d.awake, dt, d.awake < v.awake ? 30 : 90)
  const lactate = restingLactate(d, v.map)
  v.lactate = lag(v.lactate, lactate, dt, lactate > v.lactate ? 12 * MIN : 45 * MIN)

  // ---- Organs short of oxygen --------------------------------------------------------------------------------
  const dmg = b.damage
  if (s.arrest) dmg.brain += dt / (care.cpr ? 40 * MIN : 8 * MIN)
  else {
    if (v.spo2 < 60) dmg.brain += ((60 - v.spo2) / 60) * dt / (10 * MIN)
    if (v.map < 40) dmg.brain += ((40 - v.map) / 40) * dt / (15 * MIN)
    if (v.glucose < 1.5) dmg.brain += ((1.5 - v.glucose) / 1.5) * dt / (3 * HOUR)
    if (v.map < 60) dmg.kidney += ((60 - v.map) / 60) * (1 + fx.ibuprofen) * dt / (2 * HOUR)
    if (d.delivery < 0.3) dmg.heart += ((0.3 - d.delivery) / 0.3) * dt / (30 * MIN)
    // Shock that goes on for hours wears the heart out, which deepens the shock.
    if (v.lactate > 3) dmg.heart += clamp((v.lactate - 3) / 6, 0, 1) * dt / (8 * HOUR)
    // Adrenaline into a vein of a beating heart: a surge in pressure and rhythm that strains it.
    if (fx.adrenaline > 0.6 && v.map > 125 && (s.restartedAt === null || s.t - s.restartedAt > 10 * MIN)) dmg.heart += dt / (25 * MIN)
  }
  for (const organ of ['brain', 'heart', 'kidney', 'liver'] as const) dmg[organ] = clamp(dmg[organ], 0, 1)

  // ---- The operation in progress -----------------------------------------------------------------------------
  const op = s.operation
  if (op) {
    op.done = clamp((s.t + dt - op.startedAt) / (op.endsAt - op.startedAt), 0, 1)
    if (!op.controlled && op.done >= 0.3) {
      op.controlled = true
      if (op.id === 'laparotomy' && b.bleedInternal > 0) { b.bleedInternal = 0; notes.bleedingControlled = true }
    }
    if (op.done >= 1) notes.operationDone = true
  }

  // ---- A stopped heart ---------------------------------------------------------------------------------------
  if (!s.arrest) {
    s.strain.pressure = v.map < 30 ? s.strain.pressure + dt : 0
    s.strain.oxygen = v.spo2 < 45 ? s.strain.oxygen + dt : 0
    s.strain.co2 = v.paco2 >= 120 ? s.strain.co2 + dt : 0
    if (dmg.liver >= 1) notes.arrested = 'liver'
    else if (dmg.heart >= 1) notes.arrested = 'heart'
    else if (s.strain.pressure >= 45) notes.arrested = 'pressure'
    else if (s.strain.oxygen >= 90) notes.arrested = 'oxygen'
    else if (s.strain.co2 >= 15 * MIN) notes.arrested = 'acid'
  } else {
    if (care.cpr) { care.cprSince ??= s.t } else care.cprSince = null
    const breaths = care.bag || care.anaesthesia
    if (care.cpr && breaths && s.t - (care.cprSince ?? s.t) >= 2 * MIN && dmg.liver < 1 && dmg.heart < 1) {
      // Would the heart hold a pressure and would the blood carry oxygen if it restarted now?
      const trial = structuredCloneLite(s)
      trial.arrest = null
      trial.symp = 1
      trial.v.spo2 = Math.max(trial.v.spo2, 80)
      const would = derive(trial, false)
      if (would.map >= 45 && would.spo2 >= 80 && v.paco2 < 100) notes.restarted = true
    }
    if (dmg.brain >= 1) notes.died = dmg.liver >= 1 ? 'liver' : dmg.heart >= 1 ? 'heart' : 'brain'
  }

  s.t += dt
  return notes
}

/** A cheap copy of only what `derive` reads, for the "would the heart restart?" question. */
function structuredCloneLite(s: SimState): SimState {
  return { ...s, v: { ...s.v }, body: s.body, care: s.care, drugs: s.drugs }
}

/** Lactate rises when the organs get too little oxygen, when the pressure is too low to feed them, and in sepsis. */
const restingLactate = (d: Derived, map: number) => 1 + 14 * Math.max(0, 0.75 - d.delivery) / 0.75 + 5 * clamp((55 - map) / 30, 0, 1) + 4 * d.sepsis

/** Put the vital signs where the body model says they belong right now (used once, when a case opens). */
export function settle(s: SimState) {
  for (let i = 0; i < 40; i++) {
    const d = derive(s, false), v = s.v
    s.symp = d.symp
    Object.assign(v, { hr: d.hr, map: d.map, sys: d.sys, dia: d.dia, co: d.co, rr: d.rr, spo2: d.spo2, temp: d.temp, pain: d.pain, awake: d.awake })
    v.lactate = restingLactate(d, v.map)
  }
}

/** The vital signs a healthy body of this profile rests at. */
export function restingVitals(s: Pick<SimState, 'profile' | 'vol0'>): Vitals {
  const p = s.profile
  return { hr: p.restingHr, sys: p.sys, dia: p.dia, map: p.dia + (p.sys - p.dia) / 3, rr: p.rr, spo2: p.spo2, paco2: 40, temp: p.temp, glucose: p.glucose, pain: 0, awake: 1, lactate: 1, hb: p.hb, volume: s.vol0, co: 5 }
}
