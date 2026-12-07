<script setup lang="ts">
import { computed, nextTick, ref, watch } from 'vue'
import { locale, t } from '../i18n'
import AppIcon from '../components/AppIcon.vue'
import TwinHumanPreview from './TwinHumanPreview.vue'
import TwinBodyTimeline from './TwinBodyTimeline.vue'
import { bodyAt, paintMap, timelineMoments, withExamplePain } from './timeline'
import { getRegion } from '../data/regions'
import type { RegionId } from '../types'
import type { PatientSide } from '../data/bodyParts'
import { activeObservations, analyzeTwin, appendObservation, backtestStream, metrics, newTwin, projectStream, streamKey, streams, summarizeStream, syntheticExample, validateTwin } from './model'
import type { MetricId, Observation, ObservationSide, TwinDocument } from './model'

const document = defineModel<TwinDocument | null>('document', { required: true })
defineProps<{ reducedMotion?: boolean }>()
const emit = defineEmits<{ explore: [region: RegionId, side?: PatientSide]; cancer: [] }>()
const subject = ref('STUDY-001'), error = ref(''), notice = ref('')
const pendingImport = ref<TwinDocument | null>(null)
const activeKey = ref(''), metric = ref<MetricId>('resting_heart_rate'), value = ref<string | number>('')
const method = ref('manual-pulse'), source = ref('Synthetic manual entry')
const region = ref<RegionId>('eyes'), side = ref<ObservationSide>('unspecified')
const observed = ref(new Date(Date.now() + 3 * 3600000).toISOString().slice(0, 16))
const correction = ref<Observation | null>(null), horizon = ref(1)
const allStreams = computed(() => document.value ? streams(document.value) : [])
const selected = computed(() => allStreams.value.find(item => item.key === activeKey.value) ?? allStreams.value[0] ?? null)
const points = computed(() => selected.value?.observations ?? [])
const summary = computed(() => summarizeStream(points.value))
const projection = computed(() => projectStream(points.value, horizon.value))
const retrospective = computed(() => backtestStream(points.value))
const definition = computed(() => metrics[metric.value])
const selectedDefinition = computed(() => summary.value.latest ? metrics[summary.value.latest.metric] : null)
const activeIds = computed(() => new Set(document.value ? activeObservations(document.value).map(item => item.id) : []))
const ledger = computed(() => document.value ? [...document.value.observations].reverse() : [])
const regionIds: RegionId[] = ['eyes', 'head', 'chest', 'abdomen', 'arms', 'legs']
// Body timeline: the 3D body shows the chosen moment; a new or changed record jumps back to the latest one.
const moments = computed(() => document.value ? timelineMoments(document.value) : [])
const momentIndex = ref(0)
watch(moments, list => { momentIndex.value = Math.max(0, list.length - 1) }, { immediate: true })
const bodyMoment = computed(() => document.value && moments.value.length ? bodyAt(document.value, moments.value[Math.min(momentIndex.value, moments.value.length - 1)]!) : null)
const bodyPaint = computed(() => paintMap(bodyMoment.value))
const hasPain = computed(() => !!document.value?.observations.some(item => item.metric === 'pain'))
function examplePain() {
  if (!document.value) return
  try { document.value = withExamplePain(document.value); error.value = ''; notice.value = 'Six synthetic pain scores were added to the ledger. Move the body timeline to see them on the body.' } catch (cause) { fail(cause) }
}
watch(metric, () => { method.value = metrics[metric.value].methods[0] })
watch(() => document.value?.subject_id, () => { correction.value = null; activeKey.value = ''; error.value = '' })
const number = (input: number | null | undefined) => input === null || input === undefined ? '—' : Number(input.toFixed(2)).toLocaleString('en-US')
const date = (input: string) => new Intl.DateTimeFormat(locale.value === 'ar' ? 'ar-u-nu-latn' : 'en-GB', { timeZone: 'Asia/Baghdad', day: '2-digit', month: locale.value === 'ckb' ? '2-digit' : 'short', hour: '2-digit', minute: '2-digit', timeZoneName: 'short' }).format(new Date(input))
// Display labels only: stored values (metric, method, side, region, source kind) stay as English logic keys.
const METHOD_LABELS: Record<string, string> = { 'manual-pulse': 'Manual pulse', 'wrist-sensor': 'Wrist sensor', oral: 'Oral', axillary: 'Axillary', tympanic: 'Tympanic', 'self-report': 'Self-report' }
const SIDE_LABELS: Record<ObservationSide, string> = { unspecified: 'Unspecified', left: 'Left', right: 'Right', both: 'Both' }
const KIND_LABELS: Record<string, string> = { manual: 'Manual entry', 'device-import': 'Device import' }
const metricLabel = (id: MetricId) => t(metrics[id].label)
const methodLabel = (id: string) => t(METHOD_LABELS[id] ?? id)
const sideLabel = (id: ObservationSide) => t(SIDE_LABELS[id] ?? id)
const regionLabel = (id: Observation['region']) => id === 'systemic' ? t('Systemic') : t(getRegion(id).label)
/** Built-in source labels are translated; free text typed by the user is shown as typed. */
const sourceLabel = (label: string) => t(label)
function streamLabel(item: Observation) { return `${metricLabel(item.metric)} · ${item.region === 'systemic' ? t('Systemic') : regionLabel(item.region) + ' / ' + sideLabel(item.side)} · ${methodLabel(item.method)} · ${sourceLabel(item.source.label)}` }
// Validation messages come from the model in English; translate known patterns at render time.
const ERROR_PATTERNS: [RegExp, string][] = [
  [/^(.+) must be an object.$/, '{label} must be an object.'],
  [/^(.+) has an unsupported field: (.+).$/, '{label} has an unsupported field: {field}.'],
  [/^(.+) must be a UTC ISO timestamp.$/, '{label} must be a UTC ISO timestamp.'],
  [/^(.+) is invalid.$/, '{label} is invalid.'],
  [/^(.+): use 1–64 letters, digits, underscores or hyphens.$/, '{label}: use 1–64 letters, digits, underscores or hyphens.'],
  [/^Use (.+); silent unit conversion is not supported.$/, 'Use {label}; silent unit conversion is not supported.'],
]
function translateError(message: string) {
  for (const [pattern, template] of ERROR_PATTERNS) {
    const match = message.match(pattern)
    if (match) return t(template, { label: template.startsWith('Use') ? match[1]! : t(match[1]!), field: match[2] ?? '' })
  }
  return t(message)
}
const shownError = computed(() => error.value ? translateError(error.value) : '')
function fail(cause: unknown) { error.value = cause instanceof Error ? cause.message : 'The research record could not be updated.' }
function start() {
  try {
    const candidate = newTwin(subject.value.trim())
    if (document.value?.observations.length) pendingImport.value = candidate
    else document.value = candidate
    error.value = ''; notice.value = 'An empty research twin is ready. No observations have been inferred.'
  } catch (cause) { fail(cause) }
}
function example() {
  const candidate = syntheticExample()
  if (document.value?.observations.length) pendingImport.value = candidate
  else document.value = candidate
  notice.value = 'The example contains explicitly synthetic readings, not patient measurements.'
}
async function importFile(event: Event) {
  const input = event.target as HTMLInputElement, file = input.files?.[0]
  if (!file) return
  try {
    if (file.size > 2 * 1024 * 1024) throw new Error('Choose a research JSON file smaller than 2 MB.')
    pendingImport.value = validateTwin(JSON.parse(await file.text()))
    error.value = ''
  } catch (cause) { fail(cause) }
  input.value = ''
}
function acceptImport() {
  if (!pendingImport.value) return
  document.value = pendingImport.value; subject.value = pendingImport.value.subject_id
  pendingImport.value = null; correction.value = null; activeKey.value = ''; error.value = ''
  notice.value = 'Research twin loaded. Source labels are supplied metadata, not verified device connections.'
}
function saveObservation() {
  if (!document.value) return
  try {
    if (!String(value.value).trim()) throw new Error('Enter an observation value; an empty field is not zero.')
    const editing = correction.value
    const candidate = appendObservation(document.value, editing ? {
      metric: editing.metric, value: Number(value.value), region: editing.region, side: editing.side,
      method: editing.method, observed_at: editing.observed_at, source: { ...editing.source }, supersedes: editing.id
    } : {
      metric: metric.value, value: Number(value.value), region: metric.value === 'pain' ? region.value : 'systemic',
      side: metric.value === 'pain' ? side.value : 'unspecified', method: method.value,
      observed_at: new Date(observed.value + ':00+03:00').toISOString(), source: { kind: 'manual', label: source.value.trim() }
    })
    activeKey.value = streamKey(candidate.observations.at(-1)!); document.value = candidate
    correction.value = null; value.value = ''; error.value = ''
    notice.value = editing ? 'Correction appended. The original event remains in the ledger and is excluded from the model.' : 'Observation added. The subject’s reference and experimental model have been recomputed.'
  } catch (cause) { fail(cause) }
}
function edit(item: Observation) {
  correction.value = item; metric.value = item.metric; value.value = String(item.value); error.value = ''
  window.document.getElementById('twin-reading')?.focus()
}
async function useSelectedStream() {
  const item = summary.value.latest
  if (!item) return
  correction.value = null; metric.value = item.metric; value.value = ''
  await nextTick()
  method.value = item.method; source.value = item.source.label
  if (item.region !== 'systemic') region.value = item.region
  side.value = item.side
}
function download(analysis = false) {
  if (!document.value) return
  const content = analysis ? analyzeTwin(document.value, horizon.value) : document.value
  const blob = new Blob([JSON.stringify(content, null, 2)], { type: 'application/json' })
  const url = URL.createObjectURL(blob), link = window.document.createElement('a')
  link.href = url; link.download = `humantwin-${analysis ? 'analysis' : 'research'}-${document.value.subject_id}.json`; link.click()
  setTimeout(() => URL.revokeObjectURL(url), 1000)
  notice.value = analysis ? 'Model analysis exported with its input ledger, horizon, projection provenance and retrospective predictions.' : 'Research JSON exported. It includes the subject ID, readings and original correction history.'
}

