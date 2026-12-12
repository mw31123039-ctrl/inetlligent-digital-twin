/**
 * Patient cases for the twin simulator. Each case sets the hidden disease state; the body model does the rest.
 * Made-up patients. Daniel and Sara are the same patients as in the Operating theatre game.
 */
import type { Derived } from './physiology'
import type { CaseId, Profile, SimState } from './types'

export interface CaseDef {
  id: CaseId
  level: 1 | 2 | 3
  title: string
  summary: string
  patient: string
  record: string[]
  goal: string
  profile: Profile
  /** Simulated seconds that pass per real second when the case opens. */
  speed: number
  /** How long the "what happens next" projection of the debrief runs, in hours. */
  followHours: number
  setup(s: SimState): void
  /** True once the cause has been dealt with (the vital signs are checked separately). */
  resolved(s: SimState, d: Derived): boolean
}

const adult = (name: string, age: number, sex: Profile['sex'], weightKg: number, more: Partial<Profile> = {}): Profile =>
  ({ name, age, sex, weightKg, restingHr: 70, sys: 120, dia: 78, rr: 14, spo2: 98, temp: 36.8, glucose: 5.2, hb: sex === 'male' ? 14.8 : 13.4, allergies: [], source: 'case', ...more })

export const CASES: CaseDef[] = [
  {
    id: 'healthy', level: 1, title: 'A healthy adult', speed: 60, followHours: 120,
    summary: 'A free laboratory. Nothing is wrong: give any medicine, fluid or operation and watch what it does to a healthy body.',
    patient: 'Adam, 30, is well and resting.', record: ['No allergies', 'No illnesses', 'Takes no medicines'],
    goal: 'Explore freely. There is nothing to fix.',
    profile: adult('Adam', 30, 'male', 72, { restingHr: 66 }),
    setup() { /* nothing is wrong */ },
    resolved: () => false,
  },
  {
    id: 'laceration', level: 1, title: 'A cut on the forearm', speed: 10, followHours: 96,
    summary: 'A 4 cm cut from broken glass, still bleeding. Stop the bleeding, numb it, wash it and close it.',
    patient: 'Sara, 34, cut her forearm on a broken glass at home an hour ago.', record: ['Allergy: latex', 'No other illnesses', 'Tetanus vaccine: not sure when'],
    goal: 'The bleeding has stopped and the wound is closed.',
    profile: adult('Sara', 34, 'female', 62, { restingHr: 72, sys: 116, dia: 74, allergies: ['latex'] }),
    setup(s) { s.body.woundOpen = true; s.body.bleedExternal = 7; s.v.volume -= 120; s.body.lost = 120; s.known.push('wound') },
    resolved: s => !s.body.woundOpen && s.body.bleedExternal === 0,
  },
  {
    id: 'hypo', level: 1, title: 'Sweaty and confused', speed: 10, followHours: 8,
    summary: 'A woman with diabetes took her insulin and then missed lunch. She is sweating, shaking and not making sense.',
    patient: 'Hana, 58, has diabetes treated with insulin. Her family found her confused in the kitchen.', record: ['Diabetes: uses insulin', 'Took her usual insulin 2 hours ago', 'Has not eaten since breakfast', 'No allergies'],
    goal: 'The blood sugar is back to normal and stays there after the insulin wears off.',
    profile: adult('Hana', 58, 'female', 68, { restingHr: 74, sys: 128, dia: 80, glucose: 6.2 }),
    setup(s) { s.drugs.insulin = { depot: 24, body: 4, halfAbs: 50 }; s.v.glucose = 2.7 },
    // Safe only once the insulin has worn off, or slow food is on its way in to cover what is left of it.
    resolved: s => s.v.glucose >= 4.5 && ((s.drugs.insulin?.depot ?? 0) + (s.drugs.insulin?.body ?? 0) < 6 || s.body.sugar.reduce((a, dose) => a + dose.grams, 0) >= 10),
  },
  {
    id: 'asthma', level: 2, title: 'She cannot get her breath', speed: 10, followHours: 12,
    summary: 'A known asthmatic, wheezing and breathless after cleaning a dusty room. Her inhaler is empty.',
    patient: 'Noor, 27, has had asthma since childhood. She can only speak a few words at a time.', record: ['Asthma since childhood', 'Inhaler: empty', 'No allergies to medicines'],
    goal: 'The airways are open and she breathes easily.',
    profile: adult('Noor', 27, 'female', 60, { restingHr: 72, sys: 114, dia: 72 }),
    setup(s) { s.body.bronchTrigger = 0.76; s.body.bronch = 0.52 },
    resolved: (_s, d) => d.bronch < 0.33,
  },
  {
    id: 'anaphylaxis', level: 2, title: 'Swollen lips after a cake', speed: 5, followHours: 6,
    summary: 'A student with a peanut allergy ate a cake five minutes ago. Her lips are swelling and she feels faint.',
    patient: 'Lana, 19, is allergic to peanuts. She has an itchy rash, swollen lips and a wheeze.', record: ['Allergy: peanuts', 'Ate a cake 5 minutes ago', 'Otherwise healthy'],
    goal: 'The reaction is over and her blood pressure and breathing are normal.',
    profile: adult('Lana', 19, 'female', 58, { restingHr: 74, sys: 112, dia: 70 }),
    setup(s) { s.body.allergen = 1; s.body.mast = 0.3 },
    resolved: s => s.body.mast < 0.1,
  },
  {
    id: 'opioid', level: 2, title: 'Found drowsy, hardly breathing', speed: 5, followHours: 10,
    summary: 'A man found slumped at home beside an empty packet of strong, slow-release painkiller tablets.',
    patient: 'Saman, 45, takes strong painkillers for back pain. His wife cannot wake him properly.', record: ['Medicines: slow-release morphine tablets', 'Empty packet found beside him', 'No allergies'],
    goal: 'He breathes well by himself and stays awake after the antidote wears off.',
    profile: adult('Saman', 45, 'male', 75, { restingHr: 72, sys: 124, dia: 80 }),
    setup(s) { s.drugs.opioid_sr = { depot: 50, body: 23, halfAbs: 60 }; s.v.paco2 = 68 },
    resolved: s => (s.drugs.opioid_sr?.body ?? 0) + (s.drugs.opioid_sr?.depot ?? 0) + (s.drugs.morphine?.body ?? 0) < 12,
  },
  {
    id: 'pneumothorax', level: 2, title: 'Chest injury, getting worse', speed: 10, followHours: 12,
    summary: 'A fall from a ladder onto the left chest. Sharp pain, and the breathlessness is getting worse minute by minute.',
    patient: 'Baran, 24, fell two metres from a ladder onto his left side twenty minutes ago.', record: ['Fall onto the left chest', 'No illnesses', 'No allergies'],
    goal: 'The lung is open again and his breathing and blood pressure are normal.',
    profile: adult('Baran', 24, 'male', 74, { restingHr: 64, sys: 122, dia: 76 }),
    setup(s) { s.body.lungLeak = true; s.body.collapse = 0.45 },
    resolved: s => s.body.collapse < 0.2 && !s.body.lungLeak,
  },
  {
    id: 'appendicitis', level: 3, title: 'Pain low on the right', speed: 60, followHours: 120,
    summary: 'A young man with a day of tummy pain that has moved to the lower right, and a fever. Find the cause and treat it before it bursts.',
    patient: 'Daniel, 22, has had pain moving to the lower right of his tummy since yesterday, with a fever.', record: ['Allergy: penicillin (rash and swelling)', 'Last ate: 10 hours ago', 'No other illnesses'],
    goal: 'The appendix is out, the infection is settling and he is awake and comfortable.',
    profile: adult('Daniel', 22, 'male', 70, { restingHr: 66, sys: 118, dia: 74, allergies: ['penicillin'] }),
    setup(s) { s.body.focus = 'appendix'; s.body.infection = 0.2; s.body.inflammation = 0.2; s.body.rupture = 0.25 },
    resolved: s => s.operated.includes('appendicectomy') && s.body.infection < 0.3 && !s.care.anaesthesia && s.body.bleedInternal === 0,
  },
  {
    id: 'trauma', level: 3, title: 'Car crash, pale and cold', speed: 10, followHours: 24,
    summary: 'A driver from a high-speed crash. He looks pale, his tummy hurts on the left and his pulse is fast. Something is bleeding inside.',
    patient: 'Karim, 41, was the belted driver in a car crash 30 minutes ago. He is pale and anxious.', record: ['Pain in the upper left tummy', 'No illnesses', 'No allergies'],
    goal: 'The bleeding is stopped by an operation and his circulation is refilled.',
    profile: adult('Karim', 41, 'male', 80, { restingHr: 70, sys: 126, dia: 80 }),
    setup(s) { s.body.bleedInternal = 32; s.v.volume -= 650; s.body.lost = 650 },
    resolved: s => s.body.bleedInternal === 0 && s.v.volume / s.vol0 > 0.8 && !s.care.anaesthesia,
  },
]
export const caseById = (id: CaseId) => CASES.find(item => item.id === id)!
