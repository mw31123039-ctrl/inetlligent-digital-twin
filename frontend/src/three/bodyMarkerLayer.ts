/**
 * Renders the anatomical selection points as one THREE.Points draw call (one shared geometry and shader material
 * for all 45 points) plus one selection halo sprite. Per-frame work reuses typed arrays: no allocations.
 *
 * Visibility rules: points facing away from the camera fade out; points are accepted greedily in priority order
 * with a minimum on-screen separation, so they never overlap; face-detail points (priority 3) appear only when
 * zoomed in or when the head is focused. The active and hovered points always win.
 */
import * as T from 'three'
import { markerDefs, type MarkerDef, type MarkerPlacement } from './bodyMarkers'
import type { ScanUniforms } from './bodySkin'

const ORGAN = new T.Color('#2cc6e6'), JOINT = new T.Color('#3d7cf5')
const vertexShader = /* glsl */`
attribute float aSize;
attribute vec3 aColor;
attribute float aAlpha;
attribute float aActive;
attribute float aPhase;
uniform float uPixelRatio;
uniform float uTime;
uniform float uPulse;
uniform float htScanY;
uniform float htScanStrength;
uniform float uFlash;
varying vec3 vColor;
varying float vAlpha;
varying float vActive;
varying float vPulse;
varying float vLit;
void main() {
  vec4 mv = modelViewMatrix * vec4(position, 1.0);
  gl_Position = projectionMatrix * mv;
  float d = (position.y - htScanY) / 0.06;
  float passing = htScanStrength * exp(-d * d);
  float scanned = htScanStrength * step(htScanY, position.y) * 0.3;
  vLit = clamp(max(passing, scanned) + uFlash * 0.7, 0.0, 1.0);
  vPulse = uPulse * fract(uTime * 0.45 + aPhase);
  vColor = aColor;
  vAlpha = aAlpha;
  vActive = aActive;
  gl_PointSize = aSize * (1.0 + aActive * 0.3 + passing * 0.45) * 3.0 * uPixelRatio;
}`
const fragmentShader = /* glsl */`
varying vec3 vColor;
varying float vAlpha;
varying float vActive;
varying float vPulse;
varying float vLit;
void main() {
  // r = 1.0 at the edge of the solid dot; the quad reaches r = 3.0 for the glow and pulse ring.
  float r = length(gl_PointCoord * 2.0 - 1.0) * 3.0;
  float core = 1.0 - smoothstep(0.82, 1.0, r);
  float rim = smoothstep(0.62, 0.8, r) * (1.0 - smoothstep(0.8, 1.0, r));
  float glow = exp(-r * r * 1.15) * (0.38 + vLit * 0.62);
  float pulseRadius = 1.0 + vPulse * 1.8;
  float pulse = exp(-pow((r - pulseRadius) / 0.16, 2.0)) * (1.0 - vPulse) * 0.55 * step(0.001, vPulse);
  float ring = vActive * exp(-pow((r - 1.75) / 0.13, 2.0)) * 0.95;
  vec3 color = mix(vColor, vec3(1.0), (1.0 - smoothstep(0.0, 0.6, r)) * 0.55 + rim * 0.75 + vLit * 0.25);
  float alpha = max(core, max(glow, max(pulse, ring)));
  if (alpha * vAlpha < 0.01) discard;
  gl_FragColor = vec4(color, alpha * vAlpha);
}`

function haloTexture() {
  const size = 128
  const data = new Uint8Array(size * size * 4)
  for (let y = 0; y < size; y++) for (let x = 0; x < size; x++) {
    const r = Math.hypot(x - size / 2 + .5, y - size / 2 + .5) / (size / 2)
    const a = Math.max(0, 1 - r) ** 2 * (.55 + .45 * Math.exp(-(((r - .55) / .12) ** 2)))
    const i = (y * size + x) * 4
    data[i] = 255; data[i + 1] = 255; data[i + 2] = 255; data[i + 3] = Math.round(Math.min(1, a) * 255)
  }
  const texture = new T.DataTexture(data, size, size)
  texture.needsUpdate = true
  texture.magFilter = T.LinearFilter; texture.minFilter = T.LinearFilter
  return texture
}

export interface MarkerLayerState { ext: number; detail: boolean; focusHead: boolean; reduced: boolean; internalFacing?: boolean }

