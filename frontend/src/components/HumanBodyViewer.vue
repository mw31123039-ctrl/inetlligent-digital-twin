<script setup lang="ts">
import { onBeforeUnmount, onMounted, ref, watch } from 'vue'
import * as THREE from 'three'
import { OrbitControls } from 'three/addons/controls/OrbitControls.js'
import { RoomEnvironment } from 'three/addons/environments/RoomEnvironment.js'
import { buildHumanRig } from '../three/buildHumanRig'
import { createGltfLoader } from '../three/gltfLoader'
import { enhanceHumanMaterials } from '../three/humanRealism'
import { buildSurfaceRig } from '../three/buildSurfaceRig'
import { findBodyShell, loadAnatomyOverview } from '../three/anatomyOverview'
import { createBodySkin, createScanUniforms, type ScanUniforms, type SkinController } from '../three/bodySkin'
import { computeMarkerPlacements, gatherLandmarkInput, markerById, type ScanState } from '../three/bodyMarkers'
import { createMarkerLayer, type MarkerLayer } from '../three/bodyMarkerLayer'
import { disposeScene } from '../three/disposeScene'
import { t } from '../i18n'
import { createOrganHighlighter, organIds, type OrganHighlighter, type OrganId } from '../three/anatomyOrgans'
import { humanModelConfig, regionLabels, viewAngles, viewFromAngle, type HumanModelConfig, type HumanView } from '../three/humanViewerConfig'
import type { RegionId } from '../types'
import { bodyParts, type PatientSide } from '../data/bodyParts'

const props = withDefaults(defineProps<{
  selected: RegionId | null
  side?: PatientSide
  view: HumanView
  zoom: number
  reducedMotion: boolean
  paused?: boolean
  modelConfig?: HumanModelConfig
  /** Enables organ picking and glow; only takes effect in the reference anatomy view. */
  organs?: boolean
  organ?: OrganId | null
  /** An information panel covers part of the canvas: shift the view so the body stays visible beside it. */
  panelOpen?: boolean
  /** Reference anatomy with organ picking only: opaque external body or translucent internal view. */
  twinView?: 'external' | 'internal'
  /** Active anatomical selection point. */
  marker?: string | null
  /** Areas coloured by recorded data (patient twin timeline): `region` or `region-left|right` → CSS colour. */
  paint?: Record<string, string>
}>(), { paused: false, modelConfig: () => humanModelConfig, organs: false, organ: null, twinView: 'external', marker: null, paint: () => ({}) })
const emit = defineEmits<{
  select: [id: RegionId, side?: PatientSide]; error: [message: string]; ready: []
  progress: [percent: number | null]; orientation: [view: HumanView]; zoom: [value: number]
  organ: [id: OrganId | null]
  marker: [id: string | null]
  scan: [state: ScanState]
}>()

const host = ref<HTMLDivElement>()
const label = ref<HTMLDivElement>()
const markerLabel = ref<HTMLDivElement>()
const activeLabel = ref<HTMLDivElement>()
const hoveredMarker = ref<string | null>(null)
const markersReady = ref(false)
const ready = ref(false)
let renderer: THREE.WebGLRenderer | undefined
let scene: THREE.Scene | undefined
let camera: THREE.PerspectiveCamera | undefined
let controls: OrbitControls | undefined
let rig: ReturnType<typeof buildHumanRig> | ReturnType<typeof buildSurfaceRig> | undefined
let organLayer: OrganHighlighter | undefined
// External/Internal body, anatomical selection points and the scan sweep (reference anatomy explorer only).
let skin: SkinController | undefined
let shellMesh: THREE.Mesh | null = null
let markerLayer: MarkerLayer | undefined
let scanUniforms: ScanUniforms | undefined
let scanPlane: THREE.Mesh | undefined
// The points live on a small transparent overlay canvas: their pulse and fades never re-render the anatomy.
let overlay: THREE.WebGLRenderer | undefined
const overlayScene = new THREE.Scene()
let ext = 1, extTarget = 1
let scanStart = 0, scanPercent = -1, flashStart = 0, lastPulse = 0
let scanSteps: number[] = []
const markerHits: THREE.Intersection[] = []
let markerTween: { from: THREE.Vector3; to: THREE.Vector3; targetFrom: THREE.Vector3; targetTo: THREE.Vector3; start: number } | undefined
const SCAN_MS = 4000, BODY_TOP = 1.82
const defaultTarget = new THREE.Vector3(0, .92, 0)
let hoverPending = false
const hoverPoint = new THREE.Vector2()
const hoverCapable = window.matchMedia('(hover: hover) and (pointer: fine)').matches
let mixer: THREE.AnimationMixer | undefined
let environment: THREE.WebGLRenderTarget | undefined
let loadingManager: THREE.LoadingManager | undefined
let observer: ResizeObserver | undefined
let frame = 0
let disposed = false
let failed = false
let active = true
let needsRender = true
let previousTime = 0
let distance = 4.2
let tween: { from: THREE.Spherical; to: THREE.Spherical; start: number } | undefined
let focusTween: { from: THREE.Vector3; to: THREE.Vector3; targetFrom: THREE.Vector3; targetTo: THREE.Vector3; start: number; finish: () => void } | undefined
let focused = false
const target = new THREE.Vector3(0, .92, 0)
const pointer = new THREE.Vector2()
const raycaster = new THREE.Raycaster()
const pointers = new Set<number>()
let down: { id: number; x: number; y: number; moved: boolean } | undefined
const motionPreference = window.matchMedia('(prefers-reduced-motion: reduce)')
let systemReducedMotion = motionPreference.matches
const reduceMotion = () => props.reducedMotion || systemReducedMotion

