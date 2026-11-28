/**
 * Anatomical selection points for the reference anatomy twin.
 *
 * Every position is derived from the BodyParts3D geometry that is actually loaded (organ bounding boxes, bone ends,
 * skin vertices), never from hand-typed coordinates, so the points stay attached to the anatomy if the assets or the
 * framing change. World frame after `buildSurfaceRig`: +Y up, +Z anterior (towards a viewer in the front view),
 * +X = the PATIENT'S LEFT (the viewer's right in the front view), metres, feet at y = 0.
 *
 * These are anatomical selection points for education. They are not sensors and carry no measurement.
 */
import * as T from 'three'
import type { RegionId } from '../types'
import type { PatientSide } from '../data/bodyParts'
import { conceptFromName, type OrganId } from './anatomyOrgans'

export type MarkerGroup = 'Head' | 'Neck' | 'Chest' | 'Abdomen' | 'Lower abdomen' | 'Arms' | 'Legs'
export const markerGroups: MarkerGroup[] = ['Head', 'Neck', 'Chest', 'Abdomen', 'Lower abdomen', 'Arms', 'Legs']
/** organ: internal organ (cyan); joint: bone end (blue); surface: skin or skeletal landmark (blue). */
export type MarkerKind = 'organ' | 'joint' | 'surface'

export interface MarkerDef {
  id: string
  label: string
  group: MarkerGroup
  kind: MarkerKind
  region: RegionId
  side?: PatientSide
  /** Organ group to glow when the point is selected. */
  organ?: OrganId
  /** 1 = always shown when there is room, 2 = secondary, 3 = face detail (shown when zoomed in or focused). */
  priority: 1 | 2 | 3
  /** Key into markerInfo (paired points share one explanation). */
  info: string
}

const L = 'left' as const, R = 'right' as const
const pair = (id: string, label: string, def: Omit<MarkerDef, 'id' | 'label' | 'side'>): MarkerDef[] => [
  { ...def, id: `${id}-left`, label: `Left ${label}`, side: L },
  { ...def, id: `${id}-right`, label: `Right ${label}`, side: R },
]

