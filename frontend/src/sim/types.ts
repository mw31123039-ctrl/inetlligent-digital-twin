/**
 * Shared types for the "Twin simulator": a living virtual patient that reacts to medicines, fluids and operations.
 * The state is plain data (no classes, no functions) so it can be copied to try a treatment on a fork first.
 * A simplified teaching model: the numbers are illustrative, not a dosing guide and not validated physiology.
 */
export type Sex = 'male' | 'female'
export type AllergyId = 'penicillin' | 'latex'
export type Mode = 'guided' | 'exam'
export type CaseId = 'healthy' | 'appendicitis' | 'laceration' | 'trauma' | 'anaphylaxis' | 'asthma' | 'opioid' | 'hypo' | 'pneumothorax'
export type RouteId = 'oral' | 'iv' | 'im' | 'sc' | 'inhaled' | 'local'
export type DrugId = 'paracetamol' | 'ibuprofen' | 'morphine' | 'opioid_sr' | 'naloxone' | 'adrenaline' | 'salbutamol' | 'antibiotic_pen' | 'antibiotic_alt'
  | 'insulin' | 'glucose_oral' | 'meal' | 'dextrose' | 'glucagon' | 'beta_blocker' | 'atropine' | 'txa' | 'lidocaine' | 'acetylcysteine' | 'furosemide' | 'prednisolone'
export type FluidId = 'saline' | 'blood'
export type OxygenId = 'air' | 'nasal' | 'mask' | 'reservoir'
export type ProcedureId = 'washout' | 'stitch' | 'appendicectomy' | 'laparotomy' | 'chest_drain'
export type ToggleId = 'pressure' | 'bag' | 'cpr' | 'anaesthesia'
export type TestId = 'examine' | 'finger_prick' | 'blood_test' | 'ultrasound' | 'xray'
export type Focus = 'none' | 'appendix' | 'peritoneum' | 'wound' | 'swab'
export type FindingId = 'wound' | 'appendicitis' | 'peritonitis' | 'internal_bleeding' | 'pneumothorax' | 'allergy' | 'asthma' | 'opioid' | 'low_sugar' | 'infection' | 'shock' | 'fluid_overload' | 'liver'
export type Tone = 'info' | 'action' | 'result' | 'good' | 'hint' | 'warn' | 'alarm'

/** English text with {placeholders}. Parameter values are English too and are translated separately by the screen. */
export interface Line { text: string; params?: Record<string, string> }
export interface SimEvent { id: number; t: number; tone: Tone; lines: Line[] }

export interface Profile {
  name: string
  age: number
  sex: Sex
  weightKg: number
  restingHr: number
  sys: number
  dia: number
  rr: number
  spo2: number
  temp: number
  glucose: number
  hb: number
  allergies: AllergyId[]
  /** Where the resting values came from: a written case, or the user's own Apple Health export. */
  source: 'case' | 'apple-health'
}

/** What the monitor and the laboratory can measure. */
export interface Vitals {
  hr: number; sys: number; dia: number; map: number
  rr: number; spo2: number; paco2: number
  temp: number; glucose: number; pain: number
  /** Consciousness from 1 (alert) to 0 (unresponsive). */
  awake: number
  lactate: number; hb: number
  /** Circulating blood volume in mL and heart output in L/min. */
  volume: number; co: number
}

/** Hidden disease state. The player discovers it by examining and testing. */
export interface Pathology {
  bleedExternal: number
  bleedInternal: number
  /** Total blood lost so far, mL. */
  lost: number
  /** Salt-water still due to seep out of the circulation, mL. */
  leakable: number
  infection: number
  inflammation: number
  focus: Focus
  /** Pressure building inside an inflamed appendix; it bursts at 1. */
  rupture: number
  allergen: number
  mast: number
  bronch: number
  bronchTrigger: number
  fatigue: number
  collapse: number
  tension: number
  lungLeak: boolean
  /** Glucose waiting to be absorbed, in grams, with its absorption half-time in minutes. */
  sugar: { grams: number; halfMin: number }[]
  woundOpen: boolean
  woundClean: boolean
  /** Hours for the leftover pain of an operation or a wound repair to halve, counted from `at`. */
  postOp: { at: number; pain: number } | null
  paracetamol: { t: number; mgPerKg: number }[]
  toxAt: number | null
  antidoteAt: number | null
  glucagonAt: number | null
  aspiration: number
  ribs: boolean
  damage: { brain: number; heart: number; kidney: number; liver: number }
}

