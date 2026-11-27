<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, onMounted, ref, watch } from 'vue'
import AppIcon from '../components/AppIcon.vue'
import { t } from '../i18n'
import { aiApi } from '../services/aiApi'
import { ACCEPTED_TYPES, MAX_FILE_BYTES, acceptResult, blankHistory, emptyStatus, makeThumbnail, modalities, parseStatus, pathways, preferredModality, readResearchImage, researchRecord } from './model'
import type { CancerModality, CancerResult, CancerTrack, ResearchImage } from './model'
import CancerBodyMap from './CancerBodyMap.vue'
import CancerKnowledge from './CancerKnowledge.vue'
import CancerCarePlan from './CancerCarePlan.vue'
import CancerResultCard from './CancerResultCard.vue'
import CancerLocalization from './CancerLocalization.vue'
import CancerImageType from './CancerImageType.vue'
import type { ImageTypeResult } from './imageType'
import { acceptLocalization, emptyLocalizationStatus, parseLocalizationStatus } from './localization'
import type { LocalizationModality, LocalizationResult } from './localization'
import { blankConcerns, cancerTopics, hasEmergency, knowledgeVersion, reviewPlan } from './knowledge'
import { clinicalReview, compositeImage, compositeLocalization, printReport, reportHtml } from './report'
import { reportsApi } from './reportsApi'
import './cancer-care.css'

const props = defineProps<{ user: { id: number } | null; twinSubject?: string }>()
const emit = defineEmits<{ signIn: []; openTwin: []; saved: [] }>()
const selected = ref<CancerTrack>('skin'), modality = ref<CancerModality>('dermoscopy')
const subject = ref(props.twinSubject || 'CASE-' + crypto.randomUUID().slice(0, 8).toUpperCase()), history = ref(blankHistory())
const activeTab = ref<'analysis' | 'localization' | 'knowledge' | 'plan'>('analysis'), planTopic = ref('skin'), knowledgeTopic = ref<string | undefined>()
const concerns = ref(blankConcerns()), emergencySeen = ref(false), exampleSource = ref('')
const currentPlan = computed(() => reviewPlan(planTopic.value, concerns.value, emergencySeen.value))
const registry = ref(emptyStatus()), checking = ref(false), preparing = ref(false), pending = ref(false)
const image = ref<ResearchImage | null>(null), result = ref<CancerResult | null>(null)
const localizers = ref(emptyLocalizationStatus()), localization = ref<LocalizationResult | null>(null)
const identifying = ref(false), automaticInputBlocked = ref(false), imageKind = ref<ImageTypeResult | null>(null)
let applyingImageSuggestion = false
const error = ref(''), notice = ref(''), consent = ref(false), confirmed = ref(false), acknowledged = ref(false)
const dragActive = ref(false), elapsed = ref(0), saving = ref(false), savedId = ref(''), exporting = ref(false)
const path = computed(() => pathways.find(item => item.id === selected.value)!)
const selectedModels = computed(() => registry.value.pathways.find(item => item.track === selected.value)!.models)
const model = computed(() => selectedModels.value.find(item => item.modality === modality.value)!)
const installedCount = computed(() => registry.value.pathways.flatMap(item => item.models).filter(item => item.configured).length)
const readyByTrack = computed(() => Object.fromEntries(registry.value.pathways.map(item => [item.track, item.models.some(entry => entry.configured)])) as Record<CancerTrack, boolean>)
const linked = computed(() => !!props.twinSubject && subject.value === props.twinSubject)
const subjectValid = computed(() => /^[A-Za-z0-9][A-Za-z0-9_-]{0,63}$/.test(subject.value))
const permissions = computed(() => consent.value && confirmed.value && acknowledged.value)
const canRun = computed(() => !!props.user && subjectValid.value && !!image.value && registry.value.available && model.value.configured && permissions.value && !emergencySeen.value && !pending.value && !preparing.value && !checking.value && !identifying.value && !automaticInputBlocked.value)
const step = computed(() => result.value ? 3 : image.value ? 2 : 1)
const stageText = computed(() => result.value ? t('Checking the separate lesion outline model…') : elapsed.value < 2 ? t('Checking the image…') : elapsed.value < 5 ? t('Running the {area} model…', { area: t(path.value.label).toLowerCase() }) : t('Building the heatmap and report…'))
const runHint = computed(() => t(emergencySeen.value ? 'Image analysis is paused because an urgent symptom was reported.'
  : identifying.value ? 'The image-type encoder is running.'
  : automaticInputBlocked.value ? 'The image type is uncertain or has no compatible cancer classifier. No cancer assessment was selected automatically.'
  : !model.value.configured ? (checking.value ? 'Checking the local models…' : 'No model is installed for this input type.')
  : !props.user ? 'Sign in to run the model. Your image is only processed after you confirm below.'
  : !image.value ? 'Add an image to continue.'
  : !permissions.value ? 'Tick the three confirmations to continue.' : 'Ready. The image is analysed locally and is not stored.'))
