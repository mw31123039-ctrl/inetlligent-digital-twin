import { describe, expect, it } from 'vitest'
import fs from 'node:fs'
import path from 'node:path'
import * as T from 'three'
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js'
import { computeMarkerPlacements, endCentroid, gatherLandmarkInput, markerById, markerDefs, markerGroups, markerIds, projectToSkin, type LandmarkInput } from '../../src/three/bodyMarkers'
import { markerInfo } from '../../src/three/markerInfo'
import { conceptFromName, organFromName } from '../../src/three/anatomyOrgans'
import { buildSurfaceRig } from '../../src/three/buildSurfaceRig'

const anatomy = path.resolve(__dirname, '../../public/models/anatomy')
const parts = ['head', 'chest', 'abdomen', 'arms-left', 'arms-right', 'legs-left', 'legs-right', 'extras', 'skin']

async function loadReference() {
  const loader = new GLTFLoader()
  const root = new T.Group()
  let skin: T.Mesh | null = null
  for (const name of parts) {
    const bytes = fs.readFileSync(path.join(anatomy, `${name}.glb`))
    const gltf = await loader.parseAsync(bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength) as ArrayBuffer, '')
    const source = gltf.scene.getObjectByName('BodyParts3D-' + name)!
    source.position.set(0, 0, 0); source.scale.set(1, 1, 1)
    if (name === 'skin') gltf.scene.traverse(o => { if (o instanceof T.Mesh) { o.userData.bodyShell = true; skin = o } })
    root.add(gltf.scene)
  }
  buildSurfaceRig(root, true)
  return { root, skin: skin as T.Mesh | null }
}

/** A tiny synthetic body: each structure is a box of points, so expected landmarks are known exactly. */
function synthetic(): LandmarkInput {
  const box = (cx: number, cy: number, cz: number, sx: number, sy: number, sz: number) => {
    const out: number[] = []
    for (const dx of [-1, 0, 1]) for (const dy of [-1, -.5, 0, .5, 1]) for (const dz of [-1, 0, 1]) out.push(cx + dx * sx / 2, cy + dy * sy / 2, cz + dz * sz / 2)
    return new Float32Array(out)
  }
  const structures = new Map<string, Float32Array>([
    ['brain', box(0, 1.65, 0, .14, .1, .16)], ['heart', box(.03, 1.3, .05, .1, .12, .08)],
    ['left lung', box(.08, 1.32, 0, .1, .2, .12)], ['right lung', box(-.08, 1.32, 0, .1, .2, .12)],
    ['sternum', box(0, 1.3, .1, .03, .18, .02)], ['rib', box(0, 1.28, 0, .3, .3, .2)],
    ['liver', box(-.06, 1.12, .02, .2, .12, .14)], ['stomach', box(.06, 1.12, .03, .1, .1, .08)],
    ['left kidney', box(.06, 1.05, -.05, .05, .1, .04)], ['right kidney', box(-.06, 1.04, -.05, .05, .1, .04)],
    ['small intestine', box(0, .98, .03, .2, .14, .1)], ['large intestine', box(0, .98, .03, .26, .2, .12)],
  ])
  for (const [side, sign] of [['left', 1], ['right', -1]] as const) {
    structures.set(`${side} humerus`, box(sign * .19, 1.25, 0, .03, .3, .03))
    structures.set(`${side} radius`, box(sign * .2, .95, .01, .02, .26, .02))
    structures.set(`${side} ulna`, box(sign * .21, .95, -.01, .02, .26, .02))
    structures.set(`${side} femur`, box(sign * .09, .7, 0, .04, .44, .04))
    structures.set(`${side} tibia`, box(sign * .09, .27, 0, .03, .4, .03))
    structures.set(`${side} fibula`, box(sign * .11, .27, -.01, .02, .4, .02))
  }
  return { structures }
}

