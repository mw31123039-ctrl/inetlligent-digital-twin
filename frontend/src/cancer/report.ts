import { locale, t } from '../i18n'
import { cancerTopics } from './knowledge'
import { modalities, pathways } from './model'
import type { CancerResult, CancerTrack, Heatmap, OutcomeReason } from './model'
import type { LocalizationResult } from './localization'
import { regionPath } from './localization'

export const stagingSource = 'https://www.cancer.gov/about-cancer/diagnosis-staging/staging'
export const gradingSource = 'https://www.cancer.gov/about-cancer/diagnosis-staging/diagnosis/tumor-grade'

/** Confidence, mask size and class names cannot establish cancer stage or grade. */
export function clinicalReview(result: CancerResult, localization?: LocalizationResult | null) {
  if (localization && (localization.input_sha256 !== result.input_sha256 || localization.modality !== result.modality)) {
    throw new Error('The proposed location does not belong to this image and input type.')
  }
  const proposed = result.outcome !== 'input-rejected' && localization?.outcome === 'regions-proposed' && !!localization.mask
  return {
    cancer_type: { confirmed: false, model_category: result.outcome === 'finding' ? result.finding_label : null,
      description: result.outcome === 'finding' ? 'An unconfirmed image-model category. This does not establish a cancer diagnosis or its histological subtype.' : 'Cancer type is not established. The model result is rejected or inconclusive.' },
    location: { confirmed: false, status: proposed ? 'proposed-lesion-region' : 'not-established',
      coordinate_space: proposed ? 'image-pixels' : null, area_fraction: proposed ? localization!.area_fraction : null,
      description: proposed ? 'A separate supervised model proposes the green lesion region. It may include benign tissue or miss the lesion; this is not a confirmed cancer location.' : 'No supervised lesion location is available for this result. A classifier heatmap is not a tumour boundary.' },
    stage: { status: 'not-determined', value: null, source: stagingSource,
      description: 'Cancer stage is not determined. Staging needs cancer-specific clinical evidence about tumour extent, lymph nodes and spread; this image model does not assess it.' },
    grade: { status: 'not-determined', value: null, source: gradingSource,
      description: 'Tumour grade is not determined. It requires assessment of tumour tissue, usually from a biopsy, by a pathologist. No grading model is installed.' },
    confidence_is_stage_or_grade: false,
  }
}

export async function compositeLocalization(src: string, localization: LocalizationResult): Promise<string | null> {
  if (!localization.mask || localization.outcome !== 'regions-proposed') return null
  const image = new Image(); image.src = src; await image.decode()
  const canvas = document.createElement('canvas'), factor = Math.min(1, 1024 / image.naturalWidth)
  canvas.width = Math.round(image.naturalWidth * factor); canvas.height = Math.round(image.naturalHeight * factor)
  const context = canvas.getContext('2d')!
  context.drawImage(image, 0, 0, canvas.width, canvas.height)
  // The same smooth region as on screen: surroundings dimmed, region outlined (dark halo under a green line).
  const region = new Path2D(), width = canvas.width / localization.mask.width, height = canvas.height / localization.mask.height
  region.addPath(new Path2D(regionPath(localization.mask)), new DOMMatrix([width, 0, 0, height, 0, 0]))
  const outside = new Path2D(); outside.rect(0, 0, canvas.width, canvas.height); outside.addPath(region)
  context.fillStyle = 'rgba(5, 9, 11, .55)'; context.fill(outside, 'evenodd')
  context.lineJoin = 'round'; const line = Math.max(2, canvas.width / 400)
  context.strokeStyle = 'rgba(4, 20, 15, .75)'; context.lineWidth = 2.2 * line; context.stroke(region)
  context.strokeStyle = '#30f5b7'; context.lineWidth = line; context.stroke(region)
  return canvas.toDataURL('image/jpeg', .9)
}