export const markerDefs: MarkerDef[] = [
  { id: 'brain', label: 'Brain', group: 'Head', kind: 'organ', region: 'head', organ: 'brain', priority: 1, info: 'brain' },
  ...pair('eye', 'eye', { group: 'Head', kind: 'organ', region: 'eyes', organ: 'eyes', priority: 3, info: 'eye' }),
  ...pair('ear', 'ear', { group: 'Head', kind: 'surface', region: 'head', priority: 3, info: 'ear' }),
  { id: 'nose', label: 'Nose', group: 'Head', kind: 'surface', region: 'head', priority: 3, info: 'nose' },
  { id: 'mouth', label: 'Mouth', group: 'Head', kind: 'surface', region: 'head', priority: 3, info: 'mouth' },
  { id: 'jaw', label: 'Jaw', group: 'Head', kind: 'joint', region: 'head', organ: 'jaw', priority: 3, info: 'jaw' },
  { id: 'front-neck', label: 'Front of neck', group: 'Neck', kind: 'surface', region: 'head', priority: 3, info: 'front-neck' },
  { id: 'thyroid', label: 'Thyroid', group: 'Neck', kind: 'organ', region: 'head', organ: 'thyroid', priority: 2, info: 'thyroid' },
  { id: 'cervical-spine', label: 'Cervical spine', group: 'Neck', kind: 'joint', region: 'head', organ: 'spine', priority: 2, info: 'cervical-spine' },
  { id: 'heart', label: 'Heart', group: 'Chest', kind: 'organ', region: 'chest', organ: 'heart', priority: 1, info: 'heart' },
  ...pair('lung', 'lung', { group: 'Chest', kind: 'organ', region: 'chest', organ: 'lungs', priority: 1, info: 'lungs' }),
  { id: 'upper-chest', label: 'Upper chest', group: 'Chest', kind: 'surface', region: 'chest', priority: 2, info: 'upper-chest' },
  { id: 'rib-cage', label: 'Rib cage', group: 'Chest', kind: 'surface', region: 'chest', priority: 2, info: 'rib-cage' },
  { id: 'liver', label: 'Liver', group: 'Abdomen', kind: 'organ', region: 'abdomen', organ: 'liver', priority: 1, info: 'liver' },
  { id: 'stomach', label: 'Stomach', group: 'Abdomen', kind: 'organ', region: 'abdomen', organ: 'stomach', priority: 1, info: 'stomach' },
  { id: 'pancreas', label: 'Pancreas', group: 'Abdomen', kind: 'organ', region: 'abdomen', organ: 'pancreas', priority: 2, info: 'pancreas' },
  { id: 'spleen', label: 'Spleen', group: 'Abdomen', kind: 'organ', region: 'abdomen', organ: 'spleen', priority: 2, info: 'spleen' },
  ...pair('kidney', 'kidney', { group: 'Abdomen', kind: 'organ', region: 'abdomen', organ: 'kidneys', priority: 1, info: 'kidneys' }),
  { id: 'navel', label: 'Navel', group: 'Abdomen', kind: 'surface', region: 'abdomen', priority: 2, info: 'navel' },
  { id: 'lower-back', label: 'Lower back', group: 'Abdomen', kind: 'surface', region: 'abdomen', priority: 2, info: 'lower-back' },
  { id: 'small-intestine', label: 'Small intestine', group: 'Lower abdomen', kind: 'organ', region: 'abdomen', organ: 'intestines', priority: 1, info: 'small-intestine' },
  { id: 'large-intestine', label: 'Large intestine', group: 'Lower abdomen', kind: 'organ', region: 'abdomen', organ: 'intestines', priority: 2, info: 'large-intestine' },
  { id: 'bladder', label: 'Bladder', group: 'Lower abdomen', kind: 'organ', region: 'abdomen', organ: 'bladder', priority: 1, info: 'bladder' },
  ...pair('shoulder', 'shoulder', { group: 'Arms', kind: 'joint', region: 'arms', priority: 1, info: 'shoulder' }),
  ...pair('elbow', 'elbow', { group: 'Arms', kind: 'joint', region: 'arms', priority: 1, info: 'elbow' }),
  ...pair('wrist', 'wrist', { group: 'Arms', kind: 'joint', region: 'arms', priority: 1, info: 'wrist' }),
  ...pair('hand', 'hand', { group: 'Arms', kind: 'joint', region: 'arms', priority: 2, info: 'hand' }),
  ...pair('hip', 'hip', { group: 'Legs', kind: 'joint', region: 'legs', priority: 1, info: 'hip' }),
  ...pair('knee', 'knee', { group: 'Legs', kind: 'joint', region: 'legs', priority: 1, info: 'knee' }),
  ...pair('calf', 'calf', { group: 'Legs', kind: 'surface', region: 'legs', priority: 2, info: 'calf' }),
  ...pair('ankle', 'ankle', { group: 'Legs', kind: 'joint', region: 'legs', priority: 1, info: 'ankle' }),
  ...pair('foot', 'foot', { group: 'Legs', kind: 'joint', region: 'legs', priority: 2, info: 'foot' }),
]
export const markerIds = markerDefs.map(def => def.id)
export const markerById = new Map(markerDefs.map(def => [def.id, def]))

