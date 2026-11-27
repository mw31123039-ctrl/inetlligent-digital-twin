<script setup lang="ts">
import { onBeforeUnmount, onMounted, ref, watch } from 'vue'
import * as THREE from 'three'
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js'
import { OrbitControls } from 'three/addons/controls/OrbitControls.js'
import { RoomEnvironment } from 'three/addons/environments/RoomEnvironment.js'
import { buildHumanRig } from '../three/buildHumanRig'
import { enhanceHumanMaterials } from '../three/humanRealism'
import { buildSurfaceRig } from '../three/buildSurfaceRig'
import { loadAnatomyOverview } from '../three/anatomyOverview'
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
}>(), { paused: false, modelConfig: () => humanModelConfig, organs: false, organ: null })
const emit = defineEmits<{
  select: [id: RegionId, side?: PatientSide]; error: [message: string]; ready: []
  progress: [percent: number | null]; orientation: [view: HumanView]; zoom: [value: number]
  organ: [id: OrganId | null]
}>()
const host = ref<HTMLDivElement>()
const label = ref<HTMLDivElement>()
const ready = ref(false)
let renderer: THREE.WebGLRenderer | undefined
let scene: THREE.Scene | undefined
let camera: THREE.PerspectiveCamera | undefined
let controls: OrbitControls | undefined
let rig: ReturnType<typeof buildHumanRig> | ReturnType<typeof buildSurfaceRig> | undefined
let organLayer: OrganHighlighter | undefined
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

function render() {
  if (disposed || failed || !renderer || !scene || !camera) return
  renderer.render(scene, camera)
  needsRender = false
  projectLabel()
}

function animate(now: number) {
  if (disposed || failed) return
  const delta = previousTime ? Math.min((now - previousTime) / 1000, .05) : 0
  previousTime = now
  if ((active || focused) && !document.hidden) {
    const animating = !!mixer && !props.paused && !reduceMotion()
    const moving = !!focusTween || !!tween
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
    if (animating || moving || changed || glowing || needsRender) render()
    else projectLabel()
  }
  frame = requestAnimationFrame(animate)
}

