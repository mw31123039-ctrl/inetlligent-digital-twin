<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, onMounted, ref, watch } from 'vue'
import AppIcon from '../components/AppIcon.vue'
import { aiApi } from '../services/aiApi'
import { readResearchImage } from './model'
import type { ResearchImage } from './model'
import { acceptLocalization, emptyLocalizationStatus, localizationInputs, paintLocalization, parseLocalizationStatus } from './localization'
import type { LocalizationModality, LocalizationResult } from './localization'

const props = defineProps<{ userId: number | null; paused?: boolean }>()
const emit = defineEmits<{ signIn: [] }>()
const modality = ref<LocalizationModality>('breast_ultrasound'), registry = ref(emptyLocalizationStatus())
const checking = ref(false), pending = ref(false), preparing = ref(false), error = ref('')
const image = ref<ResearchImage | null>(null), result = ref<LocalizationResult | null>(null)
const consent = ref(false), confirmed = ref(false), acknowledged = ref(false)
const view = ref<'original' | 'outline' | 'mask'>('outline'), opacity = ref(.9), canvas = ref<HTMLCanvasElement | null>(null)
const model = computed(() => registry.value.models.find(item => item.modality === modality.value)!)
const input = computed(() => localizationInputs.find(item => item.id === modality.value)!)
const ready = computed(() => !!props.userId && !!image.value && model.value.configured && consent.value && confirmed.value && acknowledged.value && !props.paused && !pending.value && !preparing.value && !checking.value)
const percent = (value: number) => (value * 100).toFixed(1) + '%'
const headline = computed(() => !result.value ? '' : ({ 'regions-proposed': 'A region is proposed for review', 'no-region': 'No region was proposed', 'input-rejected': 'The image was not accepted', inconclusive: 'The image could not support an outline' })[result.value.outcome])
let revision = 0, request: AbortController | undefined, statusRequest: AbortController | undefined

function invalidate(clear = false) {
  revision++; request?.abort(); request = undefined; result.value = null; pending.value = false; error.value = ''
  if (clear) { image.value = null; preparing.value = false; consent.value = false; confirmed.value = false; acknowledged.value = false }
}
watch(modality, () => invalidate(true))
watch(() => props.userId, () => invalidate(true))
watch([consent, confirmed, acknowledged, () => props.paused], () => { if (pending.value && (!consent.value || !confirmed.value || !acknowledged.value || props.paused)) invalidate() })
async function checkModels() {
  statusRequest?.abort(); statusRequest = new AbortController(); const active = statusRequest
  checking.value = true
  try {
    const status = await aiApi.get<unknown>('/cancer/localization/status', active.signal)
    if (!active.signal.aborted) registry.value = parseLocalizationStatus(status)
  } catch (cause) {
    if (!active.signal.aborted) { registry.value = emptyLocalizationStatus(); error.value = cause instanceof Error ? cause.message : 'The outline service is unavailable.' }
  } finally { if (statusRequest === active) checking.value = false }
}
onMounted(checkModels)
onBeforeUnmount(() => { invalidate(true); statusRequest?.abort() })
async function attach(event: Event) {
  const element = event.target as HTMLInputElement, file = element.files?.[0]
  element.value = ''; if (!file) return
  invalidate(true); preparing.value = true; const active = revision
  try { const prepared = await readResearchImage(file); if (revision === active) image.value = prepared }
  catch (cause) { if (revision === active) error.value = cause instanceof Error ? cause.message : 'The image could not be prepared.' }
  finally { if (revision === active) preparing.value = false }
}
async function analyze() {
  if (!props.userId) { emit('signIn'); return }
  if (!ready.value || !image.value) return
  invalidate(); const active = revision, prepared = image.value, selectedModel = { ...model.value }
  request = new AbortController(); const signal = request.signal; pending.value = true
  try {
    const response = await aiApi.post<unknown>('/cancer/localization/analyze', { modality: modality.value,
      image_data_url: prepared.dataUrl, consent_local: true, modality_confirmed: true, research_only_acknowledged: true }, signal, 50_000)
    if (active === revision) {
      result.value = acceptLocalization(response, prepared, selectedModel); view.value = 'outline'
      await nextTick(); document.getElementById('localization-result-title')?.focus()
    }
  } catch (cause) { if (!signal.aborted && active === revision) error.value = cause instanceof Error ? cause.message : 'No region could be generated.' }
  finally { if (active === revision) pending.value = false }
}
function draw() { if (canvas.value && result.value?.mask) paintLocalization(canvas.value, result.value.mask, opacity.value, view.value === 'outline') }
watch([result, view, opacity], () => nextTick(draw))
function downloadJson() {
  if (!result.value) return
  const url = URL.createObjectURL(new Blob([JSON.stringify(result.value, null, 2)], { type: 'application/json' }))
  const anchor = document.createElement('a'); anchor.href = url; anchor.download = 'research-region-mask.json'; anchor.click()
  window.setTimeout(() => URL.revokeObjectURL(url), 1000)
}
</script>

