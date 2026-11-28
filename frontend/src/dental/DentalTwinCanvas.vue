<script setup lang="ts">
import { onBeforeUnmount, onMounted, ref, watch } from 'vue'
import { locale, t } from '../i18n'
import { toothById, type Appliance } from './model'
import type { DentalSimulation } from './caseModel'
import type { TwinView } from './dentalTwin'
import { DentalTwinScene, type LayerId } from './dentalTwinScene'
import './dental-twin.css'

const props = withDefaults(defineProps<{ view: TwinView; selected: number; layers: Record<LayerId, boolean>; reducedMotion: boolean; appliance?: Appliance; elastic?: string; opening?: number | null; simulation?: DentalSimulation; markers?: boolean }>(), { appliance: 'none', elastic: '#399d91', opening: null, simulation: undefined, markers: true })
const emit = defineEmits<{ select: [fdi: number]; marker: [id: string]; error: [message: string]; scan: [progress: number, done: boolean] }>()
const host = ref<HTMLDivElement>(), overlay = ref<HTMLDivElement>(), busy = ref(true)
const hover = ref<{ fdi: number; x: number; y: number } | null>(null)
let scene: DentalTwinScene | undefined, frame = 0, disposed = false, active = true, down = { x: 0, y: 0, id: -1 }
let observer: ResizeObserver | undefined, visibility: IntersectionObserver | undefined, errorSent = false
let pointerX = 0, pointerY = 0

function tick() {
  if (disposed) return
  if (active && !document.hidden && scene) scene.frame()
  frame = requestAnimationFrame(tick)
}
function lost(event: Event) { event.preventDefault(); if (!errorSent) { errorSent = true; emit('error', 'The graphics connection was lost. Retry the viewer or use the tooth chart.') } }
function onDown(event: PointerEvent) { down = { x: event.clientX, y: event.clientY, id: event.pointerId } }
function onUp(event: PointerEvent) {
  if (!scene || event.pointerId !== down.id || Math.hypot(event.clientX - down.x, event.clientY - down.y) > 7) return
  const fdi = scene.pick(event.clientX, event.clientY)
  if (fdi) emit('select', fdi)
}
function onMove(event: PointerEvent) {
  if (event.pointerType !== 'mouse' || !scene || event.buttons) return
  const rect = host.value!.getBoundingClientRect()
  pointerX = event.clientX - rect.left; pointerY = event.clientY - rect.top
  if (hover.value) { hover.value.x = pointerX; hover.value.y = pointerY }
  scene.hoverAt(event.clientX, event.clientY) // raycast happens once in the next animation frame
}
function onLeave() { scene?.clearHover() }
function key(event: KeyboardEvent) {
  if (!scene || !['ArrowLeft', 'ArrowRight', 'Home', 'r', '+', '=', '-'].includes(event.key)) return
  event.preventDefault()
  if (event.key === 'ArrowLeft' || event.key === 'ArrowRight') scene.rotate(event.key === 'ArrowLeft' ? -.2 : .2)
  else if (event.key === 'Home' || event.key === 'r') scene.reset()
  else scene.zoom(event.key === '-' ? -1 : 1)
}

onMounted(async () => {
  try {
    scene = new DentalTwinScene(host.value!, overlay.value!, {
      select: fdi => emit('select', fdi),
      marker: id => emit('marker', id),
      hover: fdi => { hover.value = fdi ? { fdi, x: pointerX, y: pointerY } : null; host.value?.classList.toggle('is-pointing', !!fdi) },
      scan: (progress, done) => emit('scan', progress, done),
      translate: text => t(text),
    })
    scene.renderer.domElement.addEventListener('webglcontextlost', lost)
    scene.setReducedMotion(props.reducedMotion); scene.setLayers(props.layers); scene.setMarkersVisible(props.markers); scene.setOrthodontics(props.appliance, props.elastic, props.simulation); if (props.opening !== null) scene.setOpening(props.opening); scene.setSelected(props.selected); scene.setView(props.view, true)
    observer = new ResizeObserver(() => { const r = host.value!.getBoundingClientRect(); scene?.resize(r.width, r.height) }); observer.observe(host.value!)
    visibility = new IntersectionObserver(entries => { active = entries.some(e => e.isIntersecting) }); visibility.observe(host.value!)
    tick()
    await scene.load(`${import.meta.env.BASE_URL}models/dental/teeth.glb`)
    if (disposed) return
    scene.setSelected(props.selected); scene.setView(props.view, true)
    busy.value = false
  } catch (error) {
    busy.value = false
    if (!disposed) emit('error', error instanceof Error && /dental model/.test(error.message) ? error.message : 'The realistic dental model could not be loaded.')
  }
})
watch(() => props.view, value => scene?.setView(value))
watch(() => props.selected, value => scene?.setSelected(value))
watch(() => ({ ...props.layers }), value => scene?.setLayers(value))
watch(() => [props.appliance, props.elastic, props.simulation] as const, () => scene?.setOrthodontics(props.appliance, props.elastic, props.simulation), { deep: true })
watch(() => props.opening, value => { if (value !== null) scene?.setOpening(value) })
watch(() => props.markers, value => scene?.setMarkersVisible(value))
watch(() => props.reducedMotion, value => scene?.setReducedMotion(value))
watch(locale, () => scene?.refreshText())
onBeforeUnmount(() => {
  disposed = true; cancelAnimationFrame(frame); observer?.disconnect(); visibility?.disconnect()
  scene?.renderer.domElement.removeEventListener('webglcontextlost', lost); scene?.dispose(); scene = undefined
})
defineExpose({
  zoom: (delta: number) => scene?.zoom(delta), reset: () => scene?.reset(),
  startScan: () => scene?.startScan(), cancelScan: () => scene?.cancelScan(),
  setJawOpen: (open: boolean) => scene?.setJawOpen(open),
  getSnapshot: () => ({ ...(scene?.snapshot() ?? {}), busy: busy.value }),
  toothScreen: (fdi: number) => scene?.toothScreen(fdi) ?? null,
})
</script>
<template>
  <div class="dtw-wrap">
    <div ref="host" class="dental-canvas dtw-canvas" tabindex="0" role="group" :aria-busy="busy"
      :aria-label="$t('Interactive 3D dental anatomy. Click or tap a tooth to select it. Drag to rotate, scroll or pinch to zoom. Arrow keys rotate and Home resets.')"
      @keydown="key" @pointerdown="onDown" @pointerup="onUp" @pointermove="onMove" @pointerleave="onLeave">
      <span v-if="busy" class="dental-loading" role="status">{{ $t('Loading realistic teeth…') }}</span>
    </div>
    <div ref="overlay" class="dtw-overlays"/>
    <div v-if="hover" class="dtw-tooltip" :style="{ transform: `translate(${hover.x + 14}px, ${hover.y - 12}px)` }" aria-hidden="true">
      <strong>{{ hover.fdi }}</strong><span>{{ $t(toothById(hover.fdi)?.name ?? '') }}</span>
    </div>
  </div>
</template>