/** BodyParts3D concept names (node name before " / ") the landmark math reads. */
export const landmarkConcepts = new Set<string>([
  'brain', 'left eyeball', 'right eyeball', 'mandible', 'skull', 'thyroid cartilage', 'cricoid cartilage', 'cervical vertebral column',
  'heart', 'left lung', 'right lung', 'sternum', 'liver', 'stomach', 'pancreas', 'spleen', 'left kidney', 'right kidney',
  'small intestine', 'large intestine', 'urinary bladder',
  ...['left', 'right'].flatMap(side => [`${side} humerus`, `${side} radius`, `${side} ulna`, `${side} hand`, `${side} femur`, `${side} tibia`,
    `${side} fibula`, `${side} foot`, `medial head of ${side} gastrocnemius`, `lateral head of ${side} gastrocnemius`]),
])
const isRib = (concept: string) => /^(left|right) \w+ rib$/.test(concept)

/** World-space vertex clouds. `structures` maps concept name to xyz triples; ribs are pooled under "rib". */
export interface LandmarkInput {
  structures: Map<string, Float32Array>
  skin?: { positions: Float32Array; normals: Float32Array }
}
export interface MarkerPlacement {
  /** At the structure itself (Internal view). */
  inner: T.Vector3
  /** On the skin above the structure (External view). */
  surface: T.Vector3
  /** Outward direction used for facing / back-face fading and focus. */
  normal: T.Vector3
}

// ---------------------------------------------------------------------------------------------------------------
// Point-cloud helpers (pure, allocation only on call; used once after load)

export function cloudBox(points: Float32Array, box = new T.Box3()) {
  box.makeEmpty()
  for (let i = 0; i < points.length; i += 3) {
    const x = points[i]!, y = points[i + 1]!, z = points[i + 2]!
    if (x < box.min.x) box.min.x = x; if (y < box.min.y) box.min.y = y; if (z < box.min.z) box.min.z = z
    if (x > box.max.x) box.max.x = x; if (y > box.max.y) box.max.y = y; if (z > box.max.z) box.max.z = z
  }
  return box
}
const axisIndex = { x: 0, y: 1, z: 2 } as const
/** Centroid of the points within `fraction` of the extent at one end of an axis (e.g. the top 6% of a bone). */
export function endCentroid(points: Float32Array, axis: 'x' | 'y' | 'z', end: 'min' | 'max', fraction: number, filter?: (x: number, y: number, z: number) => boolean) {
  const a = axisIndex[axis], box = cloudBox(points)
  const lo = box.min.getComponent(a), hi = box.max.getComponent(a), span = hi - lo
  const limit = end === 'max' ? hi - span * fraction : lo + span * fraction
  const sum = new T.Vector3(); let n = 0
  for (let i = 0; i < points.length; i += 3) {
    const v = points[i + a]!
    if (end === 'max' ? v < limit : v > limit) continue
    if (filter && !filter(points[i]!, points[i + 1]!, points[i + 2]!)) continue
    sum.x += points[i]!; sum.y += points[i + 1]!; sum.z += points[i + 2]!; n++
  }
  return n ? sum.divideScalar(n) : box.getCenter(new T.Vector3())
}
function filterCloud(points: Float32Array, keep: (x: number, y: number, z: number) => boolean) {
  const out: number[] = []
  for (let i = 0; i < points.length; i += 3) if (keep(points[i]!, points[i + 1]!, points[i + 2]!)) out.push(points[i]!, points[i + 1]!, points[i + 2]!)
  return new Float32Array(out)
}
function concat(...clouds: (Float32Array | undefined)[]) {
  const present = clouds.filter((c): c is Float32Array => !!c && c.length > 0)
  if (present.length === 1) return present[0]!
  const out = new Float32Array(present.reduce((n, c) => n + c.length, 0))
  let offset = 0
  for (const c of present) { out.set(c, offset); offset += c.length }
  return out
}

/**
 * Projects an interior point onto the skin along `direction`: among skin vertices within `radius` of the ray
 * from `point`, the first one along the direction (where the ray leaves the body). Returns the position lifted slightly off the skin
 * and that vertex's normal. Falls back to the interior point when the skin is missing.
 */
