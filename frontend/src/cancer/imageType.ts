import labels from '../../../contracts/cancer-image-type-labels.v1.json'
import type { ResearchImage } from './model'
import type { LocalizationModality } from './localization'

export interface ImageTypeStatus { configured: boolean; model_version?: string; weights_sha256?: string }
export interface ImageTypeCandidate { kind: keyof typeof labels; label: string; modality: LocalizationModality | null; similarity: number }
export interface ImageTypeResult {
  schema_version: 'humantwin-image-type-result-v1'; model_version: string; weights_sha256: string; input_sha256: string
  outcome: 'suggestion' | 'uncertain' | 'unsupported' | 'unusable-image'; suggested_modality: LocalizationModality | null
  candidates: ImageTypeCandidate[]; method: 'clip-image-text-similarity'; interpretation: 'image-kind-only-not-cancer-risk'
  user_confirmation_required: true; cancer_diagnosis: null; stage: null; grade: null
  clinical_validation: false; image_saved: false; external_requests: false
}
function check(value: unknown, message = 'The image-type suggestion failed validation.'): asserts value { if (!value) throw new Error(message) }
function object(value: unknown): Record<string, unknown> { check(value && typeof value === 'object' && !Array.isArray(value)); return value as Record<string, unknown> }
const hash = /^[a-f0-9]{64}$/
const version = /^[A-Za-z0-9][A-Za-z0-9._-]{0,79}$/
export function parseImageTypeStatus(value: unknown): ImageTypeStatus {
  const item = object(value)
  check(typeof item.configured === 'boolean' && item.clinical_validation === false && item.external_requests === false && item.purpose === 'suggest-image-kind-only')
  if (!item.configured) return { configured: false }
  check(typeof item.model_version === 'string' && version.test(item.model_version) && typeof item.weights_sha256 === 'string' && hash.test(item.weights_sha256))
  return { configured: true, model_version: item.model_version, weights_sha256: item.weights_sha256 }
}
export function acceptImageType(value: unknown, image: ResearchImage, status: ImageTypeStatus): ImageTypeResult {
  const item = object(value)
  const keys = ['schema_version', 'model_version', 'weights_sha256', 'input_sha256', 'outcome', 'suggested_modality', 'candidates', 'method', 'interpretation', 'user_confirmation_required', 'cancer_diagnosis', 'stage', 'grade', 'clinical_validation', 'image_saved', 'external_requests']
  check(Object.keys(item).every(key => keys.includes(key)) && item.schema_version === 'humantwin-image-type-result-v1'
    && item.method === 'clip-image-text-similarity' && item.interpretation === 'image-kind-only-not-cancer-risk'
    && item.user_confirmation_required === true && item.cancer_diagnosis === null && item.stage === null && item.grade === null
    && item.clinical_validation === false && item.image_saved === false && item.external_requests === false)
  check(status.configured && item.model_version === status.model_version && item.weights_sha256 === status.weights_sha256 && item.input_sha256 === image.sha256,
    'The image-type result does not match this image and encoder. Check again before continuing.')
  check(Array.isArray(item.candidates) && item.candidates.length <= 3)
  const candidates = item.candidates.map(value => {
    const candidate = object(value), key = candidate.kind as keyof typeof labels
    check(Object.hasOwn(labels, key) && candidate.label === labels[key].label && candidate.modality === labels[key].modality
      && typeof candidate.similarity === 'number' && Number.isFinite(candidate.similarity) && candidate.similarity >= -1 && candidate.similarity <= 1)
    return candidate as unknown as ImageTypeCandidate
  })
  check(new Set(candidates.map(candidate => candidate.kind)).size === candidates.length)
  if (item.outcome === 'unusable-image') check(candidates.length === 0 && item.suggested_modality === null)
  else {
    check(candidates.length === 3 && candidates[0]!.similarity >= candidates[1]!.similarity && candidates[1]!.similarity >= candidates[2]!.similarity)
    const first = candidates[0]!, decisive = first.similarity >= .24 && first.similarity - candidates[1]!.similarity >= .015
    const expected = !decisive ? 'uncertain' : first.modality === null ? 'unsupported' : 'suggestion'
    check(item.outcome === expected && item.suggested_modality === (expected === 'suggestion' ? first.modality : null))
  }
  return item as unknown as ImageTypeResult
}
