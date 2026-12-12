/**
 * The twin's assistant. It is rule-based, not a language model: it reads the body model's own cause-by-cause
 * numbers (`derive`) to explain why a vital sign is what it is, and it suggests the next step in guided mode.
 * Every visible text is English and is translated by the screen through src/i18n.
 */
import { derive, type Cause, type Derived, type Parts } from './physiology'
import type { Line, SimState } from './types'

export const CAUSES: Record<Cause, string> = {
  reflex: 'the body’s emergency response (faster heart, tighter blood vessels)', fever: 'fever', pain: 'pain', low_oxygen: 'low oxygen', low_sugar: 'low blood sugar',
  blood_loss: 'loss of blood volume', extra_fluid: 'extra fluid in the circulation', allergy: 'the allergic reaction', infection: 'the infection', anaesthetic: 'the anaesthetic',
  collapsed_lung: 'the collapsed lung', airway: 'narrowed airways', opioid: 'the opioid', adrenaline: 'adrenaline', salbutamol: 'salbutamol', beta_blocker: 'the beta blocker',
  atropine: 'atropine', lidocaine: 'too much local anaesthetic in the blood', acid: 'acid building up in the blood', low_bp: 'low blood pressure', high_co2: 'carbon dioxide building up',
  tiredness: 'exhaustion from the effort of breathing', liver: 'liver failure', heart_damage: 'damage to the heart', fluid_in_lungs: 'fluid in the lungs', appendix: 'the inflamed appendix',
  peritonitis: 'infection spread through the tummy', wound: 'the open wound', wound_infection: 'the infected wound', operation: 'being operated on without pain control',
  after_operation: 'the repaired wound', internal_bleeding: 'bleeding inside the tummy', ribs: 'ribs bruised by chest compressions', ventilator: 'the breathing machine',
  bag: 'the bag and mask', oxygen: 'extra oxygen', insulin: 'insulin', stopped_heart: 'the stopped heart',
}

export type VitalId = 'hr' | 'bp' | 'spo2' | 'rr' | 'temp' | 'pain' | 'awake' | 'glucose'
export const VITALS: Record<VitalId, string> = { hr: 'Heart rate', bp: 'Blood pressure', spo2: 'Oxygen', rr: 'Breathing rate', temp: 'Temperature', pain: 'Pain', awake: 'Consciousness', glucose: 'Blood sugar' }

export const AVPU = ['Alert', 'Responds to voice', 'Responds only to pain', 'Unresponsive'] as const
export const avpu = (awake: number) => AVPU[awake >= 0.85 ? 0 : awake >= 0.55 ? 1 : awake >= 0.25 ? 2 : 3]

export interface WhyRow { cause: string; effect: string; tone: 'up' | 'down' }
export interface Why { vital: VitalId; summary: Line; rows: WhyRow[] }

const signed = (value: number, digits = 0) => `${value > 0 ? '+' : '−'}${Math.abs(value).toFixed(digits)}`
const percent = (factor: number) => `${factor >= 1 ? '+' : '−'}${Math.abs(Math.round((factor - 1) * 100))}%`
const rows = (parts: Parts, show: (value: number) => string, matters: (value: number) => boolean, size: (value: number) => number, up: (value: number) => boolean): WhyRow[] =>
  (Object.entries(parts) as [Cause, number][]).filter(([, value]) => matters(value)).sort((a, b) => size(b[1]) - size(a[1])).map(([cause, value]) => ({ cause: CAUSES[cause], effect: show(value), tone: up(value) ? 'up' : 'down' }))

