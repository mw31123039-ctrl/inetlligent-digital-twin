<script setup lang="ts">
/**
 * "Connect your Apple Watch": two independent links, both inside the browser.
 *  1. The Apple Health export makes the twin personal (resting heart rate, weight, age…).
 *  2. A Bluetooth heart-rate sensor (an Apple Watch through a relay app, or any chest strap) shows the live heart rate.
 */
import { computed, onBeforeUnmount, onMounted, ref, shallowRef } from 'vue'
import { Bluetooth, FileUp, HeartPulse, ShieldCheck, Trash2, Watch } from '@lucide/vue'
import { t } from '../i18n'
import { coverage, profileFromHealth, readAppleHealth, type HealthSummary } from './appleHealth'
import { connectHeartRate, heartRateSupported, type HeartRateLink } from './heartRateSensor'
import type { Profile } from './types'

const props = defineProps<{ base: Profile; still: boolean }>()
const emit = defineEmits<{ profile: [value: Profile | null]; live: [bpm: number | null] }>()

const STORE = 'humantwin.sim.me.v1'
const summary = shallowRef<HealthSummary | null>(null)
const progress = ref<number | null>(null)
const fileError = ref('')
const remember = ref(false)
const dragging = ref(false)
const input = ref<HTMLInputElement | null>(null)

const link = shallowRef<HeartRateLink | null>(null)
const bpm = ref<number | null>(null)
const connecting = ref(false)
const sensorError = ref('')
const supported = heartRateSupported()

const profile = computed(() => (summary.value ? profileFromHealth(summary.value, props.base, 'You') : null))
const rows = computed(() => {
  const s = summary.value, p = profile.value
  if (!s || !p) return []
  const has = coverage(s)
  return [
    { label: 'Age', value: t('{value} years', { value: p.age }), mine: has.age },
    { label: 'Sex', value: t(p.sex === 'male' ? 'Male' : 'Female'), mine: has.sex },
    { label: 'Weight', value: `${p.weightKg.toFixed(1)} kg`, mine: has.weightKg },
    { label: 'Resting heart rate', value: `${p.restingHr} /min`, mine: has.restingHr, note: s.restingHrSource === 'watch' ? t('measured by the watch') : s.restingHrSource === 'estimated' ? t('estimated from your quietest minutes') : '' },
    { label: 'Blood pressure', value: `${p.sys}/${p.dia} mmHg`, mine: has.pressure },
    { label: 'Oxygen', value: `${p.spo2}%`, mine: has.spo2 },
    { label: 'Breathing rate', value: `${p.rr} /min`, mine: has.rr },
    { label: 'Temperature', value: `${p.temp.toFixed(1)} °C`, mine: has.temp },
    { label: 'Blood sugar', value: `${p.glucose.toFixed(1)} mmol/L`, mine: has.glucose },
  ]
})
const heartRange = computed(() => {
  const days = (summary.value?.heartDays ?? []).map(day => day.resting).filter((value): value is number => value !== null)
  return days.length >= 3 ? { low: Math.min(...days), high: Math.max(...days), days: days.length } : null
})

function publish() { emit('profile', profile.value) }
function persist() {
  try { if (remember.value && summary.value) localStorage.setItem(STORE, JSON.stringify(summary.value)); else localStorage.removeItem(STORE) } catch { /* storage blocked */ }
}

async function load(file: File | undefined) {
  if (!file || progress.value !== null) return
  fileError.value = ''
  progress.value = 0
  try {
    summary.value = await readAppleHealth(file, fraction => { progress.value = fraction })
    persist()
    publish()
  } catch (error) {
    const code = error instanceof Error ? error.message : ''
    fileError.value = code === 'not-apple-health' || code === 'not-a-zip' ? 'This file is not an Apple Health export. Choose the export.zip made by the Health app, or the export.xml inside it.'
      : code === 'cannot-unpack' ? 'This browser cannot unpack the zip. Unzip it first and choose the export.xml inside.' : 'The file could not be read.'
  } finally {
    progress.value = null
    if (input.value) input.value.value = ''
  }
}
function drop(event: DragEvent) { dragging.value = false; void load(event.dataTransfer?.files?.[0]) }
function forget() {
  summary.value = null
  remember.value = false
  persist()
  emit('profile', null)
}