export function createMarkerLayer(placements: Map<string, MarkerPlacement>, scan: ScanUniforms) {
  const defs: MarkerDef[] = markerDefs.filter(def => placements.has(def.id))
  const n = defs.length
  const inner = new Float32Array(n * 3), surface = new Float32Array(n * 3), normals = new Float32Array(n * 3)
  const positions = new Float32Array(n * 3), sizes = new Float32Array(n), colors = new Float32Array(n * 3)
  const alpha = new Float32Array(n), target = new Float32Array(n), active = new Float32Array(n), phase = new Float32Array(n)
  const screenX = new Float32Array(n), screenY = new Float32Array(n), facing = new Float32Array(n)
  const accepted = new Int16Array(n)
  defs.forEach((def, i) => {
    const p = placements.get(def.id)!
    p.inner.toArray(inner, i * 3); p.surface.toArray(surface, i * 3); p.normal.toArray(normals, i * 3)
    const color = def.kind === 'organ' ? ORGAN : JOINT
    color.toArray(colors, i * 3)
    sizes[i] = def.kind === 'organ' ? (def.priority === 1 ? 10 : 9) : def.kind === 'joint' ? 8.5 : 7.5
    phase[i] = (i * .618) % 1
  })
  // Acceptance order: priority, then organs before surface points, then the definition order (stable).
  const order = defs.map((_, i) => i).sort((a, b) => defs[a]!.priority - defs[b]!.priority || Number(defs[b]!.kind === 'organ') - Number(defs[a]!.kind === 'organ') || a - b)
  const geometry = new T.BufferGeometry()
  const positionAttribute = new T.BufferAttribute(positions, 3).setUsage(T.DynamicDrawUsage)
  const alphaAttribute = new T.BufferAttribute(alpha, 1).setUsage(T.DynamicDrawUsage)
  const activeAttribute = new T.BufferAttribute(active, 1).setUsage(T.DynamicDrawUsage)
  geometry.setAttribute('position', positionAttribute)
  geometry.setAttribute('aSize', new T.BufferAttribute(sizes, 1))
  geometry.setAttribute('aColor', new T.BufferAttribute(colors, 3))
  geometry.setAttribute('aAlpha', alphaAttribute)
  geometry.setAttribute('aActive', activeAttribute)
  geometry.setAttribute('aPhase', new T.BufferAttribute(phase, 1))
  const uniforms = { uPixelRatio: { value: 1 }, uTime: { value: 0 }, uPulse: { value: 1 }, uFlash: { value: 0 }, htScanY: scan.htScanY, htScanStrength: scan.htScanStrength }
  const material = new T.ShaderMaterial({ vertexShader, fragmentShader, uniforms, transparent: true, depthTest: false, depthWrite: false })
  const points = new T.Points(geometry, material)
  points.name = 'Anatomical selection points'
  points.frustumCulled = false
  points.renderOrder = 20
  points.raycast = () => {}
  const texture = haloTexture()
  const halo = new T.Sprite(new T.SpriteMaterial({ map: texture, color: '#3fd0ee', transparent: true, depthTest: false, depthWrite: false, blending: T.AdditiveBlending, opacity: 0 }))
  halo.name = 'Selected point halo'
  halo.renderOrder = 19
  halo.visible = false
  halo.raycast = () => {}
  const group = new T.Group(); group.name = 'Body markers'
  group.add(halo, points)

  let selected = -1, hovered = -1, lastExt = -1, last = 0, haloLevel = 0, haloOrgan = false
  const tmp = new T.Vector3(), toCamera = new T.Vector3(), normal = new T.Vector3()
  const indexOf = (id: string | null) => id ? defs.findIndex(def => def.id === id) : -1

  /** Advances fades and projections. Returns true while anything is still animating. */
  function update(camera: T.PerspectiveCamera, width: number, height: number, state: MarkerLayerState, now: number) {
    const dt = last ? Math.min(.1, (now - last) / 1000) : 1 / 60
    last = now
    if (state.ext !== lastExt) {
      for (let i = 0; i < n * 3; i++) positions[i] = inner[i]! + (surface[i]! - inner[i]!) * state.ext
      positionAttribute.needsUpdate = true
      lastExt = state.ext
    }
    // Facing: External points belong to the skin and hide on the far side; Internal points fade more gently
    // because the organs remain visible through the glass body.
    const lo = T.MathUtils.lerp(-.55, -.08, state.ext), hi = T.MathUtils.lerp(.05, .3, state.ext)
    for (let i = 0; i < n; i++) {
      tmp.fromArray(positions, i * 3)
      toCamera.copy(camera.position).sub(tmp).normalize()
      normal.fromArray(normals, i * 3)
      facing[i] = T.MathUtils.smoothstep(normal.dot(toCamera), lo, hi)
      tmp.project(camera)
      const onScreen = tmp.z > -1 && tmp.z < 1 && Math.abs(tmp.x) < 1.02 && Math.abs(tmp.y) < 1.02
      screenX[i] = (tmp.x + 1) / 2 * width
      screenY[i] = (1 - tmp.y) / 2 * height
      if (!onScreen) facing[i] = 0
    }
    // Greedy separation in priority order; the active and hovered points go first.
    const minimum = width < 480 ? 22 : 18, minimum2 = minimum * minimum
    let count = 0
    const consider = (i: number, force: boolean) => {
      if (i < 0 || target[i] === -2) return
      const def = defs[i]!
      target[i] = -2 // visited this frame
      const eligible = force || (facing[i]! > .25 && (def.priority < 3 || state.detail || (state.focusHead && def.group !== 'Legs')))
      if (!eligible) return
      for (let k = 0; k < count; k++) {
        const j = accepted[k]!, dx = screenX[i]! - screenX[j]!, dy = screenY[i]! - screenY[j]!
        if (!force && dx * dx + dy * dy < minimum2) return
      }
      accepted[count++] = i
    }
    target.fill(0)
    consider(selected, true); consider(hovered, true)
    for (const i of order) consider(i, false)
    target.fill(0)
    for (let k = 0; k < count; k++) { const i = accepted[k]!; target[i] = i === selected || i === hovered ? Math.max(.85, facing[i]!) : facing[i]! }
    let moving = false
    const step = state.reduced ? 1 : dt * 7
    for (let i = 0; i < n; i++) {
      const delta = target[i]! - alpha[i]!
      if (Math.abs(delta) > .002) { alpha[i] = Math.abs(delta) <= step ? target[i]! : alpha[i]! + Math.sign(delta) * step; moving = true }
      else alpha[i] = target[i]!
      const a = i === selected ? 1 : i === hovered ? .55 : 0
      if (active[i] !== a) { active[i] = a; moving = true }
    }
    alphaAttribute.needsUpdate = true; activeAttribute.needsUpdate = true
    uniforms.uPulse.value = state.reduced ? 0 : 1
    uniforms.uTime.value = now / 1000
    // Selection halo: a soft cyan glow on the body surface (or at the structure inside the glass body).
    const haloTarget = selected >= 0 && !(haloOrgan && state.ext < .5) ? 1 : 0
    if (haloLevel !== haloTarget) { haloLevel = state.reduced ? haloTarget : T.MathUtils.clamp(haloLevel + Math.sign(haloTarget - haloLevel) * dt * 4, 0, 1); moving = true }
    halo.visible = haloLevel > 0
    if (selected >= 0) {
      halo.position.fromArray(positions, selected * 3)
      const breathe = state.reduced ? 1 : 1 + Math.sin(now / 520) * .06
      halo.scale.setScalar(defs[selected]!.kind === 'organ' ? .13 * breathe : .1 * breathe)
    }
    ;(halo.material as T.SpriteMaterial).opacity = haloLevel * .9 * Math.max(.35, facing[Math.max(0, selected)] ?? 1)
    return moving
  }

  /** Nearest visible point within `radius` CSS pixels of (x, y) relative to the canvas. */
  function pick(x: number, y: number, radius: number): string | null {
    let best = -1, bestDistance = radius * radius
    for (let i = 0; i < n; i++) {
      if (alpha[i]! < .3) continue
      const dx = screenX[i]! - x, dy = screenY[i]! - y, distance = dx * dx + dy * dy
      if (distance <= bestDistance) { bestDistance = distance; best = i }
    }
    return best >= 0 ? defs[best]!.id : null
  }

  /** Nearest point in 3D (for a click on the External body surface), within `maxDistance` metres. */
  function nearest(point: T.Vector3, maxDistance: number): string | null {
    let best = -1, bestDistance = maxDistance * maxDistance
    for (let i = 0; i < n; i++) {
      if (facing[i]! < .2) continue
      tmp.fromArray(positions, i * 3)
      const distance = tmp.distanceToSquared(point)
      if (distance < bestDistance) { bestDistance = distance; best = i }
    }
    return best >= 0 ? defs[best]!.id : null
  }

  function select(id: string | null) { selected = indexOf(id); haloOrgan = selected >= 0 && defs[selected]!.kind === 'organ' && !!defs[selected]!.organ }
  function hover(id: string | null) { hovered = indexOf(id) }
  function setPixelRatio(value: number) { uniforms.uPixelRatio.value = value }
  function setFlash(value: number) { uniforms.uFlash.value = value }
  /** Current position (Internal/External blend) of a point, written into `out`. */
  function position(id: string, out: T.Vector3) { const i = indexOf(id); return i < 0 ? null : out.fromArray(positions, i * 3) }
  function normalOf(id: string, out: T.Vector3) { const i = indexOf(id); return i < 0 ? null : out.fromArray(normals, i * 3) }
  function screen(id: string) { const i = indexOf(id); return i < 0 ? null : { x: screenX[i]!, y: screenY[i]!, visible: alpha[i]! > .3 } }
  /** Screen positions and visibility of every point (diagnostics and browser verification). */
  function snapshot() { return defs.map((def, i) => ({ id: def.id, x: screenX[i]!, y: screenY[i]!, alpha: alpha[i]! })) }
  function dispose() {
    geometry.dispose(); material.dispose(); texture.dispose(); (halo.material as T.SpriteMaterial).dispose()
    group.removeFromParent()
  }
  return { group, update, pick, nearest, select, hover, setPixelRatio, setFlash, position, normalOf, screen, snapshot, dispose, ids: defs.map(def => def.id) }
}
export type MarkerLayer = ReturnType<typeof createMarkerLayer>