function fail(message: string) {
  if (disposed || failed) return
  failed = true
  cancelAnimationFrame(frame)
  loadingManager?.abort()
  emit('error', message)
}

function projectLabel() {
  if (!rig || !camera || !host.value || !label.value || !props.selected) return
  if (props.modelConfig.kind === 'anatomy' && props.selected === 'eyes') { label.value.style.visibility = 'hidden'; return }
  const point = rig.anchor(props.selected)
  const projected = point.clone().project(camera)
  const rect = host.value.getBoundingClientRect()
  // Eye labels stay hidden behind the head when the face points away.
  const visible = projected.z > -1 && projected.z < 1 && Math.abs(projected.x) < .94 && Math.abs(projected.y) < .94 && (props.selected !== 'eyes' || camera.position.z > .2)
  label.value.style.visibility = visible ? 'visible' : 'hidden'
  label.value.style.left = `${THREE.MathUtils.clamp((projected.x + 1) / 2 * rect.width, 14, rect.width - 90)}px`
  label.value.style.top = `${(1 - projected.y) / 2 * rect.height}px`
}

function placeMarkerLabel(element: HTMLDivElement | undefined, id: string | null) {
  if (!element) return
  const point = id ? markerLayer?.screen(id) : null
  if (!point || !point.visible || !host.value) { element.style.visibility = 'hidden'; return }
  element.style.visibility = 'visible'
  element.style.transform = `translate(${Math.round(point.x)}px, ${Math.round(point.y)}px) translate(-50%, calc(-100% - 14px))`
}
function projectMarkerLabels() {
  placeMarkerLabel(markerLabel.value, hoveredMarker.value && hoveredMarker.value !== props.marker ? hoveredMarker.value : null)
  placeMarkerLabel(activeLabel.value, props.marker)
}

function render() {
  if (disposed || failed || !renderer || !scene || !camera) return
  renderer.render(scene, camera)
  needsRender = false
  projectLabel()
  renderOverlay()
}
function renderOverlay() {
  if (!overlay || !camera || disposed || failed) return
  overlay.render(overlayScene, camera)
  projectMarkerLabels()
}

/** External/Internal crossfade, scan sweep (scene renders) and the points' fades and pulse (overlay renders). */
function updateTwin(now: number, delta: number): { scene: boolean; overlay: boolean } {
  if (!markerLayer || !camera || !host.value) return { scene: false, overlay: false }
  let changed = false
  if (ext !== extTarget) {
    const step = reduceMotion() ? 1 : delta / .45
    ext = Math.abs(extTarget - ext) <= step ? extTarget : ext + Math.sign(extTarget - ext) * step
    skin?.setExternal(ext)
    if (ext === extTarget && renderer) renderer.shadowMap.needsUpdate = true
    changed = true
  }
  if (scanStart) changed = advanceScan(now) || changed
  if (flashStart) {
    const t = Math.min(1, (now - flashStart) / 1600)
    markerLayer.setFlash(1 - t)
    if (t === 1) flashStart = 0
    changed = true
  }
  const group = props.marker ? markerById.get(props.marker)?.group : undefined
  const zoomLevel = distance / camera.position.distanceTo(controls?.target ?? target)
  const moving = markerLayer.update(camera, host.value.clientWidth, host.value.clientHeight, { ext, detail: zoomLevel >= 1.3, focusHead: group === 'Head' || group === 'Neck', reduced: reduceMotion() }, now)
  // The gentle pulse needs frames; about 30 per second is plenty for it.
  const pulse = !reduceMotion() && now - lastPulse > 33
  if (pulse) lastPulse = now
  return { scene: changed, overlay: moving || pulse }
}

function advanceScan(now: number) {
  if (!scanUniforms) return false
  const t = Math.min(1, (now - scanStart) / SCAN_MS)
  scanUniforms.htScanY.value = BODY_TOP - t * (BODY_TOP + .02)
  scanUniforms.htScanStrength.value = Math.min(1, t / .04, (1 - t) / .05)
  if (scanPlane) { scanPlane.visible = true; scanPlane.position.y = scanUniforms.htScanY.value; (scanPlane.material as THREE.ShaderMaterial).uniforms.uStrength!.value = scanUniforms.htScanStrength.value }
  const percent = Math.round(t * 100)
  if (percent !== scanPercent) { scanPercent = percent; emit('scan', { phase: 'running', progress: percent, step: Math.min(3, Math.floor(t * 4)) }) }
  if (t === 1) finishScan()
  return true
}
function resetScanVisuals() {
  scanStart = 0; scanPercent = -1
  for (const id of scanSteps) window.clearTimeout(id)
  scanSteps = []
  if (scanUniforms) { scanUniforms.htScanStrength.value = 0; scanUniforms.htScanY.value = -10 }
  if (scanPlane) scanPlane.visible = false
}
function finishScan() {
  resetScanVisuals()
  flashStart = performance.now()
  needsRender = true
  emit('scan', { phase: 'done', progress: 100, step: 4 })
}
/** Visual demonstration only: nothing is measured or collected. */
function startScan() {
  if (!markerLayer || !ready.value) return
  resetScanVisuals(); flashStart = 0; markerLayer.setFlash(0)
  if (reduceMotion()) {
    // No sweep: a short step indicator (head, chest, abdomen, legs), then the same gentle highlight.
    emit('scan', { phase: 'running', progress: 0, step: 0 })
    scanSteps = [1, 2, 3, 4].map(step => window.setTimeout(() => {
      if (step < 4) { emit('scan', { phase: 'running', progress: step * 25, step }); return }
      scanSteps = []
      markerLayer?.setFlash(.8); needsRender = true
      window.setTimeout(() => { markerLayer?.setFlash(0); needsRender = true }, 900)
      emit('scan', { phase: 'done', progress: 100, step: 4 })
    }, step * 450))
    return
  }
  scanStart = performance.now()
}
function cancelScan() {
  const running = !!scanStart || scanSteps.length > 0
  resetScanVisuals(); flashStart = 0; markerLayer?.setFlash(0); needsRender = true
  if (running) emit('scan', { phase: 'cancelled', progress: 0, step: 0 })
}