// The attribution stays English in the JSON export; it is translated for display only.
const exampleText = computed(() => {
  const kind = exampleSource.value.match(/source-labelled (w+) lesion/)?.[1]
  return kind ? t('Public oral reference image (source-labelled {kind} lesion): Chandrashekar et al., Mendeley Oral Images Dataset v2, CC BY 4.0.', { kind: t(kind) }) : t(exampleSource.value)
})
let generation = 0, request: AbortController | null = null, statusRequest: AbortController | null = null, timer: ReturnType<typeof setInterval> | undefined

function invalidate() {
  generation++; request?.abort(); request = null; clearInterval(timer)
  result.value = null; localization.value = null; pending.value = false; preparing.value = false; error.value = ''; savedId.value = ''
}
function clearImage() { invalidate(); image.value = null; consent.value = false; confirmed.value = false; acknowledged.value = false; exampleSource.value = ''; imageKind.value = null; automaticInputBlocked.value = false; identifying.value = false }
function clearCase() { clearImage(); history.value = blankHistory(); concerns.value = blankConcerns(); emergencySeen.value = false; notice.value = '' }
watch(selected, () => { if (applyingImageSuggestion) return; clearImage(); modality.value = preferredModality(registry.value, selected.value); planTopic.value = selected.value })
watch(modality, () => { if (!applyingImageSuggestion) clearImage() })
watch(subject, () => { invalidate() })
watch(() => props.twinSubject, (value, previous) => { if (!subject.value || subject.value === previous) subject.value = value || '' })
watch([consent, confirmed, acknowledged], values => { if (pending.value && values.some(value => !value)) invalidate() })
watch(concerns, value => { if (hasEmergency(value)) { emergencySeen.value = true; if (pending.value) invalidate() } }, { deep: true, flush: 'sync' })

function selectTrack(track: CancerTrack) { selected.value = track; planTopic.value = track; activeTab.value = 'analysis' }
function openPlan(topic = selected.value as string) { planTopic.value = topic; activeTab.value = 'plan' }
async function openGuide(topicId: string) { knowledgeTopic.value = undefined; activeTab.value = 'knowledge'; await nextTick(); knowledgeTopic.value = topicId }
async function editCase() { activeTab.value = 'analysis'; await nextTick(); const details = document.getElementById('cw-case-details') as HTMLDetailsElement | null; if (details) { details.open = true; details.scrollIntoView({ behavior: 'smooth', block: 'center' }) } }
async function moveSection(direction: number) {
  const tabs = ['analysis', 'localization', 'knowledge', 'plan'] as const
  activeTab.value = tabs[(tabs.indexOf(activeTab.value) + direction + tabs.length) % tabs.length]!
  await nextTick(); document.getElementById('care-' + activeTab.value + '-tab')?.focus()
}
function chooseFile() { document.getElementById('cw-file-input')?.click() }

async function applyImageType(suggestion: ImageTypeResult) {
  if (!image.value || suggestion.input_sha256 !== image.value.sha256) return
  invalidate(); imageKind.value = suggestion; confirmed.value = false
  if (suggestion.outcome !== 'suggestion' || !suggestion.suggested_modality) { automaticInputBlocked.value = true; return }
  await chooseImageType(suggestion.suggested_modality, false)
}
async function confirmImageTypeChoice(suggested: LocalizationModality) {
  if (!image.value || imageKind.value?.input_sha256 !== image.value.sha256 || imageKind.value.outcome !== 'uncertain'
    || !imageKind.value.candidates.some(item => item.modality === suggested)) return
  await chooseImageType(suggested, true)
}
async function chooseImageType(suggested: LocalizationModality, userConfirmed: boolean) {
  const nextPath = pathways.find(item => item.modalities.some(id => id === suggested))
  if (!nextPath) { automaticInputBlocked.value = true; notice.value = 'The image resembles tissue microscopy, but no matching cancer-cell classifier is installed. Cancer type, location, stage and grade remain undetermined.'; return }
  applyingImageSuggestion = true
  try {
    selected.value = nextPath.id; modality.value = suggested as CancerModality; planTopic.value = nextPath.id
    automaticInputBlocked.value = false
    confirmed.value = userConfirmed
    await nextTick()
  } finally { applyingImageSuggestion = false }
}