describe('anatomical marker landmarks', () => {
  it('defines 45 uniquely identified points in the seven groups, each with translated-ready info', () => {
    expect(markerIds).toHaveLength(45)
    expect(new Set(markerIds).size).toBe(45)
    for (const def of markerDefs) {
      expect(markerGroups).toContain(def.group)
      const info = markerInfo(def)
      expect(info.summary.length).toBeGreaterThan(60)
      expect(info.facts.length).toBeGreaterThanOrEqual(2)
      if (def.side) expect(def.label.toLowerCase().startsWith(def.side)).toBe(true)
    }
  })

  it('takes bone ends and patient sides from the geometry (synthetic body)', () => {
    const placements = computeMarkerPlacements(synthetic())
    for (const id of markerIds) {
      const p = placements.get(id)!
      expect(p, id).toBeTruthy()
      expect([...p.inner.toArray(), ...p.surface.toArray(), ...p.normal.toArray()].every(Number.isFinite), id).toBe(true)
    }
    // Patient left is +X (the viewer's right in the front view).
    for (const base of ['shoulder', 'elbow', 'wrist', 'hand', 'hip', 'knee', 'ankle', 'foot', 'lung', 'kidney', 'eye', 'ear']) {
      expect(placements.get(`${base}-left`)!.inner.x, base).toBeGreaterThan(placements.get(`${base}-right`)!.inner.x)
    }
    expect(placements.get('shoulder-left')!.inner.y).toBeCloseTo(1.4, 3)
    expect(placements.get('ankle-left')!.inner.y).toBeLessThan(placements.get('knee-left')!.inner.y)
  })

  it('projects interior points to the first skin vertex along the ray', () => {
    const positions = new Float32Array([0, 1, .1, 0, 1, .2, 0, 1, -.15, .5, 1, .3])
    const normals = new Float32Array([0, 0, 1, 0, 0, 1, 0, 0, -1, 0, 0, 1])
    const front = projectToSkin({ positions, normals }, new T.Vector3(0, 1, 0), new T.Vector3(0, 0, 1))
    expect(front.surface.z).toBeCloseTo(.104, 3)
    const back = projectToSkin({ positions, normals }, new T.Vector3(0, 1, 0), new T.Vector3(0, 0, -1))
    expect(back.surface.z).toBeCloseTo(-.154, 3)
    expect(endCentroid(new Float32Array([0, 0, 0, 0, 1, 0, 0, 2, 0, 1, 2, 0]), 'y', 'max', .1).x).toBeCloseTo(.5)
  })

  it('parses sanitized node names', () => {
    expect(conceptFromName('left_humerus__FJ3123')).toBe('left humerus')
    expect(conceptFromName('urinary bladder / FJ3149')).toBe('urinary bladder')
    expect(conceptFromName('grp1')).toBeNull()
    expect(organFromName('urinary_bladder__FJ3149')).toBe('bladder')
    expect(organFromName('thyroid cartilage / FJ2808')).toBe('thyroid')
    expect(organFromName('left eyeball / FJ1317')).toBe('eyes')
  })

  it('places all 45 points on the real reference anatomy with correct sides and order', async () => {
    const { root, skin } = await loadReference()
    expect(skin).toBeTruthy()
    const input = gatherLandmarkInput(root, skin)
    const placements = computeMarkerPlacements(input)
    const at = (id: string) => placements.get(id)!.inner
    const surf = (id: string) => placements.get(id)!.surface
    if (process.env.MARKER_DUMP) for (const id of markerIds) console.log(id.padEnd(16), at(id).toArray().map(v => v.toFixed(3)).join(' '), '|', surf(id).toArray().map(v => v.toFixed(3)).join(' '))
    expect(placements.size).toBe(45)
    for (const id of markerIds) {
      const p = placements.get(id)!
      expect([...p.inner.toArray(), ...p.surface.toArray()].every(Number.isFinite), id).toBe(true)
      expect(p.inner.y, id).toBeGreaterThanOrEqual(-.01)
      expect(p.inner.y, id).toBeLessThanOrEqual(1.81)
    }
    for (const base of ['shoulder', 'elbow', 'wrist', 'hand', 'hip', 'knee', 'calf', 'ankle', 'foot', 'lung', 'kidney', 'eye', 'ear']) {
      expect(at(`${base}-left`).x, base).toBeGreaterThan(0)
      expect(at(`${base}-right`).x, base).toBeLessThan(0)
    }
    // Liver on the patient's right, stomach and spleen on the left, heart slightly left.
    expect(at('liver').x).toBeLessThan(0)
    expect(at('stomach').x).toBeGreaterThan(0)
    expect(at('spleen').x).toBeGreaterThan(0)
    expect(at('heart').x).toBeGreaterThan(0)
    // Vertical order.
    const order = (ids: string[]) => { for (let i = 1; i < ids.length; i++) expect(at(ids[i - 1]!).y, `${ids[i - 1]} above ${ids[i]}`).toBeGreaterThan(at(ids[i]!).y) }
    order(['brain', 'eye-left', 'nose', 'mouth', 'jaw', 'front-neck', 'thyroid', 'upper-chest', 'heart', 'stomach', 'navel', 'bladder'])
    order(['shoulder-left', 'elbow-left', 'wrist-left', 'hand-left'])
    order(['hip-right', 'knee-right', 'calf-right', 'ankle-right', 'foot-right'])
    // External points sit on the skin in front of / behind the structure.
    expect(surf('heart').z).toBeGreaterThan(at('heart').z)
    expect(surf('kidney-left').z).toBeLessThan(at('kidney-left').z)
    expect(surf('cervical-spine').z).toBeLessThan(at('cervical-spine').z)
    expect(surf('nose').z).toBeGreaterThan(surf('mouth').z - .01)
  }, 60_000)
})