function createScanPlane() {
  const material = new THREE.ShaderMaterial({
    uniforms: { uStrength: { value: 0 }, uColor: { value: new THREE.Color('#3aa8ff') } },
    vertexShader: 'varying vec2 vUv; void main() { vUv = uv; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }',
    fragmentShader: 'uniform float uStrength; uniform vec3 uColor; varying vec2 vUv; void main() { float r = length(vUv - 0.5) * 2.0; float a = (1.0 - smoothstep(0.35, 1.0, r)) * 0.13 + exp(-pow((r - 0.9) / 0.05, 2.0)) * 0.12; gl_FragColor = vec4(uColor, a * uStrength); }',
    transparent: true, depthWrite: false, side: THREE.DoubleSide, blending: THREE.AdditiveBlending,
  })
  const plane = new THREE.Mesh(new THREE.PlaneGeometry(.95, .95), material)
  plane.rotation.x = -Math.PI / 2
  plane.renderOrder = 18
  plane.visible = false
  plane.name = 'Scan plane (visual demonstration)'
  plane.raycast = () => {}
  return plane
}

/** Smoothly centres the camera on a point, turning toward it when it faces away. */
function focusMarker(id: string) {
  if (!markerLayer || !camera || !controls || focused) return
  const point = markerLayer.position(id, new THREE.Vector3()), normal = markerLayer.normalOf(id, new THREE.Vector3())
  if (!point || !normal) return
  const def = markerById.get(id)
  tween = undefined
  controls.enableDamping = false; controls.update(); controls.enableDamping = !reduceMotion()
  const offset = camera.position.clone().sub(controls.target)
  const horizontal = new THREE.Vector3(offset.x, 0, offset.z).normalize()
  const facing = new THREE.Vector3(normal.x, 0, normal.z)
  if (facing.lengthSq() > .04 && horizontal.dot(facing.normalize()) < .35) horizontal.copy(facing)
  // Face and neck points are close together, so they get a closer look than the zoom buttons allow.
  const zoom = def?.group === 'Head' || def?.group === 'Neck' ? 3 : def?.group === 'Arms' || def?.group === 'Legs' ? 1.5 : 1.45
  // Keep some of the body in view: the target moves most of the way to the point, height clamped to the body.
  const targetTo = defaultTarget.clone().lerp(point, .95)
  targetTo.y = THREE.MathUtils.clamp(targetTo.y, .2, 1.65)
  // The open information panel is handled by applyPanelOffset (the view shifts into the free area), so the
  // point is simply centred here.
  const to = targetTo.clone().addScaledVector(horizontal, distance / zoom)
  if (reduceMotion()) { camera.position.copy(to); controls.target.copy(targetTo); target.copy(targetTo); controls.update(); needsRender = true; reportCamera(); return }
  markerTween = { from: camera.position.clone(), to, targetFrom: controls.target.clone(), targetTo, start: performance.now() }
}

function animate(now: number) {
  if (disposed || failed) return
  const delta = previousTime ? Math.min((now - previousTime) / 1000, .05) : 0
  previousTime = now
  if ((active || focused) && !document.hidden) {
    const animating = !!mixer && !props.paused && !reduceMotion()
    const moving = !!focusTween || !!tween || !!markerTween
    if (markerTween && camera && controls) {
      const t = reduceMotion() ? 1 : Math.min(1, (now - markerTween.start) / 700)
      const ease = t * t * t * (t * (t * 6 - 15) + 10)
      camera.position.lerpVectors(markerTween.from, markerTween.to, ease)
      controls.target.lerpVectors(markerTween.targetFrom, markerTween.targetTo, ease)
      target.copy(controls.target)
      if (t === 1) { markerTween = undefined; reportCamera() }
    }
    if (animating) mixer?.update(delta)
    if (focusTween && camera && controls) {
      const t = reduceMotion() ? 1 : Math.min(1, (now - focusTween.start) / 620)
      const ease = t * t * t * (t * (t * 6 - 15) + 10)
      camera.position.lerpVectors(focusTween.from, focusTween.to, ease)
      controls.target.lerpVectors(focusTween.targetFrom, focusTween.targetTo, ease)
      if (t === 1) { const done = focusTween.finish; focusTween = undefined; done() }
    }
    if (tween && camera && controls) {
      const t = reduceMotion() ? 1 : Math.min(1, (now - tween.start) / 550)
      const ease = t * t * (3 - 2 * t)
      const current = new THREE.Spherical(
        THREE.MathUtils.lerp(tween.from.radius, tween.to.radius, ease),
        THREE.MathUtils.lerp(tween.from.phi, tween.to.phi, ease),
        THREE.MathUtils.lerp(tween.from.theta, tween.to.theta, ease),
      )
      camera.position.copy(target).add(new THREE.Vector3().setFromSpherical(current))
      if (t === 1) tween = undefined
    }
    const changed = controls?.update()
    if (hoverPending) updateHover()
    const glowing = organLayer?.update(now, reduceMotion()) ?? false
    const twin = updateTwin(now, delta || 1 / 60)
    if (animating || moving || changed || glowing || twin.scene || needsRender) render()
    else if (twin.overlay) renderOverlay()
    else projectLabel()
  }
  frame = requestAnimationFrame(animate)
}

