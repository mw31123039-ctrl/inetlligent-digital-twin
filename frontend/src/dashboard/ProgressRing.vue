<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref } from 'vue'

const props = withDefaults(defineProps<{ value: number; label: string; reduce: boolean; size?: number; tone?: 'ai' | 'success' }>(), { size: 68, tone: 'ai' })

const R = 26
const C = 2 * Math.PI * R
const mounted = ref(false)
let raf = 0
onMounted(() => { raf = requestAnimationFrame(() => { raf = requestAnimationFrame(() => { mounted.value = true }) }) })
onBeforeUnmount(() => cancelAnimationFrame(raf))

const fraction = computed(() => Math.min(1, Math.max(0, props.value)))
// Start from empty and let the CSS transition on stroke-dashoffset fill the ring.
const offset = computed(() => C * (1 - (mounted.value || props.reduce ? fraction.value : 0)))
</script>

<template>
  <div class="hd-ring" :class="[`hd-ring--${tone}`, { 'hd-ring--still': reduce }]" :style="{ width: `${size}px`, height: `${size}px` }" role="img" :aria-label="label">
    <svg viewBox="0 0 64 64" aria-hidden="true" focusable="false">
      <circle class="hd-ring-track" cx="32" cy="32" :r="R" />
      <circle class="hd-ring-value" cx="32" cy="32" :r="R" :stroke-dasharray="C" :stroke-dashoffset="offset" transform="rotate(-90 32 32)" />
    </svg>
    <span class="hd-ring-text" aria-hidden="true">{{ Math.round(fraction * 100) }}%</span>
  </div>
</template>
