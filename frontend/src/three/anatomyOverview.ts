import * as T from 'three'
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js'
import { disposeScene } from './disposeScene'
import { conceptFromName } from './anatomyOrgans'
import { createScanUniforms, injectScanBand, type ScanUniforms } from './bodySkin'
import type { RegionId } from '../types'

const parts = ['head', 'chest', 'abdomen', 'arms-left', 'arms-right', 'legs-left', 'legs-right'] as const

/** Undo only regional centering/scale. Preserve the common source's Z-up -> Y-up rotation. */
export function restoreAnatomySourcePose(scene: T.Group, name: typeof parts[number]) {
  const source = scene.getObjectByName('BodyParts3D-' + name)
  if (!source || scene.children.length !== 1) throw new Error('Human model: the reference anatomy source transform could not be verified.')
  source.position.set(0, 0, 0); source.scale.set(1, 1, 1)
  source.updateMatrixWorld(true)
  const region = name.split('-')[0] as RegionId
  scene.traverse(object => {
    if (object instanceof T.Mesh) {
      object.userData.bodyRegion = region
      object.userData.patientSide = name.endsWith('-left') ? 'left' : name.endsWith('-right') ? 'right' : undefined
    }
  })
  return scene
}

/** Translucent "medical glass" body: faint fill, brighter cyan rim at grazing angles (Fresnel), no depth writes. */
export function createBodyShellMaterial() {
  const material = new T.MeshPhysicalMaterial({ color: '#cfe8f6', roughness: .22, metalness: 0, transparent: true, opacity: .1, depthWrite: false, side: T.FrontSide, envMapIntensity: 1.4 })
  // Crossfade (External/Internal) and the scan band; the viewer shares these uniforms with the opaque body.
  const fade = { value: 1 }, scan: ScanUniforms = createScanUniforms()
  material.userData.htFade = fade
  material.userData.htScan = scan
  material.onBeforeCompile = shader => {
    shader.uniforms.htFade = fade
    shader.fragmentShader = shader.fragmentShader.replace('#include <common>', '#include <common>\nuniform float htFade;')
    injectScanBand(shader, scan, `
      float htRim = pow(1.0 - abs(dot(normalize(normal), normalize(vViewPosition))), 2.4);
      gl_FragColor.rgb = mix(gl_FragColor.rgb, vec3(0.36, 0.80, 0.93), htRim * 0.55);
      gl_FragColor.a = clamp(opacity + htRim * 0.42, 0.0, 0.6);
      gl_FragColor.rgb = mix(gl_FragColor.rgb, vec3(0.32, 0.76, 1.0), clamp(htBand + htTrail, 0.0, 1.0));
      gl_FragColor.a = max(gl_FragColor.a, htBand * 0.75 + htTrail * 0.5) * htFade;`)
  }
  material.customProgramCacheKey = () => 'ht-body-shell'
  return material
}

/** Optional whole-body skin (BodyParts3D FJ2810) in the same source frame. Missing or broken file: organs still show. */
async function loadBodyShell(manager: T.LoadingManager) {
  try {
    const gltf = await new GLTFLoader(manager).loadAsync(`${import.meta.env.BASE_URL}models/anatomy/skin.glb`)
    const source = gltf.scene.getObjectByName('BodyParts3D-skin')
    if (!source) { disposeScene(gltf.scene); return null }
    source.position.set(0, 0, 0); source.scale.set(1, 1, 1); source.updateMatrixWorld(true)
    gltf.scene.traverse(object => {
      if (!(object instanceof T.Mesh)) return
      for (const old of Array.isArray(object.material) ? object.material : [object.material]) old.dispose()
      object.material = createBodyShellMaterial()
      object.userData.bodyShell = true
      object.renderOrder = 2
      object.raycast = () => {} // clicks pass through to the organs inside
    })
    gltf.scene.name = 'BodyParts3D-skin-shell'
    return gltf.scene
  } catch { return null }
}

/** Region (and side) of each structure in extras.glb, so region picking and highlighting keep working. */
function extrasRegion(concept: string): { region: RegionId; side?: 'left' | 'right' } {
  const side = concept.startsWith('left ') ? 'left' as const : concept.startsWith('right ') ? 'right' as const : undefined
  if (concept.endsWith('eyeball')) return { region: 'eyes', side }
  if (concept.endsWith(' hand')) return { region: 'arms', side }
  if (concept.endsWith(' foot')) return { region: 'legs', side }
  if (['pancreas', 'spleen', 'urinary bladder'].includes(concept)) return { region: 'abdomen' }
  return { region: 'head' }
}

/**
 * Optional extra structures (pancreas, spleen, bladder, laryngeal cartilages, mandible, skull, cervical spine,
 * eyeballs, hand and foot bones; see scripts/prepare-extra-anatomy.mjs). Missing file: everything else still works.
 */
async function loadExtras(manager: T.LoadingManager) {
  try {
    const gltf = await new GLTFLoader(manager).loadAsync(`${import.meta.env.BASE_URL}models/anatomy/extras.glb`)
    const source = gltf.scene.getObjectByName('BodyParts3D-extras')
    if (!source || gltf.scene.children.length !== 1) { disposeScene(gltf.scene); return null }
    source.position.set(0, 0, 0); source.scale.set(1, 1, 1); source.updateMatrixWorld(true)
    gltf.scene.traverse(object => {
      if (!(object instanceof T.Mesh)) return
      let concept: string | null = null
      for (let node: T.Object3D | null = object; node && !concept; node = node.parent) concept = conceptFromName(node.name)
      const { region, side } = extrasRegion(concept ?? '')
      object.userData.bodyRegion = region
      object.userData.patientSide = side
    })
    gltf.scene.name = 'BodyParts3D-extras-scene'
    return gltf.scene
  } catch { return null }
}

export async function loadAnatomyOverview(manager: T.LoadingManager) {
  // All files load in parallel; the skin and the extras are optional.
  const shell = loadBodyShell(manager), extras = loadExtras(manager)
  const results = await Promise.allSettled(parts.map(async name => {
    const gltf = await new GLTFLoader(manager).loadAsync(`${import.meta.env.BASE_URL}models/anatomy/${name}.glb`)
    try { return restoreAnatomySourcePose(gltf.scene, name) } catch (error) { disposeScene(gltf.scene); throw error }
  }))
  const failed = results.find(result => result.status === 'rejected')
  if (failed) {
    for (const result of results) if (result.status === 'fulfilled') disposeScene(result.value)
    void shell.then(skin => { if (skin) disposeScene(skin) })
    void extras.then(extra => { if (extra) disposeScene(extra) })
    throw new Error('Human model: the reference organs and bones could not be loaded. Retry the anatomy view.')
  }
  const root = new T.Group(); root.name = 'BodyParts3D-common-coordinate-overview'
  for (const result of results) if (result.status === 'fulfilled') root.add(result.value)
  const extra = await extras
  if (extra) root.add(extra)
  const skin = await shell
  if (skin) root.add(skin)
  return root
}

/** The glass-shell skin mesh of a loaded overview, if present. */
export function findBodyShell(root: T.Object3D): T.Mesh | null {
  let found: T.Mesh | null = null
  root.traverse(object => { if (!found && object instanceof T.Mesh && object.userData.bodyShell && !object.userData.externalSkin) found = object })
  return found
}