function moveCamera(view: HumanView, zoom = props.zoom, immediate = false) {
  if (!camera || !controls) return
  cancelFocus()
  markerTween = undefined
  controls.enableDamping = false
  controls.update()
  controls.enableDamping = !reduceMotion()
  const from = new THREE.Spherical().setFromVector3(camera.position.clone().sub(target))
  const theta = from.theta + Math.atan2(Math.sin(viewAngles[view] - from.theta), Math.cos(viewAngles[view] - from.theta))
  const to = new THREE.Spherical(distance / zoom, Math.PI / 2, theta)
  if (immediate || reduceMotion()) {
    tween = undefined
    camera.position.copy(target).add(new THREE.Vector3().setFromSpherical(to))
    controls.update()
    render()
  } else tween = { from, to, start: performance.now() }
}

/**
 * Keep the body visible next to an open information panel by shifting the rendered view (not the camera), so
 * picking, markers and labels stay aligned. Desktop: the panel sits on the inline-end side, so the body moves
 * the other way. Narrow screens: the panel is a bottom sheet, so the body moves up.
 */
function applyPanelOffset(width: number, height: number) {
  if (!camera) return
  if (!props.panelOpen) { camera.clearViewOffset(); return }
  if (width <= 540) { camera.setViewOffset(width, height, 0, height * .24, width, height); return }
  const panel = Math.min(280, width * .46) + 24
  const rtl = typeof document !== 'undefined' && document.documentElement.dir === 'rtl'
  camera.setViewOffset(width, height, (rtl ? -1 : 1) * panel / 2, 0, width, height)
}

function resize() {
  if (!host.value || !camera || !renderer || !controls) return
  const { width, height } = host.value.getBoundingClientRect()
  if (width <= 0 || height <= 0) return
  camera.aspect = width / height
  camera.updateProjectionMatrix()
  applyPanelOffset(width, height)
  renderer.setSize(width, height)
  overlay?.setSize(width, height)
  // Fit both height and width, including the arms, on narrow mobile canvases.
  const halfFov = THREE.MathUtils.degToRad(camera.fov / 2)
  const halfWidth = rig && 'framingHalfWidth' in rig.diagnostics() ? Number((rig.diagnostics() as { framingHalfWidth: number }).framingHalfWidth) : .68
  distance = Math.max(1.03 / Math.tan(halfFov), Math.max(.68, halfWidth) / (Math.tan(halfFov) * camera.aspect))
  controls.minDistance = distance / maxZoom()
  controls.maxDistance = distance / .75
  tween = undefined
  if (!ready.value) moveCamera(props.view, props.zoom, true)
  else {
    const offset = camera.position.clone().sub(target).normalize()
    camera.position.copy(target).addScaledVector(offset, distance / props.zoom)
    controls.update()
    render()
  }
}

