import type { ImageChecks, ResearchImage } from './model'

export const localizationInputs = [
  { id: 'breast_ultrasound', label: 'Breast ultrasound', group: 'Breast', target: 'lesion' },
  { id: 'dermoscopy', label: 'Skin dermoscopy', group: 'Skin & oral', target: 'lesion' },
  { id: 'skin_photo', label: 'Skin photograph', group: 'Skin & oral', target: 'lesion' },
  { id: 'oral_photo', label: 'Oral photograph', group: 'Skin & oral', target: 'lesion' },
  { id: 'lung_ct_slice', label: 'Lung CT slice', group: 'Lung', target: 'lesion' },
  { id: 'histology_he', label: 'H&E tissue microscopy', group: 'Microscope', target: 'tumour-nuclei' },
  { id: 'mammogram', label: 'Mammogram', group: 'Breast', target: 'lesion' },
  { id: 'breast_mri_slice', label: 'Breast MRI slice', group: 'Breast', target: 'lesion' },
] as const
export type LocalizationModality = typeof localizationInputs[number]['id']
export interface MaskEvaluation {
  reference: string; validation_images: number; test_images: number
  validation_dice: number; test_dice: number; test_iou: number
  patient_disjoint: boolean | null; independent_clinical_validation: false
}
export interface LocalizerModel {
  modality: LocalizationModality; label: string; target: 'lesion' | 'tumour-nuclei'
  configured: boolean; state: 'not-trained' | 'research-ready' | 'invalid-artifacts' | 'service-unavailable'
  model_version?: string; weights_sha256?: string; source_label?: string
  input_description?: string; evaluation?: MaskEvaluation; source_url?: string; license?: string
}
export interface LocalizationStatus { available: boolean; models: LocalizerModel[] }
export interface BinaryMask { width: number; height: number; encoding: 'rle-background-first'; counts: number[] }
export interface LocalizationResult {
  schema_version: 'humantwin-localization-result-v1'; modality: LocalizationModality
  model_version: string; weights_sha256: string; input_sha256: string
  target: 'lesion' | 'tumour-nuclei'; source_label: string
  outcome: 'regions-proposed' | 'no-region' | 'input-rejected' | 'inconclusive'
  mask: BinaryMask | null; area_fraction: number; image_checks: ImageChecks
  evaluation: MaskEvaluation; source_url: string; license: string; input_description: string
  clinical_validation: false; cancer_confirmed: false; individual_cell_diagnosis: false; external_requests: false
}
const hash = /^[a-f0-9]{64}$/
const version = /^[A-Za-z0-9][A-Za-z0-9._-]{0,79}$/
function check(value: unknown, message = 'The localization response failed validation.'): asserts value { if (!value) throw new Error(message) }
function object(value: unknown): Record<string, unknown> { check(value && typeof value === 'object' && !Array.isArray(value)); return value as Record<string, unknown> }
const unit = (value: unknown): value is number => typeof value === 'number' && Number.isFinite(value) && value >= 0 && value <= 1
const text = (value: unknown, maximum: number): value is string => typeof value === 'string' && value.trim().length > 0 && value.length <= maximum
function evaluation(value: unknown): MaskEvaluation {
  const item = object(value)
  check(text(item.reference, 240) && Number.isInteger(item.validation_images) && (item.validation_images as number) > 0
    && Number.isInteger(item.test_images) && (item.test_images as number) > 0 && unit(item.validation_dice) && unit(item.test_dice)
    && unit(item.test_iou) && [true, false, null].includes(item.patient_disjoint as boolean | null) && item.independent_clinical_validation === false)
  return item as unknown as MaskEvaluation
}
export function emptyLocalizationStatus(): LocalizationStatus {
  return { available: false, models: localizationInputs.map(item => ({ modality: item.id, label: item.label, target: item.target, configured: false, state: 'service-unavailable' })) }
}
export function parseLocalizationStatus(value: unknown): LocalizationStatus {
  const status = object(value)
  check(status.schema_version === 'humantwin-localization-status-v1' && typeof status.available === 'boolean' && status.clinical_validation === false && status.external_requests === false)
  check(Array.isArray(status.models) && status.models.length === localizationInputs.length)
  const models = status.models.map(object)
  check(new Set(models.map(item => item.modality)).size === localizationInputs.length)
  return { available: status.available, models: localizationInputs.map(input => {
    const item = models.find(model => model.modality === input.id)
    check(item && item.target === input.target && typeof item.configured === 'boolean'
      && ['not-trained', 'research-ready', 'invalid-artifacts', 'service-unavailable'].includes(String(item.state))
      && item.configured === (item.state === 'research-ready'))
    if (item.configured) {
      check(status.available && text(item.model_version, 80) && version.test(item.model_version) && text(item.weights_sha256, 64) && hash.test(item.weights_sha256)
        && text(item.source_label, 120) && text(item.input_description, 240) && text(item.license, 120)
        && text(item.source_url, 500) && /^https:\/\/[^\s]+$/.test(item.source_url))
      evaluation(item.evaluation)
    }
    return { ...item, label: input.label } as unknown as LocalizerModel
  }) }
}
export function decodeMask(value: unknown): Uint8Array {
  const mask = object(value)
  check(Number.isInteger(mask.width) && (mask.width as number) >= 1 && (mask.width as number) <= 512
    && Number.isInteger(mask.height) && (mask.height as number) >= 1 && (mask.height as number) <= 512 && mask.encoding === 'rle-background-first')
  const pixels = (mask.width as number) * (mask.height as number)
  check(Array.isArray(mask.counts) && mask.counts.length > 0 && mask.counts.length <= pixels + 1)
  const output = new Uint8Array(pixels)
  let cursor = 0
  mask.counts.forEach((count: unknown, index: number) => {
    check(Number.isInteger(count) && (count as number) >= (index === 0 ? 0 : 1) && cursor + (count as number) <= pixels)
    if (index % 2) output.fill(1, cursor, cursor + (count as number))
    cursor += count as number
  })
  check(cursor === pixels, 'The region mask is incomplete.')
  return output
}
export function acceptLocalization(value: unknown, image: ResearchImage, model: LocalizerModel): LocalizationResult {
  const result = object(value)
  const keys = ['schema_version', 'modality', 'model_version', 'weights_sha256', 'input_sha256', 'target', 'source_label', 'outcome', 'mask', 'area_fraction', 'image_checks', 'evaluation', 'source_url', 'license', 'input_description', 'clinical_validation', 'cancer_confirmed', 'individual_cell_diagnosis', 'external_requests']
  check(Object.keys(result).every(key => keys.includes(key)) && result.schema_version === 'humantwin-localization-result-v1'
    && result.clinical_validation === false && result.cancer_confirmed === false && result.individual_cell_diagnosis === false && result.external_requests === false)
  check(model.configured && result.modality === model.modality && result.model_version === model.model_version && result.weights_sha256 === model.weights_sha256
    && result.input_sha256 === image.sha256 && result.target === model.target && result.source_label === model.source_label
    && result.input_description === model.input_description && result.source_url === model.source_url && result.license === model.license,
  'The outline does not match this image and the selected model. Check model readiness and try again.')
  check(['regions-proposed', 'no-region', 'input-rejected', 'inconclusive'].includes(String(result.outcome)) && unit(result.area_fraction))
  const measured = evaluation(result.evaluation)
  check(model.evaluation && Object.entries(model.evaluation).every(([key, item]) => measured[key as keyof MaskEvaluation] === item))
  const checks = object(result.image_checks)
  check(checks.width === image.width && checks.height === image.height && Array.isArray(checks.findings))
  check(['accepted', 'accepted-with-warnings', 'rejected'].includes(String(checks.decision)))
  check((result.outcome === 'input-rejected') === (checks.decision === 'rejected'))
  if (checks.findings.some(value => object(value).severity === 'limiting')) check(['inconclusive', 'input-rejected'].includes(String(result.outcome)))
  if (result.outcome === 'regions-proposed') {
    const pixels = decodeMask(result.mask)
    const foreground = pixels.reduce((sum, value) => sum + value, 0)
    check(foreground > 0 && Math.abs(foreground / pixels.length - result.area_fraction) <= .000001)
  } else check(result.mask === null && result.area_fraction === 0)
  return result as unknown as LocalizationResult
}

