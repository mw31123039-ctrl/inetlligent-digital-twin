<script setup lang="ts">
import { computed, onBeforeUnmount, ref, watch } from 'vue'
import { locale, t } from '../i18n'
import AppIcon from '../components/AppIcon.vue'
import { getRegion } from '../data/regions'
import { metrics } from './model'
import { TIMELINE_WINDOW_HOURS, painColour, type BodyMoment } from './timeline'

/** Steps through the twin's observation times; the parent colours the 3D body for the chosen moment. */
const props = defineProps<{ moments: string[]; moment: BodyMoment | null; hasPain: boolean; reducedMotion?: boolean }>()
const emit = defineEmits<{ example: [] }>()
const index = defineModel<number>('index', { required: true })
const playing = ref(false)
let timer = 0

const date = (input: string) => new Intl.DateTimeFormat(locale.value === 'ar' ? 'ar-u-nu-latn' : 'en-GB', { timeZone: 'Asia/Baghdad', day: '2-digit', month: locale.value === 'ckb' ? '2-digit' : 'short', hour: '2-digit', minute: '2-digit', timeZoneName: 'short' }).format(new Date(input))
const number = (input: number) => Number(input.toFixed(2)).toLocaleString('en-US')
const SIDE_LABELS = { left: 'Left', right: 'Right' } as const
const areaLabel = (region: string, side: 'left' | 'right' | null) => t(getRegion(region as Parameters<typeof getRegion>[0]).label) + (side ? ` · ${t(SIDE_LABELS[side])}` : '')
const scale = `linear-gradient(to right, ${[0, 2.5, 5, 7.5, 10].map(painColour).join(', ')})`
const ago = (hours: number) => hours < 1 / 60 ? t('reported at this time') : hours < 1 ? t('reported {count} min earlier', { count: Math.round(hours * 60) }) : t('reported {count} h earlier', { count: Number(hours.toFixed(1)) })

function stop() { playing.value = false; window.clearInterval(timer) }
function play() {
  if (playing.value) { stop(); return }
  if (index.value >= props.moments.length - 1) index.value = 0
  playing.value = true
  timer = window.setInterval(() => { if (index.value >= props.moments.length - 1) stop(); else index.value++ }, 1200)
}
watch(() => props.moments.length, stop)
onBeforeUnmount(stop)
const position = computed(() => t('Moment {n} of {total}', { n: index.value + 1, total: props.moments.length }))
</script>

<template>
  <section class="twin-timeline" aria-labelledby="twin-timeline-title">
    <span class="twin-eyebrow">{{ $t('BODY TIMELINE') }}</span>
    <h3 id="twin-timeline-title">{{ $t('Reported pain on the body over time') }}</h3>
    <template v-if="moments.length && moment">
      <div class="twin-timeline-controls">
        <button type="button" class="icon-button" :aria-pressed="playing" :aria-label="playing ? $t('Pause the timeline') : $t('Play the timeline')" :disabled="moments.length < 2" @click="play"><AppIcon :name="playing ? 'pause' : 'play'" :size="16"/></button>
        <input type="range" min="0" :max="moments.length - 1" step="1" :value="index" :aria-label="$t('Time on the body timeline')" :aria-valuetext="date(moment.at) + ' · ' + position" @input="stop(); index = Number(($event.target as HTMLInputElement).value)"/>
      </div>
      <p class="twin-timeline-time"><strong>{{ date(moment.at) }}</strong><span>{{ position }}</span></p>
      <ul v-if="moment.areas.length" class="twin-timeline-areas">
        <li v-for="area in moment.areas" :key="area.key"><i :style="{ background: area.colour }" aria-hidden="true"></i><span>{{ areaLabel(area.region, area.side) }}</span><strong dir="ltr">{{ number(area.value) }}/10</strong><small>{{ ago(area.hours_before) }}</small></li>
      </ul>
      <p v-else class="twin-caption">{{ $t('No pain score was reported in the {hours} hours up to this time, so no area is coloured.', { hours: TIMELINE_WINDOW_HOURS }) }}</p>
      <div class="twin-timeline-scale" aria-hidden="true"><span>0</span><i :style="{ background: scale }"></i><span>10</span></div>
      <p v-if="moment.systemic.length" class="twin-timeline-systemic">{{ $t('Whole-body readings:') }} <span v-for="item in moment.systemic" :key="item.id">{{ $t(metrics[item.metric].label) }} <b dir="ltr">{{ number(item.value) }} {{ item.unit }}</b></span></p>
      <p class="twin-caption">{{ $t('Each area shows the latest pain score (0–10) the subject reported for it in the {hours} hours up to the chosen time. The colour only repeats that number. It is not a diagnosis and says nothing about the health of the organs shown.', { hours: TIMELINE_WINDOW_HOURS }) }}</p>
    </template>
    <p v-else class="twin-caption">{{ $t('Add observations to step through them here. Pain scores recorded for a body area colour that area on the body.') }}</p>
    <div v-if="!hasPain" class="twin-timeline-example"><button type="button" class="button-secondary" @click="emit('example')"><AppIcon name="sparkles" :size="16"/>{{ $t('Add example pain scores') }}</button><span class="twin-caption">{{ $t('Adds six made-up pain scores from the last day to this record, labelled as a synthetic example.') }}</span></div>
  </section>
</template>