async function loadExample(kind: 'benign' | 'malignant') {
  selected.value = 'oral'; activeTab.value = 'analysis'; await nextTick()
  const revision = generation
  try {
    const response = await fetch('/cancer-examples/oral-' + kind + '-reference.png', { cache: 'no-store' })
    if (!response.ok) throw new Error('The public example image could not be loaded.')
    const blob = await response.blob()
    if (revision !== generation) return
    await prepareFile(new File([blob], 'public-oral-' + kind + '.png', { type: 'image/png' }))
    if (image.value && selected.value === 'oral') exampleSource.value = 'Public oral reference image (source-labelled ' + kind + ' lesion): Chandrashekar et al., Mendeley Oral Images Dataset v2, CC BY 4.0.'
  } catch (cause) { if (revision === generation) error.value = cause instanceof Error ? cause.message : 'The example image could not be loaded.' }
}

async function checkModels() {
  statusRequest?.abort(); statusRequest = new AbortController()
  const active = statusRequest
  checking.value = true
  try {
    const [classificationStatus, localizationStatus] = await Promise.allSettled([
      aiApi.get<unknown>('/cancer/status', active.signal), aiApi.get<unknown>('/cancer/localization/status', active.signal),
    ])
    if (!active.signal.aborted) {
      if (classificationStatus.status === 'rejected') throw classificationStatus.reason
      registry.value = parseStatus(classificationStatus.value)
      try { localizers.value = localizationStatus.status === 'fulfilled' ? parseLocalizationStatus(localizationStatus.value) : emptyLocalizationStatus() }
      catch { localizers.value = emptyLocalizationStatus() }
      if (!image.value) modality.value = preferredModality(registry.value, selected.value, modality.value)
    }
  } catch {
    if (!active.signal.aborted) { registry.value = emptyStatus(); notice.value = 'The local model service could not be reached. Start the AI service, then use “Check again”.' }
  } finally { if (statusRequest === active) checking.value = false }
}
onMounted(checkModels)
onBeforeUnmount(() => { invalidate(); statusRequest?.abort() })

async function prepareFile(file: File) {
  clearImage(); preparing.value = true; dragActive.value = false
  const revision = generation
  try { const prepared = await readResearchImage(file); if (revision === generation) image.value = prepared }
  catch (cause) { if (revision === generation) error.value = cause instanceof Error ? cause.message : 'The image could not be prepared.' }
  finally { if (revision === generation) preparing.value = false }
}
function attach(event: Event) {
  const input = event.target as HTMLInputElement, file = input.files?.[0]
  input.value = ''; if (file) void prepareFile(file)
}
function dropFile(event: DragEvent) { dragActive.value = false; const file = event.dataTransfer?.files[0]; if (file && !preparing.value) void prepareFile(file) }
function pasteFile(event: ClipboardEvent) { const file = event.clipboardData?.files[0]; if (file) { event.preventDefault(); void prepareFile(file) } }

async function analyze() {
  if (!props.user) { emit('signIn'); return }
  if (!canRun.value || !image.value) return
  invalidate(); pending.value = true; request = new AbortController(); elapsed.value = 0
  timer = setInterval(() => { elapsed.value++ }, 1000)
  const active = request, revision = generation, currentImage = image.value
  const track = selected.value, inputModality = modality.value, expectedModel = { ...model.value }
  const expectedLocalizer = localizers.value.models.find(item => item.modality === inputModality)
  try {
    const value = await aiApi.post<unknown>('/cancer/analyze', {
      track, modality: inputModality, image_data_url: currentImage.dataUrl,
      consent_local: true, modality_confirmed: true, research_only_acknowledged: true, explain: true,
    }, active.signal, 120_000)
    if (revision === generation && !active.signal.aborted) {
      result.value = acceptResult(value, track, inputModality, currentImage.sha256, expectedModel)
      if (expectedLocalizer?.configured && result.value.outcome !== 'input-rejected') {
        try {
          const outline = await aiApi.post<unknown>('/cancer/localization/analyze', { modality: inputModality, image_data_url: currentImage.dataUrl,
            consent_local: true, modality_confirmed: true, research_only_acknowledged: true }, active.signal, 50_000)
          if (revision === generation && !active.signal.aborted) localization.value = acceptLocalization(outline, currentImage, expectedLocalizer)
        } catch { if (revision === generation && !active.signal.aborted) notice.value = 'The image-model report is available, but no lesion outline could be accepted. Its classifier heatmap does not locate cancer.' }
      }
      if (revision !== generation || active.signal.aborted) return
      await nextTick(); document.getElementById('cw-step-result')?.scrollIntoView({ behavior: 'smooth', block: 'start' })
      document.getElementById('cw-result-title')?.focus({ preventScroll: true })
    }
  } catch (cause) {
    if (revision === generation && !active.signal.aborted) error.value = cause instanceof Error ? cause.message : 'No result was generated. Please try again.'
  } finally { if (revision === generation) { pending.value = false; request = null; clearInterval(timer) } }
}
function cancelAnalysis() { invalidate(); notice.value = 'Analysis cancelled. Nothing was saved.' }

