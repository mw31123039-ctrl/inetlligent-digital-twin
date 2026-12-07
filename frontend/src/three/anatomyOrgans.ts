import * as T from 'three'
import type { RegionId } from '../types'

/** Organ groups offered as chips in the reference anatomy ("Organs & bones") view. */
export const organIds = ['brain', 'heart', 'lungs', 'liver', 'stomach', 'pancreas', 'spleen', 'intestines', 'kidneys', 'bladder', 'thyroid'] as const
/** Further structures that can be picked and glow (used by the anatomical selection points), without a chip. */
export const structureIds = ['eyes', 'jaw', 'spine'] as const
/** Every group the highlighter knows. */
export const highlightIds = [...organIds, ...structureIds] as const
export type OrganId = typeof highlightIds[number]

/** BodyParts3D element names (the text before " / " in each node name) mapped to organ groups. */
const elementOrgans: Record<string, OrganId> = {
  brain: 'brain', cerebellum: 'brain', brainstem: 'brain',
  heart: 'heart',
  'left lung': 'lungs', 'right lung': 'lungs',
  liver: 'liver',
  stomach: 'stomach',
  'small intestine': 'intestines', 'large intestine': 'intestines',
  'left kidney': 'kidneys', 'right kidney': 'kidneys',
  // extras.glb (prepare-extra-anatomy.mjs). BodyParts3D 4.0 has no thyroid-gland mesh: the thyroid group shows
  // the thyroid and cricoid cartilages that the gland wraps around.
  pancreas: 'pancreas', spleen: 'spleen', 'urinary bladder': 'bladder',
  'thyroid cartilage': 'thyroid', 'cricoid cartilage': 'thyroid',
  mandible: 'jaw', 'cervical vertebral column': 'spine', 'left eyeball': 'eyes', 'right eyeball': 'eyes',
}

/**
 * The BodyParts3D concept of a node name such as "right lung / FJ2041". GLTFLoader sanitizes node names
 * (whitespace to "_", "/" removed), so "right_lung__FJ2041" is accepted too.
 */
export function conceptFromName(name: string | undefined): string | null {
  if (!name) return null
  if (name.includes(' / ')) return name.split(' / ')[0]!.trim().toLowerCase() || null
  if (!/__FJ\d/.test(name)) return null
  return name.split('__')[0]!.replace(/_/g, ' ').trim().toLowerCase() || null
}

/**
 * Parses a node name such as "right lung / FJ2041" into its organ group. GLTFLoader sanitizes
 * node names (whitespace to "_", "/" removed), so "right_lung__FJ2041" is accepted too.
 */
export function organFromName(name: string | undefined): OrganId | null {
  if (!name) return null
  const element = conceptFromName(name) ?? name.split('__')[0]!.replace(/_/g, ' ').trim().toLowerCase()
  return element ? elementOrgans[element] ?? null : null
}

/** Walks up from a hit mesh until a named BodyParts3D element is found. */
export function resolveOrgan(object: T.Object3D | null): OrganId | null {
  for (let node = object; node; node = node.parent) {
    const organ = organFromName(node.name)
    if (organ) return organ
    if (node.name.startsWith('BodyParts3D-')) return null
  }
  return null
}

export interface OrganInfo { name: string; region: RegionId; summary: string; facts: string[] }