/** Plain-language meaning of every class the installed models can return. Educational, not diagnostic. */
export interface ClassMeaning { name: string; kind: 'cancer' | 'precancer' | 'benign' | 'no-finding'; meaning: string }
export const classMeanings: Record<string, ClassMeaning> = {
  melanocytic_nevi: { name: 'Common mole (melanocytic nevus)', kind: 'benign', meaning: 'Most moles are harmless. A mole that is new, changing in size, shape or colour, bleeding or itching should still be checked by a clinician.' },
  melanoma: { name: 'Melanoma pattern', kind: 'cancer', meaning: 'Melanoma is a skin cancer that starts in pigment cells. This image shares features with melanomas the model learned from. Only an examination, and a biopsy if needed, can confirm or rule it out.' },
  basal_cell_carcinoma: { name: 'Basal cell carcinoma pattern', kind: 'cancer', meaning: 'Basal cell carcinoma is the most common skin cancer. It usually grows slowly and rarely spreads, but it should be examined and treated.' },
  actinic_keratoses: { name: 'Actinic keratosis / early squamous cell pattern', kind: 'precancer', meaning: 'Rough, sun-damaged patches that can occasionally turn into squamous cell skin cancer. This category also includes early (in situ) squamous cell carcinoma.' },
  benign_keratosis_like_lesions: { name: 'Benign keratosis-like lesion', kind: 'benign', meaning: 'Includes seborrhoeic keratoses (“stuck-on” spots), sun spots (solar lentigines) and similar harmless growths. Some melanomas can look similar, so changes still need checking.' },
  dermatofibroma: { name: 'Dermatofibroma pattern', kind: 'benign', meaning: 'A common, harmless firm bump in the skin, often on the legs.' },
  vascular_lesions: { name: 'Vascular lesion pattern', kind: 'benign', meaning: 'A spot made of small blood vessels, such as a cherry angioma. These are usually harmless.' },
  benign_lesion: { name: 'Benign-appearing mouth lesion', kind: 'benign', meaning: 'In the photographs the model learned from, this category held mouth lesions that were not cancer. An ulcer, lump, or red or white patch lasting more than three weeks still needs to be examined.' },
  malignant_lesion: { name: 'Possible malignant mouth lesion', kind: 'cancer', meaning: 'In the photographs the model learned from, this category held lesions diagnosed as oral cancer. A dentist or doctor needs to examine the mouth; a biopsy is the only way to confirm it.' },
  normal: { name: 'No tumour pattern recognised', kind: 'no-finding', meaning: 'The model did not recognise a tumour pattern in this single image. One image cannot rule out cancer; symptoms or changes still need a clinician.' },
  adenocarcinoma: { name: 'Adenocarcinoma pattern', kind: 'cancer', meaning: 'Adenocarcinoma is the most common type of non-small cell lung cancer. A single CT slice cannot establish it; full imaging and usually a biopsy are needed.' },
  large_cell_carcinoma: { name: 'Large cell carcinoma pattern', kind: 'cancer', meaning: 'Large cell carcinoma is a less common type of non-small cell lung cancer. A single CT slice cannot establish it; full imaging and usually a biopsy are needed.' },
  squamous_cell_carcinoma: { name: 'Squamous cell carcinoma pattern', kind: 'cancer', meaning: 'Squamous cell carcinoma is a type of non-small cell lung cancer that often starts in the central airways. A single CT slice cannot establish it; full imaging and usually a biopsy are needed.' },
  benign: { name: 'Benign-appearing breast finding', kind: 'benign', meaning: 'In the ultrasound images the model learned from, this category held non-cancerous findings such as cysts or fibroadenomas. A breast change still needs a clinical assessment.' },
  malignant: { name: 'Possible malignant breast finding', kind: 'cancer', meaning: 'In the ultrasound images the model learned from, this category held cancers. A breast clinic decides on further imaging and a needle biopsy.' },
}
export const labelKey = (label: string) => label.toLowerCase().replace(/[.\s-]/g, '_')
export function classMeaning(label: string, track?: CancerTrack): ClassMeaning {
  const key = labelKey(label)
  if (key === 'normal' && track === 'breast') return { name: 'No mass pattern recognised', kind: 'no-finding', meaning: 'The model did not recognise a mass in this single ultrasound image. One image cannot rule out a breast problem; a new lump or change still needs a clinician.' }
  return classMeanings[key] ?? { name: label.replace(/[_.]/g, ' '), kind: 'benign', meaning: 'This is one of the categories the model was trained on.' }
}