/** Why is this vital sign what it is? The causes, largest first, straight from the body model. */
export function why(s: SimState, vital: VitalId, d: Derived = derive(s)): Why {
  const p = s.profile, v = s.v
  const factorRows = (parts: Parts) => rows(parts, percent, value => Math.abs(value - 1) >= 0.04, value => Math.abs(Math.log(Math.max(value, 0.01))), value => value > 1)
  switch (vital) {
    case 'hr': return { vital, summary: { text: 'Heart rate {now}/min. At rest it is {rest}/min.', params: { now: String(Math.round(v.hr)), rest: String(p.restingHr) } },
      rows: rows(d.hrParts, value => `${signed(value)} /min`, value => Math.abs(value) >= 2, Math.abs, value => value > 0) }
    case 'bp': return { vital, summary: { text: 'Blood pressure {sys}/{dia}. At rest it is {restSys}/{restDia}.', params: { sys: String(Math.round(v.sys)), dia: String(Math.round(v.dia)), restSys: String(p.sys), restDia: String(p.dia) } },
      rows: factorRows(d.bpParts) }
    case 'spo2': return { vital, summary: { text: 'Oxygen {now}%. At rest it is {rest}%.', params: { now: String(Math.round(v.spo2)), rest: String(p.spo2) } },
      rows: rows(d.spo2Parts, value => `${signed(value)} %`, value => Math.abs(value) >= 0.5, Math.abs, value => value > 0) }
    case 'rr': return { vital, summary: { text: 'Breathing {now} times a minute. At rest it is {rest}.', params: { now: String(Math.round(v.rr)), rest: String(p.rr) } }, rows: factorRows(d.rrParts) }
    case 'temp': {
      const list = rows(d.tempParts, value => `${signed(value, 1)} °C`, value => Math.abs(value) >= 0.2, Math.abs, value => value > 0)
      if (d.fx.paracetamol > 0.15 || d.fx.ibuprofen > 0.15) list.push({ cause: 'medicine for fever', effect: `−${Math.round(Math.min(0.8, 0.6 * d.fx.paracetamol + 0.5 * d.fx.ibuprofen) * 100)}%`, tone: 'down' })
      return { vital, summary: { text: 'Temperature {now} °C. At rest it is {rest} °C.', params: { now: v.temp.toFixed(1), rest: p.temp.toFixed(1) } }, rows: list }
    }
    case 'pain': {
      const list = rows(d.painParts, value => `${value.toFixed(0)} /10`, value => value >= 0.5, Math.abs, () => true)
      if (d.relief > 0.05) list.push({ cause: 'pain relief', effect: `−${Math.round(d.relief * 100)}%`, tone: 'down' })
      if (s.care.depth > 0.5) list.push({ cause: CAUSES.anaesthetic, effect: '−100%', tone: 'down' })
      return { vital, summary: { text: 'Pain {now} out of 10.', params: { now: String(Math.round(v.pain)) } }, rows: list }
    }
    case 'awake': return { vital, summary: { text: 'Consciousness: {level}.', params: { level: avpu(v.awake) } }, rows: factorRows(d.awakeParts) }
    case 'glucose': {
      const list: WhyRow[] = []
      if (d.fx.insulin > 0.05) list.push({ cause: CAUSES.insulin, effect: `−${(0.12 * d.fx.insulin * 60).toFixed(1)} mmol/L/h`, tone: 'down' })
      const coming = s.body.sugar.reduce((a, dose) => a + dose.grams, 0)
      if (coming > 0.5) list.push({ cause: 'sugar still being absorbed', effect: `+${(coming * 0.17).toFixed(1)} mmol/L`, tone: 'up' })
      if (s.body.damage.liver > 0.4) list.push({ cause: CAUSES.liver, effect: '−', tone: 'down' })
      return { vital, summary: { text: 'Blood sugar {now} mmol/L. Normally it is {rest}.', params: { now: v.glucose.toFixed(1), rest: p.glucose.toFixed(1) } }, rows: list }
    }
  }
}

/** The single largest cause pushing a vital sign in the given direction, as a phrase, or null if nothing stands out. */
export function mainCause(s: SimState, vital: VitalId, direction: 'up' | 'down', d?: Derived): string | null {
  return why(s, vital, d).rows.find(row => row.tone === direction)?.cause ?? null
}

export interface Advice { key: string; line: Line; reason: Line }
const advice = (key: string, text: string, reason: string, params?: Record<string, string>): Advice => ({ key, line: { text, params }, reason: { text: reason } })

/**
 * What to do next, most urgent first (airway and breathing, then circulation, then the cause).
 * Treatments for a specific cause are suggested only once that cause has been found by examining or testing.
 */