function pointerDown(event: PointerEvent) {
  pointers.add(event.pointerId)
  if (pointers.size === 1 && event.isPrimary && event.button === 0) down = { id: event.pointerId, x: event.clientX, y: event.clientY, moved: false }
  else down = undefined
}
function pointerMove(event: PointerEvent) {
  if (down && Math.hypot(event.clientX - down.x, event.clientY - down.y) > 5) down.moved = true
  // Desktop hover glow: only record the position here; the raycast runs at most once per animation frame.
  if ((organLayer || markerLayer) && hoverCapable && event.pointerType === 'mouse' && !pointers.size) { hoverPoint.set(event.clientX, event.clientY); hoverPending = true }
}
function pointerLeave() { hoverPending = false; setHover(null); setMarkerHover(null) }
function setMarkerHover(id: string | null) {
  if (hoveredMarker.value === id) return
  hoveredMarker.value = id
  markerLayer?.hover(id)
  needsRender = true
}
function setHover(id: OrganId | null) {
  if (!organLayer || organLayer.hovered === id) return
  organLayer.hover(id)
  if (host.value) host.value.style.cursor = id ? 'pointer' : ''
}
function updateHover() {
  hoverPending = false
  if (!camera || !host.value || !ready.value || focused) { setMarkerHover(null); return setHover(null) }
  const rect = host.value.getBoundingClientRect()
  if (markerLayer) {
    const id = markerLayer.pick(hoverPoint.x - rect.left, hoverPoint.y - rect.top, 14)
    setMarkerHover(id)
    if (id) { setHover(null); host.value.style.cursor = 'pointer'; return }
    host.value.style.cursor = ''
    // External view: organs are hidden, so there is nothing else to hover.
    if (ext > .5) return setHover(null)
  }
  if (!organLayer) return
  pointer.set((hoverPoint.x - rect.left) / rect.width * 2 - 1, -(hoverPoint.y - rect.top) / rect.height * 2 + 1)
  raycaster.setFromCamera(pointer, camera)
  setHover(organLayer.pick(raycaster))
}
function pointerCancel(event: PointerEvent) { pointers.delete(event.pointerId); down = undefined }
function pointerUp(event: PointerEvent) {
  const click = down && down.id === event.pointerId && !down.moved && pointers.size === 1 && Math.hypot(event.clientX - down.x, event.clientY - down.y) <= 5
  pointers.delete(event.pointerId)
  down = undefined
  if (!click || !rig || !camera || !host.value || !ready.value) return
  const rect = host.value.getBoundingClientRect()
  pointer.set((event.clientX - rect.left) / rect.width * 2 - 1, -(event.clientY - rect.top) / rect.height * 2 + 1)
  scene?.updateMatrixWorld(true)
  raycaster.setFromCamera(pointer, camera)
  if (markerLayer) {
    // Anatomical points first (generous radius for touch: at least a 44 px target).
    const id = markerLayer.pick(event.clientX - rect.left, event.clientY - rect.top, event.pointerType === 'mouse' ? 16 : 22)
    if (id) { emit('marker', id); return }
    if (ext > .5) {
      // External body: the skin is the visible surface; select the nearest anatomical point under the click.
      markerHits.length = 0
      if (shellMesh) THREE.Mesh.prototype.raycast.call(shellMesh, raycaster, markerHits)
      markerHits.sort((a, b) => a.distance - b.distance)
      const hit = markerHits[0]
      markerHits.length = 0
      const nearest = hit ? markerLayer.nearest(hit.point, .12) : null
      if (nearest) emit('marker', nearest)
      else if (props.marker) emit('marker', null)
      return
    }
  }
  // Anatomy view with organ picking: an organ hit selects the organ (its info panel offers the region flow);
  // bones and muscles keep the original region selection, and empty space clears the organ.
  const organ = organLayer?.pick(raycaster)
  if (organ) { emit('organ', organ); return }
  const region = rig.pick(raycaster, camera.position)
  if (region) emit('select', region, rig.pickSide(raycaster, region))
  else if (organLayer && props.organ) emit('organ', null)
}
function contextLost(event: Event) {
  event.preventDefault()
  fail('The 3D viewer lost its graphics connection. Retry 3D, or continue with the 2D body.')
}
function handleKey(event: KeyboardEvent) {
  if (!camera || !controls) return
  if (['+', '=', '-'].includes(event.key)) {
    emit('zoom', THREE.MathUtils.clamp(props.zoom + (event.key === '-' ? -.15 : .15), .75, 1.7))
    event.preventDefault()
  }
  if (event.key === 'ArrowLeft' || event.key === 'ArrowRight') {
    tween = undefined
    camera.position.sub(target).applyAxisAngle(new THREE.Vector3(0, 1, 0), event.key === 'ArrowLeft' ? -.2 : .2).add(target)
    controls.update()
    reportCamera()
    event.preventDefault()
  }
}
function reportCamera() {
  if (!camera || !controls || focused) return
  const offset = camera.position.clone().sub(target)
  const view = viewFromAngle(Math.atan2(offset.x, offset.z))
  if (view !== props.view) emit('orientation', view)
  const zoom = distance / offset.length()
  if (Math.abs(zoom - props.zoom) > .02) emit('zoom', THREE.MathUtils.clamp(zoom, .75, 1.7))
}
function preferenceChanged(event: MediaQueryListEvent) {
  systemReducedMotion = event.matches
  if (controls) controls.enableDamping = !reduceMotion()
}
/** Closest zoom: deeper when the anatomical points are available, so the face points can be told apart. */
function maxZoom() { return markerLayer ? 3.2 : 1.7 }
function reset() {
  if (camera && controls && target.distanceToSquared(defaultTarget) > 1e-6) {
    cancelFocus(); tween = undefined
    const to = defaultTarget.clone().add(new THREE.Vector3(0, 0, distance))
    if (reduceMotion()) { target.copy(defaultTarget); controls.target.copy(defaultTarget); camera.position.copy(to); controls.update(); needsRender = true; reportCamera(); return }
    markerTween = { from: camera.position.clone(), to, targetFrom: controls.target.clone(), targetTo: defaultTarget.clone(), start: performance.now() }
    return
  }
  moveCamera('front', 1)
}
function setView(view: HumanView) { moveCamera(view) }
function cancelFocus() {
  const done = focusTween?.finish; focusTween = undefined; focused = false; done?.()
  if (controls) { controls.enabled = true; controls.enableDamping = !reduceMotion(); controls.target.copy(target); controls.minDistance = distance / maxZoom() }
}
function focusPart(id: RegionId, side: PatientSide): Promise<void> {
  cancelFocus()
  if (!rig || !camera || !controls) return Promise.resolve()
  tween = undefined; focused = true
  controls.enableDamping = false; controls.update(); controls.enabled = false; controls.minDistance = .05
  rig.highlight(id, bodyParts[id].paired ? side : undefined)
  organLayer?.refresh()
  const point = rig.anchor(id, bodyParts[id].paired ? side : undefined)
  const destination = point.clone().add(new THREE.Vector3(0, .015, bodyParts[id].focusDistance))
  if (reduceMotion()) { camera.position.copy(destination); controls.target.copy(point); controls.update(); render(); return Promise.resolve() }
  return new Promise(finish => { focusTween = { from: camera!.position.clone(), to: destination, targetFrom: controls!.target.clone(), targetTo: point, start: performance.now(), finish } })
}