export const specialists: Record<CancerTrack, { who: string; short: string; see: string }> = {
  skin: { who: 'your GP or a dermatologist (skin specialist)', short: 'Discuss with a dermatologist', see: 'see a dermatologist' },
  oral: { who: 'your dentist or doctor, who can refer you to an oral and maxillofacial specialist', short: 'Discuss with a dentist or doctor', see: 'see a dentist or doctor' },
  lung: { who: 'your GP or a respiratory (lung) specialist, together with the radiology report of the full scan', short: 'Discuss with a lung specialist', see: 'see a lung specialist' },
  breast: { who: 'your GP or a breast clinic', short: 'Discuss with a breast clinic', see: 'see a breast clinic' },
}

export function guideFor(track: CancerTrack) {
  return cancerTopics.find(topic => topic.modelTrack === track) ?? cancerTopics.find(topic => topic.id === track)!
}

export const reasonText: Record<OutcomeReason, string> = {
  'input-rejected': 'The image does not match the selected area, so the model was not run.',
  'input-quality': 'The image quality limits what the model can see (see the image checks).',
  'low-confidence': 'The model did not reach its minimum confidence for a clear answer.',
  'unfamiliar-image': 'The image looks unlike the images this model was evaluated on.',
  'lesion-outlined': 'The model\'s top answer was "normal", but the separate outline model marked a possible lesion. Treat this image as not cleared.',
}

export interface ReportSummary {
  tone: 'attention' | 'reassuring' | 'neutral' | 'blocked'
  badge: string
  headline: string
  meaning: string
  nextStep: string
}

/** The plain-language reading of a result: what was found, what it means and what to do next. In the current UI language. */
export function summarize(result: CancerResult): ReportSummary {
  const area = pathways.find(item => item.id === result.track)!
  const specialist = specialists[result.track]
  if (result.outcome === 'input-rejected') {
    const accepts = t(modalities[result.modality].accepts)
    const reject = result.image_checks.findings.find(item => item.severity === 'reject')?.message
    return { tone: 'blocked', badge: t('Image not accepted'), headline: t('This image does not fit the {area} model', { area: t(area.label).toLowerCase() }),
      meaning: (reject ? t(reject) : t('The image did not pass the input checks.')) + ' ' + t('No model result was produced.'),
      nextStep: t('Choose a matching image — {accepts} — or select the body area that fits your image, then analyse again.', { accepts: accepts.charAt(0).toLowerCase() + accepts.slice(1) }) }
  }
  const top = result.confidence!.top_label
  const meaning = classMeaning(top, result.track)
  if (result.outcome === 'inconclusive') {
    return { tone: 'neutral', badge: t('Inconclusive'), headline: t('No reliable answer from this image'),
      meaning: t('The model could not give a reliable answer for this image. Its closest category was “{name}”, but that should not be read as a finding.', { name: t(meaning.name) }),
      nextStep: t('Try a sharper, well-lit image that shows only the area of concern. If you are worried about a change, {see} rather than relying on this tool.', { see: t(specialist.see) }) }
  }
  const attention = meaning.kind === 'cancer' || meaning.kind === 'precancer'
  return {
    tone: attention ? 'attention' : 'reassuring', badge: attention ? t('Needs a clinician’s review') : t('Model finding'), headline: t(meaning.name), meaning: t(meaning.meaning),
    nextStep: attention
      ? t('Book an appointment with {who} soon and bring this report. The model cannot confirm cancer; an examination and possibly a biopsy can.', { who: t(specialist.who) })
      : t('No cancer pattern was the top match, but this cannot rule cancer out. If the area is new, changing, bleeding or painful, see {who}.', { who: t(specialist.who) }),
  }
}

export const confidenceText = (result: CancerResult) => {
  const confidence = result.confidence
  if (!confidence) return ''
  const level = { high: 'High model confidence ({percent}%)', moderate: 'Moderate model confidence ({percent}%)', low: 'Low model confidence ({percent}%)' }[confidence.level]
  return t(level, { percent: Math.round(confidence.probability * 100) }) + t(confidence.calibration === 'temperature-scaled' ? ', calibrated on held-out images.' : ', not calibrated.')
}