export function projectToSkin(skin: LandmarkInput['skin'], point: T.Vector3, direction: T.Vector3, radius = .014, lift = .004): { surface: T.Vector3; normal: T.Vector3 } {
  const d = direction.clone().normalize()
  if (!skin) return { surface: point.clone(), normal: d }
  const { positions, normals } = skin
  let best = -1, bestT = Infinity
  for (let attempt = 0; attempt < 3 && best < 0; attempt++) {
    const r2 = (radius * (1 + attempt * 1.5)) ** 2
    for (let i = 0; i < positions.length; i += 3) {
      const px = positions[i]! - point.x, py = positions[i + 1]! - point.y, pz = positions[i + 2]! - point.z
      const t = px * d.x + py * d.y + pz * d.z
      if (t <= 0 || t >= bestT) continue
      const qx = px - d.x * t, qy = py - d.y * t, qz = pz - d.z * t
      if (qx * qx + qy * qy + qz * qz > r2) continue
      best = i; bestT = t
    }
  }
  if (best < 0) return { surface: point.clone(), normal: d }
  const normal = new T.Vector3(normals[best], normals[best + 1], normals[best + 2])
  if (normal.lengthSq() < 1e-8 || normal.dot(d) < 0) normal.copy(d)
  normal.normalize()
  return { surface: new T.Vector3(positions[best], positions[best + 1], positions[best + 2]).addScaledVector(normal, lift), normal }
}

/** Skin vertex with the largest value along `direction` among vertices accepted by `filter`. */
function skinExtreme(skin: LandmarkInput['skin'], direction: T.Vector3, filter: (x: number, y: number, z: number) => boolean) {
  if (!skin) return null
  let best = -1, bestT = -Infinity
  const { positions } = skin
  for (let i = 0; i < positions.length; i += 3) {
    const x = positions[i]!, y = positions[i + 1]!, z = positions[i + 2]!
    if (!filter(x, y, z)) continue
    const t = x * direction.x + y * direction.y + z * direction.z
    if (t > bestT) { bestT = t; best = i }
  }
  if (best < 0) return null
  const n = new T.Vector3(skin.normals[best], skin.normals[best + 1], skin.normals[best + 2])
  if (n.lengthSq() < 1e-8) n.copy(direction)
  return { point: new T.Vector3(positions[best], positions[best + 1], positions[best + 2]), normal: n.normalize() }
}

/**
 * Navel: on the anterior midline between the liver and the bladder, the skin's front profile (max z per height bin)
 * has its deepest local dip relative to a smoothed profile. That dip is the umbilicus of the reference skin.
 */
function findNavel(skin: LandmarkInput['skin'], top: number, bottom: number, midX: number) {
  if (!skin || top <= bottom) return null
  const bin = .005, bins = Math.max(3, Math.ceil((top - bottom) / bin)), front = new Float32Array(bins).fill(-Infinity)
  const { positions } = skin
  for (let i = 0; i < positions.length; i += 3) {
    const x = positions[i]!, y = positions[i + 1]!, z = positions[i + 2]!
    if (Math.abs(x - midX) > .012 || y < bottom || y >= top) continue
    const b = Math.min(bins - 1, Math.floor((y - bottom) / bin))
    if (z > front[b]!) front[b] = z
  }
  const window = 8
  let bestDip = 0, bestBin = -1
  for (let b = window; b < bins - window; b++) {
    if (!Number.isFinite(front[b]!)) continue
    let sum = 0, n = 0
    for (let k = b - window; k <= b + window; k++) if (Number.isFinite(front[k]!)) { sum += front[k]!; n++ }
    const dip = sum / n - front[b]!
    if (dip > bestDip) { bestDip = dip; bestBin = b }
  }
  return bestBin < 0 ? null : bottom + (bestBin + .5) * bin
}

const UP = new T.Vector3(0, 1, 0), ANTERIOR = new T.Vector3(0, 0, 1), POSTERIOR = new T.Vector3(0, 0, -1)

/**
 * Computes all marker placements. Throws only if the core anatomy is missing; optional structures (extras.glb)
 * fall back to the nearest available anatomy so every marker still resolves to a finite position.
 */