async function saveReport(note: string) {
  if (!result.value || !image.value || saving.value) return
  saving.value = true; error.value = ''
  try {
    const saved = await reportsApi.save(result.value.input_sha256, await makeThumbnail(image.value), note)
    savedId.value = saved.id; emit('saved')
  } catch (cause) { error.value = cause instanceof Error ? cause.message : 'The report could not be saved.' }
  finally { saving.value = false }
}
async function exportPdf() {
  if (!result.value || !image.value || exporting.value) return
  exporting.value = true
  const reportResult = result.value, reportImage = image.value, reportLocalization = localization.value
  try {
    const [plain, overlay, region] = await Promise.all([compositeImage(reportImage.dataUrl, null), reportResult.heatmap ? compositeImage(reportImage.dataUrl, reportResult.heatmap) : Promise.resolve(null), reportLocalization ? compositeLocalization(reportImage.dataUrl, reportLocalization) : Promise.resolve(null)])
    printReport(reportHtml({ result: reportResult, imageDataUrl: plain, heatmapDataUrl: overlay, localization: reportLocalization, localizationImageDataUrl: region, createdAt: new Date().toISOString() }))
  } catch { error.value = 'The PDF report could not be prepared in this browser.' }
  finally { exporting.value = false }
}
function downloadJson() {
  try {
    const record = { ...researchRecord(subject.value, props.twinSubject, selected.value, modality.value, history.value, image.value, result.value),
      knowledge_version: knowledgeVersion, review_guide: currentPlan.value,
      reported_concerns: { ...concerns.value, absence_not_established_for_unchecked_items: true, emergency_report_retained: emergencySeen.value },
      public_example_attribution: exampleSource.value || null }
    Object.assign(record, { image_type_suggestion: imageKind.value, localization: localization.value,
      clinical_review: result.value ? clinicalReview(result.value, localization.value) : null })
    const url = URL.createObjectURL(new Blob([JSON.stringify(record, null, 2)], { type: 'application/json' }))
    const link = document.createElement('a'); link.href = url; link.download = 'humantwin-cancer-' + selected.value + '-' + subject.value + '.json'; link.click()
    setTimeout(() => URL.revokeObjectURL(url), 1000)
    notice.value = 'Research data downloaded (notes, fingerprints and model output; no image pixels).'
  } catch (cause) { error.value = cause instanceof Error ? cause.message : 'The record could not be exported.' }
}
function statusLabel(track: CancerTrack) { return t(checking.value ? 'Checking…' : readyByTrack.value[track] ? 'Model ready' : registry.value.available ? 'No model installed' : 'Service offline') }
function acceptedFor(track: CancerTrack) {
  const models = registry.value.pathways.find(item => item.track === track)?.models ?? []
  const ready = models.find(item => item.configured)
  return t(modalities[ready?.modality ?? pathways.find(item => item.id === track)!.modalities[0]!].accepts)
}
</script>

