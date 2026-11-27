<script setup lang="ts">
import { computed, ref } from 'vue'
import AppIcon from '../components/AppIcon.vue'
import { locale } from '../i18n'
import HeatmapImage from './HeatmapImage.vue'
import RegionImage from './RegionImage.vue'
import { classMeaning, clinicalReview, confidenceText, guideFor, reasonText, specialists, summarize } from './report'
import { modalities, pathways } from './model'
import type { CancerResult } from './model'
import type { LocalizationResult } from './localization'

const props = defineProps<{
  result: CancerResult
  imageSrc: string
  createdAt?: string
  mode: 'live' | 'saved'
  signedIn?: boolean
  saving?: boolean
  saved?: boolean
  exporting?: boolean
  uid?: string
  localization?: LocalizationResult | null
}>()
const emit = defineEmits<{ guide: [topicId: string]; save: [note: string]; pdf: []; json: []; remove: [] }>()
const storageConsent = ref(false), note = ref('')
const summary = computed(() => summarize(props.result))
const review = computed(() => clinicalReview(props.result, props.localization))
const area = computed(() => pathways.find(item => item.id === props.result.track)!)
const guide = computed(() => guideFor(props.result.track))
const ranked = computed(() => [...props.result.scores].sort((a, b) => b.value - a.value))
const confidence = computed(() => props.result.confidence)
const visibleChecks = computed(() => props.result.image_checks.findings.filter(item => item.severity !== 'info'))
const date = computed(() => props.createdAt ? new Intl.DateTimeFormat(locale.value === 'ar' ? 'ar-u-nu-latn' : locale.value === 'ckb' ? 'en-GB' : 'en', { dateStyle: locale.value === 'ckb' ? 'short' : 'medium', timeStyle: 'short' }).format(new Date(props.createdAt)) : '')
const percent = (value: number) => Math.round(value * 100) + '%'
const severityLabel: Record<string, string> = { reject: 'Not accepted', limiting: 'Limits the result', warning: 'Check', info: 'Note' }
</script>