// Useful to embedding screens and browser verification; never exposes the scene for mutation.
function getSnapshot() {
  return {
    loaded: ready.value, displayKind: props.modelConfig.kind ?? 'reference', renderedFrames: renderer?.info.render.frame ?? 0, animationTime: mixer?.time ?? 0,
    animated: !!mixer && !props.paused && !reduceMotion(),
    camera: camera?.position.toArray(), ...rig?.diagnostics(),
    twinView: markerLayer ? (ext > .5 ? 'external' : 'internal') : undefined, twinBlend: markerLayer ? { ext, extTarget, active, hidden: document.hidden } : undefined,
    selectedMarker: markerLayer ? props.marker : undefined, hoveredMarker: markerLayer ? hoveredMarker.value : undefined,
    markers: markerLayer?.snapshot(),
    regions: rig && camera && host.value ? Object.fromEntries((Object.keys(regionLabels) as RegionId[]).map(id => {
      const point = rig!.anchor(id).project(camera!)
      return [id, { x: (point.x + 1) / 2 * host.value!.clientWidth, y: (1 - point.y) / 2 * host.value!.clientHeight }]
    })) : {},
    ...(organLayer && camera && host.value ? {
      selectedOrgan: organLayer.selected, hoveredOrgan: organLayer.hovered, organMeshCount: organLayer.organMeshCount,
      organs: Object.fromEntries(organIds.map(id => {
        const point = organLayer!.anchor(id, new THREE.Vector3())?.project(camera!)
        return [id, point ? { x: (point.x + 1) / 2 * host.value!.clientWidth, y: (1 - point.y) / 2 * host.value!.clientHeight } : null]
      })),
    } : {}),
  }
}
defineExpose({ reset, setView, focusPart, getSnapshot, startScan, cancelScan })