export interface Care {
  oxygen: OxygenId
  pressure: boolean
  bag: boolean
  cpr: boolean
  cprSince: number | null
  anaesthesia: boolean
  /** Depth of anaesthesia from 0 (awake) to 1 (asleep, breathing by machine). */
  depth: number
  infusions: { kind: FluidId; left: number; rate: number }[]
  chestDrain: boolean
}

export interface DrugLevel { depot: number; body: number; halfAbs: number }
export interface Operation { id: ProcedureId; startedAt: number; endsAt: number; done: number; controlled: boolean; anaesthetised: boolean; numbed: boolean; covered: boolean }
export interface Harm { key: string; t: number; points: number; text: Line }
export interface ActionRecord { t: number; kind: 'drug' | 'fluid' | 'oxygen' | 'toggle' | 'procedure' | 'test'; id: string; label: Line; before: Vitals }
export interface Sample { t: number; hr: number; sys: number; dia: number; spo2: number; rr: number; temp: number; glucose: number; pain: number; awake: number }

export interface SimState {
  caseId: CaseId
  mode: Mode
  profile: Profile
  /** Simulated seconds since the case started. */
  t: number
  /** Resting blood volume (mL) and the oxygen-exchange factor that reproduces the resting saturation. */
  vol0: number
  mismatch0: number
  v: Vitals
  /** The body's emergency drive (fight or flight): -0.25 calm … 1 maximal. */
  symp: number
  body: Pathology
  care: Care
  drugs: Partial<Record<DrugId, DrugLevel>>
  operation: Operation | null
  operated: ProcedureId[]
  arrest: { at: number; cause: Line } | null
  dead: { at: number; cause: Line } | null
  /** Seconds the pressure or oxygen has been too low, or the carbon dioxide too high, to keep the heart beating. */
  strain: { pressure: number; oxygen: number; co2: number }
  /** When the heart was last restarted, if ever. */
  restartedAt: number | null
  stableSince: number | null
  outcome: { at: number } | null
  known: FindingId[]
  pending: { id: TestId; at: number; lines: Line[]; finds: FindingId[] }[]
  reports: { at: number; label: Line; since: number; before: Vitals }[]
  log: SimEvent[]
  shown: string[]
  alarms: Record<string, boolean>
  harms: Harm[]
  actions: ActionRecord[]
  hints: number
  /** Seconds spent with dangerously low oxygen or blood pressure, and seconds awake in severe pain. */
  tally: { danger: number; pain: number }
  history: Sample[]
  sampleEvery: number
  nextId: number
}

/** What the body figure shows. Hidden disease appears only once the player has found it. */
export interface BodyView {
  hr: number
  rr: number
  skin: 'normal' | 'pale' | 'blue' | 'flushed' | 'grey'
  eyes: 'open' | 'drowsy' | 'closed'
  grimace: boolean
  swollen: boolean
  rash: boolean
  sweat: boolean
  wound: 'none' | 'bleeding' | 'open' | 'closed'
  pressing: boolean
  oxygen: OxygenId
  bag: boolean
  tube: boolean
  cpr: boolean
  drip: 'none' | 'saline' | 'blood'
  drain: boolean
  /** How much of the left lung is drawn collapsed (0 when not yet found). */
  lung: number
  airway: boolean
  appendix: 'none' | 'inflamed' | 'burst'
  bleedInside: boolean
  heartStopped: boolean
  operating: boolean
}