const chart = computed(() => {
  if (!points.value.length) return null
  const first = Date.parse(points.value[0]!.observed_at), last = Date.parse(points.value.at(-1)!.observed_at)
  const forecast = projection.value.available ? projection.value : null
  const end = forecast ? Date.parse(forecast.forecast_at!) : Math.max(last, first + 3600000)
  const values = points.value.map(item => item.value)
  if (forecast) values.push(forecast.lower!, forecast.upper!)
  if (summary.value.reference !== null) values.push(summary.value.reference)
  const low = Math.min(...values), high = Math.max(...values), padding = Math.max((high - low) * 0.18, 0.5)
  const min = low - padding, max = high + padding
  const x = (time: number) => 54 + (time - first) / (end - first) * 620
  const y = (reading: number) => 218 - (reading - min) / (max - min) * 184
  return { path: points.value.map((item, index) => `${index ? 'L' : 'M'}${x(Date.parse(item.observed_at))},${y(item.value)}`).join(' '),
    dots: points.value.map(item => ({ id: item.id, x: x(Date.parse(item.observed_at)), y: y(item.value), text: `${date(item.observed_at)}: ${number(item.value)} ${item.unit}` })),
    ticks: [0, 1, 2, 3].map(index => ({ y: 218 - index / 3 * 184, value: number(min + index / 3 * (max - min)) })),
    referenceY: summary.value.reference === null ? null : y(summary.value.reference), first: date(points.value[0]!.observed_at), end: date(new Date(end).toISOString()),
    forecast: forecast ? { x: x(end), y: y(forecast.estimate!), lower: y(forecast.lower!), upper: y(forecast.upper!), startX: x(last), startY: y(points.value.at(-1)!.value) } : null }
})
</script>