<template>
  <section class="cancer-workspace" :aria-label="$t('Cancer research workspace')">
    <div class="cw-intro">
      <p class="cw-lead">{{ $t('A clearer picture,') }} <em>{{ $t('a better next step.') }}</em></p>
      <ul class="cw-facts" :aria-label="$t('About this workspace')">
        <li><AppIcon name="scan" :size="16"/>{{ $t('{count} local image models', { count: installedCount }) }}</li>
        <li><AppIcon name="book" :size="16"/>{{ $t('{count} cancer guides', { count: cancerTopics.length }) }}</li>
        <li><AppIcon name="shield" :size="16"/>{{ $t('Permission before processing') }}</li>
      </ul>
    </div>

    <div class="care-section-nav" role="tablist" :aria-label="$t('Cancer workspace sections')" @keydown.right.prevent="moveSection($locale.value === 'en' ? 1 : -1)" @keydown.left.prevent="moveSection($locale.value === 'en' ? -1 : 1)">
      <button id="care-analysis-tab" role="tab" :aria-selected="activeTab === 'analysis'" :tabindex="activeTab === 'analysis' ? 0 : -1" aria-controls="care-analysis" :class="{ active: activeTab === 'analysis' }" @click="activeTab = 'analysis'"><AppIcon name="scan" :size="20"/>{{ $t('Analyze an image') }}</button>
      <button id="care-localization-tab" role="tab" :aria-selected="activeTab === 'localization'" :tabindex="activeTab === 'localization' ? 0 : -1" aria-controls="care-localization" :class="{ active: activeTab === 'localization' }" @click="activeTab = 'localization'"><AppIcon name="scan" :size="20"/>{{ $t('Locate lesions & cells') }}</button>
      <button id="care-knowledge-tab" role="tab" :aria-selected="activeTab === 'knowledge'" :tabindex="activeTab === 'knowledge' ? 0 : -1" aria-controls="care-knowledge" :class="{ active: activeTab === 'knowledge' }" @click="activeTab = 'knowledge'"><AppIcon name="book" :size="20"/>{{ $t('Cancer knowledge') }}</button>
      <button id="care-plan-tab" role="tab" :aria-selected="activeTab === 'plan'" :tabindex="activeTab === 'plan' ? 0 : -1" aria-controls="care-plan" :class="{ active: activeTab === 'plan' }" @click="openPlan()"><AppIcon name="clipboard" :size="20"/>{{ $t('Care & next steps') }}</button>
    </div>

    <div v-if="emergencySeen" class="care-emergency" role="alert"><AppIcon name="error" :size="24"/><div><h3>{{ $t('Seek emergency care now') }}</h3><p>{{ $t('You reported an urgent warning sign. Do not wait for an image result. Contact your local emergency service or go to the nearest emergency department.') }}</p><small>{{ $t('This guidance stays visible until you clear this case.') }}</small><button class="cw-link-button" @click="openPlan()">{{ $t('View the review guidance') }}<AppIcon name="arrowRight" :size="16"/></button></div></div>
    <div v-if="error" class="cancer-error" role="alert"><AppIcon name="error" :size="20"/><span>{{ $t(error) }}</span><button class="cw-link-button" @click="error = ''">{{ $t('Dismiss') }}</button></div>
    <p v-if="notice" class="cancer-notice" role="status"><span>{{ $t(notice) }}</span><button v-if="!registry.available" class="cw-link-button" :disabled="checking" @click="notice = ''; checkModels()">{{ $t('Check again') }}</button></p>

    <section id="care-analysis" v-show="activeTab === 'analysis'" role="tabpanel" aria-labelledby="care-analysis-tab">
      <ol class="cw-stepper" :aria-label="$t('Progress')">
        <li :class="{ current: step === 1, done: step > 1 }" :aria-current="step === 1 ? 'step' : undefined"><span>1</span>{{ $t('Choose area') }}</li>
        <li :class="{ current: step === 2, done: step > 2 }" :aria-current="step === 2 ? 'step' : undefined"><span>2</span>{{ $t('Upload image') }}</li>
        <li :class="{ current: step === 3 }" :aria-current="step === 3 ? 'step' : undefined"><span>3</span>{{ $t('Review result') }}</li>
      </ol>

      <div class="cw-flow">
        <section class="cw-card cw-step-area" aria-labelledby="cw-area-title">
          <header class="cw-card-head"><span class="cw-step-number" aria-hidden="true">1</span><h2 id="cw-area-title">{{ $t('Choose the body area') }}</h2></header>
          <div class="cw-area-layout">
            <CancerBodyMap :selected="selected" :ready="readyByTrack" @select="selectTrack"/>
            <div class="cw-area-cards" role="radiogroup" aria-labelledby="cw-area-title">
              <button v-for="item in pathways" :key="item.id" type="button" role="radio" :aria-checked="selected === item.id" :tabindex="selected === item.id ? 0 : -1" class="cancer-pathway cw-area-card" :class="{ selected: selected === item.id }" @click="selectTrack(item.id)"
                      @keydown.down.prevent="selectTrack(pathways[(pathways.indexOf(item) + 1) % 4]!.id)" @keydown.up.prevent="selectTrack(pathways[(pathways.indexOf(item) + 3) % 4]!.id)">
                <span class="cw-area-icon" aria-hidden="true"><AppIcon :name="item.icon" :size="22"/></span>
                <span class="cw-area-text"><span class="cw-area-title"><strong>{{ $t(item.label) }}</strong><span class="cw-status" :class="{ ready: readyByTrack[item.id] }"><i aria-hidden="true"></i>{{ statusLabel(item.id) }}</span></span><span>{{ acceptedFor(item.id) }}</span><small><bdi>{{ $t(item.modelName) }}</bdi></small></span>
              </button>
            </div>
          </div>
        </section>

        <section class="cw-card cw-step-upload" aria-labelledby="cw-upload-title" @paste="pasteFile">
          <header class="cw-card-head"><span class="cw-step-number" aria-hidden="true">2</span><h2 id="cw-upload-title">{{ $t(path.id === 'oral' ? 'Upload an {area} image' : 'Upload a {area} image', { area: $t(path.label).toLowerCase() }) }}</h2></header>
          <label v-if="selectedModels.filter(item => item.configured).length > 1" class="cw-field">{{ $t('Image type') }}
            <select v-model="modality"><option v-for="id in path.modalities" :key="id" :value="id" :disabled="!selectedModels.find(m => m.modality === id)?.configured">{{ $t(modalities[id].label) }}{{ selectedModels.find(m => m.modality === id)?.configured ? '' : ' ' + $t('(no model installed)') }}</option></select>
          </label>
          <div v-if="!image" class="cw-dropzone" :class="{ dragging: dragActive, busy: preparing }" @dragover.prevent="dragActive = true" @dragleave.prevent="dragActive = false" @drop.prevent="dropFile">
            <span class="cw-drop-icon" aria-hidden="true"><AppIcon name="arrowDown" :size="28"/></span>
            <p class="cw-drop-title">{{ preparing ? $t('Preparing your image…') : $t('Drag and drop an image here') }}</p>
            <p class="cw-drop-accepts">{{ $t('Accepted:') }} <strong>{{ $t(modalities[modality].accepts) }}</strong></p>
            <button type="button" class="cw-button primary" :disabled="preparing" @click="chooseFile"><AppIcon name="plus" :size="18"/>{{ $t('Choose a file') }}</button>
            <input id="cw-file-input" class="sr-only" type="file" :accept="ACCEPTED_TYPES.join(',')" :aria-label="$t('Choose an image file')" tabindex="-1" @change="attach"/>
            <p class="cw-help">{{ $t('JPEG or PNG, up to {size} MB. You can also paste an image. Remove names and other identifying details first.', { size: MAX_FILE_BYTES / 1024 / 1024 }) }}</p>
          </div>
          <div v-else class="cw-preview">
            <img :src="image.dataUrl" :alt="$t('Preview of the image to analyse for the {area} model', { area: $t(path.label).toLowerCase() })"/>
            <div class="cw-preview-info">
              <strong><bdi>{{ image.name || $t('Prepared image') }}</bdi></strong>
              <span dir="ltr">{{ image.width }} × {{ image.height }} px<template v-if="image.resized"> <bdi :dir="$locale.value === 'en' ? 'ltr' : 'rtl'">{{ $t('(resized from {width} × {height})', { width: image.originalWidth ?? '', height: image.originalHeight ?? '' }) }}</bdi></template></span>
              <div class="cw-preview-actions"><button type="button" class="cw-link-button" :disabled="pending" @click="chooseFile">{{ $t('Replace') }}</button><button type="button" class="cw-link-button" :disabled="pending" @click="clearImage">{{ $t('Remove') }}</button></div>
              <input id="cw-file-input" class="sr-only" type="file" :accept="ACCEPTED_TYPES.join(',')" :aria-label="$t('Choose an image file')" tabindex="-1" @change="attach"/>
            </div>
          </div>
          <p v-if="exampleSource" class="cw-attribution">{{ exampleText }} <a href="https://data.mendeley.com/datasets/mhjyrn35p4/2" target="_blank" rel="noopener noreferrer">{{ $t('Source') }}<span class="sr-only"> {{ $t('(opens in a new tab)') }}</span></a></p>

          <fieldset class="cw-confirm" :disabled="pending">
            <legend>{{ $t('Before analysing') }}</legend>
            <label class="cw-check"><input v-model="confirmed" type="checkbox"/>{{ $t('This is a {input}, the type this model expects.', { input: $t(modalities[modality].label).toLowerCase() }) }}</label>
            <label class="cw-check"><input v-model="acknowledged" type="checkbox"/>{{ $t('I understand this is a research tool and cannot diagnose cancer.') }}</label>
            <label class="cw-check"><input v-model="consent" type="checkbox"/>{{ $t('I allow the local research models to process this image for image-type recognition, classification and an available lesion outline (it is not stored).') }}</label>
          </fieldset>
          <CancerImageType v-if="image" :image="image" :user-id="props.user?.id ?? null" :consent="consent" :acknowledged="acknowledged" :disabled="pending || preparing || checking || emergencySeen" @suggestion="applyImageType" @choose="confirmImageTypeChoice" @busy="identifying = $event" @sign-in="emit('signIn')"/>
          <button v-if="automaticInputBlocked && imageKind?.outcome === 'uncertain'" class="cw-link-button" type="button" @click="automaticInputBlocked = false; confirmed = false">{{ $t('Use my manually selected input type instead') }}</button>

          <div v-if="pending" class="cw-progress" role="status" aria-live="polite">
            <div class="cw-progress-bar" aria-hidden="true"><i></i></div>
            <p><strong>{{ stageText }}</strong> {{ $t('{seconds} s', { seconds: elapsed }) }}</p>
            <button type="button" class="cw-link-button" @click="cancelAnalysis">{{ $t('Cancel') }}</button>
          </div>
          <div v-else class="cw-run">
            <button type="button" class="cw-button primary large" :disabled="identifying || (!!props.user && !canRun)" @click="analyze"><AppIcon name="scan" :size="20"/>{{ !props.user ? $t('Sign in to analyse') : result ? $t('Analyse again') : $t('Analyse image') }}</button>
            <p class="cw-help" aria-live="polite">{{ runHint }}</p>
          </div>
          <p class="cw-example">{{ $t('No image at hand?') }} <button type="button" class="cw-link-button" :disabled="preparing || pending" @click="loadExample('benign')">{{ $t('Try a public oral example') }}</button> {{ $t('or') }} <button type="button" class="cw-link-button" :disabled="preparing || pending" @click="loadExample('malignant')">{{ $t('a second one') }}</button>.</p>
        </section>
      </div>

      <section id="cw-step-result" class="cw-step-result" aria-labelledby="cw-step-result-title" aria-live="polite">
        <header class="cw-card-head"><span class="cw-step-number" aria-hidden="true">3</span><h2 id="cw-step-result-title">{{ $t('Review the result') }}</h2></header>
        <p class="cw-help">{{ $t('The classifier heatmap does not locate cancer.') }} <button type="button" class="cw-link-button" @click="activeTab = 'localization'">{{ $t('Open trained region localization') }}</button> {{ $t('to check whether an outline model is available for your image type.') }}</p>
        <CancerResultCard v-if="result && image" :result="result" :localization="localization" :image-src="image.dataUrl" mode="live" :signed-in="!!props.user" :saving="saving" :saved="!!savedId" :exporting="exporting"
                          @guide="openGuide" @save="saveReport" @pdf="exportPdf" @json="downloadJson"/>
        <div v-else class="cw-empty">
          <span class="cw-empty-icon" aria-hidden="true"><AppIcon :name="pending ? 'activity' : 'clipboard'" :size="28"/></span>
          <div><p><strong>{{ pending ? $t('Your result is being prepared.') : $t('Your report will appear here.') }}</strong></p>
          <p class="cw-help">{{ $t('You will see the finding, the model’s confidence, a heatmap, what it means in plain language and a suggested next step. A model result alone cannot diagnose or rule out cancer.') }}</p></div>
        </div>
      </section>

      <details id="cw-case-details" class="cw-card cw-case">
        <summary><span><strong>{{ $t('Research case details (optional)') }}</strong><small>{{ $t('Case code, symptoms for a reviewer and urgent warning signs') }}</small></span><AppIcon name="chevronDown" :size="20"/></summary>
        <div class="cw-case-grid">
          <label class="cw-field">{{ $t('Coded study subject ID') }}<input v-model="subject" maxlength="64" autocomplete="off" spellcheck="false" dir="ltr"/><small>{{ $t('A generated case code; no name is needed.') }}</small></label>
          <div class="cancer-twin-link"><span><AppIcon name="activity" :size="18"/>{{ linked ? $t('Linked by code to the open twin: {subject}', { subject: props.twinSubject ?? '' }) : props.twinSubject ? $t('Open twin: {subject}. Use the same code to link this case.', { subject: props.twinSubject }) : $t('You can link this case to a patient twin with the same code.') }}</span><button type="button" class="cw-link-button" @click="emit('openTwin')">{{ $t('Patient twin') }}<AppIcon name="arrowRight" :size="16"/></button></div>
          <label class="cw-field">{{ $t('Symptoms or changes') }}<textarea v-model="history.symptoms" rows="3" maxlength="2000" :placeholder="$t('What changed, and where? Leave out names and contact details.')"></textarea></label>
          <label class="cw-field">{{ $t('When first noticed') }}<input v-model="history.duration" maxlength="120" :placeholder="$t('For example: three weeks ago')"/></label>
          <label class="cw-field">{{ $t('Family history of cancer') }}<select v-model="history.family_history"><option value="unknown">{{ $t('Not recorded') }}</option><option value="yes">{{ $t('Yes, reported') }}</option><option value="no">{{ $t('No, reported') }}</option></select></label>
          <label class="cw-field">{{ $t('Tobacco use') }}<select v-model="history.tobacco_exposure"><option value="unknown">{{ $t('Not recorded') }}</option><option value="yes">{{ $t('Yes, reported') }}</option><option value="no">{{ $t('No, reported') }}</option></select></label>
        </div>
        <fieldset class="cw-urgent">
          <legend>{{ $t('Any urgent symptoms right now?') }}</legend>
          <label class="cw-check"><input v-model="concerns.severe_breathing" type="checkbox"/>{{ $t('Severe difficulty breathing') }}</label>
          <label class="cw-check"><input v-model="concerns.uncontrolled_bleeding" type="checkbox"/>{{ $t('Heavy bleeding that is not stopping') }}</label>
          <label class="cw-check"><input v-model="concerns.persistent_change" type="checkbox"/>{{ $t('A new, persistent or unexplained change') }}</label>
          <label class="cw-field">{{ $t('Coughing up blood') }}<select v-model="concerns.coughing_blood"><option value="not-recorded">{{ $t('Not recorded') }}</option><option value="small-amount">{{ $t('A few spots or streaks') }}</option><option value="more-than-streaks">{{ $t('More than a few spots or streaks') }}</option></select></label>
          <p class="cw-help">{{ $t('The image model does not read these notes. If someone seems seriously ill, get medical help instead of waiting for AI.') }}</p>
        </fieldset>
        <div class="cw-case-actions"><button type="button" class="cw-button ghost" :disabled="!subjectValid" @click="downloadJson"><AppIcon name="download" :size="18"/>{{ $t('Download research data (JSON)') }}</button><button type="button" class="cw-link-button" @click="clearCase"><AppIcon name="reset" :size="16"/>{{ $t('Clear case') }}</button></div>
      </details>
    </section>

    <section id="care-localization" v-if="activeTab === 'localization'" role="tabpanel" aria-labelledby="care-localization-tab"><CancerLocalization :user-id="props.user?.id ?? null" :paused="emergencySeen" @sign-in="emit('signIn')"/></section>
    <section id="care-knowledge" v-if="activeTab === 'knowledge'" role="tabpanel" aria-labelledby="care-knowledge-tab"><CancerKnowledge :signed-in="!!props.user" :topic="knowledgeTopic" @analyze="selectTrack" @plan="openPlan" @sign-in="emit('signIn')"/></section>
    <section id="care-plan" v-if="activeTab === 'plan'" role="tabpanel" aria-labelledby="care-plan-tab"><CancerCarePlan :topic-id="planTopic" :concerns="concerns" :prior-emergency="emergencySeen" :history="history" :result="result" :subject="subject" @edit="editCase"/></section>

    <p class="care-footnote"><AppIcon name="info" :size="18"/><span>{{ $t('HumanTwin combines experimental image models with a curated reference library. It does not replace an examination, pathology, a confirmed diagnosis or a treatment decision.') }} <a href="https://www.cancer.gov/about-cancer/diagnosis-staging/diagnosis" target="_blank" rel="noopener noreferrer">{{ $t('How cancer is diagnosed (NCI)') }}<span class="sr-only"> {{ $t('(opens in a new tab)') }}</span></a></span></p>
  </section>
</template>