async function connect() {
  if (connecting.value) return
  sensorError.value = ''
  connecting.value = true
  try {
    link.value = await connectHeartRate(
      beat => { if (beat.bpm > 0 && beat.contact !== false) { bpm.value = beat.bpm; emit('live', beat.bpm) } },
      () => { link.value = null; bpm.value = null; emit('live', null); sensorError.value = 'The sensor disconnected.' },
    )
  } catch (error) {
    const name = error instanceof Error ? error.name : ''
    sensorError.value = name === 'NotFoundError' ? 'No sensor was chosen.' : error instanceof Error && error.message === 'unsupported' ? 'This browser has no Web Bluetooth. Open this page in Chrome or Edge.' : 'Could not connect to the sensor.'
  } finally { connecting.value = false }
}
function disconnect() {
  link.value?.stop()
  link.value = null
  bpm.value = null
  emit('live', null)
}

onMounted(() => {
  try {
    const stored = JSON.parse(localStorage.getItem(STORE) ?? 'null') as HealthSummary | null
    if (stored && typeof stored === 'object' && Array.isArray(stored.heartDays)) { summary.value = stored; remember.value = true; publish() }
  } catch { /* nothing stored */ }
})
onBeforeUnmount(() => link.value?.stop())
</script>

<template>
  <section class="sm-card sm-watch" :aria-label="t('Connect your Apple Watch')">
    <header class="sm-watch-head">
      <span class="sm-watch-icon"><Watch :size="22" /></span>
      <div>
        <h3>{{ t('Connect your Apple Watch') }}</h3>
        <p class="sm-muted">{{ t('Two ways to bring your own body into the simulator.') }}</p>
      </div>
    </header>
    <p class="sm-private"><ShieldCheck :size="17" />{{ t('Everything stays inside this browser. Nothing is uploaded.') }}</p>

    <div class="sm-watch-grid">
      <!-- 1. Apple Health export -->
      <div class="sm-watch-part">
        <h4><FileUp :size="17" />{{ t('1. Make the twin yours') }}</h4>
        <p>{{ t('The watch keeps its measurements in the Health app on your iPhone. Export them once, and the twin starts from your own resting heart rate, weight and age instead of an average adult.') }}</p>
        <template v-if="!summary">
          <ol class="sm-steps">
            <li>{{ t('On the iPhone, open the Health app and tap your picture at the top.') }}</li>
            <li>{{ t('Tap “Export All Health Data” and wait. It can take a few minutes.') }}</li>
            <li>{{ t('Send the file export.zip to this computer (AirDrop, cable, e-mail or a cloud drive).') }}</li>
            <li>{{ t('Choose the file here.') }}</li>
          </ol>
          <label class="sm-dropzone" :class="{ over: dragging, busy: progress !== null }" @dragover.prevent="dragging = true" @dragleave="dragging = false" @drop.prevent="drop">
            <input ref="input" type="file" accept=".zip,.xml,application/zip,text/xml" class="sm-sr" :disabled="progress !== null" @change="load(($event.target as HTMLInputElement).files?.[0])">
            <template v-if="progress === null"><FileUp :size="20" /><strong>{{ t('Choose export.zip') }}</strong><span class="sm-muted sm-small">{{ t('or drop the file here') }}</span></template>
            <template v-else>
              <strong>{{ t('Reading your export… {percent}%', { percent: Math.round(progress * 100) }) }}</strong>
              <span class="sm-progress" role="progressbar" :aria-valuenow="Math.round(progress * 100)" aria-valuemin="0" aria-valuemax="100"><span :style="{ inlineSize: `${progress * 100}%` }"></span></span>
              <span class="sm-muted sm-small">{{ t('Large exports take a minute or two.') }}</span>
            </template>
          </label>
          <p v-if="fileError" class="sm-error" role="alert">{{ t(fileError) }}</p>
        </template>
        <template v-else>
          <p class="sm-ready"><strong>{{ t('Your twin is ready.') }}</strong> <span v-if="summary.from && summary.to">{{ t('{count} measurements read, from {from} to {to}.', { count: summary.records.toLocaleString('en'), from: summary.from, to: summary.to }) }}</span></p>
          <table class="sm-table sm-mine">
            <tbody>
              <tr v-for="row in rows" :key="row.label">
                <th scope="row">{{ t(row.label) }}</th>
                <td><strong>{{ row.value }}</strong><span v-if="row.note" class="sm-small sm-muted"> · {{ row.note }}</span></td>
                <td><span class="sm-tag" :class="{ mine: row.mine }">{{ t(row.mine ? 'From your data' : 'Average adult') }}</span></td>
              </tr>
            </tbody>
          </table>
          <p v-if="heartRange" class="sm-small sm-muted">{{ t('Resting heart rate over your last {days} days with data: between {low} and {high} a minute.', heartRange) }}</p>
          <p class="sm-small sm-muted">{{ t('An Apple Watch does not measure blood pressure or blood sugar. Unless another device recorded them, the twin uses the value of an average adult.') }}</p>
          <label class="sm-check"><input v-model="remember" type="checkbox" @change="persist"><span>{{ t('Remember my twin on this device') }}<small class="sm-muted">{{ t('Only these few numbers are saved, in this browser. The export file itself is never stored.') }}</small></span></label>
          <div class="sm-actions"><button type="button" class="button-secondary" @click="forget"><Trash2 :size="16" />{{ t('Forget my data') }}</button></div>
        </template>
      </div>

      <!-- 2. Live heart rate -->
      <div class="sm-watch-part">
        <h4><Bluetooth :size="17" />{{ t('2. Live heart rate') }}</h4>
        <p>{{ t('See your own heart rate beside the twin’s, and let the healthy twin’s heart follow yours.') }}</p>
        <p class="sm-small sm-muted">{{ t('An Apple Watch does not send its heart rate to other devices by itself. Install a relay app on the watch (search the App Store for “heart rate broadcast”), start broadcasting, then connect here. Any Bluetooth chest strap works the same way.') }}</p>
        <template v-if="link">
          <div class="sm-live" :class="{ still }" :style="{ '--sm-beat': bpm ? `${(60 / bpm).toFixed(2)}s` : '0s' }">
            <HeartPulse :size="30" class="sm-live-heart" />
            <div><strong>{{ bpm === null ? '—' : bpm }}</strong><span>{{ bpm === null ? t('Waiting for the first reading…') : t('beats a minute') }}</span></div>
          </div>
          <p class="sm-small sm-muted">{{ t('Connected to {name}.', { name: link.name }) }}</p>
          <div class="sm-actions"><button type="button" class="button-secondary" @click="disconnect">{{ t('Disconnect') }}</button></div>
        </template>
        <template v-else>
          <div class="sm-actions"><button type="button" class="button-secondary" :disabled="!supported || connecting" @click="connect"><Bluetooth :size="16" />{{ t(connecting ? 'Connecting…' : 'Connect a heart-rate sensor') }}</button></div>
          <p v-if="!supported" class="sm-small sm-muted">{{ t('This browser has no Web Bluetooth. Open this page in Chrome or Edge.') }}</p>
          <p v-else class="sm-small sm-muted">{{ t('Works in Chrome and Edge. Experimental: built to the Bluetooth heart-rate standard and not yet tried with every relay app.') }}</p>
        </template>
        <p v-if="sensorError" class="sm-error" role="alert">{{ t(sensorError) }}</p>
      </div>
    </div>
  </section>
</template>
