<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, ref, watch } from 'vue'
import { t } from '../i18n'
import { usePageVisible } from './motion'
import { average, generateDashboard, sampleStatus } from './sampleData'

const props = defineProps<{ reduce: boolean }>()

const STAGES = ['Calibrating', 'Mapping body regions', 'Reading sample vitals', 'Compiling summary'] as const
const DURATION = 5600
const REDUCED_DURATION = 4000

type Phase = 'idle' | 'running' | 'done'
const phase = ref<Phase>('idle')
const elapsed = ref(0)
const announcement = ref('')
const resultsHeading = ref<HTMLElement | null>(null)
const startBtn = ref<HTMLButtonElement | null>(null)
const cancelBtn = ref<HTMLButtonElement | null>(null)
const visible = usePageVisible()

let raf = 0
let last = 0

const total = computed(() => (props.reduce ? REDUCED_DURATION : DURATION))
const rawProgress = computed(() => Math.min(100, (elapsed.value / total.value) * 100))
const stageIndex = computed(() => Math.min(STAGES.length - 1, Math.floor(rawProgress.value / (100 / STAGES.length))))
// With reduced motion the bar steps from stage to stage instead of filling continuously.
const progress = computed(() => Math.round(props.reduce ? (phase.value === 'done' ? 100 : stageIndex.value * 25) : rawProgress.value))
// Stage names stay English as keys and are translated for display.
const stage = computed(() => t(phase.value === 'done' ? 'Complete' : STAGES[stageIndex.value]))

function frame(now: number) {
  // Cap the step so a stalled frame (or a hidden tab) never jumps the scan ahead.
  elapsed.value += Math.min(100, Math.max(0, now - last))
  last = now
  if (elapsed.value >= total.value) { finish(); return }
  raf = requestAnimationFrame(frame)
}
function startLoop() { cancelAnimationFrame(raf); last = performance.now(); raf = requestAnimationFrame(frame) }
function stopLoop() { cancelAnimationFrame(raf); raf = 0 }

async function start() {
  elapsed.value = 0
  phase.value = 'running'
  announcement.value = t('Simulated scan started.')
  startLoop()
  await nextTick()
  cancelBtn.value?.focus()
}
async function cancel() {
  stopLoop()
  phase.value = 'idle'
  elapsed.value = 0
  announcement.value = t('Simulated scan cancelled.')
  await nextTick()
  startBtn.value?.focus()
}
async function finish() {
  stopLoop()
  elapsed.value = total.value
  phase.value = 'done'
  announcement.value = t('Simulated scan complete. {count} sample results shown. This is not a medical analysis or diagnosis.', { count: results.value.length })
  await nextTick()
  resultsHeading.value?.focus()
}

watch(visible, v => { if (phase.value !== 'running') return; if (v) startLoop(); else stopLoop() })
onBeforeUnmount(stopLoop)

// Results are derived from the same deterministic weekly sample data the dashboard shows.
const results = computed(() => {
  const d = generateDashboard('weekly')
  const hr = Math.round(average(d.heartRate))
  const sys = Math.round(average(d.bpSystolic))
  const dia = Math.round(average(d.bpDiastolic))
  const spo2 = Math.round(average(d.spo2))
  const rr = Math.round(average(d.respiratoryRate))
  const sleep = Math.round(average(d.sleep) * 10) / 10
  const steps = Math.round(average(d.steps) / 10) * 10
  const range = (ok: boolean) => (ok ? t('within typical range · illustrative') : t('outside typical range · illustrative'))
  const cardioOk = [sampleStatus('heartRate', hr), sampleStatus('bpSystolic', sys), sampleStatus('bpDiastolic', dia)].every(s => s === 'within')
  const respOk = [sampleStatus('spo2', spo2), sampleStatus('respiratoryRate', rr)].every(s => s === 'within')
  const sleepOk = sampleStatus('sleep', sleep) === 'meets-goal'
  const stepsOk = sampleStatus('steps', steps) === 'meets-goal'
  return [
    { id: 'cardio', title: t('Cardiovascular sample values'), status: range(cardioOk), ok: cardioOk,
      text: t('Sample weekly averages: heart rate {hr} bpm, blood pressure {sys}/{dia} mmHg. Compared with commonly cited adult reference ranges for illustration.', { hr, sys, dia }) },
    { id: 'resp', title: t('Respiratory sample values'), status: range(respOk), ok: respOk,
      text: t('Sample weekly averages: oxygen saturation {spo2}%, breathing rate {rr} breaths/min.', { spo2, rr }) },
    { id: 'sleep', title: t('Sleep sample pattern'), status: sleepOk ? t('meets the 7 h sample guide · illustrative') : t('below the 7 h sample guide · illustrative'), ok: sleepOk,
      text: t('Sample average of {sleep} h per night. Many adults are advised to aim for 7 to 9 hours; this is general education only.', { sleep }) },
    { id: 'activity', title: t('Activity sample pattern'), status: stepsOk ? t('meets the 8,000 step sample goal · illustrative') : t('below the 8,000 step sample goal · illustrative'), ok: stepsOk,
      text: t('Sample average of {steps} steps per day.', { steps: steps.toLocaleString('en-US') }) },
  ]
})

