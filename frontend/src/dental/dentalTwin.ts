/**
 * Realistic dental atlas data: FDI <-> BodyParts3D concept mapping, tooth descriptions and view list.
 * Pure data (no three.js) so it is unit-testable. Educational anatomy only — not a diagnosis.
 */
import { toothById, type Tooth, type DentalView } from './model'

export type TwinView = 'front' | 'left' | 'right' | 'upper' | 'lower' | 'closeup' | 'tooth' | 'internal'
export const twinViews: { id: TwinView; label: string; hint: string }[] = [
  { id: 'front', label: 'Front', hint: 'Front view of both jaws' },
  { id: 'left', label: 'Left side', hint: 'Patient’s left side' },
  { id: 'right', label: 'Right side', hint: 'Patient’s right side' },
  { id: 'upper', label: 'Upper jaw', hint: 'Upper jaw, biting surfaces seen from below' },
  { id: 'lower', label: 'Lower jaw', hint: 'Lower jaw, biting surfaces seen from above' },
  { id: 'closeup', label: 'Close-up', hint: 'Close-up of the selected tooth in the arch' },
  { id: 'tooth', label: 'Individual tooth', hint: 'The selected tooth on its own' },
  { id: 'internal', label: 'Internal anatomy', hint: 'Cutaway of the selected tooth' },
]

const kinds = ['central secondary incisor', 'lateral secondary incisor', 'secondary canine', 'first secondary premolar',
  'second secondary premolar', 'first secondary molar', 'second secondary molar', 'third secondary molar']

/** BodyParts3D 4.0 concept name for a permanent tooth in FDI notation (mirrors scripts/prepare-dental-anatomy.mjs). */
export function conceptForFdi(fdi: number): string {
  const quadrant = Math.floor(fdi / 10), position = fdi % 10
  if (quadrant < 1 || quadrant > 4 || position < 1 || position > 8) throw new Error(`Not a permanent FDI tooth: ${fdi}`)
  return `${quadrant === 1 || quadrant === 4 ? 'right' : 'left'} ${quadrant <= 2 ? 'upper' : 'lower'} ${kinds[position - 1]} tooth`
}

/** Inverse mapping from a BodyParts3D concept name to FDI, or null when the name is not a permanent tooth. */
export function fdiForConcept(concept: string): number | null {
  const match = /^(right|left) (upper|lower) (.+) tooth$/.exec(concept)
  if (!match) return null
  const position = kinds.indexOf(match[3]!) + 1
  if (!position) return null
  const quadrant = match[2] === 'upper' ? (match[1] === 'right' ? 1 : 2) : (match[1] === 'left' ? 3 : 4)
  return quadrant * 10 + position
}

/** Teeth present in the reference model (BodyParts3D 4.0 has no third molars). */
export const modelledTeeth = [1, 2, 3, 4].flatMap(q => [1, 2, 3, 4, 5, 6, 7].map(p => q * 10 + p))
export const isModelled = (fdi: number) => modelledTeeth.includes(fdi)

const notes: Record<Tooth['kind'], string> = {
  incisor: 'A thin, chisel-shaped crown with a single conical root. The pulp chamber narrows into one canal.',
  canine: 'The longest root in the mouth anchors a pointed crown; it guides the jaw in side-to-side movement.',
  premolar: 'Transitional teeth with two main cusps. Upper first premolars often have two roots and two canals.',
  molar: 'Broad crowns with four or five cusps. Upper molars usually have three roots; lower molars two.',
}
const types: Record<Tooth['kind'], string> = { incisor: 'Incisor', canine: 'Canine', premolar: 'Premolar', molar: 'Molar' }

export interface ToothInfo { fdi: number; name: string; jaw: 'Upper jaw' | 'Lower jaw'; side: 'Patient’s right' | 'Patient’s left'; type: string; note: string; roots: number; modelled: boolean }
export function toothInfo(fdi: number): ToothInfo | null {
  const tooth = toothById(fdi)
  if (!tooth) return null
  const third = tooth.position === 8
  return { fdi, name: tooth.name, jaw: tooth.jaw === 'upper' ? 'Upper jaw' : 'Lower jaw', side: tooth.side === 'right' ? 'Patient’s right' : 'Patient’s left',
    type: types[tooth.kind], roots: tooth.roots, modelled: isModelled(fdi),
    note: third ? 'Wisdom tooth. Often impacted or missing; it is not part of this reference model.' : notes[tooth.kind] }
}

export interface DentalMarker { id: string; label: string; note: string; group: 'gum' | 'jaw' | 'root' }
export const dentalMarkers: DentalMarker[] = [
  { id: 'gum-upper-front', group: 'gum', label: 'Upper front gum', note: 'Gingiva covers the bone around the necks of the upper front teeth and forms pointed papillae between them.' },
  { id: 'gum-upper-back', group: 'gum', label: 'Upper back gum', note: 'Gum over the upper premolars and molars. Healthy gingiva is firm, pale pink and follows the tooth necks.' },
  { id: 'gum-lower-front', group: 'gum', label: 'Lower front gum', note: 'The lower front gum is thin; the roots of the lower incisors lie close beneath it.' },
  { id: 'gum-lower-back', group: 'gum', label: 'Lower back gum', note: 'Gum around the lower premolars and molars, attached firmly to the bone of the mandible.' },
  { id: 'maxilla', group: 'jaw', label: 'Maxilla', note: 'The upper jaw bone. It holds the upper teeth in sockets and forms part of the palate and the floor of the nose.' },
  { id: 'mandible', group: 'jaw', label: 'Mandible', note: 'The lower jaw bone — the only movable bone of the skull. It holds the lower teeth.' },
  { id: 'tmj', group: 'jaw', label: 'TMJ region', note: 'The temporomandibular joint, where the mandible’s condyle meets the skull in front of the ear. It hinges and glides when the mouth opens.' },
  { id: 'root-apex', group: 'root', label: 'Root apex', note: 'The tip of the root. Nerves and blood vessels enter the tooth through a tiny opening here.' },
  { id: 'root-canal', group: 'root', label: 'Root canal', note: 'A narrow channel inside the root that continues from the pulp chamber to the apex.' },
]
export const markerById = (id: string) => dentalMarkers.find(m => m.id === id)

/** Braces studio and case views mapped onto the realistic twin's camera views. */
export const twinViewFor = (view: DentalView): TwinView => ({ front: 'front', side: 'right', upper: 'upper', lower: 'lower', section: 'internal' } as const)[view]
export const allTwinLayers = Object.freeze({ enamel: true, dentin: true, pulp: true, root: true })
