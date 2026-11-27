<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref, watch } from 'vue'
import { aiApi } from '../services/aiApi'
import AppIcon from '../components/AppIcon.vue'
import { t } from '../i18n'
import type { ResearchImage } from './model'
import { acceptImageType, parseImageTypeStatus } from './imageType'
import type { ImageTypeResult, ImageTypeStatus } from './imageType'
import type { LocalizationModality } from './localization'

const props = defineProps<{ image: ResearchImage; userId: number | null; consent: boolean; acknowledged: boolean; disabled: boolean }>()
const emit = defineEmits<{ suggestion: [result: ImageTypeResult]; choose: [modality: LocalizationModality]; busy: [value: boolean]; signIn: [] }>()
const status = ref<ImageTypeStatus>({ configured: false }), checking = ref(false), pending = ref(false)
const result = ref<ImageTypeResult | null>(null), error = ref('')
const allowed = computed(() => props.consent && props.acknowledged && !!props.userId && status.value.configured && !props.disabled)
const choices = computed(() => result.value?.outcome === 'uncertain' ? result.value.candidates.filter(item => item.modality && item.similarity >= (result.value!.candidates[0]!.similarity - .05)).slice(0, 2) : [])
let request: AbortController | undefined, statusRequest: AbortController | undefined
function cancel() { request?.abort(); request = undefined; pending.value = false; emit('busy', false) }
watch(() => props.image.sha256, () => { cancel(); result.value = null; error.value = '' })
watch(() => [props.consent, props.acknowledged, props.disabled], () => { if (pending.value && !allowed.value) cancel() })
async function checkStatus() {
  statusRequest?.abort(); const active = new AbortController(); statusRequest = active; checking.value = true
  try { const value = await aiApi.get<unknown>('/cancer/image-type/status', active.signal); if (!active.signal.aborted) status.value = parseImageTypeStatus(value) }
  catch { if (!active.signal.aborted) status.value = { configured: false } }
  finally { if (statusRequest === active) checking.value = false }
}
onMounted(checkStatus)
onBeforeUnmount(() => { cancel(); statusRequest?.abort() })
async function identify() {
  if (!props.userId) { emit('signIn'); return }
  if (!allowed.value || pending.value) return
  cancel(); const active = new AbortController(); request = active; const image = props.image, model = { ...status.value }
  pending.value = true; result.value = null; error.value = ''; emit('busy', true)
  try {
    const value = await aiApi.post<unknown>('/cancer/image-type/identify', { image_data_url: image.dataUrl, consent_local: true, research_only_acknowledged: true }, active.signal, 50_000)
    if (!active.signal.aborted && props.image.sha256 === image.sha256) {
      result.value = acceptImageType(value, image, model)
      emit('suggestion', result.value)
    }
  } catch (cause) { if (!active.signal.aborted) error.value = cause instanceof Error ? cause.message : 'No image type could be suggested.' }
  finally { if (request === active) { request = undefined; pending.value = false; emit('busy', false) } }
}
</script>

<template>
  <section class="cw-image-type" :aria-label="$t('Automatic image type suggestion')">
    <div class="cw-image-type-action"><button class="cw-button" type="button" :disabled="pending || checking || disabled || !status.configured || (!!userId && !allowed)" @click="identify"><AppIcon name="scan" :size="18"/>{{ pending ? $t('Recognizing image type…') : $t('AI: recognize image type') }}</button><button v-if="!status.configured && !checking" class="cw-link-button" type="button" @click="checkStatus">{{ $t('Check availability') }}</button></div>
    <p class="cw-help">{{ $t('Allow local processing and acknowledge research use above, then let the AI suggest an image type. Confirm its suggestion before analysis. It recognizes image kinds, not cancer or its stage.') }}</p>
    <p v-if="error" class="cancer-error" role="alert">{{ $t(error) }}</p>
    <p v-if="result?.outcome === 'suggestion'" class="cw-image-kind-result" role="status"><strong>{{ $t('Suggested image type: {type}', { type: t(result.candidates[0]?.label ?? '') }) }}</strong><br>{{ $t('Check that this is correct and confirm the input type above. A matching cancer model may still be unavailable.') }}</p>
    <p v-else-if="result?.outcome === 'unsupported'" class="cw-image-kind-result" role="status"><strong>{{ $t('This appears to be {type}.', { type: t(result.candidates[0]?.label ?? '').toLowerCase() }) }}</strong><br>{{ $t('No supported cancer analysis was selected. This does not indicate whether cancer is present.') }}</p>
    <p v-else-if="result" class="cw-image-kind-result" role="status"><strong>{{ $t('Image type could not be established.') }}</strong><br>{{ result.outcome === 'unusable-image' ? $t('The image has too little visible detail.') : $t('The image encoder was uncertain. Check the original scan or photograph type.') }} {{ $t('No cancer type or stage was inferred.') }}</p>
    <div v-if="choices.length" class="cw-image-type-action"><p class="cw-help">{{ $t('Possible input types, for you to confirm:') }}</p><button v-for="choice in choices" :key="choice.kind" class="cw-button" type="button" :disabled="disabled" @click="emit('choose', choice.modality!)">{{ $t('Confirm {type}', { type: t(choice.label).toLowerCase() }) }}</button></div>
  </section>
</template>

<style scoped>
.cw-image-type{padding:1rem;margin:1rem 0;border:1px solid var(--ht-line);border-radius:var(--ht-radius);background:var(--ht-surface-2)}.cw-image-type-action{display:flex;align-items:center;flex-wrap:wrap;gap:.75rem;margin-bottom:.75rem}.cw-image-kind-result{font-size:1rem;line-height:1.6;margin-top:.75rem!important}
</style>