/** General educational content only. Nothing here describes the viewer's own body. */
export const organInfo: Record<OrganId, OrganInfo> = {
  brain: {
    name: 'Brain', region: 'head',
    summary: 'The brain is the control centre of the nervous system. It processes what you see, hear and feel, stores memories, and sends signals that move your muscles. The cerebellum helps with balance and coordination, and the brainstem keeps breathing and heart rate running automatically.',
    facts: ['Contains roughly 86 billion nerve cells (neurons).', 'Uses about 20% of the body’s energy while making up about 2% of its weight.', 'Is cushioned by the skull and a layer of cerebrospinal fluid.'],
  },
  heart: {
    name: 'Heart', region: 'chest',
    summary: 'The heart is a muscular pump that moves blood around the body. Its right side sends blood to the lungs to pick up oxygen, and its left side pushes that oxygen-rich blood out to every organ. Four valves keep blood flowing in one direction.',
    facts: ['Has four chambers: two atria and two ventricles.', 'Beats around 100,000 times a day at a typical resting rate.', 'Is about the size of a closed fist and sits slightly left of centre.'],
  },
  lungs: {
    name: 'Lungs', region: 'chest',
    summary: 'The lungs bring oxygen into the body and remove carbon dioxide. Air travels down the windpipe into branching airways that end in millions of tiny air sacs, where gases pass to and from the blood.',
    facts: ['The right lung has three lobes; the left has two, leaving room for the heart.', 'Contain hundreds of millions of tiny air sacs called alveoli.', 'Breathing is driven mainly by the diaphragm muscle below them.'],
  },
  liver: {
    name: 'Liver', region: 'abdomen',
    summary: 'The liver is the largest internal organ and a busy chemical workshop. It processes nutrients from digestion, makes bile to help digest fats, stores energy, and breaks down many medicines and waste substances.',
    facts: ['Sits in the upper right of the abdomen, under the ribs.', 'Can regrow lost tissue better than most organs.', 'Makes proteins that help blood to clot.'],
  },
  stomach: {
    name: 'Stomach', region: 'abdomen',
    summary: 'The stomach is a stretchy muscular bag that stores food after swallowing. It mixes food with acid and enzymes, starting the digestion of proteins, then releases it in small amounts into the small intestine.',
    facts: ['Sits in the upper left of the abdomen.', 'Its lining makes mucus that protects it from its own acid.', 'Can expand to hold a large meal, then shrink back.'],
  },
  intestines: {
    name: 'Intestines', region: 'abdomen',
    summary: 'The intestines finish digestion. The small intestine absorbs most nutrients into the blood, and the large intestine absorbs water and salts and forms stool. Helpful gut bacteria also live in the large intestine.',
    facts: ['The small intestine is several metres long when measured in the body.', 'Finger-like villi greatly increase the absorbing surface.', 'The large intestine includes the colon and ends at the rectum.'],
  },
  kidneys: {
    name: 'Kidneys', region: 'abdomen',
    summary: 'The two kidneys filter the blood, removing waste and extra water as urine. They also help balance salts, control blood pressure, and release hormones that support red blood cell production.',
    facts: ['Sit toward the back of the abdomen, on either side of the spine.', 'Each is roughly the size of a fist and shaped like a bean.', 'Together they filter the body’s whole blood volume many times a day.'],
  },
  pancreas: {
    name: 'Pancreas', region: 'abdomen',
    summary: 'The pancreas lies behind the stomach. It releases digestive juices into the small intestine and makes hormones such as insulin and glucagon that keep blood sugar in balance.',
    facts: ['Is about 15 cm long and lies across the back of the upper abdomen.', 'Insulin is made in small cell clusters called islets.'],
  },
  spleen: {
    name: 'Spleen', region: 'abdomen',
    summary: 'The spleen sits in the upper left of the abdomen, behind the lower ribs. It filters the blood, removes old red blood cells and helps the immune system fight some infections.',
    facts: ['Is roughly the size of a fist.', 'People can live without a spleen, but some infections become more of a risk.'],
  },
  bladder: {
    name: 'Bladder', region: 'abdomen',
    summary: 'The urinary bladder is a stretchy muscular bag low in the pelvis. It stores urine made by the kidneys until it is convenient to empty it.',
    facts: ['Urine reaches it through two thin tubes called ureters.', 'An adult bladder comfortably holds a few hundred millilitres.'],
  },
  thyroid: {
    name: 'Thyroid', region: 'head',
    summary: 'The thyroid is a butterfly-shaped gland at the front of the neck, wrapped around the windpipe just below the larynx. Its hormones help set how fast the body uses energy. The reference dataset has no thyroid-gland model, so the neighbouring larynx cartilages are highlighted.',
    facts: ['Needs iodine from food to make its hormones.', 'Moves up and down when you swallow, together with the larynx.'],
  },
  eyes: {
    name: 'Eyes', region: 'eyes',
    summary: 'The eyes focus light onto the retina, which turns it into nerve signals that the brain reads as images. The clear cornea and the lens do the focusing, and the coloured iris controls how much light gets in.',
    facts: ['Each eyeball is about 2.4 cm across.', 'Six small muscles move each eye.'],
  },
  jaw: {
    name: 'Jaw', region: 'head',
    summary: 'The lower jaw (mandible) is the only skull bone that moves. It holds the lower teeth and hinges just in front of each ear, which lets you chew, speak and yawn.',
    facts: ['Is the largest and strongest bone of the face.', 'Its hinge is called the temporomandibular joint.'],
  },
  spine: {
    name: 'Cervical spine', region: 'head',
    summary: 'The cervical spine is the neck part of the backbone, made of seven vertebrae. It supports the head, protects the spinal cord and lets the head nod and turn.',
    facts: ['The top two vertebrae (atlas and axis) allow most of the head’s turning.', 'Discs between the vertebrae act as cushions.'],
  },
}

const GLOW = new T.Color('#43cbe8')
const REGION_TINT = new T.Color('#185c50')
const BLACK = new T.Color('#000000')
const SELECT_INTENSITY = .55, HOVER_INTENSITY = .26, REGION_INTENSITY = .65, DIM = .18, RAMP_MS = 300

interface Entry { mesh: T.Mesh; material: T.MeshStandardMaterial; base: T.Color; organ: number }

/**
 * Emissive organ highlighting layered on top of the surface rig's region tint.
 * Every anatomy mesh owns its own material in the shipped GLBs; a material shared with
 * another mesh is cloned once so one organ's glow never leaks into another structure.
 */