export function heatmapCaption(heatmap: Heatmap, track: CancerTrack) {
  const name = t(classMeaning(heatmap.target_label, track).name)
  if (heatmap.method === 'grad-cam') return t('Grad-CAM: warmer areas raised the model’s score for “{name}”.', { name })
  if (heatmap.method === 'attention-rollout') return t('Attention rollout: warmer areas are where the model looked most. It is not specific to one category.')
  return t('Occlusion: warmer areas lowered the score for “{name}” most when hidden.', { name })
}

// ------------------------------------------------------------------- heatmap rendering

/** Bilinear sample of a row-major grid at fractional coordinates (cell centres at integer + .5). */
export function sampleGrid(values: number[], width: number, height: number, x: number, y: number) {
  const gx = Math.min(Math.max(x * width - .5, 0), width - 1), gy = Math.min(Math.max(y * height - .5, 0), height - 1)
  const x0 = Math.floor(gx), y0 = Math.floor(gy), x1 = Math.min(x0 + 1, width - 1), y1 = Math.min(y0 + 1, height - 1)
  const fx = gx - x0, fy = gy - y0
  const at = (column: number, row: number) => values[row * width + column]!
  return (at(x0, y0) * (1 - fx) + at(x1, y0) * fx) * (1 - fy) + (at(x0, y1) * (1 - fx) + at(x1, y1) * fx) * fy
}

/** Warm colour ramp with transparency for low values, so the image stays visible underneath. */
export function heatColor(value: number): [number, number, number, number] {
  const v = Math.min(Math.max(value, 0), 1)
  const stops: [number, [number, number, number]][] = [[0, [255, 241, 168]], [.5, [247, 147, 30]], [1, [196, 30, 58]]]
  const upper = stops.findIndex(([position]) => position >= v)
  const [p0, c0] = stops[Math.max(upper - 1, 0)]!, [p1, c1] = stops[Math.max(upper, 0)]!
  const t = p1 === p0 ? 0 : (v - p0) / (p1 - p0)
  const alpha = v < .12 ? 0 : Math.pow((v - .12) / .88, .75)
  return [Math.round(c0[0] + (c1[0] - c0[0]) * t), Math.round(c0[1] + (c1[1] - c0[1]) * t), Math.round(c0[2] + (c1[2] - c0[2]) * t), alpha]
}

export function paintHeatmap(canvas: HTMLCanvasElement, heatmap: Heatmap, opacity = .7) {
  const context = canvas.getContext('2d')
  if (!context) return
  const { width, height } = canvas
  const pixels = context.createImageData(width, height)
  for (let row = 0; row < height; row++) {
    for (let column = 0; column < width; column++) {
      const [r, g, b, a] = heatColor(sampleGrid(heatmap.values, heatmap.grid_width, heatmap.grid_height, (column + .5) / width, (row + .5) / height))
      const index = (row * width + column) * 4
      pixels.data[index] = r; pixels.data[index + 1] = g; pixels.data[index + 2] = b; pixels.data[index + 3] = Math.round(a * opacity * 255)
    }
  }
  context.putImageData(pixels, 0, 0)
}

/** Image with the heatmap composited on top, as a JPEG data URL (used by the PDF report). */
export async function compositeImage(dataUrl: string, heatmap: Heatmap | null, longest = 640): Promise<string> {
  const image = new Image()
  image.src = dataUrl
  await image.decode()
  const factor = Math.min(1, longest / Math.max(image.naturalWidth, image.naturalHeight))
  const canvas = document.createElement('canvas')
  canvas.width = Math.round(image.naturalWidth * factor); canvas.height = Math.round(image.naturalHeight * factor)
  const context = canvas.getContext('2d')!
  context.drawImage(image, 0, 0, canvas.width, canvas.height)
  if (heatmap) {
    const overlay = document.createElement('canvas')
    overlay.width = Math.max(1, Math.round(canvas.width / 4)); overlay.height = Math.max(1, Math.round(canvas.height / 4))
    paintHeatmap(overlay, heatmap)
    context.imageSmoothingQuality = 'high'
    context.drawImage(overlay, 0, 0, canvas.width, canvas.height)
  }
  return canvas.toDataURL('image/jpeg', .9)
}