onMounted(async () => {
  try {
    if (!host.value) return
    Object.defineProperty(host.value, 'humanTwinSnapshot', { configurable: true, value: getSnapshot })
    renderer = new THREE.WebGLRenderer({ antialias: true, alpha: true, powerPreference: 'high-performance' })
    renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2))
    renderer.outputColorSpace = THREE.SRGBColorSpace
    renderer.toneMapping = THREE.NeutralToneMapping // natural, less saturated skin than ACES
    renderer.toneMappingExposure = 1.06
    renderer.shadowMap.enabled = true
    renderer.shadowMap.type = THREE.PCFSoftShadowMap
    host.value.appendChild(renderer.domElement)
    renderer.domElement.addEventListener('webglcontextlost', contextLost)
    scene = new THREE.Scene()
    camera = new THREE.PerspectiveCamera(30, 1, .03, 30)
    camera.position.set(0, target.y, distance)
    // Photographic three-point studio lighting: warm key, cool fill, and a rim light that separates the person from the background.
    scene.add(new THREE.HemisphereLight(0xfffaf5, 0x8a7c72, .75))
    const key = new THREE.DirectionalLight(0xfff0e0, 3.2)
    key.position.set(-1.8, 6.5, 3.4)
    key.castShadow = true
    key.shadow.mapSize.set(2048, 2048)
    Object.assign(key.shadow.camera, { left: -1.6, right: 1.6, top: 2, bottom: -1.5, near: .1, far: 12 })
    key.shadow.normalBias = .015
    key.shadow.bias = -.0002
    key.shadow.radius = 6
    scene.add(key)
    const fill = new THREE.DirectionalLight(0xdceeff, .9)
    fill.position.set(3, 2, 2.5)
    scene.add(fill)
    const rim = new THREE.DirectionalLight(0xfff8f0, 1.6)
    rim.position.set(1.2, 3.5, -4)
    scene.add(rim)
    const pmrem = new THREE.PMREMGenerator(renderer)
    const room = new RoomEnvironment()
    environment = pmrem.fromScene(room, .04)
    scene.environment = environment.texture
    scene.environmentIntensity = .55
    room.dispose()
    pmrem.dispose()
    const ground = new THREE.Mesh(new THREE.PlaneGeometry(20, 20), new THREE.ShadowMaterial({ opacity: .065, depthWrite: false }))
    ground.rotation.x = -Math.PI / 2
    ground.position.y = -.005
    ground.receiveShadow = true
    scene.add(ground)
    const contactCanvas = document.createElement('canvas')
    contactCanvas.width = contactCanvas.height = 128
    const contactContext = contactCanvas.getContext('2d')!
    const gradient = contactContext.createRadialGradient(64, 64, 4, 64, 64, 64)
    gradient.addColorStop(0, 'rgba(35,55,65,.16)')
    gradient.addColorStop(.45, 'rgba(35,55,65,.06)')
    gradient.addColorStop(1, 'rgba(35,55,65,0)')
    contactContext.fillStyle = gradient
    contactContext.fillRect(0, 0, 128, 128)
    const contact = new THREE.Mesh(new THREE.PlaneGeometry(.8, .45), new THREE.MeshBasicMaterial({ map: new THREE.CanvasTexture(contactCanvas), transparent: true, depthWrite: false }))
    contact.rotation.x = -Math.PI / 2
    contact.position.y = .001
    scene.add(contact)
    controls = new OrbitControls(camera, renderer.domElement)
    controls.target.copy(target)
    controls.enableDamping = !reduceMotion()
    controls.dampingFactor = .09
    controls.enablePan = false
    controls.minPolarAngle = Math.PI * .28
    controls.maxPolarAngle = Math.PI * .7
    controls.addEventListener('start', () => { tween = undefined })
    controls.addEventListener('change', () => { needsRender = true })
    controls.addEventListener('end', reportCamera)
    observer = new ResizeObserver(resize)
    observer.observe(host.value)
    const visibility = new IntersectionObserver(entries => { active = entries[0]?.isIntersecting ?? true })
    visibility.observe(host.value)
    intersectionObserver = visibility
    motionPreference.addEventListener('change', preferenceChanged)
    resize()
    frame = requestAnimationFrame(animate)
    emit('progress', null)
    const manager = loadingManager = new THREE.LoadingManager()
    manager.onProgress = (_url, loaded, total) => { if (!disposed && !failed) emit('progress', Math.min(99, Math.round(loaded / total * 100))) }
    // A finite timeout also covers stalled external textures in replacement GLTFs.
    loadTimeout = window.setTimeout(() => fail('The human model took too long to load. Check your connection and retry 3D.'), 45_000)
    const gltf = props.modelConfig.kind === 'anatomy' ? { scene: await loadAnatomyOverview(manager), animations: [] } : await createGltfLoader(manager, { userFile: props.modelConfig.kind === 'personal' }).loadAsync(props.modelConfig.url, progress => {
      if (!disposed && !failed) emit('progress', progress.total ? Math.min(95, Math.round(progress.loaded / progress.total * 95)) : null)
    })
    window.clearTimeout(loadTimeout)
    if (disposed || failed) { disposeScene(gltf.scene); return }
    // Add before validation so partially configured replacement models are cleaned on failure.
    scene.add(gltf.scene)
    if (!props.modelConfig.kind || props.modelConfig.kind === 'reference') enhanceHumanMaterials(gltf.scene, renderer.capabilities.getMaxAnisotropy())
    rig = props.modelConfig.kind && props.modelConfig.kind !== 'reference' ? buildSurfaceRig(gltf.scene, props.modelConfig.kind === 'anatomy', props.modelConfig.facingRotation) : buildHumanRig(gltf.scene, gltf.animations, props.modelConfig)
    if (rig.idle) { mixer = new THREE.AnimationMixer(gltf.scene); mixer.clipAction(rig.idle).play(); mixer.update(0) }
    resize()
    rig.highlight(props.selected, props.side)
    rig.paint(props.paint)
    if (props.organs && props.modelConfig.kind === 'anatomy') {
      organLayer = createOrganHighlighter(gltf.scene); organLayer.select(props.organ); organLayer.update(performance.now(), true)
      setupTwin(gltf.scene)
    }
    ready.value = true
    emit('progress', 100)
    render()
    emit('ready')
  } catch (error) {
    window.clearTimeout(loadTimeout)
    const reason = error instanceof Error ? error.message : ''
    fail(!renderer ? 'Your browser could not start the WebGL 3D viewer. Try again or continue using the interactive 2D body.' : reason.startsWith('Human model:') ? `${reason} Retry 3D or use the 2D body.` : 'The textured human model could not load. Check your connection and retry 3D. You can continue using the 2D body.')
  }
})
/** External body, anatomical points and scan plane. Optional: any failure leaves the organ explorer working. */
function setupTwin(root: THREE.Object3D) {
  if (!scene || !renderer) return
  try {
    shellMesh = findBodyShell(root)
    scanUniforms = (shellMesh?.material as THREE.Material | undefined)?.userData.htScan as ScanUniforms | undefined ?? createScanUniforms()
    const input = gatherLandmarkInput(root, shellMesh)
    let placements = computeMarkerPlacements(input)
    if (shellMesh) {
      const organs = root.children.filter(child => child.name !== 'BodyParts3D-skin-shell')
      skin = createBodySkin(shellMesh, organs, scanUniforms)
      const hipY = (placements.get('hip-left')!.inner.y + placements.get('hip-right')!.inner.y) / 2
      skin.applyGarment(hipY + .095, hipY - .2, hipY)
      // The garment smooths the pelvic surface, so the skin points are re-derived from the final surface.
      input.skin = gatherLandmarkInput(shellMesh, shellMesh).skin
      placements = computeMarkerPlacements(input)
    }
    markerLayer = createMarkerLayer(placements, scanUniforms)
    markerLayer.setPixelRatio(renderer.getPixelRatio())
    markerLayer.select(props.marker)
    overlayScene.add(markerLayer.group)
    overlay = new THREE.WebGLRenderer({ antialias: true, alpha: true })
    overlay.setPixelRatio(renderer.getPixelRatio())
    overlay.outputColorSpace = THREE.SRGBColorSpace
    overlay.domElement.className = 'twin-marker-canvas'
    overlay.domElement.setAttribute('aria-hidden', 'true')
    renderer.domElement.after(overlay.domElement)
    if (host.value) overlay.setSize(host.value.clientWidth, host.value.clientHeight)
    scanPlane = createScanPlane()
    scene.add(scanPlane)
    ext = extTarget = props.twinView === 'internal' || !skin ? 0 : 1
    skin?.setExternal(ext)
    // The lights and the body are static, so the shadow map only needs refreshing when the view changes.
    renderer.shadowMap.autoUpdate = false
    renderer.shadowMap.needsUpdate = true
    if (controls) controls.minDistance = distance / maxZoom()
    markersReady.value = true
  } catch (error) {
    console.warn('Anatomical points unavailable:', error)
    markerLayer?.dispose(); markerLayer = undefined
    overlay?.dispose(); overlay?.domElement.remove(); overlay = undefined
  }
}
let intersectionObserver: IntersectionObserver | undefined
let loadTimeout = 0
watch(() => [props.selected, props.side] as const, ([id, side]) => { rig?.highlight(id, side); organLayer?.refresh(); needsRender = true; projectLabel() })
watch(() => props.paint, colours => { rig?.paint(colours); organLayer?.refresh(); needsRender = true }, { deep: true })
watch(() => props.organ, id => { organLayer?.select(id); needsRender = true })
watch(() => props.twinView, view => {
  extTarget = view === 'internal' || !skin ? 0 : 1
  if (extTarget > .5) setHover(null)
  needsRender = true
})
watch(() => props.marker, id => {
  markerLayer?.select(id)
  if (id) focusMarker(id)
  needsRender = true
})
watch(() => props.panelOpen, () => { resize(); needsRender = true })
watch(() => props.view, value => {
  if (!camera || tween) { if (tween) moveCamera(value); return }
  const angle = Math.atan2(camera.position.x, camera.position.z)
  if (viewFromAngle(angle) !== value) moveCamera(value)
})
watch(() => props.zoom, value => {
  if (!camera || !controls || focused) return
  const from = new THREE.Spherical().setFromVector3(camera.position.clone().sub(target))
  // Deep marker focus (beyond the zoom buttons' range) reports the clamped zoom; that must not snap back.
  if (Math.abs(THREE.MathUtils.clamp(distance / from.radius, .75, 1.7) - value) < .02) return
  tween = { from, to: new THREE.Spherical(distance / value, tween?.to.phi ?? from.phi, tween?.to.theta ?? from.theta), start: performance.now() }
})
watch(() => props.reducedMotion, () => { if (controls) controls.enableDamping = !reduceMotion() })
onBeforeUnmount(() => {
  disposed = true
  focusTween?.finish(); focusTween = undefined
  cancelAnimationFrame(frame)
  window.clearTimeout(loadTimeout)
  loadingManager?.abort()
  observer?.disconnect()
  intersectionObserver?.disconnect()
  motionPreference.removeEventListener('change', preferenceChanged)
  controls?.dispose()
  organLayer?.dispose(); organLayer = undefined
  resetScanVisuals()
  markerLayer?.dispose(); markerLayer = undefined; skin = undefined; shellMesh = null
  overlayScene.clear()
  overlay?.dispose(); overlay?.forceContextLoss(); overlay?.domElement.remove(); overlay = undefined
  mixer?.stopAllAction()
  if (rig && mixer) mixer.uncacheRoot(rig.root)
  renderer?.domElement.removeEventListener('webglcontextlost', contextLost)
  if (scene) { disposeScene(scene); scene.clear() }
  environment?.dispose()
  renderer?.dispose()
  renderer?.forceContextLoss()
  renderer?.domElement.remove()
  pointers.clear()
})
</script>

