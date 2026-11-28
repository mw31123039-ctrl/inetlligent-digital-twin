import * as THREE from 'three'

/**
 * Runtime-only realism pass for the bundled Rocketbox reference person.
 * The GLB on disk is unchanged (its hash is checked by tests); only the in-memory
 * materials are upgraded to physical skin and cloth shading.
 */
const looks: Record<string, Partial<THREE.MeshPhysicalMaterialParameters>> = {
  // Face, neck and scalp: soft skin highlight plus a warm sheen that stands in for light scattering under skin.
  m002_head: { roughness: .55, specularIntensity: .5, specularColor: new THREE.Color('#ffe6da'), sheen: .26, sheenColor: new THREE.Color('#d9826a'), sheenRoughness: .55, clearcoat: .04, clearcoatRoughness: .6 },
  // Clothing atlas (also holds arm and leg skin): matte fabric with a gentle cloth sheen.
  m002_body: { roughness: .84, specularIntensity: .3, sheen: .4, sheenColor: new THREE.Color('#fff4ec'), sheenRoughness: .8 },
  // Hair, eyelashes and other alpha-masked cards.
  m002_opacity: { roughness: .6, specularIntensity: .3, sheen: .08, sheenColor: new THREE.Color('#6b5444'), sheenRoughness: .4 },
}

export function enhanceHumanMaterials(root: THREE.Object3D, maxAnisotropy: number) {
  const replaced = new Map<THREE.Material, THREE.Material>()
  root.traverse(object => {
    if (!(object instanceof THREE.Mesh)) return
    const upgrade = (material: THREE.Material) => {
      if (!(material instanceof THREE.MeshStandardMaterial) || material instanceof THREE.MeshPhysicalMaterial || !looks[material.name]) return material
      const existing = replaced.get(material)
      if (existing) return existing
      const physical = new THREE.MeshPhysicalMaterial({
        name: material.name, color: material.color, map: material.map, normalMap: material.normalMap, normalScale: material.normalScale,
        metalness: material.metalness, side: material.side, alphaTest: material.alphaTest, transparent: material.transparent,
        opacity: material.opacity, alphaToCoverage: material.alphaToCoverage, depthWrite: material.depthWrite,
        ...looks[material.name],
      })
      physical.envMapIntensity = 1
      // Stronger surface relief: fabric folds, seams and facial detail from the original normal maps.
      if (physical.normalMap) physical.normalScale = material.normalScale.clone().multiplyScalar(1.6)
      // Hair and lashes: anti-aliased cut-out edges (alpha-to-coverage with MSAA) instead of jagged alpha test.
      if (material.name === 'm002_opacity') { physical.alphaToCoverage = true; physical.transparent = false; physical.alphaTest = Math.max(.45, material.alphaTest) }
      for (const texture of [physical.map, physical.normalMap]) if (texture) { texture.anisotropy = Math.min(8, maxAnisotropy); texture.needsUpdate = true }
      replaced.set(material, physical)
      return physical
    }
    object.material = Array.isArray(object.material) ? object.material.map(upgrade) : upgrade(object.material)
  })
  replaced.forEach((_physical, original) => original.dispose())
}