function moveCamera(view: HumanView, zoom = props.zoom, immediate = false) {
  if (!camera || !controls) return
  cancelFocus()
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

function resize() {
  if (!host.value || !camera || !renderer || !controls) return
  const { width, height } = host.value.getBoundingClientRect()
  if (width <= 0 || height <= 0) return
  camera.aspect = width / height
  camera.updateProjectionMatrix()
  renderer.setSize(width, height)
  // Fit both height and width, including the arms, on narrow mobile canvases.
  const halfFov = THREE.MathUtils.degToRad(camera.fov / 2)
  const halfWidth = rig && 'framingHalfWidth' in rig.diagnostics() ? Number((rig.diagnostics() as { framingHalfWidth: number }).framingHalfWidth) : .68
  distance = Math.max(1.03 / Math.tan(halfFov), Math.max(.68, halfWidth) / (Math.tan(halfFov) * camera.aspect))
  controls.minDistance = distance / 1.7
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
  if (organLayer && hoverCapable && event.pointerType === 'mouse' && !pointers.size) { hoverPoint.set(event.clientX, event.clientY); hoverPending = true }
}
function pointerLeave() { hoverPending = false; setHover(null) }
function setHover(id: OrganId | null) {
  if (!organLayer || organLayer.hovered === id) return
  organLayer.hover(id)
  if (host.value) host.value.style.cursor = id ? 'pointer' : ''
}
function updateHover() {
  hoverPending = false
  if (!organLayer || !camera || !host.value || !ready.value || focused) return setHover(null)
  const rect = host.value.getBoundingClientRect()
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
function reset() { moveCamera('front', 1) }
function setView(view: HumanView) { moveCamera(view) }
function cancelFocus() {
  const done = focusTween?.finish; focusTween = undefined; focused = false; done?.()
  if (controls) { controls.enabled = true; controls.enableDamping = !reduceMotion(); controls.target.copy(target); controls.minDistance = distance / 1.7 }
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
defineExpose({ reset, setView, focusPart, getSnapshot })

onMounted(async () => {
  try {
    if (!host.value) return
    Object.defineProperty(host.value, 'humanTwinSnapshot', { configurable: true, value: getSnapshot })
    renderer = new THREE.WebGLRenderer({ antialias: true, alpha: true, powerPreference: 'high-performance' })
    renderer.setPixelRatio(Math.min(window.devicePixelRatio, 1.75))
    renderer.outputColorSpace = THREE.SRGBColorSpace
    renderer.toneMapping = THREE.ACESFilmicToneMapping
    renderer.toneMappingExposure = 1
    renderer.shadowMap.enabled = true
    renderer.shadowMap.type = THREE.PCFSoftShadowMap
    host.value.appendChild(renderer.domElement)
    renderer.domElement.addEventListener('webglcontextlost', contextLost)
    scene = new THREE.Scene()
    camera = new THREE.PerspectiveCamera(30, 1, .03, 30)
    camera.position.set(0, target.y, distance)
    // Photographic three-point studio lighting: warm key, cool fill, and a rim light that separates the person from the background.
    scene.add(new THREE.HemisphereLight(0xfffaf5, 0x9a8f86, 1.1))
    const key = new THREE.DirectionalLight(0xfff1e2, 2.8)
    key.position.set(-1.8, 6.5, 3.4)
    key.castShadow = true
    key.shadow.mapSize.set(2048, 2048)
    Object.assign(key.shadow.camera, { left: -1.6, right: 1.6, top: 2, bottom: -1.5, near: .1, far: 12 })
    key.shadow.normalBias = .015
    key.shadow.bias = -.0002
    key.shadow.radius = 4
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
    const gltf = props.modelConfig.kind === 'anatomy' ? { scene: await loadAnatomyOverview(manager), animations: [] } : await new GLTFLoader(manager).loadAsync(props.modelConfig.url, progress => {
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
    if (props.organs && props.modelConfig.kind === 'anatomy') { organLayer = createOrganHighlighter(gltf.scene); organLayer.select(props.organ); organLayer.update(performance.now(), true) }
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
let intersectionObserver: IntersectionObserver | undefined
let loadTimeout = 0
watch(() => [props.selected, props.side] as const, ([id, side]) => { rig?.highlight(id, side); organLayer?.refresh(); needsRender = true; projectLabel() })
watch(() => props.organ, id => { organLayer?.select(id); needsRender = true })
watch(() => props.view, value => {
  if (!camera || tween) { if (tween) moveCamera(value); return }
  const angle = Math.atan2(camera.position.x, camera.position.z)
  if (viewFromAngle(angle) !== value) moveCamera(value)
})
watch(() => props.zoom, value => {
  if (!camera || !controls || focused) return
  const from = new THREE.Spherical().setFromVector3(camera.position.clone().sub(target))
  if (Math.abs(distance / from.radius - value) < .02) return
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
    :data-body-kind="modelConfig.kind ?? 'reference'" :aria-busy="!ready" :aria-label="[t(modelConfig.kind === 'anatomy' ? 'Reference organs and bones' : modelConfig.kind === 'personal' ? 'Personal 3D human model' : 'Animated 3D human body') + '.', selected ? t('Selected: {area}.', { area: t(regionLabels[selected]) }) : '', t('Drag to rotate, pinch or scroll to zoom. Arrow keys rotate, plus and minus zoom.'), organs && modelConfig.kind === 'anatomy' ? t('Click or tap an organ to learn about it, or use the organ buttons.') : '', t('Use the region buttons for keyboard selection.')].filter(Boolean).join(' ')"
    @pointerdown="pointerDown" @pointermove="pointerMove" @pointerup="pointerUp" @pointercancel="pointerCancel" @pointerleave="pointerLeave" @keydown="handleKey">
    <div v-if="ready && selected" ref="label" class="human-region-label" aria-hidden="true"><span></span>{{ t(regionLabels[selected]) }}</div>
  </div>
</template>