// ------------------------------------------------------------------- printable report (PDF)

const escapeHtml = (value: unknown) => String(value ?? '').replace(/[&<>"']/g, character => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[character]!)

export interface PrintableReport { result: CancerResult; imageDataUrl: string | null; heatmapDataUrl: string | null; createdAt: string; note?: string | null; localization?: LocalizationResult | null; localizationImageDataUrl?: string | null }

export function reportHtml({ result, imageDataUrl, heatmapDataUrl, createdAt, note, localization, localizationImageDataUrl }: PrintableReport): string {
  const summary = summarize(result)
  const review = clinicalReview(result, localization)
  const area = pathways.find(item => item.id === result.track)!
  const guide = guideFor(result.track)
  const ranked = [...result.scores].sort((a, b) => b.value - a.value)
  const confidence = result.confidence
  const lang = locale.value, rtl = lang !== 'en'
  const date = new Intl.DateTimeFormat(lang === 'ar' ? 'ar-u-nu-latn' : lang === 'ckb' ? 'en-GB' : 'en', { dateStyle: lang === 'ckb' ? 'short' : 'long', timeStyle: 'short' }).format(new Date(createdAt))
  const checks = result.image_checks.findings.filter(item => item.severity !== 'info')
  const e = (english: string, values?: Record<string, string | number>) => escapeHtml(t(english, values))
  return `<!doctype html><html lang="${lang}" dir="${rtl ? 'rtl' : 'ltr'}"><head><meta charset="utf-8"><title>${e('HumanTwin research report – {area}', { area: t(area.label) })}</title><style>
  @page{size:A4;margin:16mm}*{box-sizing:border-box}body{font-family:"Segoe UI",Arial,sans-serif;color:#17312f;font-size:11pt;line-height:1.5;margin:0}
  h1{font-size:20pt;margin:0 0 4pt}h2{font-size:12.5pt;margin:16pt 0 6pt;color:#1f5f4c}p{margin:0 0 6pt}.muted{color:#4a5f58}
  .notice{border:1.5pt solid #b4572f;background:#fff4ec;color:#7a3416;padding:8pt 10pt;border-radius:8pt;font-weight:600;margin:10pt 0}
  .header{display:flex;justify-content:space-between;gap:12pt;border-bottom:1pt solid #cfdcd5;padding-bottom:8pt}.badge{display:inline-block;padding:2pt 8pt;border-radius:8pt;background:#e3efe7;font-weight:600}
  .grid{display:flex;gap:14pt;margin-top:10pt}.grid figure{margin:0;flex:1}.grid img{width:100%;border-radius:8pt;border:1pt solid #cfdcd5}figcaption{font-size:9pt;color:#4a5f58;margin-top:3pt}
  .bar{height:9pt;background:#e5ece8;border-radius:8pt;position:relative;margin:4pt 0}.bar i{position:absolute;left:0;top:0;bottom:0;background:#287b62;border-radius:8pt}
  table{border-collapse:collapse;width:100%;font-size:10pt}td,th{border-bottom:.6pt solid #d8e2dc;padding:3pt 4pt;text-align:start}[dir=rtl] body{font-family:"Segoe UI",Tahoma,Arial,sans-serif}[dir=rtl] .bar i{left:auto;right:0}.ltr{direction:ltr;unicode-bidi:isolate}footer{margin-top:16pt;font-size:8.5pt;color:#4a5f58;border-top:1pt solid #cfdcd5;padding-top:6pt}
  </style></head><body>
  <div class="header"><div><p class="muted">${e('HumanTwin · Cancer research module')}</p><h1>${escapeHtml(summary.headline)}</h1><span class="badge">${escapeHtml(summary.badge)}</span></div>
  <div class="muted" style="text-align:end">${escapeHtml(date)}<br>${e('Area: {area}', { area: t(area.label) })}<br>${e('Input: {input}', { input: t(modalities[result.modality].label) })}</div></div>
  <p class="notice">${e('Not a medical diagnosis. This is an experimental research model applied to one image. It cannot confirm or rule out cancer.')}</p>
  <div class="grid">${imageDataUrl ? `<figure><img src="${imageDataUrl}" alt="${e('Analysed image')}"><figcaption>${e('Analysed image (prepared copy).')}</figcaption></figure>` : ''}
  ${localizationImageDataUrl && review.location.status === 'proposed-lesion-region' ? `<figure><img src="${localizationImageDataUrl}" alt="${e('Proposed lesion outline')}"><figcaption>${e('Supervised lesion proposal. Not a confirmed cancer location.')}</figcaption></figure>` : ''}
  ${heatmapDataUrl && result.heatmap ? `<figure><img src="${heatmapDataUrl}" alt="${e('Heatmap overlay')}"><figcaption>${escapeHtml(heatmapCaption(result.heatmap, result.track))} ${e('Not a tumour boundary.')}</figcaption></figure>` : ''}</div>
  <h2>${e('What this means')}</h2><p>${escapeHtml(summary.meaning)}</p>
  <h2>${e('Type, location and level')}</h2><p>${e(review.cancer_type.description)}</p><p>${e(review.location.description)}</p>
  <p><strong>${e('Cancer stage: not determined.')}</strong> ${e(review.stage.description)} <a href="${stagingSource}">${e('NCI staging')}</a>.</p>
  <p><strong>${e('Tumour grade: not determined.')}</strong> ${e(review.grade.description)} <a href="${gradingSource}">${e('NCI tumour grade')}</a>.</p>
  ${confidence ? `<h2>${e('Model confidence')}</h2><p>${escapeHtml(confidenceText(result))} ${e('Minimum for a finding: {percent}%.', { percent: Math.round(confidence.decision_threshold * 100) })}</p><div class="bar"><i style="width:${(confidence.probability * 100).toFixed(1)}%"></i></div><p class="muted">${e('Confidence describes how strongly the model prefers its top category. It is not your personal probability of having cancer.')}</p>` : ''}
  <h2>${e('Suggested next step')}</h2><p>${escapeHtml(summary.nextStep)}</p><p class="muted">${e('Learn more: {guide} guide', { guide: t(guide.name) })} (<span class="ltr">${escapeHtml(guide.source)}</span>).</p>
  ${ranked.length ? `<h2>${e('All categories')}</h2><table><tr><th>${e('Category')}</th><th>${e('Score')}</th></tr>${ranked.map(score => `<tr><td>${e(classMeaning(score.label, result.track).name)}</td><td>${(score.value * 100).toFixed(1)}%</td></tr>`).join('')}</table>` : ''}
  ${checks.length ? `<h2>${e('Image checks')}</h2><ul>${checks.map(item => `<li>${e(item.message)}</li>`).join('')}</ul>` : ''}
  ${note ? `<h2>${e('Your note')}</h2><p>${escapeHtml(note)}</p>` : ''}
  <h2>${e('About the model')}</h2><p class="muted"><span class="ltr">${escapeHtml(result.model_version)} · ${escapeHtml(result.target)}</span>. ${e('Runtime {runtime}.', { runtime: result.runtime ?? t('not reported') })} ${result.model_info ? e('Licence: {license}.', { license: result.model_info.license }) + ' ' + e('Evaluation: {reference}', { reference: result.model_info.evaluation_reference }) : ''}</p>
  <footer>${e('Image fingerprint (SHA-256):')} <span class="ltr">${escapeHtml(result.input_sha256)}</span><br>${e('Generated by HumanTwin, a university research and education project. Bring this report to a qualified clinician; do not use it to make treatment decisions.')}</footer>
  </body></html>`
}

/** Open the browser's print dialog for the report (choose “Save as PDF”). Uses a hidden frame, no pop-up. */
export function printReport(html: string) {
  const frame = document.createElement('iframe')
  frame.setAttribute('aria-hidden', 'true')
  frame.style.cssText = 'position:fixed;right:0;bottom:0;width:0;height:0;border:0;visibility:hidden'
  document.body.appendChild(frame)
  const finish = () => setTimeout(() => frame.remove(), 1000)
  frame.onload = () => {
    const view = frame.contentWindow
    if (!view) { finish(); return }
    view.addEventListener('afterprint', finish)
    view.focus(); view.print()
    setTimeout(finish, 60_000)
  }
  frame.srcdoc = html
}
