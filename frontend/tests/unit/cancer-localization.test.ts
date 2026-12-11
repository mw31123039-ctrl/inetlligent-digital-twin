import { describe, expect, it } from 'vitest'
import { acceptLocalization, decodeMask, emptyLocalizationStatus, parseLocalizationStatus, regionContours, regionPath } from '../../src/cancer/localization'
import type { BinaryMask, LocalizerModel, LocalizationResult } from '../../src/cancer/localization'

const evaluation = { reference: 'Software fixture only', validation_images: 10, test_images: 10, validation_dice: .7, test_dice: .6, test_iou: .5, patient_disjoint: null, independent_clinical_validation: false as const }
const model: LocalizerModel = { modality: 'breast_ultrasound', label: 'Breast ultrasound', target: 'lesion', configured: true, state: 'research-ready', model_version: 'test-v1', weights_sha256: 'a'.repeat(64), source_label: 'Synthetic software fixture', source_url: 'https://example.invalid/software-test', license: 'CC0', input_description: 'Synthetic pixels only', evaluation }
const image = { dataUrl: 'not-real-pixels', sha256: 'b'.repeat(64), width: 160, height: 320 }
const fixture = (): LocalizationResult => ({ schema_version: 'humantwin-localization-result-v1', modality: model.modality, model_version: model.model_version!, weights_sha256: model.weights_sha256!, input_sha256: image.sha256, target: 'lesion', source_label: model.source_label!, outcome: 'regions-proposed', mask: { width: 2, height: 2, encoding: 'rle-background-first', counts: [1, 2, 1] }, area_fraction: .5, image_checks: { width: 160, height: 320, brightness: 100, contrast: 30, sharpness: 30, colored_fraction: 0, overexposed_fraction: 0, decision: 'accepted', findings: [] }, evaluation, source_url: model.source_url!, license: model.license!, input_description: model.input_description!, clinical_validation: false, cancer_confirmed: false, individual_cell_diagnosis: false, external_requests: false })

const maskOf = (width: number, height: number, inside: (x: number, y: number) => boolean): BinaryMask => {
  const counts: number[] = []; let value = 0, run = 0
  for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) {
    const pixel = inside(x, y) ? 1 : 0
    if (pixel === value) run++
    else { counts.push(run); value = pixel; run = 1 }
  }
  counts.push(run)
  return { width, height, encoding: 'rle-background-first', counts }
}
const area = (loop: [number, number][]) => Math.abs(loop.reduce((sum, [x, y], index) => { const [nx, ny] = loop[(index + 1) % loop.length]; return sum + x * ny - nx * y }, 0)) / 2
const disk = (x: number, y: number) => (x + .5 - 32) ** 2 + (y + .5 - 32) ** 2 <= 20 ** 2

describe('supervised region localization', () => {
  it('keeps every untrained image type unavailable', () => {
    const status = { ...emptyLocalizationStatus(), schema_version: 'humantwin-localization-status-v1', clinical_validation: false, external_requests: false }
    expect(parseLocalizationStatus(status).models).toHaveLength(8)
    expect(parseLocalizationStatus(status).models.every(model => !model.configured)).toBe(true)
    expect(() => parseLocalizationStatus({ ...status, models: Array(8).fill(status.models[0]) })).toThrow()
  })
  it('preserves image geometry and holes when decoding a mask', () => {
    expect([...decodeMask({ width: 3, height: 3, encoding: 'rle-background-first', counts: [0, 4, 1, 4] })]).toEqual([1, 1, 1, 1, 0, 1, 1, 1, 1])
    for (const counts of [[1], [0, 0, 4], [2, 3], [-1, 5], [Infinity], [true, 3]]) {
      expect(() => decodeMask({ width: 2, height: 2, encoding: 'rle-background-first', counts })).toThrow()
    }
    expect(() => decodeMask({ width: 999999, height: 999999, counts: [] })).toThrow()
  })
  it('accepts only a mask bound to this image, input type and model', () => {
    expect(acceptLocalization(fixture(), image, model).area_fraction).toBe(.5)
    for (const changes of [{ input_sha256: 'c'.repeat(64) }, { weights_sha256: 'c'.repeat(64) }, { modality: 'lung_ct_slice' }, { model_version: 'different' }, { target: 'tumour-nuclei' }, { area_fraction: .9 }, { cancer_confirmed: true }, { individual_cell_diagnosis: true }, { diagnosis: 'cancer' }]) {
      expect(() => acceptLocalization({ ...fixture(), ...changes }, image, model)).toThrow()
    }
  })
  it('does not show regions for rejected, limited or empty outputs', () => {
    const empty = { ...fixture(), outcome: 'no-region', mask: null, area_fraction: 0 }
    expect(acceptLocalization(empty, image, model).mask).toBeNull()
    expect(() => acceptLocalization({ ...empty, mask: fixture().mask }, image, model)).toThrow()
    expect(() => acceptLocalization({ ...fixture(), image_checks: { ...fixture().image_checks, decision: 'rejected' } }, image, model)).toThrow()
    expect(() => acceptLocalization({ ...fixture(), image_checks: { ...fixture().image_checks, findings: [{ code: 'severe-blur', severity: 'limiting', message: 'Blurred' }] } }, image, model)).toThrow()
  })
  it('outlines a lesion as one smooth closed loop on its edge, without pixel stair steps', () => {
    const loops = regionContours(maskOf(64, 64, disk))
    expect(loops).toHaveLength(1)
    const loop = loops[0]
    for (const [x, y] of loop) expect(Math.abs(Math.hypot(x - 32, y - 32) - 20)).toBeLessThan(.75)
    expect(Math.abs(area(loop) / (Math.PI * 400) - 1)).toBeLessThan(.03)
    const turns = loop.map((point, index) => {
      const previous = loop[(index + loop.length - 1) % loop.length], next = loop[(index + 1) % loop.length]
      const a = Math.atan2(point[1] - previous[1], point[0] - previous[0]), b = Math.atan2(next[1] - point[1], next[0] - point[0])
      return Math.abs(((b - a + 3 * Math.PI) % (2 * Math.PI)) - Math.PI) * 180 / Math.PI
    })
    expect(Math.max(...turns)).toBeLessThan(30)  // pixel edges turn by 90 degrees, unsmoothed half-pixel steps by 45
  })
  it('keeps separate regions and holes as their own loops', () => {
    expect(regionContours(maskOf(40, 20, x => x >= 4 && x < 14 || x >= 24 && x < 34))).toHaveLength(2)
    const ring = maskOf(30, 30, (x, y) => x >= 5 && x < 25 && y >= 5 && y < 25 && !(x >= 12 && x < 18 && y >= 12 && y < 18))
    expect(regionContours(ring)).toHaveLength(2)
    expect(regionPath(ring).match(/M/g)).toHaveLength(2)
    expect(regionPath(ring)).toMatch(/^M[\d. L]+Z M[\d. L]+Z$/)
  })
  it('keeps a region that fills the image inside the image', () => {
    const [loop, ...rest] = regionContours(maskOf(12, 8, () => true))
    expect(rest).toHaveLength(0)
    for (const [x, y] of loop) expect(x >= 0 && x <= 12 && y >= 0 && y <= 8).toBe(true)
    expect(area(loop)).toBeGreaterThan(.95 * 96)
    expect(regionContours(maskOf(12, 8, () => false))).toEqual([])
  })
})
