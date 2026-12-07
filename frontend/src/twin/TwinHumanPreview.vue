<script setup lang="ts">
import { defineAsyncComponent, ref, watch } from 'vue'
import type { RegionId } from '../types'
import type { PatientSide } from '../data/bodyParts'
import { regionLabels, type HumanView } from '../three/humanViewerConfig'
import AppIcon from '../components/AppIcon.vue'
import BodyDisplayControls from '../avatar/BodyDisplayControls.vue'
import { useBodyDisplay } from '../avatar/context'
const HumanBodyViewer = defineAsyncComponent(() => import('../avatar/HumanAvatarView.vue'))
defineProps<{ selected?: RegionId | null; side?: PatientSide; reducedMotion?: boolean; paint?: Record<string, string> }>()
const emit = defineEmits<{ explore: [region: RegionId, side?: PatientSide] }>()
const view = ref<HumanView>('front'), zoom = ref(1), loaded = ref(false), error = ref(''), key = ref(0)
const bodyDisplay = useBodyDisplay()
loaded.value = bodyDisplay.mode.value === 'personal' && !bodyDisplay.personalUrl.value
function retry() { error.value = ''; loaded.value = false; key.value++ }
watch([bodyDisplay.mode, bodyDisplay.personalUrl, bodyDisplay.rotation, bodyDisplay.account], () => { retry(); view.value = 'front'; zoom.value = 1; loaded.value = bodyDisplay.mode.value === 'personal' && !bodyDisplay.personalUrl.value })
</script>
<template>
  <div class="twin-human-preview">
    <div class="twin-human-heading"><span class="twin-eyebrow">{{ $t(bodyDisplay.title.value) }}</span><span>{{ bodyDisplay.mode.value === 'personal' ? $t('Local model') : $t('Reference adult') }}</span></div>
    <BodyDisplayControls/>
    <div class="twin-human-stage">
      <HumanBodyViewer v-if="!error" :key="key" :selected="selected ?? null" :side="side ?? 'left'" :view="view" :zoom="zoom" :reduced-motion="reducedMotion ?? false" :paint="paint" @ready="loaded = true" @error="error = $event" @orientation="view = $event" @zoom="zoom = $event" @select="(region, patientSide) => emit('explore', region, patientSide)"/>
      <p v-if="!loaded && !error" class="twin-human-status" role="status">{{ $t('Loading the textured human…') }}</p>
      <div v-if="error" class="twin-human-status" role="alert"><p>{{ $t(error) }}</p><button class="button-secondary" @click="retry">{{ $t('Retry 3D human') }}</button></div>
    </div>
    <div class="twin-human-tools"><button :aria-label="$t('Zoom human in')" @click="zoom = Math.min(1.7, zoom + .15)"><AppIcon name="plus" :size="15"/></button><button :aria-label="$t('Zoom human out')" @click="zoom = Math.max(.75, zoom - .15)"><AppIcon name="minus" :size="15"/></button><button :aria-pressed="view === 'front'" @click="view = 'front'">{{ $t('Front') }}</button><button :aria-pressed="view === 'back'" @click="view = 'back'">{{ $t('Back') }}</button></div>
    <div class="twin-human-regions" role="group" :aria-label="$t('Explore body region')"><button v-for="(label, id) in regionLabels" :key="id" @click="emit('explore', id, selected === id ? side : undefined)">{{ selected === id ? $t('Explore {region}', { region: $t(label) }) : $t(label) }}</button></div>
    <p class="twin-caption">{{ $t('Drag to rotate; select a body area to explore it.') }} {{ bodyDisplay.mode.value === 'personal' ? $t('Your supplied model displays appearance only; internal anatomy and health are not inferred from it.') : bodyDisplay.mode.value === 'anatomy' ? $t('Reference organs and bones; not the study subject’s anatomy.') : $t('This reference avatar is not a reconstruction of the study subject.') }}</p>
  </div>
</template>