<template>
  <article class="cw-result" :class="'tone-' + summary.tone" :aria-labelledby="(uid ?? 'cw') + '-result-title'">
    <p class="cw-disclaimer" role="note"><AppIcon name="shield" :size="18"/><span><strong>{{ $t('Not a medical diagnosis.') }}</strong> {{ $t('An experimental research model looked at one image. It cannot confirm or rule out cancer.') }}</span></p>
    <header class="cw-result-head">
      <div>
        <span class="cw-badge" :class="'tone-' + summary.tone">{{ summary.badge }}</span>
        <h3 :id="(uid ?? 'cw') + '-result-title'" tabindex="-1">{{ summary.headline }}</h3>
        <p class="cw-meta">{{ $t(area.label) }} · {{ $t(modalities[result.modality].label) }}<template v-if="date"> · {{ date }}</template></p>
      </div>
    </header>

    <div class="cw-result-grid">
      <RegionImage v-if="localization?.mask && review.location.status === 'proposed-lesion-region'" :src="imageSrc" :localization="localization"/>
      <HeatmapImage v-else :src="imageSrc" :heatmap="result.heatmap" :track="result.track" :alt="$t('Image analysed by the {area} model', { area: $t(area.label).toLowerCase() })"/>
      <div class="cw-result-body">
        <section v-if="confidence" class="cw-result-section" :aria-labelledby="(uid ?? 'cw') + '-confidence-title'">
          <h4 :id="(uid ?? 'cw') + '-confidence-title'">{{ $t('Model confidence') }}</h4>
          <div class="cw-meter" role="meter" :aria-valuenow="Math.round(confidence.probability * 100)" aria-valuemin="0" aria-valuemax="100" :aria-valuetext="confidenceText(result)" :aria-labelledby="(uid ?? 'cw') + '-confidence-title'">
            <i :style="{ width: confidence.probability * 100 + '%' }" :class="'level-' + confidence.level"></i>
            <b :style="{ insetInlineStart: confidence.decision_threshold * 100 + '%' }" :title="$t('Minimum for a finding: {percent}', { percent: percent(confidence.decision_threshold) })"></b>
          </div>
          <p class="cw-meter-label"><strong>{{ percent(confidence.probability) }}</strong> {{ confidenceText(result).replace(/ ?\(\d+%\)/, '') }}</p>
          <p class="cw-help">{{ $t('The marker shows the minimum ({percent}) needed for a finding. Confidence describes the model, not your personal chance of having cancer.', { percent: percent(confidence.decision_threshold) }) }}</p>
        </section>
        <section class="cw-result-section">
          <h4>{{ $t('What this means') }}</h4>
          <p>{{ summary.meaning }}</p>
          <ul v-if="result.outcome === 'inconclusive'" class="cw-reasons"><li v-for="reason in result.outcome_reasons" :key="reason">{{ $t(reasonText[reason]) }}</li></ul>
        </section>
        <section class="cw-result-section cw-next">
          <h4>{{ $t('Suggested next step') }}</h4>
          <p>{{ summary.nextStep }}</p>
          <div class="cw-next-actions">
            <span v-if="result.outcome !== 'input-rejected'" class="cw-chip"><AppIcon name="user" :size="16"/>{{ $t(specialists[result.track].short) }}</span>
            <button type="button" class="cw-link-button" @click="emit('guide', guide.id)">{{ $t('Read the {guide} guide', { guide: $t(guide.name) }) }}<AppIcon name="arrowRight" :size="16"/></button>
          </div>
        </section>
      </div>
    </div>

    <section class="cw-clinical-review" :aria-label="$t('Cancer type location stage and grade')">
      <div><h4>{{ $t('Cancer type') }}</h4><p>{{ $t(review.cancer_type.description) }}</p></div>
      <div><h4>{{ $t('Where is it?') }}</h4><p>{{ $t(review.location.description) }}</p></div>
      <div><h4>{{ $t('Cancer stage: not determined') }}</h4><p>{{ $t(review.stage.description) }} <a :href="review.stage.source" target="_blank" rel="noopener noreferrer">{{ $t('How staging works (NCI)') }}</a></p></div>
      <div><h4>{{ $t('Tumour grade: not determined') }}</h4><p>{{ $t(review.grade.description) }} <a :href="review.grade.source" target="_blank" rel="noopener noreferrer">{{ $t('How grading works (NCI)') }}</a></p></div>
      <p class="cw-help">{{ $t('Model confidence and the size of a coloured region are not a cancer stage or grade.') }}</p>
    </section>
    <details v-if="localization?.mask && result.heatmap" class="cw-details"><summary>{{ $t('Classifier attention (separate from the lesion outline)') }}</summary><HeatmapImage :src="imageSrc" :heatmap="result.heatmap" :track="result.track" :alt="$t('Classifier attention overlay, not a cancer location')"/></details>
    <details v-if="ranked.length" class="cw-details">
      <summary>{{ $t('All categories the model considered') }}<AppIcon name="chevronDown" :size="18"/></summary>
      <ul class="cw-scores">
        <li v-for="score in ranked" :key="score.label"><span>{{ $t(classMeaning(score.label, result.track).name) }}</span><span class="cw-score-track" aria-hidden="true"><i :style="{ width: score.value * 100 + '%' }"></i></span><strong>{{ (score.value * 100).toFixed(1) }}%</strong></li>
      </ul>
    </details>
    <details class="cw-details" :open="result.outcome !== 'finding' && visibleChecks.length > 0">
      <summary>{{ $t('Image checks and technical details') }}<AppIcon name="chevronDown" :size="18"/></summary>
      <ul v-if="visibleChecks.length" class="cw-checks"><li v-for="item in visibleChecks" :key="item.code" :class="'sev-' + item.severity"><strong>{{ $t(severityLabel[item.severity] ?? item.severity) }}</strong>{{ $t(item.message) }}</li></ul>
      <p v-else class="cw-help">{{ $t('The image passed the automatic checks. Anatomy and image quality are not verified clinically.') }}</p>
      <dl class="cw-tech">
        <div><dt>{{ $t('Model') }}</dt><dd><bdi dir="ltr">{{ result.model_version }}</bdi></dd></div>
        <div v-if="confidence"><dt>{{ $t('Calibration') }}</dt><dd>{{ confidence.calibration === 'temperature-scaled' ? $t('Temperature {value}, fitted on held-out images', { value: confidence.temperature?.toFixed(2) ?? '' }) : $t('Not calibrated') }}</dd></div>
        <div v-if="result.familiarity"><dt>{{ $t('Familiarity') }}</dt><dd>{{ result.familiarity.familiar ? $t('Similar to the model’s reference images') : $t('Unlike the model’s reference images') }} {{ $t('({value}, minimum {minimum})', { value: result.familiarity.similarity.toFixed(2), minimum: result.familiarity.minimum_similarity.toFixed(2) }) }}</dd></div>
        <div v-if="result.heatmap"><dt>{{ $t('Explanation') }}</dt><dd>{{ $t('{method}, {width} × {height} grid', { method: result.heatmap.method === 'grad-cam' ? 'Grad-CAM' : result.heatmap.method === 'attention-rollout' ? $t('Attention rollout') : $t('Occlusion sensitivity'), width: result.heatmap.grid_width, height: result.heatmap.grid_height }) }}</dd></div>
        <div><dt>{{ $t('Image') }}</dt><dd dir="ltr">{{ result.image_checks.width }} × {{ result.image_checks.height }} px</dd></div>
        <div v-if="result.inference_ms"><dt>{{ $t('Processing time') }}</dt><dd>{{ $t('{time} on {runtime}', { time: result.inference_ms >= 1000 ? $t('{seconds} s', { seconds: (result.inference_ms / 1000).toFixed(1) }) : $t('{ms} ms', { ms: Math.round(result.inference_ms) }), runtime: result.runtime === 'onnxruntime-cpu' ? 'ONNX Runtime (CPU)' : 'CPU' }) }}</dd></div>
        <div v-if="result.model_info"><dt>{{ $t('Evaluation') }}</dt><dd dir="auto">{{ result.model_info.evaluation_reference }}</dd></div>
        <div v-if="result.model_info"><dt>{{ $t('Source') }}</dt><dd><a :href="result.model_info.source_url" target="_blank" rel="noopener noreferrer">{{ $t('Model source') }}<span class="sr-only"> {{ $t('(opens in a new tab)') }}</span></a> · <bdi>{{ result.model_info.license }}</bdi></dd></div>
        <div><dt>{{ $t('Image fingerprint') }}</dt><dd class="cw-hash" dir="ltr">{{ result.input_sha256 }}</dd></div>
      </dl>
    </details>

    <footer class="cw-result-actions">
      <template v-if="mode === 'live' && result.outcome !== 'input-rejected'">
        <div v-if="saved" class="cw-saved" role="status"><AppIcon name="complete" :size="18"/>{{ $t('Saved to History') }}</div>
        <form v-else-if="signedIn" class="cw-save" @submit.prevent="storageConsent && emit('save', note)">
          <p v-if="localization" class="cw-help">{{ $t('History stores the classifier report. Export the current PDF or JSON to include this separate lesion proposal.') }}</p>
          <label class="cw-check"><input v-model="storageConsent" type="checkbox"/>{{ $t('Save this report to my account history (encrypted). I can delete it at any time.') }}</label>
          <label v-if="storageConsent" class="cw-note">{{ $t('Note for yourself (optional)') }}<input v-model="note" maxlength="500" :placeholder="$t('For example: mole on left forearm')" autocomplete="off"/></label>
          <button class="cw-button primary" type="submit" :disabled="!storageConsent || saving"><AppIcon name="clipboard" :size="18"/>{{ saving ? $t('Saving…') : $t('Save to history') }}</button>
        </form>
        <p v-else class="cw-help">{{ $t('Sign in to save reports to your history.') }}</p>
      </template>
      <div class="cw-export">
        <button type="button" class="cw-button" :disabled="exporting" @click="emit('pdf')"><AppIcon name="download" :size="18"/>{{ exporting ? $t('Preparing…') : $t('Export PDF') }}</button>
        <button v-if="mode === 'live'" type="button" class="cw-button ghost" @click="emit('json')">{{ $t('Research data (JSON)') }}</button>
        <button v-if="mode === 'saved'" type="button" class="cw-button danger" @click="emit('remove')"><AppIcon name="trash" :size="18"/>{{ $t('Delete report') }}</button>
      </div>
    </footer>
  </article>
</template>

<style scoped>
.cw-clinical-review{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:1rem;padding:1.25rem 0}.cw-clinical-review>div{border:1px solid var(--ht-line);padding:1rem;border-radius:var(--ht-radius)}.cw-clinical-review h4{margin-bottom:.5rem!important}.cw-clinical-review p{line-height:1.6}.cw-clinical-review>.cw-help{grid-column:1/-1}@media(max-width:700px){.cw-clinical-review{grid-template-columns:1fr}}
</style>
