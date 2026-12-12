<script setup lang="ts">
import { computed, ref } from 'vue'
import RegionOverlay from './RegionOverlay.vue'
import type { RegionView } from './RegionOverlay.vue'
import type { LocalizationResult } from './localization'
const props = defineProps<{ src: string; localization: LocalizationResult }>()
const view = ref<'original' | RegionView>('highlight')
const aspect = computed(() => props.localization.image_checks.width / props.localization.image_checks.height)
const views = { original: 'Original', highlight: 'Highlight', outline: 'Lesion outline', mask: 'Filled mask' } as const
</script>

<template>
  <figure class="cw-region-image">
    <div class="cw-segmented" role="group" :aria-label="$t('Proposed lesion image view')"><button v-for="(label, option) in views" :key="option" type="button" :aria-pressed="view === option" :class="{ active: view === option }" @click="view = option">{{ $t(label) }}</button></div>
    <div class="cw-region-frame" :style="{ aspectRatio: String(aspect) }"><img :src="src" :alt="$t('Image with an optional supervised lesion proposal')"/><RegionOverlay v-if="localization.mask && view !== 'original'" :mask="localization.mask" :view="view"/></div>
    <figcaption>{{ $t('Green marks the separately trained model’s lesion proposal, including possible benign lesions. It does not confirm where cancer is. Review the original image with a clinician.') }}</figcaption>
  </figure>
</template>

<style scoped>
.cw-region-image{display:grid;grid-template-columns:minmax(0,1fr);gap:.75rem;margin:0;min-width:0}.cw-region-image .cw-segmented{flex-wrap:wrap;justify-self:start;max-width:100%}.cw-region-frame{position:relative;overflow:hidden;background:#12191c;border-radius:var(--ht-radius)}.cw-region-frame img{position:absolute;inset:0;width:100%;height:100%;display:block}.cw-region-image figcaption{font-size:.875rem;color:var(--ht-muted);line-height:1.6}
</style>