export function computeMarkerPlacements(input: LandmarkInput): Map<string, MarkerPlacement> {
  const s = (name: string) => input.structures.get(name)
  const need = (name: string) => { const c = s(name); if (!c?.length) throw new Error(`Body markers: missing ${name}`); return c }
  const center = (cloud: Float32Array) => cloudBox(cloud).getCenter(new T.Vector3())
  const skin = input.skin
  const out = new Map<string, MarkerPlacement>()
  const put = (id: string, inner: T.Vector3, direction: T.Vector3, radius?: number) => {
    const { surface, normal } = projectToSkin(skin, inner, direction, radius)
    out.set(id, { inner, surface, normal })
  }
  /** Skin points are their own surface: the interior position is pushed slightly inwards along the normal. */
  const putSurface = (id: string, point: T.Vector3, normal: T.Vector3) => {
    out.set(id, { inner: point.clone().addScaledVector(normal, -.01), surface: point.clone().addScaledVector(normal, .004), normal: normal.clone() })
  }

  // Head ---------------------------------------------------------------------------------------------------------
  const brain = need('brain'), brainBox = cloudBox(brain)
  put('brain', center(brain), new T.Vector3(0, .55, .83))
  const skull = s('skull')
  const headBox = skull ? cloudBox(skull) : brainBox.clone().expandByScalar(.02)
  const midX = (headBox.min.x + headBox.max.x) / 2
  // Eyes: eyeball centres; without the extras, the anterior-inferior brain box approximates the orbit level.
  const eyeFallback = (sign: number) => new T.Vector3(midX + sign * .032, brainBox.min.y + (brainBox.max.y - brainBox.min.y) * .3, brainBox.max.z - .005)
  const eyeL = s('left eyeball') ? center(s('left eyeball')!) : eyeFallback(1)
  const eyeR = s('right eyeball') ? center(s('right eyeball')!) : eyeFallback(-1)
  // The skin mesh is open at the eyelids, so the External point is the front of the eyeball (cornea) itself.
  for (const [id, inner, concept] of [['eye-left', eyeL, 'left eyeball'], ['eye-right', eyeR, 'right eyeball']] as const) {
    const cloud = s(concept)
    if (!cloud) { put(id, inner, ANTERIOR); continue }
    out.set(id, { inner, surface: endCentroid(cloud, 'z', 'max', .08).add(new T.Vector3(0, 0, .004)), normal: ANTERIOR.clone() })
  }
  const eyeY = (eyeL.y + eyeR.y) / 2, headHalf = (headBox.max.x - headBox.min.x) / 2 + .03
  const inHead = (x: number, y: number, z: number, y0: number, y1: number) => y >= y0 && y <= y1 && Math.abs(x - midX) < headHalf && z > headBox.min.z - .03 && z < headBox.max.z + .04
  // Ears: lateral skin extremes slightly below eye level (external ear).
  for (const [id, sign] of [['ear-left', 1], ['ear-right', -1]] as const) {
    const hit = skinExtreme(skin, new T.Vector3(sign, 0, 0), (x, y, z) => inHead(x, y, z, eyeY - .035, eyeY + .005))
    if (hit) putSurface(id, hit.point, hit.normal)
    else put(id, new T.Vector3(midX + sign * headHalf * .8, eyeY - .015, (headBox.min.z + headBox.max.z) / 2), new T.Vector3(sign, 0, 0))
  }
  // Nose tip: most anterior skin point below the eyes.
  const noseHit = skinExtreme(skin, ANTERIOR, (x, y, z) => Math.abs(x - midX) < .02 && inHead(x, y, z, eyeY - .065, eyeY - .005))
  const nose = noseHit ? noseHit.point : new T.Vector3(midX, eyeY - .04, Math.max(eyeL.z, eyeR.z) + .03)
  if (noseHit) putSurface('nose', noseHit.point, noseHit.normal); else put('nose', nose, ANTERIOR)
  // Jaw: the chin (lowest anterior point of the mandible). Mouth: between the nose tip and the chin, on the skin.
  const mandible = s('mandible')
  const mandibleMidZ = mandible ? cloudBox(mandible).getCenter(new T.Vector3()).z : 0
  const chin = mandible ? endCentroid(mandible, 'y', 'min', .15, (x, _y, z) => Math.abs(x - midX) < .02 && z > mandibleMidZ) : new T.Vector3(midX, eyeY - .12, nose.z - .02)
  put('jaw', chin, ANTERIOR)
  const mouth = new T.Vector3(midX, nose.y - (nose.y - chin.y) * .4, chin.z)
  put('mouth', mouth, ANTERIOR)

  // Neck ---------------------------------------------------------------------------------------------------------
  const thyroidCartilage = s('thyroid cartilage'), cricoid = s('cricoid cartilage')
  const sternum = need('sternum'), sternumBox = cloudBox(sternum)
  const larynx = thyroidCartilage ? endCentroid(thyroidCartilage, 'z', 'max', .25) : new T.Vector3(midX, chin.y - (chin.y - sternumBox.max.y) * .45, sternumBox.max.z)
  // Front of the neck: the cricoid cartilage, the firm ring just below the Adam's apple (which sits behind the chin
  // in the front view, so a point there would cover the jaw point).
  const cricoidBox = cricoid ? cloudBox(cricoid) : null
  put('front-neck', cricoid ? endCentroid(cricoid, 'z', 'max', .3) : new T.Vector3(larynx.x, larynx.y - .02, larynx.z), ANTERIOR)
  // The thyroid isthmus lies over the 2nd–4th tracheal rings, about 2 cm below the cricoid cartilage.
  const thyroid = cricoidBox ? new T.Vector3((cricoidBox.min.x + cricoidBox.max.x) / 2, cricoidBox.min.y - .02, cricoidBox.max.z - .004)
    : new T.Vector3(larynx.x, larynx.y - .045, larynx.z - .005)
  put('thyroid', thyroid, ANTERIOR)
  const cervical = s('cervical vertebral column')
  put('cervical-spine', cervical ? center(cervical) : new T.Vector3(midX, (chin.y + sternumBox.max.y) / 2, headBox.min.z + .03), POSTERIOR)

  // Chest --------------------------------------------------------------------------------------------------------
  put('heart', center(need('heart')), ANTERIOR)
  put('lung-left', center(need('left lung')), ANTERIOR)
  put('lung-right', center(need('right lung')), ANTERIOR)
  // Upper chest: the manubrium (top quarter of the sternum).
  put('upper-chest', endCentroid(sternum, 'y', 'max', .25), ANTERIOR)
  // Rib cage: the lateral wall of the rib cage on the patient's right, 60% up the ribs (clear of the organ points).
  const ribs = need('rib'), ribBox = cloudBox(ribs), ribY = ribBox.min.y + (ribBox.max.y - ribBox.min.y) * .6
  const ribSide = endCentroid(ribs, 'x', 'min', .06, (_x, y) => Math.abs(y - ribY) < .03)
  put('rib-cage', ribSide, new T.Vector3(-.8, 0, .6))

  // Abdomen ------------------------------------------------------------------------------------------------------
  const liver = need('liver'), bladderCloud = s('urinary bladder')
  // The liver's thin left lobe stretches its bounding box across the midline; its point is the centre of the
  // box of the right-of-midline part, where most of its mass lies.
  const liverRight = filterCloud(liver, x => x < midX)
  put('liver', center(liverRight.length ? liverRight : liver), ANTERIOR)
  put('stomach', center(need('stomach')), ANTERIOR)
  const pancreas = s('pancreas'), spleen = s('spleen'), kidneyL = need('left kidney'), kidneyR = need('right kidney')
  const kidneyLBox = cloudBox(kidneyL), kidneyRBox = cloudBox(kidneyR)
  put('pancreas', pancreas ? center(pancreas) : new T.Vector3((kidneyLBox.min.x + kidneyRBox.max.x) / 2, kidneyLBox.max.y - .02, kidneyLBox.max.z + .02), ANTERIOR)
  put('spleen', spleen ? center(spleen) : new T.Vector3(kidneyLBox.max.x, kidneyLBox.max.y, kidneyLBox.min.z + .02), new T.Vector3(.5, 0, .87))
  // Kidneys lie against the back wall of the abdomen, so their skin points are on the back.
  put('kidney-left', center(kidneyL), POSTERIOR)
  put('kidney-right', center(kidneyR), POSTERIOR)
  const small = need('small intestine'), large = need('large intestine')
  put('small-intestine', center(small), ANTERIOR)
  // The colon frames the small intestine, so its box centre would coincide with it; the ascending colon
  // (the large intestine's band on the patient's right) is used as its point instead.
  put('large-intestine', endCentroid(large, 'x', 'min', .22), ANTERIOR)
  const liverBox = cloudBox(liver), smallBox = cloudBox(small)
  const bladderTop = bladderCloud ? cloudBox(bladderCloud).max.y : smallBox.min.y
  put('bladder', bladderCloud ? center(bladderCloud) : new T.Vector3(midX, smallBox.min.y, smallBox.max.z), ANTERIOR)
  const navelY = findNavel(skin, liverBox.min.y, bladderTop, midX) ?? (smallBox.min.y + smallBox.max.y) / 2
  put('navel', new T.Vector3(midX, navelY, smallBox.getCenter(new T.Vector3()).z), ANTERIOR, .01)
  // Lower back: at the level of the kidneys' lower poles (about the third lumbar vertebra), on the midline.
  put('lower-back', new T.Vector3(midX, Math.min(kidneyLBox.min.y, kidneyRBox.min.y), Math.min(kidneyLBox.min.z, kidneyRBox.min.z)), POSTERIOR, .01)

  // Limbs --------------------------------------------------------------------------------------------------------
  for (const side of ['left', 'right'] as const) {
    const sign = side === 'left' ? 1 : -1
    const humerus = need(`${side} humerus`), forearm = concat(need(`${side} radius`), need(`${side} ulna`))
    put(`shoulder-${side}`, endCentroid(humerus, 'y', 'max', .07), ANTERIOR)
    put(`elbow-${side}`, endCentroid(humerus, 'y', 'min', .05).lerp(endCentroid(forearm, 'y', 'max', .05), .5), ANTERIOR)
    const wrist = endCentroid(forearm, 'y', 'min', .05)
    put(`wrist-${side}`, wrist, ANTERIOR)
    const hand = s(`${side} hand`)
    if (hand) put(`hand-${side}`, center(hand), ANTERIOR)
    else {
      // Without the hand bones: continue the forearm direction by about a hand's palm length.
      const axis = wrist.clone().sub(endCentroid(forearm, 'y', 'max', .05)).normalize()
      put(`hand-${side}`, wrist.clone().addScaledVector(axis, .08), ANTERIOR)
    }
    const femur = need(`${side} femur`), femurBox = cloudBox(femur), femurMidX = (femurBox.min.x + femurBox.max.x) / 2
    // Hip: the femoral head is the medial half of the proximal femur (the greater trochanter is lateral).
    put(`hip-${side}`, endCentroid(femur, 'y', 'max', .08, x => sign * (x - femurMidX) < 0), ANTERIOR)
    const shin = concat(need(`${side} tibia`), s(`${side} fibula`))
    put(`knee-${side}`, endCentroid(femur, 'y', 'min', .04).lerp(endCentroid(need(`${side} tibia`), 'y', 'max', .04), .5), ANTERIOR)
    const calf = concat(s(`medial head of ${side} gastrocnemius`), s(`lateral head of ${side} gastrocnemius`))
    put(`calf-${side}`, calf.length ? center(calf) : endCentroid(shin, 'y', 'max', .35), POSTERIOR)
    // Ankle joint: between the lower ends of the tibia (medial malleolus) and fibula (lateral malleolus), nearer the tibia.
    const fibula = s(`${side} fibula`)
    const tibiaEnd = endCentroid(need(`${side} tibia`), 'y', 'min', .04)
    const ankle = fibula ? tibiaEnd.lerp(endCentroid(fibula, 'y', 'min', .04), .35) : tibiaEnd
    put(`ankle-${side}`, ankle, ANTERIOR)
    const foot = s(`${side} foot`)
    put(`foot-${side}`, foot ? center(foot) : new T.Vector3(ankle.x, ankle.y * .5, ankle.z + .06), UP, .018)
  }
  // Paired limb and organ points also face their own side, so they stay visible in that side view (positions
  // are unchanged; only the direction used for back-face fading). Eyes and ears keep their own directions.
  for (const [id, placement] of out) {
    const side = id.endsWith('-left') ? 1 : id.endsWith('-right') ? -1 : 0
    if (!side || id.startsWith('eye-') || id.startsWith('ear-')) continue
    placement.normal.x += side * .85
    placement.normal.normalize()
  }
  return out
}