const particles = [
  { x: 50, y: 20, d: 0 }, { x: 38, y: 38, d: 0.7 }, { x: 62, y: 46, d: 1.4 },
  { x: 46, y: 62, d: 2.1 }, { x: 56, y: 78, d: 0.4 }, { x: 30, y: 52, d: 1.8 }, { x: 70, y: 30, d: 2.5 },
]
</script>

<template>
  <section class="hd-scan panel" aria-labelledby="hd-scan-title">
    <header class="hd-section-head">
      <div>
        <span class="eyebrow">{{ $t('SIMULATION') }}</span>
        <h2 id="hd-scan-title">{{ $t('AI health scan') }} <span class="hd-badge hd-badge--sample">{{ $t('Simulated') }}</span></h2>
        <p>{{ $t('A demonstration of how a twin scan could look. It reads only the sample values above. No camera, sensor or real health data is used.') }}</p>
      </div>
    </header>

    <div class="hd-scan-body">
      <div class="hd-scan-stage" :class="{ 'is-running': phase === 'running' && !reduce, 'is-done': phase === 'done' }">
        <svg class="hd-silhouette" viewBox="0 0 120 260" aria-hidden="true" focusable="false">
          <rect x="27" y="56" width="13" height="94" rx="6.5" transform="rotate(10 33 60)" />
          <rect x="80" y="56" width="13" height="94" rx="6.5" transform="rotate(-10 87 60)" />
          <rect x="40" y="140" width="19" height="110" rx="9.5" />
          <rect x="61" y="140" width="19" height="110" rx="9.5" />
          <path d="M36 56 Q60 47 84 56 L90 122 Q88 140 82 152 L38 152 Q32 140 30 122 Z" />
          <rect x="53" y="40" width="14" height="12" rx="4" />
          <circle cx="60" cy="26" r="17" />
        </svg>
        <template v-if="phase === 'running' && !reduce">
          <div class="hd-scan-track" aria-hidden="true"><span class="hd-scan-line" /></div>
          <span v-for="(p, i) in particles" :key="i" class="hd-particle" :style="{ left: `${p.x}%`, top: `${p.y}%`, animationDelay: `${p.d}s` }" aria-hidden="true" />
        </template>
      </div>

      <div class="hd-scan-panel">
        <div v-if="phase === 'idle'" class="hd-scan-intro">
          <p>{{ $t('The simulated scan steps through calibration, body mapping and a summary of the sample vitals. It takes about {seconds} seconds.', { seconds: reduce ? 4 : 6 }) }}</p>
          <button type="button" ref="startBtn" class="button-primary hd-btn" @click="start">{{ $t('Start simulated scan') }}</button>
        </div>

        <div v-else-if="phase === 'running'" class="hd-scan-progress">
          <div class="hd-progress-label"><span>{{ stage }}…</span><span>{{ progress }}%</span></div>
          <div class="hd-progress" role="progressbar" :aria-label="$t('Simulated scan progress')" aria-valuemin="0" aria-valuemax="100" :aria-valuenow="progress" :aria-valuetext="`${progress}%, ${stage}`">
            <span class="hd-progress-fill" :style="{ transform: `scaleX(${progress / 100})` }" />
          </div>
          <ol class="hd-stages">
            <li v-for="(s, i) in STAGES" :key="s" :class="{ done: i < stageIndex, current: i === stageIndex }" :aria-current="i === stageIndex ? 'step' : undefined">{{ $t(s) }}</li>
          </ol>
          <button type="button" ref="cancelBtn" class="button-secondary hd-btn" @click="cancel">{{ $t('Cancel') }}</button>
        </div>

        <div v-else class="hd-results">
          <h3 ref="resultsHeading" tabindex="-1">{{ $t('Sample results') }} <span class="hd-badge hd-badge--sample">{{ $t('Simulated · educational') }}</span></h3>
          <ul>
            <li v-for="(r, i) in results" :key="r.id" class="hd-result" :style="{ animationDelay: `${i * 110}ms` }">
              <div class="hd-result-head">
                <strong>{{ $t('{title}:', { title: r.title }) }}</strong>
                <span class="hd-chip" :class="r.ok ? 'hd-chip--ok' : 'hd-chip--neutral'">{{ r.status }}</span>
              </div>
              <p>{{ r.text }}</p>
              <small>{{ $t('Simulated and educational. Not a measurement of you.') }}</small>
            </li>
          </ul>
          <div class="hd-disclaimer" role="note">
            <strong>{{ $t('Simulated demonstration. Not a medical analysis or diagnosis.') }}</strong>
            <span>{{ $t('Talk to a clinician about your health.') }}</span>
          </div>
          <button type="button" class="button-secondary hd-btn" @click="start">{{ $t('Run again') }}</button>
        </div>
        <p class="hd-sr" aria-live="polite">{{ announcement }}</p>
      </div>
    </div>
  </section>
</template>