<template>
  <div class="cl-workspace">
    <header class="cl-intro">
      <div><h3>{{ $t('Locate lesions & cells') }}</h3><p>{{ $t('Review a proposed outline on the original image using a model trained with reference masks. The classifier heatmap remains a separate view of model attention.') }}</p></div>
      <button class="cw-button" type="button" :disabled="checking || pending" @click="checkModels"><AppIcon name="scan" :size="18"/>{{ checking ? $t('Checking…') : $t('Check models') }}</button>
    </header>
    <p class="cw-disclaimer"><AppIcon name="shield" :size="20"/><span>{{ $t('An outline does not confirm cancer. Cells require a matching microscope image and a separately trained cell model. These are experimental image regions for professional review.') }}</span></p>
    <div class="cl-registry" :aria-label="$t('Localization models')">
      <button v-for="item in registry.models" :key="item.modality" type="button" :aria-pressed="modality === item.modality" :class="{ active: modality === item.modality }" @click="modality = item.modality">
        <strong>{{ $t(item.label) }}</strong><span :class="{ 'cl-ready': item.configured }">{{ checking ? $t('Checking') : item.configured ? $t('Research outline model ready') : item.state === 'service-unavailable' ? $t('Service offline') : item.state === 'invalid-artifacts' ? $t('Model needs repair') : $t('Needs annotated training data') }}</span>
      </button>
    </div>
    <div v-if="error" class="cancer-error" role="alert">{{ $t(error) }}</div>
    <div class="cl-layout">
      <section class="cl-controls" :aria-label="$t('Prepare image for localization')">
        <h4>{{ $t(input.label) }}</h4>
        <p v-if="model.input_description">{{ $t(model.input_description) }}</p>
        <p v-else>{{ $t('No supervised outline model is installed for this image type. A matching set of images with reviewed lesion or tumour-nuclei masks is required before it can propose locations.') }}</p>
        <p v-if="modality === 'histology_he'" class="cw-help">{{ $t('Use a cropped H&E microscope field at the model’s training scale. Ordinary photographs and CT scans cannot show individual cells.') }}</p>
        <label class="cl-upload"><AppIcon name="plus" :size="22"/><span>{{ preparing ? $t('Preparing image…') : image ? $t('Replace image') : $t('Choose a JPEG or PNG image') }}</span><input type="file" accept="image/jpeg,image/png" :aria-label="$t('Choose image for localization')" :disabled="pending || preparing" @change="attach"/></label>
        <p class="cw-help"><template v-if="image"><bdi>{{ image.name }}</bdi> · <bdi dir="ltr">{{ image.width }} × {{ image.height }} px</bdi></template><template v-else>{{ $t('Up to 16 MB. One prepared 2D image; no scan volumes or whole-slide files.') }}</template></p>
        <div class="cl-permissions">
          <label class="cw-check"><input v-model="consent" type="checkbox"/>{{ $t('Process this image locally without saving it or using it for training.') }}</label>
          <label class="cw-check"><input v-model="confirmed" type="checkbox"/>{{ $t('This image matches the selected input type and the model’s stated image scale.') }}</label>
          <label class="cw-check"><input v-model="acknowledged" type="checkbox"/>{{ $t('I understand the outline is unconfirmed research output and needs professional review.') }}</label>
        </div>
        <button class="cw-button primary" type="button" :disabled="pending || preparing || checking || !model.configured || (!!userId && !ready) || paused" @click="analyze"><AppIcon name="scan" :size="20"/>{{ pending ? $t('Generating outline…') : !userId ? $t('Sign in to locate regions') : $t('Locate regions') }}</button>
        <button v-if="image" class="cw-link-button" type="button" @click="invalidate(true)">{{ $t('Clear image and result') }}</button>
        <p v-if="!model.configured" class="cw-help">{{ $t('No location will be guessed from the classifier’s heatmap. Uploading an image does not train a model.') }}</p>
        <details v-if="model.evaluation" class="cw-details cl-evidence">
          <summary>{{ $t('Model evidence') }}</summary>
          <p><strong><bdi>{{ model.source_label }}</bdi></strong></p>
          <dl><div><dt>{{ $t('Held-out mask overlap (Dice)') }}</dt><dd>{{ $t('{value} on {count} images', { value: model.evaluation.test_dice.toFixed(3), count: model.evaluation.test_images }) }}</dd></div><div><dt>{{ $t('Intersection over union') }}</dt><dd>{{ model.evaluation.test_iou.toFixed(3) }}</dd></div><div><dt>{{ $t('Patient separation') }}</dt><dd>{{ model.evaluation.patient_disjoint === true ? $t('Separated by supplied patient codes') : $t('Not established') }}</dd></div></dl>
          <p class="cw-help">{{ $t('Overlap measures agreement with reference outlines. It is not cancer diagnostic accuracy. Performance on new patients and devices is unestablished.') }}</p>
          <p class="cw-help" dir="auto">{{ model.evaluation.reference }}</p>
          <a :href="model.source_url" target="_blank" rel="noopener noreferrer">{{ $t('Dataset source') }}</a><span> · <bdi>{{ model.license }}</bdi></span>
        </details>
      </section>
      <section class="cl-viewer" :aria-label="$t('Region localization result')">
        <template v-if="image">
          <div v-if="result?.mask" class="cw-heatmap-toolbar">
            <div class="cw-segmented" role="group" :aria-label="$t('Localization image view')"><button v-for="option in (['original', 'outline', 'mask'] as const)" :key="option" type="button" :aria-pressed="view === option" :class="{ active: view === option }" @click="view = option">{{ option === 'original' ? $t('Original') : option === 'outline' ? $t('Outline') : $t('Filled mask') }}</button></div>
            <label class="cw-opacity">{{ $t('Strength') }}<input v-model.number="opacity" type="range" min="0.2" max="1" step="0.05" :disabled="view === 'original'" :aria-label="$t('Region overlay strength')"/></label>
          </div>
          <figure class="cl-image">
            <div class="cl-image-frame" :style="{ aspectRatio: image.width + '/' + image.height }"><img :src="image.dataUrl" :alt="$t('{input} supplied for region review', { input: $t(input.label) })"/><canvas v-if="result?.mask" v-show="view !== 'original'" ref="canvas" aria-hidden="true"></canvas></div>
            <figcaption>{{ result?.mask ? $t('Green marks the model’s proposed source-label region. Compare it with the original image; it may miss tissue or include the wrong region.') : $t('Original image. No confirmed lesion or cell location is shown.') }}</figcaption>
          </figure>
          <div v-if="result" class="cl-result" role="status">
            <h4 id="localization-result-title" tabindex="-1">{{ $t(headline) }}</h4>
            <p v-if="result.mask">{{ $t('Proposed region covers {percent} of this image. The area is measured in image pixels, not physical tumour size.', { percent: percent(result.area_fraction) }) }}</p>
            <p v-else-if="result.outcome === 'no-region'">{{ $t('This does not mean the image is normal or free of cancer. The model may have missed the target.') }}</p>
            <ul v-if="result.outcome === 'input-rejected' || result.outcome === 'inconclusive'"><li v-for="finding in result.image_checks.findings.filter(item => ['limiting', 'reject'].includes(item.severity))" :key="finding.code">{{ $t(finding.message) }}</li></ul>
            <p>{{ $t('Review this image with the appropriate clinician. A predicted region cannot establish cancer or diagnose an individual cell.') }}</p>
            <button class="cw-button" type="button" @click="downloadJson"><AppIcon name="download" :size="18"/>{{ $t('Export region data (JSON)') }}</button>
          </div>
        </template>
        <div v-else class="cl-empty"><AppIcon name="scan" :size="48"/><h4>{{ $t('Compare the outline with your image') }}</h4><p>{{ $t('Select an image type and attach a matching image. A ready supervised model can propose a region; no overlay appears for an untrained image type.') }}</p></div>
      </section>
    </div>
  </div>
