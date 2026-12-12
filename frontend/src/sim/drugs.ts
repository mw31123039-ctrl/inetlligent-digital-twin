/**
 * Medicines, fluids and oxygen for the twin simulator. Each medicine has a simple one-compartment model:
 * it is absorbed from where it was given (half-time per route), then removed from the body (half-life).
 * Its strength follows how much is in the body per kilogram, so a larger dose does more, and too much does harm.
 * Doses are illustrative teaching values for an adult. Not a dosing guide.
 */
import type { DrugId, FluidId, OxygenId, RouteId } from './types'

export interface Drug {
  id: DrugId
  label: string
  group: 'Pain and fever' | 'Emergency' | 'Breathing' | 'Infection' | 'Sugar' | 'Heart and circulation'
  unit: 'mg' | 'g' | 'units'
  /** Choices offered, from a small dose to far too much. `usual` marks the ordinary adult dose. */
  doses: number[]
  usual: number
  /** Absorption half-time in minutes for each allowed route. */
  routes: Partial<Record<RouteId, number>>
  halfLifeMin: number
  /** Minutes after giving it when the assistant reports what changed. */
  reportMin: number
  what: string
  caution: string
  /** Hidden from the cabinet (already inside the patient in a case). */
  hidden?: boolean
}

export const ROUTES: Record<RouteId, string> = { oral: 'By mouth', iv: 'Into a vein', im: 'Into a muscle', sc: 'Under the skin', inhaled: 'Breathed in', local: 'Around the wound' }