export function createOrganHighlighter(root: T.Object3D) {
  const entries: Entry[] = [], organMeshes: T.Mesh[] = []
  const owners = new Map<T.Material, T.Mesh>()
  const meshesByOrgan = highlightIds.map(() => [] as T.Mesh[])
  root.traverse(object => {
    // The skin (glass shell / opaque body) keeps its own materials and never dims or glows.
    if (!(object instanceof T.Mesh) || object.userData.bodyShell || Array.isArray(object.material) || !(object.material instanceof T.MeshStandardMaterial)) return
    if (owners.has(object.material) && owners.get(object.material) !== object) object.material = object.material.clone()
    owners.set(object.material, object)
    const organ = resolveOrgan(object), index = organ ? highlightIds.indexOf(organ) : -1
    entries.push({ mesh: object, material: object.material, base: object.material.color.clone(), organ: index })
    if (index >= 0) { organMeshes.push(object); meshesByOrgan[index]!.push(object) }
  })
  // Current and target levels for the selection glow, hover glow and the dimming of everything else.
  const glow = new Float32Array(highlightIds.length), glowTarget = new Float32Array(highlightIds.length)
  const hover = new Float32Array(highlightIds.length), hoverTarget = new Float32Array(highlightIds.length)
  let dim = 0, dimTarget = 0, last = 0, dirty = true
  let selected: OrganId | null = null, hovered: OrganId | null = null
  const hits: T.Intersection[] = []

  function setTargets() {
    for (let i = 0; i < highlightIds.length; i++) {
      glowTarget[i] = highlightIds[i] === selected ? 1 : 0
      hoverTarget[i] = highlightIds[i] === hovered && hovered !== selected ? 1 : 0
    }
    dimTarget = selected ? 1 : 0
    dirty = true
  }
  function select(id: OrganId | null) { if (id !== selected) { selected = id; setTargets() } }
  function hover_(id: OrganId | null) { if (id !== hovered) { hovered = id; setTargets() } }

  function apply() {
    for (const { material, base, mesh, organ } of entries) {
      const regional = !!mesh.userData.regionActive
      const g = organ >= 0 ? glow[organ]! : 0, h = organ >= 0 ? hover[organ]! : 0
      const amount = Math.min(1, g + h)
      // A painted area (twin timeline) carries its own colour; a plain selection uses the standard tint.
      material.emissive.copy(regional ? (mesh.userData.regionTint as T.Color | undefined) ?? REGION_TINT : BLACK).lerp(GLOW, amount)
      material.emissiveIntensity = (regional ? REGION_INTENSITY : 0) * (1 - amount) + g * SELECT_INTENSITY + h * HOVER_INTENSITY
      material.color.copy(base).multiplyScalar(1 - DIM * dim * (1 - g))
    }
  }

  function step(value: Float32Array, target: Float32Array, amount: number) {
    let moving = false
    for (let i = 0; i < value.length; i++) {
      const delta = target[i]! - value[i]!
      if (delta === 0) continue
      value[i] = Math.abs(delta) <= amount ? target[i]! : value[i]! + Math.sign(delta) * amount
      moving = true
    }
    return moving
  }

  /** Advances the ramp. Returns true when materials changed and a render is needed. */
  function update(now: number, instant: boolean) {
    // The first frame after idling advances by about one 60 Hz frame so the ramp starts smoothly.
    const amount = instant ? 1 : last ? Math.min(1, (now - last) / RAMP_MS) : 16 / RAMP_MS
    last = now
    const glowing = step(glow, glowTarget, amount), hovering = step(hover, hoverTarget, amount), dimming = dimTarget !== dim
    if (dimming) dim = Math.abs(dimTarget - dim) <= amount ? dimTarget : dim + Math.sign(dimTarget - dim) * amount
    const moving = glowing || hovering || dimming
    if (!moving && !dirty) { last = 0; return false }
    dirty = false
    apply()
    if (!moving) last = 0
    return true
  }

  /** Re-applies the layered state, e.g. after the rig changed the region tint. */
  function refresh() { dirty = true; apply() }

  /** First organ along the ray. Bones and muscles are ignored so thin ribs do not block the lungs. */
  function pick(ray: T.Raycaster): OrganId | null {
    hits.length = 0
    ray.intersectObjects(organMeshes, false, hits)
    const organ = hits.length ? resolveOrgan(hits[0]!.object) : null
    hits.length = 0
    return organ
  }

  function anchor(id: OrganId, target: T.Vector3) {
    const box = new T.Box3()
    for (const mesh of meshesByOrgan[highlightIds.indexOf(id)]!) box.expandByObject(mesh)
    return box.isEmpty() ? null : box.getCenter(target)
  }

  /** Drops references; the (possibly cloned) materials stay on their meshes and are released by disposeScene. */
  function dispose() {
    entries.length = 0; organMeshes.length = 0; owners.clear()
    for (const list of meshesByOrgan) list.length = 0
  }

  return { select, hover: hover_, update, refresh, pick, anchor, dispose,
    get selected() { return selected }, get hovered() { return hovered },
    organMeshCount: organMeshes.length }
}
export type OrganHighlighter = ReturnType<typeof createOrganHighlighter>