export function advise(s: SimState, d: Derived = derive(s)): Advice[] {
  const list: Advice[] = []
  const v = s.v, b = s.body, care = s.care, fx = d.fx
  const known = (id: SimState['known'][number]) => s.known.includes(id)
  const vf = v.volume / s.vol0
  if (s.dead) return list
  if (s.arrest) {
    if (!care.cpr) list.push(advice('cpr', 'Start chest compressions now.', 'The heart has stopped. Without compressions the brain is damaged within minutes.'))
    if (!care.bag && !care.anaesthesia) list.push(advice('bag', 'Give breaths with the bag and mask.', 'Compressions move blood, but it must carry oxygen.'))
    if (care.oxygen === 'air') list.push(advice('oxygen', 'Turn the oxygen to the mask with a reservoir bag.', 'Every breath should carry as much oxygen as possible.'))
    if (fx.adrenaline < 0.4) list.push(advice('adrenaline_iv', 'Give adrenaline 1 mg into a vein.', 'In a stopped heart, adrenaline squeezes blood back toward the heart and brain.'))
    if (b.tension > 0.3) list.push(advice('chest_drain', 'Release the air from the chest.', 'The trapped air is squeezing the heart shut. It cannot restart until the air is let out.'))
    if (vf < 0.75) list.push(advice('fluids', 'Pour in fluid and blood.', 'The heart is empty. It cannot restart without blood to pump.'))
    if (fx.opioidResp > 0.3) list.push(advice('naloxone', 'Give naloxone.', 'The opioid stopped the breathing that led to this.'))
    return list
  }
  // Breathing
  if (b.mast > 0.2 && fx.adrRescue < 0.3) list.push(advice('adrenaline_im', 'Give adrenaline 0.5 mg into the thigh muscle now.', 'This is a severe allergic reaction: the vessels are leaking and the airway is swelling. Adrenaline reverses both within minutes.'))
  if (v.spo2 < 92 && care.oxygen === 'air' && !care.anaesthesia) list.push(advice('oxygen', 'Give oxygen.', 'The blood oxygen is low. Extra oxygen buys time while you treat the cause.'))
  if (fx.opioidResp > 0.3 && !care.bag && v.rr < 9) list.push(advice('bag', 'Help the breathing with the bag and mask.', 'The breathing is too slow to clear carbon dioxide or take in oxygen.'))
  if (fx.opioidResp > 0.25) list.push(advice('naloxone', 'Give naloxone 0.4 mg.', known('opioid') ? 'Pinpoint pupils and slow breathing mean an opioid. Naloxone blocks it within minutes.' : 'Slow, shallow breathing with drowsiness suggests an opioid. Naloxone blocks it within minutes.'))
  if (b.tension > 0.25 || (b.collapse > 0.4 && known('pneumothorax'))) list.push(advice('chest_drain', known('pneumothorax') ? 'Release the air and put in a chest drain.' : 'Examine the chest: one side may not be moving.', 'Air trapped around the lung is squashing it and pressing on the heart.'))
  if (d.bronch > 0.3 && fx.salbutamol < 0.45 && b.mast < 0.2) list.push(advice('salbutamol', 'Give salbutamol to breathe in.', 'The airways are narrowed. Salbutamol relaxes them within minutes.'))
  if ((b.bronchTrigger > 0.35 || s.known.includes('asthma')) && b.bronchTrigger > 0.2 && fx.salbutamol >= 0.45 && !s.drugs.prednisolone && v.awake >= 0.6) list.push(advice('prednisolone', 'Give steroid tablets (prednisolone).', 'Salbutamol wears off in a few hours, but the attack lasts longer. A steroid calms the airways so the wheeze does not come back.'))
  if (v.glucose < 4 || (v.awake < 0.8 && !known('low_sugar') && !s.actions.some(action => action.id === 'finger_prick') && care.depth < 0.25)) {
    if (v.glucose >= 4 || !known('low_sugar')) list.push(advice('finger_prick', 'Check the blood sugar with a finger prick.', 'A confused or drowsy patient may simply have a low blood sugar. It takes seconds to check.'))
    else if (v.awake >= 0.6) list.push(advice('glucose_oral', 'Give sugar by mouth.', 'The blood sugar is low and the patient is awake enough to swallow.'))
    else list.push(advice('dextrose', 'Give glucose into a vein, or glucagon into a muscle.', 'The blood sugar is low and the patient is too drowsy to swallow safely.'))
  }
  // Circulation
  if (b.bleedExternal > 1 && !care.pressure) list.push(advice('pressure', 'Press firmly on the wound.', 'Direct pressure slows the bleeding and gives a clot time to form.'))
  if (v.map < 65 && vf < 0.9 && !care.infusions.length && b.mast < 0.2) list.push(advice('fluids', v.hb < 9 || b.lost > 1200 ? 'Give blood.' : 'Give fluid into a vein.', 'The blood pressure is low because the circulation is short of volume.'))
  if (b.mast > 0.2 && v.map < 70 && !care.infusions.length) list.push(advice('fluids', 'Give fluid into a vein.', 'In a severe allergic reaction, fluid leaks out of the vessels. Refill them while the adrenaline works.'))
  if (vf > 1.2) list.push(advice('furosemide', 'Stop the fluids and give a water tablet into a vein.', 'There is too much fluid in the circulation and it is flooding the lungs.'))
  if (b.bleedInternal > 0 || (v.map < 75 && d.hrParts.reflex! > 20 && vf < 0.85 && b.bleedExternal < 1 && b.mast < 0.1)) {
    if (!known('internal_bleeding')) list.push(advice('ultrasound', 'Examine the tummy and get an ultrasound scan.', 'A fast pulse and falling pressure with no bleeding you can see means blood is being lost inside.'))
    else if (!care.anaesthesia && !s.operation) list.push(advice('anaesthesia', 'Refill the circulation, then start the anaesthetic for an operation.', 'Only an operation can stop bleeding inside the tummy. Putting an empty circulation to sleep drops the pressure, so give blood first.'))
    else if (!s.operation) list.push(advice('laparotomy', 'Open the tummy and stop the bleeding.', 'The patient is asleep. Every minute of bleeding costs more blood.'))
    if (known('internal_bleeding') && fx.txa < 0.3) list.push(advice('txa', 'Give tranexamic acid.', 'It helps clots hold and slows the bleeding until the operation.'))
  }
  // The cause
  if (b.focus === 'appendix' || (b.focus === 'peritoneum' && !s.operated.includes('appendicectomy') && s.caseId === 'appendicitis')) {
    if (!known('appendicitis') && !known('peritonitis')) list.push(advice('examine', 'Examine the tummy and get an ultrasound scan.', 'Pain that moves to the lower right with a fever needs a cause before a treatment.'))
    else {
      if (fx.antibiotic < 0.3) list.push(advice('antibiotic', 'Give an antibiotic that is safe for this patient.', 'It holds the infection back and protects the wound of the operation. Check the allergy record.'))
      if (!care.anaesthesia && !s.operation) list.push(advice('anaesthesia', 'Start the anaesthetic for the operation.', 'The appendix must come out before it bursts. The patient has to be asleep first.'))
      else if (!s.operation) list.push(advice('appendicectomy', 'Remove the appendix.', 'The patient is asleep. Taking out the appendix removes the source of the infection.'))
    }
  }
  if ((b.focus === 'peritoneum' || b.focus === 'swab' || b.focus === 'wound') && fx.antibiotic < 0.3 && (known('peritonitis') || known('infection'))) list.push(advice('antibiotic', 'Give an antibiotic that is safe for this patient.', 'The infection is spreading. Antibiotics need repeating every 8 to 12 hours.'))
  if ((b.focus === 'swab' || (b.focus === 'peritoneum' && s.operated.includes('appendicectomy') && b.infection > 0.35)) && known('peritonitis') && !s.operation) list.push(advice('laparotomy', 'Open the tummy again and wash it out.', 'The infection inside is not settling with antibiotics alone.'))
  if (d.sepsis > 0.2 && v.map < 70 && !care.infusions.length) list.push(advice('fluids', 'Give fluid into a vein.', 'A severe infection opens up the blood vessels and the pressure falls.'))
  if (b.woundOpen && b.bleedExternal < 3) {
    if (fx.numb < 0.5) list.push(advice('lidocaine', 'Numb the wound with local anaesthetic.', 'Washing and stitching hurt. Numbing first makes them painless.'))
    else if (!b.woundClean) list.push(advice('washout', 'Wash out the wound.', 'Dirt and glass left inside cause infection.'))
    else if (!s.operation) list.push(advice('stitch', 'Stitch the wound closed.', 'The wound is numb and clean, ready to close.'))
  }
  if (s.operated.length && care.anaesthesia && !s.operation && b.bleedInternal === 0) list.push(advice('wake', 'Stop the anaesthetic and wake the patient.', 'The operation is finished.'))
  if (b.toxAt !== null && b.antidoteAt === null) list.push(advice('acetylcysteine', 'Give acetylcysteine.', 'Too much paracetamol was given. The antidote protects the liver if it is started within hours.'))
  // Comfort
  if (v.pain >= 5 && d.relief < 0.3 && v.awake > 0.6) list.push(advice('pain', v.pain >= 7 ? 'Treat the pain: a small dose of morphine.' : 'Treat the pain: paracetamol.', 'Pain is harmful in itself: it drives the heart rate and blood pressure up.'))
  if (v.temp >= 38.5 && fx.paracetamol < 0.3 && v.awake > 0.6) list.push(advice('fever', 'Lower the fever with paracetamol.', 'It eases the fever but does not treat the infection behind it.'))
  if (!list.length) {
    if (s.caseId === 'healthy') list.push(advice('explore', 'Nothing needs fixing. Try a medicine and watch what it does.', 'Use “Try it on the twin first” to see the effect before you give it.'))
    else if (s.outcome) list.push(advice('finish', 'The patient is out of danger. End the case to see what happens next.', 'The debrief runs the twin forward to show whether your treatment lasts.'))
    else list.push(advice('watch', 'Keep watching. Let time pass and check the patient again.', 'Treatments take time to work. The assistant will warn you if something changes.'))
  }
  return list
}