export type Point = [number, number]

/**
 * The region's edges as closed loops in image coordinates of the mask (pixel x spans x..x+1).
 * Marching squares puts the edge halfway between a region pixel and a background pixel, so there are no
 * pixel stair steps; two rounds of corner cutting (Chaikin) then smooth the remaining 45-degree corners.
 * Separate regions and holes are separate loops: fill with the even-odd rule.
 */
export function regionContours(mask: BinaryMask): Point[][] {
  const pixels = decodeMask(mask), { width, height } = mask
  const at = (x: number, y: number) => x >= 0 && y >= 0 && x < width && y < height ? pixels[y * width + x] : 0
  // Points are edge midpoints; doubling the coordinates makes them whole numbers for the key.
  const key = (x2: number, y2: number) => x2 * 4096 + y2, links = new Map<number, number[]>()
  const link = (a: number, b: number) => { for (const [from, to] of [[a, b], [b, a]]) links.set(from, [...(links.get(from) ?? []), to]) }
  for (let y = -1; y < height; y++) for (let x = -1; x < width; x++) {
    const tl = at(x, y), tr = at(x + 1, y), br = at(x + 1, y + 1), bl = at(x, y + 1)
    const top = key(2 * x + 2, 2 * y + 1), right = key(2 * x + 3, 2 * y + 2), bottom = key(2 * x + 2, 2 * y + 3), left = key(2 * x + 1, 2 * y + 2)
    const crossed = [tl !== tr && top, tr !== br && right, br !== bl && bottom, bl !== tl && left].filter(point => point !== false) as number[]
    if (crossed.length === 2) link(crossed[0], crossed[1])
    else if (crossed.length === 4) {
      // Diagonal pixels touch (the service also joins them): cut off the two background corners.
      if (tl) { link(top, right); link(bottom, left) } else { link(top, left); link(bottom, right) }
    }
  }
  const loops: Point[][] = [], seen = new Set<number>()
  for (const start of links.keys()) {
    if (seen.has(start)) continue
    const loop: Point[] = []
    let previous = -1, current = start
    while (!seen.has(current)) {
      seen.add(current); loop.push([Math.floor(current / 4096) / 2, (current % 4096) / 2])
      const next = links.get(current)!.find(point => point !== previous && !seen.has(point))
      if (next === undefined) break
      previous = current; current = next
    }
    loops.push(smooth(smooth(loop)))
  }
  return loops
}

function smooth(loop: Point[]): Point[] {
  return loop.flatMap(([x, y], index) => {
    const [nx, ny] = loop[(index + 1) % loop.length]
    return [[.75 * x + .25 * nx, .75 * y + .25 * ny], [.25 * x + .75 * nx, .25 * y + .75 * ny]] as Point[]
  })
}

/** SVG path data for the region (one closed subpath per loop), in the mask's pixel coordinates. */
export function regionPath(mask: BinaryMask): string {
  const number = (value: number) => String(Number(value.toFixed(2)))
  return regionContours(mask).map(loop => 'M' + loop.map(([x, y]) => number(x) + ' ' + number(y)).join(' L') + ' Z').join(' ')
}
