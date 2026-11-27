<script setup lang="ts">
import { computed, nextTick, onMounted, ref, watch } from 'vue'
import { paintLocalization } from './localization'
import type { LocalizationResult } from './localization'
const props = defineProps<{ src: string; localization: LocalizationResult }>()
const view = ref<'original' | 'outline' | 'mask'>('outline'), canvas = ref<HTMLCanvasElement | null>(null)
const aspect = computed(() => props.localization.image_checks.width / props.localization.image_checks.height)
function draw() { if (canvas.value && props.localization.mask) paintLocalization(canvas.value, props.localization.mask, .9, view.value === 'outline') }
watch(() => [props.localization, view.value], () => nextTick(draw))
onMounted(draw)
</script>

<template>
  <figure class="cw-region-image">
    <div class="cw-segmented" role="group" :aria-label="$t('Proposed lesion image view')"><button v-for="option in (['original', 'outline', 'mask'] as const)" :key="option" type="button" :aria-pressed="view === option" :class="{ active: view === option }" @click="view = option">{{ option === 'original' ? $t('Original') : option === 'outline' ? $t('Lesion outline') : $t('Filled mask') }}</button></div>
    <div class="cw-region-frame" :style="{ aspectRatio: String(aspect) }"><img :src="src" :alt="$t('Image with an optional supervised lesion proposal')"/><canvas v-show="view !== 'original'" ref="canvas" aria-hidden="true"></canvas></div>
    <figcaption>{{ $t('Green marks the separately trained model’s lesion proposal, including possible benign lesions. It does not confirm where cancer is. Review the original image with a clinician.') }}</figcaption>
  </figure>
</template>

<style scoped>
.cw-region-image{display:grid;gap:.75rem;margin:0}.cw-region-frame{position:relative;overflow:hidden;background:#12191c;border-radius:var(--ht-radius)}.cw-region-frame img,.cw-region-frame canvas{position:absolute;inset:0;width:100%;height:100%;display:block}.cw-region-image figcaption{font-size:.875rem;color:var(--ht-muted);line-height:1.6}
</style>