export const DRUGS: Drug[] = [
  { id: 'paracetamol', label: 'Paracetamol', group: 'Pain and fever', unit: 'mg', doses: [500, 1000, 2000, 6000, 12000], usual: 1000, routes: { oral: 25, iv: 1 }, halfLifeMin: 150, reportMin: 45,
    what: 'Eases mild pain and lowers a fever. It does not treat the cause.', caution: 'Too much in one day silently damages the liver; the harm shows one to three days later.' },
  { id: 'ibuprofen', label: 'Ibuprofen', group: 'Pain and fever', unit: 'mg', doses: [200, 400, 800, 1600], usual: 400, routes: { oral: 30 }, halfLifeMin: 120, reportMin: 45,
    what: 'Eases pain, lowers a fever and calms inflammation.', caution: 'It makes bleeding a little worse and strains the kidneys when blood pressure is low.' },
  { id: 'morphine', label: 'Morphine', group: 'Pain and fever', unit: 'mg', doses: [2.5, 5, 10, 20, 40], usual: 5, routes: { iv: 1, im: 12 }, halfLifeMin: 150, reportMin: 10,
    what: 'A strong opioid painkiller for severe pain.', caution: 'It slows breathing and causes drowsiness. A large dose can stop breathing.' },
  { id: 'opioid_sr', label: 'Slow-release opioid tablets', group: 'Pain and fever', unit: 'mg', doses: [30], usual: 30, routes: { oral: 60 }, halfLifeMin: 150, reportMin: 60, hidden: true,
    what: 'A strong painkiller that is absorbed slowly over many hours.', caution: 'An overdose keeps getting worse as more is absorbed.' },
  { id: 'lidocaine', label: 'Local anaesthetic (lidocaine)', group: 'Pain and fever', unit: 'mg', doses: [50, 100, 200, 500, 1000], usual: 100, routes: { local: 45 }, halfLifeMin: 100, reportMin: 5,
    what: 'Numbs the skin around a wound for about two hours so it can be cleaned and stitched without pain.', caution: 'A very large amount reaches the blood and upsets the brain and the heart.' },

  { id: 'adrenaline', label: 'Adrenaline', group: 'Emergency', unit: 'mg', doses: [0.15, 0.3, 0.5, 1], usual: 0.5, routes: { im: 4, iv: 0.4 }, halfLifeMin: 6, reportMin: 5,
    what: 'Tightens blood vessels, strengthens the heart and opens the airways. The first treatment for a severe allergic reaction and for a stopped heart.', caution: 'It wears off within minutes. Into a vein of a beating heart it causes dangerous blood pressure and heart rhythm.' },
  { id: 'naloxone', label: 'Naloxone', group: 'Emergency', unit: 'mg', doses: [0.1, 0.4, 0.8, 2], usual: 0.4, routes: { iv: 0.5, im: 5 }, halfLifeMin: 60, reportMin: 4,
    what: 'Blocks opioids within minutes, so breathing and consciousness return.', caution: 'It wears off before long-acting opioids do, so the patient can stop breathing again. It also removes pain relief.' },
  { id: 'atropine', label: 'Atropine', group: 'Emergency', unit: 'mg', doses: [0.5, 1, 3], usual: 0.5, routes: { iv: 0.5 }, halfLifeMin: 60, reportMin: 4,
    what: 'Speeds up a heart that is beating too slowly.', caution: 'It makes the heart race and dries the mouth.' },
  { id: 'txa', label: 'Tranexamic acid', group: 'Emergency', unit: 'mg', doses: [500, 1000, 2000], usual: 1000, routes: { iv: 1 }, halfLifeMin: 120, reportMin: 15,
    what: 'Helps blood clots hold, so bleeding slows down.', caution: 'It slows bleeding but does not stop it: the bleeding point still has to be closed.' },

  { id: 'salbutamol', label: 'Salbutamol', group: 'Breathing', unit: 'mg', doses: [0.2, 1, 2.5, 5], usual: 5, routes: { inhaled: 2 }, halfLifeMin: 120, reportMin: 10,
    what: 'Relaxes the tight airways of asthma within minutes.', caution: 'It wears off in a few hours while the attack lasts longer, and it makes the heart beat faster.' },
  { id: 'prednisolone', label: 'Steroid tablets (prednisolone)', group: 'Breathing', unit: 'mg', doses: [20, 40, 80], usual: 40, routes: { oral: 40 }, halfLifeMin: 600, reportMin: 240,
    what: 'Calms the inflamed airways of an asthma attack over several hours, so the attack does not return when the salbutamol wears off.', caution: 'It does nothing in the first hour: it is not a rescue medicine.' },

  { id: 'antibiotic_alt', label: 'Antibiotic (not penicillin)', group: 'Infection', unit: 'mg', doses: [500, 1000, 2000], usual: 1000, routes: { iv: 1 }, halfLifeMin: 300, reportMin: 240,
    what: 'Kills bacteria over hours. Safe for someone allergic to penicillin.', caution: 'It needs repeating every 8 to 12 hours, and it cannot empty a source of infection that must be removed.' },
  { id: 'antibiotic_pen', label: 'Antibiotic (penicillin type)', group: 'Infection', unit: 'mg', doses: [600, 1200, 2400], usual: 1200, routes: { iv: 1 }, halfLifeMin: 300, reportMin: 240,
    what: 'Kills bacteria over hours. The usual first choice when there is no allergy.', caution: 'It causes a severe reaction in someone allergic to penicillin. Read the allergy record first.' },

  { id: 'glucose_oral', label: 'Sugar by mouth (glucose gel or juice)', group: 'Sugar', unit: 'g', doses: [15, 30], usual: 15, routes: { oral: 10 }, halfLifeMin: 1, reportMin: 15,
    what: 'Raises a low blood sugar within about 15 minutes.', caution: 'Only for someone awake enough to swallow. In a drowsy patient it goes into the lungs.' },
  { id: 'meal', label: 'A meal with bread or rice', group: 'Sugar', unit: 'g', doses: [50], usual: 50, routes: { oral: 60 }, halfLifeMin: 1, reportMin: 60,
    what: 'Slow carbohydrate keeps the blood sugar up for hours after a low.', caution: 'Too slow on its own for an emergency, and only for someone fully awake.' },
  { id: 'dextrose', label: 'Glucose into a vein', group: 'Sugar', unit: 'g', doses: [10, 15, 25, 50], usual: 15, routes: { iv: 2 }, halfLifeMin: 1, reportMin: 8,
    what: 'Raises the blood sugar within minutes, even when the patient cannot swallow.', caution: 'The effect is short if insulin is still working, so the sugar can fall again.' },
  { id: 'glucagon', label: 'Glucagon', group: 'Sugar', unit: 'mg', doses: [0.5, 1], usual: 1, routes: { im: 8 }, halfLifeMin: 1, reportMin: 15,
    what: 'Makes the liver release its stored sugar. Useful when there is no access to a vein.', caution: 'It works once: the liver store is then empty for a while.' },
  { id: 'insulin', label: 'Insulin (rapid-acting)', group: 'Sugar', unit: 'units', doses: [4, 10, 20, 40], usual: 4, routes: { sc: 50 }, halfLifeMin: 10, reportMin: 45,
    what: 'Moves sugar out of the blood into the cells.', caution: 'Without food, or in too large a dose, the blood sugar falls dangerously low for hours.' },

  { id: 'beta_blocker', label: 'Beta blocker (metoprolol)', group: 'Heart and circulation', unit: 'mg', doses: [2.5, 5, 15, 50], usual: 5, routes: { iv: 1 }, halfLifeMin: 210, reportMin: 8,
    what: 'Slows the heart and lowers blood pressure.', caution: 'It blocks the body’s rescue response in shock and can tighten the airways in asthma.' },
  { id: 'furosemide', label: 'Water tablet into a vein (furosemide)', group: 'Heart and circulation', unit: 'mg', doses: [20, 40, 80], usual: 40, routes: { iv: 2 }, halfLifeMin: 60, reportMin: 30,
    what: 'Makes the kidneys pass more water, which relieves fluid overload.', caution: 'It empties the circulation further in someone who is bleeding or dehydrated.' },
  { id: 'acetylcysteine', label: 'Acetylcysteine (paracetamol antidote)', group: 'Emergency', unit: 'g', doses: [10], usual: 10, routes: { iv: 5 }, halfLifeMin: 300, reportMin: 60,
    what: 'Protects the liver after a paracetamol overdose.', caution: 'It works fully only when started within about 8 to 10 hours of the overdose.' },
]
export const drugById = (id: DrugId) => DRUGS.find(drug => drug.id === id)!

