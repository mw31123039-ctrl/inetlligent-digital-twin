<script setup lang="ts">
import { computed } from 'vue'
import { regionPath } from './localization'
import type { BinaryMask } from './localization'
export type RegionView = 'highlight' | 'outline' | 'mask'
const props = withDefaults(defineProps<{ mask: BinaryMask; view: RegionView; strength?: number }>(), { strength: .9 })
// A vector path, drawn by the browser at screen resolution: the edge stays smooth at any size.
const path = computed(() => regionPath(props.mask))
const outside = computed(() => `M0 0H${props.mask.width}V${props.mask.height}H0Z ${path.value}`)
</script>

<template>
  <svg class="region-overlay" :viewBox="`0 0 ${mask.width} ${mask.height}`" preserveAspectRatio="none" aria-hidden="true">
    <path v-if="view === 'highlight'" :d="outside" fill-rule="evenodd" fill="#05090b" :fill-opacity=".62 * strength"/>
    <path v-if="view !== 'outline'" :d="path" fill-rule="evenodd" fill="#30f5b7" :fill-opacity="(view === 'mask' ? .55 : .12) * strength"/>
    <path :d="path" fill="none" stroke="#04140f" :stroke-opacity=".75 * (view === 'outline' ? strength : 1)" stroke-width="5" stroke-linejoin="round" vector-effect="non-scaling-stroke"/>
    <path :d="path" fill="none" stroke="#30f5b7" :stroke-opacity="view === 'outline' ? strength : 1" stroke-width="2.25" stroke-linejoin="round" vector-effect="non-scaling-stroke"/>
  </svg>
</template>

<style scoped>
.region-overlay{position:absolute;inset:0;width:100%;height:100%;display:block;pointer-events:none}
</style>