describe('marker metadata', () => {
  it('maps every marker to a region the symptom flow understands', () => {
    for (const def of markerDefs) expect(['eyes', 'head', 'chest', 'abdomen', 'arms', 'legs']).toContain(def.region)
    expect(markerById.get('eye-left')!.region).toBe('eyes')
    expect(markerById.get('hip-left')!.side).toBe('left')
  })
})

describe('twin 3D translations', () => {
  it('has Sorani and Arabic text for every point, group, organ text and panel string', async () => {
    const modules = import.meta.glob<{ default: Record<string, { ckb: string; ar: string }> }>('../../src/i18n/locales/*.ts', { eager: true })
    const dictionary = new Map<string, { ckb: string; ar: string }>()
    for (const module of Object.values(modules)) for (const [key, value] of Object.entries(module.default)) dictionary.set(key, value)
    const { organInfo, highlightIds } = await import('../../src/three/anatomyOrgans')
    const strings = new Set<string>(markerGroups)
    for (const def of markerDefs) { strings.add(def.label); const info = markerInfo(def); strings.add(info.summary); info.facts.forEach(f => strings.add(f)) }
    for (const id of highlightIds) { strings.add(organInfo[id].name); strings.add(organInfo[id].summary); organInfo[id].facts.forEach(f => strings.add(f)) }
    for (const file of ['src/avatar/OrganPanel.vue', 'src/avatar/HumanAvatarView.vue', 'src/components/HumanBodyViewer.vue']) {
      const source = fs.readFileSync(path.resolve(__dirname, '../..', file), 'utf8')
      for (const match of source.matchAll(/\bt\('((?:[^'\\]|\\.)+)'/g)) strings.add(match[1]!.replace(/\\'/g, "'"))
    }
    for (const label of ['Organ point', 'Joint point', 'Surface point', 'Head', 'Chest', 'Abdomen', 'Legs']) strings.add(label)
    const missing = [...strings].filter(text => { const entry = dictionary.get(text); return !entry?.ckb || !entry?.ar })
    expect(missing).toEqual([])
  })
})