export interface Fluid { id: FluidId; label: string; unit: 'mL' | 'units'; doses: number[]; usual: number; mlPerDose: number; minutes: number; what: string; caution: string }
export const FLUIDS: Fluid[] = [
  { id: 'saline', label: 'Salt water drip (saline)', unit: 'mL', doses: [250, 500, 1000, 2000], usual: 500, mlPerDose: 1, minutes: 10,
    what: 'Fills the circulation quickly and raises a low blood pressure.', caution: 'Most of it seeps out of the blood vessels within an hour, it thins the blood, and too much floods the lungs.' },
  { id: 'blood', label: 'Blood transfusion', unit: 'units', doses: [1, 2, 4], usual: 1, mlPerDose: 300, minutes: 10,
    what: 'Replaces lost blood: it fills the circulation and carries oxygen.', caution: 'It replaces what was lost but does not stop the bleeding.' },
]
export const fluidById = (id: FluidId) => FLUIDS.find(fluid => fluid.id === id)!

export const OXYGEN: { id: OxygenId; label: string; fio2: number }[] = [
  { id: 'air', label: 'Room air', fio2: 0.21 },
  { id: 'nasal', label: 'Nasal tubes', fio2: 0.28 },
  { id: 'mask', label: 'Face mask', fio2: 0.4 },
  { id: 'reservoir', label: 'Mask with reservoir bag', fio2: 0.8 },
]
export const oxygenById = (id: OxygenId) => OXYGEN.find(item => item.id === id)!

/** "5 mg", "1 g", "0.5 mg", "10 units": the number and unit as shown on the cabinet. */
export function doseText(amount: number, unit: string) {
  if (unit === 'mg' && amount >= 1000) return `${amount / 1000} g`
  return `${amount} ${unit}`
}
