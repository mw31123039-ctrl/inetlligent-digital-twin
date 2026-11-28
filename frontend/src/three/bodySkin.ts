/**
 * External ("medical mannequin") body for the reference anatomy twin, the External/Internal crossfade and the
 * shared scan-band uniforms. The opaque body reuses the BodyParts3D skin geometry of the glass shell (one
 * geometry, two materials), so both views are exactly the same surface.
 */
import * as T from 'three'

export interface ScanUniforms {
  htScanY: { value: number }
  htScanStrength: { value: number }
}
export function createScanUniforms(): ScanUniforms { return { htScanY: { value: -10 }, htScanStrength: { value: 0 } } }

/** Adds a world-height varying and a soft cyan scan band to a built-in material's shader. */
export function injectScanBand(shader: T.WebGLProgramParametersWithUniforms, uniforms: ScanUniforms, apply: string) {
  shader.uniforms.htScanY = uniforms.htScanY
  shader.uniforms.htScanStrength = uniforms.htScanStrength
  shader.vertexShader = shader.vertexShader
    .replace('#include <common>', '#include <common>\nvarying float vHtWorldY;')
    .replace('#include <project_vertex>', '#include <project_vertex>\nvHtWorldY = (modelMatrix * vec4(transformed, 1.0)).y;')
  shader.fragmentShader = shader.fragmentShader
    .replace('#include <common>', '#include <common>\nvarying float vHtWorldY;\nuniform float htScanY;\nuniform float htScanStrength;')
    .replace('#include <dithering_fragment>', `#include <dithering_fragment>
      float htBandOffset = (vHtWorldY - htScanY) / 0.014;
      float htBand = htScanStrength * exp(-htBandOffset * htBandOffset);
      float htTrail = htScanStrength * smoothstep(0.0, 0.18, vHtWorldY - htScanY) * (1.0 - smoothstep(0.18, 0.42, vHtWorldY - htScanY)) * 0.16;
      ${apply}`)
}

export interface SkinController {
  mesh: T.Mesh
  /** 0 = Internal (glass shell + organs), 1 = External (opaque body, organs hidden). */
  setExternal(amount: number): void
  /** Plain clinical shorts (modesty garment) over the pelvic region, between the given heights. */
  applyGarment(top: number, bottom: number, hipY: number): void
}

/**
 * Builds the opaque body next to the glass shell. Matte, natural neutral skin tone with a soft sheen and a slight
 * warm lift in the shadows (a cheap subsurface impression). No texture: BodyParts3D has no skin photography.
 */