<template>
  <section class="patient-twin" :aria-label="$t('Patient-specific research twin')">
    <div class="twin-notice"><AppIcon name="info" :size="20"/><p><strong>{{ $t('Patient-specific research prototype · synthetic inputs only.') }}</strong> {{ $t('The model updates from one subject’s recorded observations. Projections are experimental; they do not diagnose disease or establish clinical safety. The anatomy remains schematic.') }}</p></div>
    <div v-if="error" class="twin-error" role="alert">{{ shownError }}</div>
    <p v-if="notice" class="twin-feedback" role="status">{{ $t(notice) }}</p>
    <div v-if="pendingImport" class="twin-import-review"><strong>{{ $t('Review incoming research twin') }}</strong><p>{{ $t('Subject') }} <b dir="ltr">{{ pendingImport.subject_id }}</b> · {{ $t('{count} ledger events', { count: pendingImport.observations.length }) }} · {{ $t('{count} active readings.', { count: activeObservations(pendingImport).length }) }}</p><p>{{ $t('This replaces the in-memory workspace. Export the current record first if you need to keep it.') }}</p><button class="button-primary" @click="acceptImport">{{ $t('Use this research twin') }}</button><button class="button-secondary" @click="pendingImport = null">{{ $t('Cancel') }}</button></div>
    <div class="twin-toolbar">
      <form class="twin-subject-form" @submit.prevent="start"><label for="twin-subject">{{ $t('Synthetic study subject ID') }}</label><div><input id="twin-subject" v-model="subject" maxlength="64" required autocomplete="off" dir="ltr"/><button class="button-secondary" type="submit">{{ $t('Start empty twin') }}</button></div></form>
      <div class="twin-actions"><button class="button-secondary" @click="emit('cancer')"><AppIcon name="scan" :size="16"/>{{ $t('Cancer research') }}</button><button class="button-secondary" @click="example"><AppIcon name="sparkles" :size="16"/>{{ $t('Load synthetic example') }}</button><label class="button-secondary twin-file">{{ $t('Import research JSON') }}<input type="file" accept="application/json,.json" :aria-label="$t('Import research JSON')" @change="importFile"/></label><button class="button-secondary" :disabled="!document" @click="download(false)"><AppIcon name="download" :size="16"/>{{ $t('Export record') }}</button><button class="button-secondary" :disabled="!document" @click="download(true)">{{ $t('Export model analysis') }}</button></div>
    </div>
    <div v-if="!document" class="twin-empty"><TwinHumanPreview :reduced-motion="reducedMotion" @explore="(id, patientSide) => emit('explore', id, patientSide)"/><AppIcon name="activity" :size="36"/><h2>{{ $t('A twin that changes with its subject') }}</h2><p>{{ $t('Start a research subject or load the explicit synthetic example. Add observations over time to build an individual reference and inspect a model that updates with new data.') }}</p><span>{{ $t('No measurements are inferred from the body model. Drafts stay in memory; export JSON to keep a record.') }}</span></div>
    <template v-else>
      <div class="twin-identity"><div><span class="twin-eyebrow">{{ $t('ACTIVE SUBJECT') }}</span><h2 dir="ltr">{{ document.subject_id }}</h2><p>{{ $t('Revision {revision} · {active} active observations · {streams} measurement streams', { revision: document.observations.length, active: activeIds.size, streams: allStreams.length }) }}</p></div><span class="twin-memory"><i></i>{{ $t('In-memory research record') }}</span></div>
      <div class="twin-layout">
        <aside class="twin-panel twin-capture"><TwinHumanPreview :selected="summary.latest?.region === 'systemic' ? null : summary.latest?.region ?? null" :side="summary.latest?.side === 'right' ? 'right' : 'left'" :reduced-motion="reducedMotion" :paint="bodyPaint" @explore="(id, patientSide) => emit('explore', id, patientSide)"/><TwinBodyTimeline v-model:index="momentIndex" :moments="moments" :moment="bodyMoment" :has-pain="hasPain" :reduced-motion="reducedMotion" @example="examplePain"/><h3>{{ correction ? $t('Correct a reading') : $t('Record an observation') }}</h3><button v-if="selected && !correction" class="twin-text-button twin-use-stream" @click="useSelectedStream">{{ $t('Use selected stream') }}</button><p v-if="correction" class="twin-caption">{{ $t('Correcting {id}. Time, measurement method and source stay attached to the original reading.', { id: correction.id }) }}</p><form @submit.prevent="saveObservation">
          <label>{{ $t('Measurement') }}<select :aria-label="$t('Measurement')" v-model="metric" :disabled="!!correction"><option v-for="(item, id) in metrics" :key="id" :value="id">{{ metricLabel(id) }} ({{ item.unit }})</option></select></label>
          <template v-if="metric === 'pain' && !correction"><label>{{ $t('Reported body region') }}<select :aria-label="$t('Reported body region')" v-model="region"><option v-for="id in regionIds" :key="id" :value="id">{{ regionLabel(id) }}</option></select></label><label>{{ $t('Patient side') }}<select :aria-label="$t('Patient side')" v-model="side"><option value="unspecified">{{ $t('Unspecified') }}</option><option value="left">{{ $t('Left') }}</option><option value="right">{{ $t('Right') }}</option><option value="both">{{ $t('Both') }}</option></select></label></template>
          <label for="twin-reading">{{ $t('{measurement} value ({unit})', { measurement: correction ? metricLabel(correction.metric) : metricLabel(metric), unit: correction ? correction.unit : definition.unit }) }}<input id="twin-reading" v-model="value" type="number" step="any" required inputmode="decimal"/></label>
          <template v-if="!correction"><label>{{ $t('Observed time (Baghdad, UTC+03:00)') }}<input v-model="observed" type="datetime-local" required/></label><label>{{ $t('Measurement method') }}<select :aria-label="$t('Measurement method')" v-model="method"><option v-for="item in definition.methods" :key="item" :value="item">{{ methodLabel(item) }}</option></select></label><label>{{ $t('Source label') }}<input v-model="source" maxlength="120" required :placeholder="$t('Study device or manual source')"/></label></template>
          <p class="twin-caption">{{ $t('Manual and imported source labels are unverified metadata. Different methods, sources, sides and regions stay in separate streams. Values are never classified as clinically normal.') }}</p>
          <button class="button-primary" type="submit"><AppIcon name="plus" :size="16"/>{{ correction ? $t('Append correction') : $t('Add observation') }}</button><button v-if="correction" type="button" class="button-secondary" @click="correction = null; value = ''">{{ $t('Cancel correction') }}</button>
        </form></aside>
        <div class="twin-model-column"><section class="twin-panel"><div class="twin-section-heading"><div><span class="twin-eyebrow">{{ $t('PERSONAL OBSERVATION MODEL') }}</span><h3>{{ $t('Trajectory and individual reference') }}</h3></div><label class="twin-horizon">{{ $t('Projection horizon') }}<select :aria-label="$t('Projection horizon')" v-model.number="horizon"><option :value="1">{{ $t('1 hour') }}</option><option :value="6">{{ $t('{count} hours', { count: 6 }) }}</option><option :value="24">{{ $t('{count} hours', { count: 24 }) }}</option></select></label></div>
          <label class="twin-stream-label">{{ $t('Measurement stream') }}<select :aria-label="$t('Measurement stream')" :value="selected?.key ?? ''" @change="activeKey = ($event.target as HTMLSelectElement).value"><option v-if="!allStreams.length" value="">{{ $t('Add your first observation') }}</option><option v-for="item in allStreams" :key="item.key" :value="item.key">{{ streamLabel(item.observations[0]!) }}</option></select></label>
          <div class="twin-stats"><div><span>{{ $t('Latest observed') }}</span><strong>{{ number(summary.latest?.value) }} <small>{{ selectedDefinition?.unit }}</small></strong><em>{{ summary.latest ? date(summary.latest.observed_at) : $t('No observations') }}</em></div><div><span>{{ $t('Personal reference mean') }}</span><strong>{{ number(summary.reference) }} <small>{{ selectedDefinition?.unit }}</small></strong><em>{{ $t('{count} earlier readings; excludes latest', { count: summary.reference_count }) }}</em></div><div><span>{{ $t('Change from reference') }}</span><strong dir="ltr">{{ summary.delta !== null && summary.delta > 0 ? '+' : '' }}{{ number(summary.delta) }}</strong><em>{{ $t('A descriptive change, not a clinical alert') }}</em></div></div>
          <svg v-if="chart" class="twin-chart" viewBox="0 0 720 265" role="img" :aria-label="$t('{measurement} over time for {subject}. Exact observations are listed in the ledger.', { measurement: summary.latest ? metricLabel(summary.latest.metric) : '', subject: document.subject_id })"><g v-for="tick in chart.ticks" :key="tick.y"><line x1="54" x2="674" :y1="tick.y" :y2="tick.y" class="twin-chart-grid"/><text x="44" :y="tick.y + 4" text-anchor="end">{{ tick.value }}</text></g><line v-if="chart.referenceY !== null" x1="54" x2="674" :y1="chart.referenceY" :y2="chart.referenceY" class="twin-chart-reference" stroke-dasharray="5 5"/><path :d="chart.path" fill="none" class="twin-chart-line" stroke-width="2.5" stroke-linejoin="round" stroke-linecap="round"/><g v-for="dot in chart.dots" :key="dot.id"><circle :cx="dot.x" :cy="dot.y" r="4" class="twin-chart-dot"><title>{{ dot.text }}</title></circle></g><g v-if="chart.forecast"><line :x1="chart.forecast.startX" :y1="chart.forecast.startY" :x2="chart.forecast.x" :y2="chart.forecast.y" class="twin-chart-forecast" stroke-width="2" stroke-dasharray="5 5"/><line :x1="chart.forecast.x" :x2="chart.forecast.x" :y1="chart.forecast.lower" :y2="chart.forecast.upper" class="twin-chart-interval" stroke-width="12" stroke-linecap="round"/><circle :cx="chart.forecast.x" :cy="chart.forecast.y" r="5" class="twin-chart-forecast-dot"/></g><text x="54" y="251">{{ chart.first }}</text><text x="674" y="251" text-anchor="end">{{ chart.end }}</text></svg>
          <div v-else class="twin-chart-empty">{{ $t('The chart will appear after an observation is recorded.') }}</div><p class="twin-chart-key"><span>● {{ $t('Observed') }}</span><span>┄ {{ $t('Personal reference') }}</span><span>● {{ $t('Experimental projection and model interval') }}</span></p>
          <div class="twin-projection" data-testid="twin-projection"><span class="twin-eyebrow"><bdi dir="ltr">{{ projection.model_version }}</bdi> · {{ $t('{count} ACTIVE READINGS', { count: projection.n }) }}</span><h4 v-if="projection.available">{{ $t('Experimental projection: {value} {unit}', { value: number(projection.estimate), unit: selectedDefinition?.unit ?? '' }) }}</h4><h4 v-else>{{ $t('Projection withheld') }}</h4><p v-if="projection.available">{{ $t('At {time} · 95% model prediction interval {lower}–{upper} {unit}.', { time: date(projection.forecast_at!), lower: number(projection.lower), upper: number(projection.upper), unit: selectedDefinition?.unit ?? '' }) }}</p><p>{{ $t(projection.reason) }}</p><details v-if="projection.available"><summary>{{ $t('Model provenance and assumptions') }}</summary><p>{{ $t('Ordinary least squares on observation time in hours. Slope {slope} {unit}/hour; residual SD {sd}; residual degrees of freedom {df}. No external model or disease prediction is used. Repeated physiological observations may violate the independence assumption.', { slope: number(projection.slope_per_hour), unit: selectedDefinition?.unit ?? '', sd: number(projection.residual_sd), df: projection.degrees_of_freedom ?? '' }) }}</p><p>{{ $t('Training observation IDs:') }} <code dir="ltr">{{ projection.training_ids?.join(', ') }}</code></p></details></div>
          <div class="twin-retrospective"><h4>{{ $t('Retrospective prediction check') }}</h4><p v-if="retrospective.count">{{ $t('{count} past targets · model mean absolute error {model} {unit} · last-value baseline error {baseline} {unit}. The model interval includes {hits}/{count} targets.', { count: retrospective.count, model: number(retrospective.model_mae), baseline: number(retrospective.persistence_mae), unit: selectedDefinition?.unit ?? '', hits: retrospective.interval_hits }) }}</p><p v-else>{{ $t('More eligible observations are needed for a retrospective comparison with the last-observed-value baseline.') }}</p><p>{{ $t('Each target is predicted using earlier observations only. This small within-subject check is exploratory and does not establish clinical validity. {count} target(s) withheld by model eligibility checks.', { count: retrospective.skipped }) }}</p></div>
        </section></div>
      </div>
      <section class="twin-panel twin-ledger"><div class="twin-section-heading"><div><span class="twin-eyebrow">{{ $t('OBSERVATION AND CORRECTION HISTORY') }}</span><h3>{{ $t('Subject-bound event ledger') }}</h3></div><span>{{ $t('{count} events', { count: document.observations.length }) }}</span></div><p class="twin-caption">{{ $t('Recorded times track entry; observed times track measurement. Corrections retain originals. Superseded readings never enter the current model.') }}</p><div class="twin-table-scroll"><table><thead><tr><th>{{ $t('Observed (Baghdad)') }}</th><th>{{ $t('Measurement / anatomy') }}</th><th>{{ $t('Value') }}</th><th>{{ $t('Source / provenance') }}</th><th>{{ $t('Model state') }}</th><th>{{ $t('Action') }}</th></tr></thead><tbody><tr v-for="item in ledger" :key="item.id" :class="{ 'twin-superseded': !activeIds.has(item.id) }"><td>{{ date(item.observed_at) }}<small>{{ $t('Recorded {time}', { time: date(item.recorded_at) }) }}</small></td><td>{{ metricLabel(item.metric) }}<small>{{ regionLabel(item.region) }} · {{ sideLabel(item.side) }} · {{ methodLabel(item.method) }}</small></td><td>{{ number(item.value) }} {{ item.unit }}</td><td>{{ sourceLabel(item.source.label) }}<small>{{ $t(KIND_LABELS[item.source.kind] ?? item.source.kind) }} · <bdi dir="ltr">{{ item.id }}</bdi></small><small v-if="item.supersedes">{{ $t('Corrects') }} <bdi dir="ltr">{{ item.supersedes }}</bdi></small></td><td><span class="twin-status">{{ activeIds.has(item.id) ? $t('Active') : $t('Superseded') }}</span></td><td><button v-if="activeIds.has(item.id)" class="twin-text-button" @click="edit(item)">{{ $t('Correct') }}</button></td></tr><tr v-if="!ledger.length"><td colspan="6">{{ $t('No observation events have been recorded.') }}</td></tr></tbody></table></div></section>
    </template>
  </section>
</template>
