<script setup lang="ts">
import { computed, ref, watch } from 'vue'
import HumanBodyViewer from '../components/HumanBodyViewer.vue'
import OrganPanel from './OrganPanel.vue'
import { humanModelConfig, type HumanView } from '../three/humanViewerConfig'
import type { OrganId } from '../three/anatomyOrgans'
import { markerById, type ScanState } from '../three/bodyMarkers'
import type { RegionId } from '../types'
import type { PatientSide } from '../data/bodyParts'
import { useBodyDisplay } from './context'
import { t } from '../i18n'

const props = defineProps<{ selected: RegionId | null; side?: PatientSide; view: HumanView; zoom: number; reducedMotion: boolean; paused?: boolean; organs?: boolean; paint?: Record<string, string> }>()
const emit = defineEmits<{ select: [id: RegionId, side?: PatientSide]; error: [message: string]; ready: []; progress: [value: number | null]; orientation: [value: HumanView]; zoom: [value: number] }>()
const body = useBodyDisplay(), viewer = ref<InstanceType<typeof HumanBodyViewer>>()
const config = computed(() => ({ ...humanModelConfig,
  kind: body.mode.value === 'realistic' ? 'reference' as const : body.mode.value,
  url: body.mode.value === 'personal' ? body.personalUrl.value : humanModelConfig.url,
  facingRotation: body.mode.value === 'personal' ? body.rotation.value : 0,
}))
// Organ exploration exists only in the reference anatomy view of embedders that opt in.
const organ = ref<OrganId | null>(null), loaded = ref(false)
const organView = computed(() => !!props.organs && body.mode.value === 'anatomy')
// Anatomical selection points, External/Internal body and the scan demonstration (same opt-in).
const marker = ref<string | null>(null), twinView = ref<'external' | 'internal'>('internal') // glass body with organs only
const scan = ref<ScanState>({ phase: 'idle', progress: 0, step: 0 })
const twinReady = ref(false)
/** The organ that glows: the chip selection, or the organ behind the selected point. */
const glowOrgan = computed<OrganId | null>(() => marker.value ? markerById.get(marker.value)?.organ ?? null : organ.value)
watch(organView, enabled => { if (!enabled) { organ.value = null; marker.value = null } })
// Choosing a body region (symptom flow) takes over the stage, so the organ selection is cleared.
watch(() => props.selected, id => { if (id) { organ.value = null; marker.value = null } })
function ready() {
  loaded.value = true
  twinReady.value = !!(viewer.value?.getSnapshot() as { markers?: unknown[] } | undefined)?.markers?.length
  emit('ready')
}
function chooseOrgan(id: OrganId | null) { organ.value = id; marker.value = null }
function chooseMarker(id: string | null) {
  marker.value = id
  if (id) organ.value = null
}
function setTwinView(value: 'external' | 'internal') { twinView.value = value }
function startScan() { scan.value = { phase: 'running', progress: 0, step: 0 }; viewer.value?.startScan() }
function cancelScan() { viewer.value?.cancelScan(); scan.value = { phase: 'idle', progress: 0, step: 0 } }
function scanChanged(state: ScanState) { scan.value = state.phase === 'cancelled' ? { phase: 'idle', progress: 0, step: 0 } : state }
defineExpose({ reset: () => viewer.value?.reset(), setView: (view: HumanView) => viewer.value?.setView(view), focusPart: (part: RegionId, side: PatientSide) => viewer.value?.focusPart(part, side) ?? Promise.resolve(), getSnapshot: () => viewer.value?.getSnapshot() })
</script>
<template>
  <HumanBodyViewer v-if="body.mode.value !== 'personal' || body.personalUrl.value" ref="viewer" :selected="selected" :side="side" :view="view" :zoom="zoom" :reduced-motion="reducedMotion" :paused="paused" :model-config="config" :organs="organView" :organ="glowOrgan" :twin-view="twinView" :panel-open="organView && (!!organ || !!marker)" :marker="marker" :paint="paint" @ready="ready" @error="emit('error',$event)" @progress="emit('progress',$event)" @orientation="emit('orientation',$event)" @zoom="emit('zoom',$event)" @select="(id, patientSide) => emit('select',id,patientSide)" @organ="chooseOrgan" @marker="chooseMarker" @scan="scanChanged"/>
  <div v-else class="personal-body-empty" role="status"><strong>{{ t('Your own human model') }}</strong><p>{{ t('Use “Attach a GLB model” above to display a 3D scan or model you are permitted to use.') }}</p><p>{{ t('Your shape and appearance are for visualization. The model does not supply internal anatomy or medical measurements.') }}</p></div>
  <OrganPanel v-if="organView && loaded" :organ="organ" :reduced-motion="reducedMotion" :twin="twinReady" :marker="marker" :twin-view="twinView" :scan="scan"
    @select="chooseOrgan" @region="(id, patientSide) => emit('select', id, patientSide)" @marker="chooseMarker" @view="setTwinView" @scan="startScan" @cancel-scan="cancelScan" @dismiss-scan="scan = { phase: 'idle', progress: 0, step: 0 }"/>
</template>