</template>

<style scoped>
.cl-workspace{display:grid;gap:1.25rem}.cl-intro{display:flex;align-items:start;justify-content:space-between;gap:1rem}.cl-intro h3{margin:0 0 .5rem;font-size:1.5rem}.cl-intro p{max-width:58rem;margin:0;color:var(--ht-muted)}.cl-registry{display:grid;grid-template-columns:repeat(4,minmax(0,1fr));gap:.65rem}.cl-registry button{display:grid;gap:.5rem;text-align:left;padding:1rem;border:1px solid var(--ht-line);border-radius:var(--ht-radius);background:var(--ht-surface);color:var(--ht-ink);font-size:1rem;min-width:0}.cl-registry button.active{border-color:var(--ht-accent);box-shadow:inset 0 0 0 1px var(--ht-accent)}.cl-registry span{font-size:.875rem;color:var(--ht-muted)}.cl-registry span.cl-ready{color:var(--ht-accent-text)}.cl-layout{display:grid;grid-template-columns:minmax(260px,.85fr) minmax(0,1.4fr);gap:1.5rem}.cl-controls,.cl-viewer{min-width:0;padding:1.25rem;border:1px solid var(--ht-line);border-radius:var(--ht-radius);background:var(--ht-surface)}.cl-controls h4,.cl-result h4{margin:0 0 .75rem;font-size:1.2rem}.cl-controls>p{line-height:1.6}.cl-upload{position:relative;display:flex;align-items:center;gap:.75rem;min-height:90px;padding:1rem;border:1px dashed var(--ht-accent);border-radius:var(--ht-radius);font-size:1rem;cursor:pointer}.cl-upload input{position:absolute;inset:0;opacity:0;width:100%;cursor:pointer}.cl-upload:focus-within{outline:2px solid var(--ht-accent);outline-offset:3px}.cl-permissions{display:grid;gap:.85rem;margin:1.25rem 0}.cl-controls>.cw-button{width:100%;margin-bottom:.75rem}.cl-evidence{margin-top:1rem}.cl-evidence dl{display:grid;gap:.75rem}.cl-evidence dt{font-size:.875rem;color:var(--ht-muted)}.cl-evidence dd{margin:.2rem 0}.cl-image{margin:1rem 0}.cl-image-frame{position:relative;background:#12191c;overflow:hidden;border-radius:var(--ht-radius);width:100%}.cl-image-frame img,.cl-image-frame canvas{position:absolute;inset:0;width:100%;height:100%;display:block}.cl-image-frame canvas{image-rendering:auto}.cl-image figcaption{font-size:.875rem;color:var(--ht-muted);line-height:1.5;margin-top:.75rem}.cl-result{padding:1rem;border:1px solid var(--ht-line);border-radius:var(--ht-radius)}.cl-result p{line-height:1.6}.cl-empty{min-height:360px;display:flex;flex-direction:column;align-items:center;justify-content:center;text-align:center;gap:.75rem;color:var(--ht-muted)}.cl-empty h4{color:var(--ht-ink);font-size:1.25rem;margin:.5rem 0}.cl-empty p{max-width:32rem;line-height:1.6}@media(max-width:1100px){.cl-registry{grid-template-columns:repeat(2,minmax(0,1fr))}.cl-layout{grid-template-columns:1fr}}@media(max-width:600px){.cl-intro{flex-direction:column}.cl-registry button{padding:.75rem}.cl-controls,.cl-viewer{padding:1rem}.cl-empty{min-height:250px}}
</style>
