import * as T from 'three'
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js'
import { disposeScene } from './disposeScene'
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
  material.onBeforeCompile = shader => {
    shader.fragmentShader = shader.fragmentShader.replace('#include <dithering_fragment>', `#include <dithering_fragment>
      float htRim = pow(1.0 - abs(dot(normalize(normal), normalize(vViewPosition))), 2.4);
      gl_FragColor.rgb = mix(gl_FragColor.rgb, vec3(0.36, 0.80, 0.93), htRim * 0.55);
      gl_FragColor.a = clamp(opacity + htRim * 0.42, 0.0, 0.6);`)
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

export async function loadAnatomyOverview(manager: T.LoadingManager) {
  const shell = loadBodyShell(manager)
  const results = await Promise.allSettled(parts.map(async name => {
    const gltf = await new GLTFLoader(manager).loadAsync(`${import.meta.env.BASE_URL}models/anatomy/${name}.glb`)
    try { return restoreAnatomySourcePose(gltf.scene, name) } catch (error) { disposeScene(gltf.scene); throw error }
  }))
  const failed = results.find(result => result.status === 'rejected')
  if (failed) {
    for (const result of results) if (result.status === 'fulfilled') disposeScene(result.value)
    void shell.then(skin => { if (skin) disposeScene(skin) })
    throw new Error('Human model: the reference organs and bones could not be loaded. Retry the anatomy view.')
  }
  const root = new T.Group(); root.name = 'BodyParts3D-common-coordinate-overview'
  for (const result of results) if (result.status === 'fulfilled') root.add(result.value)
  const skin = await shell
  if (skin) root.add(skin)
  return root
}