/**
 * Reads the world-space vertex clouds the landmark math needs from a loaded anatomy scene, plus the skin.
 * Call after the rig has framed the model (world matrices final).
 */
export function gatherLandmarkInput(root: T.Object3D, skinMesh?: T.Mesh | null): LandmarkInput {
  root.updateMatrixWorld(true)
  const parts = new Map<string, Float32Array[]>()
  const vertex = new T.Vector3()
  const worldPositions = (mesh: T.Mesh) => {
    const attribute = mesh.geometry.getAttribute('position')
    const out = new Float32Array(attribute.count * 3)
    for (let i = 0; i < attribute.count; i++) {
      vertex.fromBufferAttribute(attribute, i).applyMatrix4(mesh.matrixWorld)
      out[i * 3] = vertex.x; out[i * 3 + 1] = vertex.y; out[i * 3 + 2] = vertex.z
    }
    return out
  }
  root.traverse(object => {
    if (!(object instanceof T.Mesh) || object.userData.bodyShell) return
    let concept: string | null = null
    for (let node: T.Object3D | null = object; node && !concept; node = node.parent) {
      const name = conceptFromName(node.name)
      if (name && (landmarkConcepts.has(name) || isRib(name))) concept = isRib(name) ? 'rib' : name
      if (node.name.startsWith('BodyParts3D-')) break
    }
    if (!concept) return
    if (!parts.has(concept)) parts.set(concept, [])
    parts.get(concept)!.push(worldPositions(object))
  })
  const structures = new Map<string, Float32Array>()
  for (const [name, clouds] of parts) structures.set(name, concat(...clouds))
  let skin: LandmarkInput['skin']
  if (skinMesh) {
    const positions = worldPositions(skinMesh)
    const normalAttribute = skinMesh.geometry.getAttribute('normal')
    const normals = new Float32Array(positions.length)
    if (normalAttribute) {
      const normalMatrix = new T.Matrix3().getNormalMatrix(skinMesh.matrixWorld)
      for (let i = 0; i < normalAttribute.count; i++) {
        vertex.fromBufferAttribute(normalAttribute, i).applyMatrix3(normalMatrix).normalize()
        normals[i * 3] = vertex.x; normals[i * 3 + 1] = vertex.y; normals[i * 3 + 2] = vertex.z
      }
    }
    skin = { positions, normals }
  }
  return { structures, skin }
}

/** Progress of the visual "Scan body" demonstration (nothing is measured or collected). */
export interface ScanState { phase: 'idle' | 'running' | 'done' | 'cancelled'; progress: number; step: number }
