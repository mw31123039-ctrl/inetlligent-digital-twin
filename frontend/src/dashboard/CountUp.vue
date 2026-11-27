<script setup lang="ts">
import { computed, toRef } from 'vue'
import { useCountUp } from './motion'

const props = withDefaults(defineProps<{ value: number; decimals?: number; reduce: boolean; duration?: number }>(), { decimals: 0, duration: 900 })
const shown = useCountUp(() => props.value, toRef(props, 'reduce'), props.duration)
const text = computed(() => shown.value.toLocaleString('en-US', { minimumFractionDigits: props.decimals, maximumFractionDigits: props.decimals }))
</script>

<template>
  <span class="hd-countup">{{ text }}</span>
</template>