<template>
  <div ref="host" class="body-canvas human-body-viewer" tabindex="0" role="application"
    :data-body-kind="modelConfig.kind ?? 'reference'" :aria-busy="!ready" :aria-label="[t(modelConfig.kind === 'anatomy' ? 'Reference organs and bones' : modelConfig.kind === 'personal' ? 'Personal 3D human model' : 'Animated 3D human body') + '.', selected ? t('Selected: {area}.', { area: t(regionLabels[selected]) }) : '', t('Drag to rotate, pinch or scroll to zoom. Arrow keys rotate, plus and minus zoom.'), organs && modelConfig.kind === 'anatomy' ? t('Click or tap an organ to learn about it, or use the organ buttons.') : '', markersReady ? t('Choose anatomical points from the Body points list.') : '', t('Use the region buttons for keyboard selection.')].filter(Boolean).join(' ')"
    @pointerdown="pointerDown" @pointermove="pointerMove" @pointerup="pointerUp" @pointercancel="pointerCancel" @pointerleave="pointerLeave" @keydown="handleKey">
    <div v-if="ready && selected && !(organs && modelConfig.kind === 'anatomy')" ref="label" class="human-region-label" aria-hidden="true"><span></span>{{ t(regionLabels[selected]) }}</div>
    <template v-if="markersReady">
      <div ref="markerLabel" class="twin-marker-label" aria-hidden="true">{{ hoveredMarker ? t(markerById.get(hoveredMarker)?.label ?? '') : '' }}</div>
      <div ref="activeLabel" class="twin-marker-label is-active" aria-hidden="true">{{ marker ? t(markerById.get(marker)?.label ?? '') : '' }}</div>
    </template>
  </div>
</template>

<style>
/* Hover / active label of an anatomical selection point (positioned by the viewer every frame). */
.twin-marker-canvas { position: absolute; inset: 0; width: 100%; height: 100%; pointer-events: none; z-index: 1 }
.twin-marker-label { position: absolute; left: 0; top: 0; z-index: 2; visibility: hidden; padding: 4px 10px; border: 1px solid var(--ht-line); border-radius: 999px; background: color-mix(in srgb, var(--ht-surface) 92%, transparent); color: var(--ht-ink); font-size: 12.5px; font-weight: 600; line-height: 1.3; white-space: nowrap; pointer-events: none; box-shadow: 0 4px 16px rgb(10 30 50 / .12); backdrop-filter: blur(8px); -webkit-backdrop-filter: blur(8px) }
.twin-marker-label.is-active { border-color: color-mix(in srgb, var(--ht-ai) 55%, var(--ht-line)); color: var(--ht-ai-text) }
:root[dir="rtl"] .twin-marker-label { direction: rtl }
</style>
