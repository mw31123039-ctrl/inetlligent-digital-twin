import { describe, expect, it } from 'vitest'
import * as T from 'three'
import { createOrganHighlighter, organFromName, organIds, organInfo, resolveOrgan } from '../../src/three/anatomyOrgans'

function element(name: string, material = new T.MeshStandardMaterial()) {
  const node = new T.Group(); node.name = name
  const mesh = new T.Mesh(new T.BoxGeometry(.1, .1, .1), material); mesh.name = 'grp1'
  node.add(mesh)
  return { node, mesh }
}

describe('anatomy organ picking', () => {
  it('maps BodyParts3D element names to organ groups', () => {
    expect(organFromName('cerebellum / FJ1781')).toBe('brain')
    expect(organFromName('brainstem / FJ1738')).toBe('brain')
    expect(organFromName('right lung / FJ2041')).toBe('lungs')
    expect(organFromName('left kidney / FJ3145')).toBe('kidneys')
    expect(organFromName('small intestine / FJ2573')).toBe('intestines')
    // GLTFLoader-sanitized forms, including a uniqueness suffix.
    expect(organFromName('right_lung__FJ2041')).toBe('lungs')
    expect(organFromName('heart__FJ2417_1')).toBe('heart')
    expect(organFromName('left_femur__FJ3259')).toBeNull()
    expect(organFromName('left femur / FJ3259')).toBeNull()
    expect(organFromName('grp1')).toBeNull()
  })

  it('resolves the organ by walking up from the hit mesh and stops at the model root', () => {
    const root = new T.Group(); root.name = 'BodyParts3D-chest'
    const heart = element('heart / FJ2417'), rib = element('left first rib / FJ3228')
    root.add(heart.node, rib.node)
    expect(resolveOrgan(heart.mesh)).toBe('heart')
    expect(resolveOrgan(rib.mesh)).toBeNull()
  })

  it('has educational content for every organ', () => {
    for (const id of organIds) {
      expect(organInfo[id].summary.length).toBeGreaterThan(80)
      expect(organInfo[id].facts.length).toBeGreaterThanOrEqual(2)
    }
  })

  it('glows the selected organ, dims the rest, isolates shared materials and restores on deselect', () => {
    const root = new T.Group(); root.name = 'BodyParts3D-chest'
    const shared = new T.MeshStandardMaterial({ color: '#ffffff' })
    const heart = element('heart / FJ2417', shared), lung = element('left lung / FJ2441', shared), rib = element('left first rib / FJ3228')
    root.add(heart.node, lung.node, rib.node)
    const layer = createOrganHighlighter(root)
    expect(heart.mesh.material).not.toBe(lung.mesh.material)
    layer.select('heart')
    expect(layer.update(0, true)).toBe(true)
    const heartMaterial = heart.mesh.material as T.MeshStandardMaterial, ribMaterial = rib.mesh.material as T.MeshStandardMaterial
    expect(heartMaterial.emissiveIntensity).toBeGreaterThan(.4)
    expect(heartMaterial.emissive.getHexString()).toBe('43cbe8')
    expect(ribMaterial.color.r).toBeLessThan(1)
    expect(layer.update(16, false)).toBe(false)
    layer.select(null)
    layer.update(100, false); layer.update(250, false); layer.update(500, false)
    expect(heartMaterial.emissiveIntensity).toBe(0)
    expect(ribMaterial.color.r).toBe(1)
    layer.dispose()
  })
})
