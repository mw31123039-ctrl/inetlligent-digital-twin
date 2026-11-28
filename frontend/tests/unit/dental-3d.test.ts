import { describe, expect, it } from 'vitest'
import fs from 'node:fs'
import path from 'node:path'
import * as T from 'three'
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js'
import { conceptForFdi, fdiForConcept, modelledTeeth, toothInfo, twinViews, dentalMarkers } from '../../src/dental/dentalTwin'
import { teeth } from '../../src/dental/model'
import translations from '../../src/i18n/locales/dental-3d'

const dir = path.resolve(__dirname, '../../public/models/dental')
const manifest = JSON.parse(fs.readFileSync(path.join(dir, 'teeth.manifest.json'), 'utf8')) as {
  teeth: { fdi: number; node: string; concept: string; source_element: string; sha256: string; centroid: [number, number, number] }[]
  jaws: { node: string; concept: string }[]; bytes: number; third_molars: string
}

describe('FDI mapping for the realistic dental atlas', () => {
  it('maps all 32 permanent teeth to the right quadrant, side and tooth type', () => {
    const expected: Record<number, string> = { 1: 'right upper', 2: 'left upper', 3: 'left lower', 4: 'right lower' }
    const kinds = ['central secondary incisor', 'lateral secondary incisor', 'secondary canine', 'first secondary premolar', 'second secondary premolar', 'first secondary molar', 'second secondary molar', 'third secondary molar']
    for (const tooth of teeth) {
      const concept = conceptForFdi(tooth.fdi), q = Math.floor(tooth.fdi / 10)
      expect(concept).toBe(`${expected[q]} ${kinds[tooth.position - 1]} tooth`)
      expect(concept.startsWith(tooth.side)).toBe(true)
      expect(concept.includes(tooth.jaw)).toBe(true)
      expect(fdiForConcept(concept)).toBe(tooth.fdi)
    }
    expect(teeth).toHaveLength(32)
    expect(() => conceptForFdi(19)).toThrow()
    expect(fdiForConcept('mandible')).toBeNull()
  })

  it('describes every tooth (position, type, third molars marked as not modelled)', () => {
    expect(toothInfo(11)).toMatchObject({ jaw: 'Upper jaw', side: 'Patient’s right', type: 'Incisor', modelled: true })
    expect(toothInfo(26)).toMatchObject({ jaw: 'Upper jaw', side: 'Patient’s left', type: 'Molar', roots: 3 })
    expect(toothInfo(33)).toMatchObject({ jaw: 'Lower jaw', side: 'Patient’s left', type: 'Canine' })
    expect(toothInfo(45)).toMatchObject({ jaw: 'Lower jaw', side: 'Patient’s right', type: 'Premolar' })
    for (const fdi of [18, 28, 38, 48]) expect(toothInfo(fdi)!.modelled).toBe(false)
    expect(modelledTeeth).toHaveLength(28)
  })

  it('ships 28 BodyParts3D teeth whose geometry sits in the expected quadrant', () => {
    expect(manifest.third_molars).toMatch(/not present/)
    expect(manifest.teeth.map(t => t.fdi).sort()).toEqual([...modelledTeeth].sort())
    for (const tooth of manifest.teeth) {
      expect(tooth.node).toBe(`tooth-${tooth.fdi}`)
      expect(tooth.concept).toBe(conceptForFdi(tooth.fdi))
      expect(tooth.source_element).toMatch(/^FJ\d+$/)
      expect(tooth.sha256).toMatch(/^[0-9a-f]{64}$/)
      const q = Math.floor(tooth.fdi / 10), [x, y] = tooth.centroid
      // Display frame: +X is the patient's left; upper teeth sit above lower teeth.
      expect(x < 0).toBe(q === 1 || q === 4)
      const opposite = manifest.teeth.find(t => t.fdi === (q <= 2 ? tooth.fdi + 20 : tooth.fdi - 20))!
      if (q <= 2) expect(y).toBeGreaterThan(opposite.centroid[1])
    }
    expect(manifest.jaws.map(j => j.node).sort()).toEqual(['mandible', 'maxilla-left', 'maxilla-right'])
    const bytes = fs.statSync(path.join(dir, 'teeth.glb')).size
    expect(bytes).toBe(manifest.bytes)
    expect(bytes).toBeLessThan(8 * 1024 * 1024)
  })

  it('names one GLB node per tooth by FDI number', async () => {
    const data = fs.readFileSync(path.join(dir, 'teeth.glb'))
    const gltf = await new GLTFLoader().parseAsync(data.buffer.slice(data.byteOffset, data.byteOffset + data.byteLength) as ArrayBuffer, '')
    const names: string[] = []
    gltf.scene.traverse(o => { if (o instanceof T.Mesh) names.push(o.name) })
    for (const fdi of modelledTeeth) expect(names).toContain(`tooth-${fdi}`)
    expect(names.filter(n => n.startsWith('tooth-'))).toHaveLength(28)
  })

  it('translates every view, marker and tooth-detail string', () => {
    const keys = new Set(Object.keys(translations))
    for (const v of twinViews.filter(v => v.id !== 'front')) { expect(keys.has(v.label)).toBe(true); expect(keys.has(v.hint)).toBe(true) }
    for (const m of dentalMarkers) { expect(keys.has(m.label)).toBe(true); expect(keys.has(m.note)).toBe(true) }
    for (const fdi of [11, 13, 14, 16, 18]) { const info = toothInfo(fdi)!; expect(keys.has(info.note)).toBe(true); expect(keys.has(info.type)).toBe(true) }
    for (const value of Object.values(translations)) { expect(value.ckb).toBeTruthy(); expect(value.ar).toBeTruthy() }
  })
})
