import { describe, expect, it } from 'vitest'
import { acceptImageType, parseImageTypeStatus } from '../../src/cancer/imageType'
import type { ImageTypeResult } from '../../src/cancer/imageType'

const image = { dataUrl: 'software-fixture', sha256: 'a'.repeat(64), width: 160, height: 320 }
const status = { configured: true, model_version: 'test-encoder-v1', weights_sha256: 'b'.repeat(64) }
const fixture = (): ImageTypeResult => ({ schema_version: 'humantwin-image-type-result-v1', model_version: status.model_version, weights_sha256: status.weights_sha256, input_sha256: image.sha256,
  outcome: 'suggestion', suggested_modality: 'breast_ultrasound', candidates: [
    { kind: 'breast_ultrasound', label: 'Breast ultrasound', modality: 'breast_ultrasound', similarity: .5 },
    { kind: 'dermoscopy', label: 'Skin dermoscopy', modality: 'dermoscopy', similarity: .3 },
    { kind: 'skin_photo', label: 'Ordinary skin photograph', modality: 'skin_photo', similarity: .2 },
  ], method: 'clip-image-text-similarity', interpretation: 'image-kind-only-not-cancer-risk', user_confirmation_required: true,
  cancer_diagnosis: null, stage: null, grade: null, clinical_validation: false, image_saved: false, external_requests: false })

describe('image type suggestions', () => {
  it('requires encoder provenance and purpose without clinical claims', () => {
    expect(parseImageTypeStatus({ ...status, clinical_validation: false, external_requests: false, purpose: 'suggest-image-kind-only' })).toEqual(status)
    expect(() => parseImageTypeStatus({ ...status, clinical_validation: true })).toThrow()
  })
  it('binds the suggestion to the exact input image and actual encoder', () => {
    expect(acceptImageType(fixture(), image, status).suggested_modality).toBe('breast_ultrasound')
    for (const changed of [{ input_sha256: 'c'.repeat(64) }, { weights_sha256: 'c'.repeat(64) }, { suggested_modality: 'oral_photo' }]) {
      expect(() => acceptImageType({ ...fixture(), ...changed }, image, status)).toThrow()
    }
  })
  it('rejects cancer, stage and grade claims from the generic image encoder', () => {
    for (const changed of [{ cancer_diagnosis: 'melanoma' }, { stage: 'IV' }, { grade: 3 }, { user_confirmation_required: false }, { diagnosis: 'cancer' }]) {
      expect(() => acceptImageType({ ...fixture(), ...changed }, image, status)).toThrow()
    }
    const renamed = fixture(); renamed.candidates[0]!.label = 'Stage IV cancer'
    expect(() => acceptImageType(renamed, image, status)).toThrow()
  })
  it('keeps ambiguous inputs unresolved and rejects forced routing', () => {
    const uncertain = fixture(); uncertain.candidates[0]!.similarity = .31; uncertain.outcome = 'uncertain'; uncertain.suggested_modality = null
    expect(acceptImageType(uncertain, image, status).outcome).toBe('uncertain')
    expect(() => acceptImageType({ ...uncertain, outcome: 'suggestion', suggested_modality: 'breast_ultrasound' }, image, status)).toThrow()
  })
})