export function createBodySkin(shell: T.Mesh, organs: T.Object3D[], uniforms: ScanUniforms): SkinController {
  const material = new T.MeshPhysicalMaterial({
    color: '#ffffff', vertexColors: true, roughness: .62, metalness: 0,
    sheen: .45, sheenRoughness: .55, sheenColor: new T.Color('#ffd9c8'),
    clearcoat: .04, clearcoatRoughness: .7, emissive: new T.Color('#2a130b'), emissiveIntensity: .12,
    envMapIntensity: .8, transparent: false, opacity: 1,
  })
  material.onBeforeCompile = shader => {
    injectScanBand(shader, uniforms, `
      // Soft wrap light: warms the terminator slightly, like light scattering under skin.
      float htWrap = pow(1.0 - abs(dot(normalize(normal), normalize(vViewPosition))), 3.0);
      gl_FragColor.rgb += vec3(0.055, 0.026, 0.018) * htWrap;
      gl_FragColor.rgb = mix(gl_FragColor.rgb, vec3(0.30, 0.74, 0.98), clamp(htBand * 0.85 + htTrail, 0.0, 1.0));`)
  }
  material.customProgramCacheKey = () => 'ht-body-skin'
  const geometry = shell.geometry
  const base = new T.Color('#d7b8a3')
  if (!geometry.getAttribute('color')) {
    const count = geometry.getAttribute('position').count, colors = new Float32Array(count * 3)
    for (let i = 0; i < count; i++) { colors[i * 3] = base.r; colors[i * 3 + 1] = base.g; colors[i * 3 + 2] = base.b }
    geometry.setAttribute('color', new T.BufferAttribute(colors, 3))
  }
  const mesh = new T.Mesh(geometry, material)
  mesh.name = 'Reference body surface (external view)'
  mesh.userData.bodyShell = true
  mesh.userData.externalSkin = true
  mesh.raycast = () => {}
  mesh.renderOrder = 1
  shell.parent?.add(mesh)
  mesh.position.copy(shell.position); mesh.quaternion.copy(shell.quaternion); mesh.scale.copy(shell.scale)
  const shellMaterial = shell.material as T.Material & { userData: { htFade?: { value: number } } }

  function setExternal(amount: number) {
    const a = T.MathUtils.clamp(amount, 0, 1)
    mesh.visible = a > .001
    const opaque = a >= .999
    if (material.transparent === opaque) { material.transparent = !opaque; material.needsUpdate = true }
    material.opacity = a
    material.depthWrite = opaque
    mesh.castShadow = a > .5; mesh.receiveShadow = opaque
    shell.visible = a < .999
    if (shellMaterial.userData.htFade) shellMaterial.userData.htFade.value = 1 - a
    for (const organ of organs) organ.visible = !opaque
  }


  // Plain clinical shorts (a separate fabric mesh, built in applyGarment).
  const garmentMaterial = new T.MeshPhysicalMaterial({ color: '#33475e', roughness: .78, metalness: 0, sheen: .18, sheenRoughness: .6, sheenColor: new T.Color('#8fa6bf'), envMapIntensity: .9 })
  garmentMaterial.onBeforeCompile = shader => injectScanBand(shader, uniforms, 'gl_FragColor.rgb = mix(gl_FragColor.rgb, vec3(0.30, 0.74, 0.98), clamp(htBand * 0.85 + htTrail, 0.0, 1.0));')
  garmentMaterial.customProgramCacheKey = () => 'ht-body-garment'
  let garment: T.Mesh | null = null

  function setExternalAll(amount: number) {
    setExternal(amount)
    if (!garment) return
    const a = T.MathUtils.clamp(amount, 0, 1), opaque = a >= .999
    garment.visible = a > .001
    if (garmentMaterial.transparent === opaque) { garmentMaterial.transparent = !opaque; garmentMaterial.needsUpdate = true }
    garmentMaterial.opacity = a; garmentMaterial.depthWrite = opaque
    garment.castShadow = a > .5
  }

  /**
   * Modesty: plain, loose clinical shorts from the waist to the upper thighs, lofted from the skin's own
   * horizontal cross-sections (outermost skin per angle around the trunk, smoothed, lifted 4 mm). Being one
   * smooth star-shaped surface, it covers the pelvic region without following any of its detail. The forearms and
   * hands beside the hips are excluded via the empty gap between thigh and hand at hip height. The skin underneath
   * is also tinted, so no skin tone shows through at the edges.
   */
  function applyGarment(top: number, bottom: number, hipY: number) {
    const position = geometry.getAttribute('position'), color = geometry.getAttribute('color') as T.BufferAttribute
    const matrix = shell.matrixWorld, v = new T.Vector3()
    const world = new Float32Array(position.count * 3)
    for (let i = 0; i < position.count; i++) { v.fromBufferAttribute(position, i).applyMatrix4(matrix); world[i * 3] = v.x; world[i * 3 + 1] = v.y; world[i * 3 + 2] = v.z }
    const bin = .005, bins = 80, filled = new Uint8Array(bins)
    for (let i = 0; i < position.count; i++) {
      if (Math.abs(world[i * 3 + 1]! - hipY) > .09) continue
      const b = Math.floor(Math.abs(world[i * 3]!) / bin)
      if (b < bins) filled[b] = 1
    }
    let limit = .19
    for (let b = Math.round(.12 / bin); b < bins; b++) if (!filled[b]) { let e = b; while (e < bins && !filled[e]) e++; limit = (b + e) / 2 * bin; break }

    // Cross-sections: rows from bottom to top, angular bins around each row's centre.
    const rows = 28, angles = 72, dy = (top - bottom) / (rows - 1)
    const cx = new Float64Array(rows), cz = new Float64Array(rows), counts = new Uint32Array(rows)
    const minX = new Float64Array(rows).fill(Infinity), maxX = new Float64Array(rows).fill(-Infinity), minZ = new Float64Array(rows).fill(Infinity), maxZ = new Float64Array(rows).fill(-Infinity)
    const rowOf = (y: number) => Math.round((y - bottom) / dy)
    for (let i = 0; i < position.count; i++) {
      const x = world[i * 3]!, y = world[i * 3 + 1]!, z = world[i * 3 + 2]!
      if (Math.abs(x) >= limit) continue
      const r = rowOf(y)
      if (r < 0 || r >= rows) continue
      minX[r] = Math.min(minX[r]!, x); maxX[r] = Math.max(maxX[r]!, x); minZ[r] = Math.min(minZ[r]!, z); maxZ[r] = Math.max(maxZ[r]!, z); counts[r]++
    }
    // Row centres: the middle of each cross-section's bounds (independent of mesh density), smoothed along the body.
    for (let r = 0; r < rows; r++) if (counts[r]) { cx[r] = (minX[r]! + maxX[r]!) / 2; cz[r] = (minZ[r]! + maxZ[r]!) / 2 }
    for (const centre of [cx, cz]) for (let pass = 0; pass < 3; pass++) { const copy = centre.slice(); for (let r = 1; r < rows - 1; r++) if (counts[r - 1] && counts[r + 1]) centre[r] = (copy[r - 1]! + copy[r]! * 2 + copy[r + 1]!) / 4 }
    const radius = new Float32Array(rows * angles)
    for (let i = 0; i < position.count; i++) {
      const x = world[i * 3]!, y = world[i * 3 + 1]!, z = world[i * 3 + 2]!
      if (Math.abs(x) >= limit) continue
      const r = rowOf(y)
      if (r < 0 || r >= rows || !counts[r]) continue
      const a = ((Math.round(Math.atan2(z - cz[r]!, x - cx[r]!) / (Math.PI * 2) * angles) % angles) + angles) % angles
      const d = Math.hypot(x - cx[r]!, z - cz[r]!)
      if (d > radius[r * angles + a]!) radius[r * angles + a] = d
    }
    // Fill empty bins, then smooth around and along the body so the fabric hangs smoothly.
    for (let r = 0; r < rows; r++) for (let a = 0; a < angles; a++) {
      if (radius[r * angles + a]) continue
      let k = 1
      while (k < angles / 2 && !radius[r * angles + (a + k) % angles] && !radius[r * angles + (a - k + angles) % angles]) k++
      radius[r * angles + a] = Math.max(radius[r * angles + (a + k) % angles]!, radius[r * angles + (a - k + angles) % angles]!)
    }
    // Morphological closing: a local maximum (dilation) keeps the fabric outside the skin, then averaging makes
    // it hang smoothly without following any body detail. The row centres are smoothed as well.
    const smooth = new Float32Array(radius.length)
    for (let r = 0; r < rows; r++) for (let a = 0; a < angles; a++) {
      let peak = 0
      for (let dr = -1; dr <= 1; dr++) for (let da = -3; da <= 3; da++) {
        const rr = r + dr
        if (rr >= 0 && rr < rows) peak = Math.max(peak, radius[rr * angles + (a + da + angles) % angles]!)
      }
      smooth[r * angles + a] = peak
    }
    radius.set(smooth)
    for (let pass = 0; pass < 4; pass++) {
      for (let r = 0; r < rows; r++) for (let a = 0; a < angles; a++) {
        let sum = 0, n = 0
        for (let dr = -2; dr <= 2; dr++) for (let da = -3; da <= 3; da++) {
          const rr = r + dr
          if (rr < 0 || rr >= rows) continue
          // Plain averaging: the fabric does not follow body detail. Any skin that pokes through is tinted the same.
          sum += radius[rr * angles + (a + da + angles) % angles]!; n++
        }
        smooth[r * angles + a] = sum / n
      }
      radius.set(smooth)
    }
    const vertices = new Float32Array(rows * (angles + 1) * 3), indices: number[] = []
    for (let r = 0; r < rows; r++) {
      const y = bottom + r * dy
      for (let a = 0; a <= angles; a++) {
        const theta = a / angles * Math.PI * 2, d = radius[r * angles + a % angles]! + .004
        const o = (r * (angles + 1) + a) * 3
        vertices[o] = cx[r]! + Math.cos(theta) * d; vertices[o + 1] = y; vertices[o + 2] = cz[r]! + Math.sin(theta) * d
      }
    }
    for (let r = 0; r < rows - 1; r++) for (let a = 0; a < angles; a++) {
      const i0 = r * (angles + 1) + a, i1 = i0 + 1, i2 = i0 + angles + 1, i3 = i2 + 1
      indices.push(i0, i2, i1, i1, i2, i3)
    }
    const shape = new T.BufferGeometry()
    shape.setAttribute('position', new T.BufferAttribute(vertices, 3))
    shape.setIndex(indices)
    shape.computeVertexNormals()
    // Built in world space; stored in the shell's parent frame so it moves with the body.
    const parent = shell.parent
    if (parent) { parent.updateMatrixWorld(true); shape.applyMatrix4(parent.matrixWorld.clone().invert()) }
    garment?.geometry.dispose()
    garment?.removeFromParent()
    garment = new T.Mesh(shape, garmentMaterial)
    garment.name = 'Clinical shorts (modesty garment, external view)'
    garment.userData.bodyShell = true
    garment.userData.externalSkin = true
    garment.raycast = () => {}
    garment.renderOrder = 1
    parent?.add(garment)

    const tint = new T.Color('#33475e'), mixed = new T.Color()
    const edge = .006
    for (let i = 0; i < position.count; i++) {
      const x = Math.abs(world[i * 3]!), y = world[i * 3 + 1]!
      const inside = T.MathUtils.smoothstep(y, bottom - edge, bottom + edge) * (1 - T.MathUtils.smoothstep(y, top - edge, top + edge)) * (1 - T.MathUtils.smoothstep(x, limit - .01, limit))
      mixed.copy(base).lerp(tint, inside)
      color.setXYZ(i, mixed.r, mixed.g, mixed.b)
    }
    color.needsUpdate = true
    setExternalAll(material.opacity)
  }

  setExternal(1)
  return { mesh, setExternal: setExternalAll, applyGarment }
}
