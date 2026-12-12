// Real local-model workflow check with public/synthetic inputs; not diagnostic validation.
import assert from 'node:assert/strict'
import { randomBytes } from 'node:crypto'
import fs from 'node:fs/promises'
import path from 'node:path'
import { chromium, expect } from '@playwright/test'

const base = process.env.HUMANTWIN_EYE_URL || 'http://127.0.0.1:5173'
const directory = path.resolve('../ai-service/training-data/cancer-localization-public')
const cohort = JSON.parse(await fs.readFile(path.join(directory, 'cohort.json'), 'utf8'))
const reference = cohort.records.find(item => item.split === 'validation' && item.category === 'benign')
const output = path.resolve('test-results/cancer-auto-review')
await fs.mkdir(output, { recursive: true })
const browser = await chromium.launch({ channel: 'chrome', headless: true, args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader'] })
try {
  const page = await browser.newPage({ viewport: { width: 1440, height: 1100 } })
  page.setDefaultTimeout(45000)
  const errors = [], classifyRequests = [], typeRequests = []
  page.on('pageerror', error => errors.push(error.message))
  page.on('request', request => {
    if (request.method() !== 'POST') return
    if (request.url().endsWith('/api/cancer/analyze')) classifyRequests.push(request.url())
    if (request.url().endsWith('/api/cancer/image-type/identify')) typeRequests.push(request.url())
  })
  await page.goto(base + '/#cancer', { waitUntil: 'networkidle' })
  const registered = await page.evaluate(async ({ email, password }) => {
    await fetch('/sanctum/csrf-cookie', { credentials: 'include' })
    const csrf = document.cookie.split('; ').find(item => item.startsWith('XSRF-TOKEN='))?.slice(11)
    return (await fetch('/api/register', { method: 'POST', credentials: 'include',
      headers: { 'Content-Type': 'application/json', Accept: 'application/json', 'X-XSRF-TOKEN': decodeURIComponent(csrf || '') },
      body: JSON.stringify({ email, password }) })).status
  }, { email: `auto-review-${randomBytes(8).toString('hex')}@example.invalid`, password: randomBytes(18).toString('base64url') })
  assert.equal(registered, 201)
  await page.reload({ waitUntil: 'networkidle' })
  await page.getByLabel('Choose an image file', { exact: true }).setInputFiles(path.join(directory, reference.image))
  const preview = await page.locator('.cw-preview img').getAttribute('src')
  assert.equal(typeRequests.length, 0, 'Attaching a photo must not send it to a model before permission.')
  await page.getByLabel('I understand this is a research tool and cannot diagnose cancer.', { exact: true }).check()
  await page.getByLabel(/I allow the local research models/).check()
  const typeResponse = page.waitForResponse(response => response.url().endsWith('/api/cancer/image-type/identify'))
  await page.getByRole('button', { name: 'AI: recognize image type', exact: true }).click()
  const identified = await typeResponse
  assert.equal(identified.status(), 200)
  const kind = await identified.json()
  assert.equal(kind.cancer_diagnosis, null); assert.equal(kind.stage, null); assert.equal(kind.grade, null)
  assert.equal(classifyRequests.length, 0, 'Image-kind recognition must not silently run cancer inference.')
  if (kind.outcome === 'uncertain') await page.getByRole('button', { name: 'Confirm breast ultrasound', exact: true }).click()
  else {
    assert.equal(kind.suggested_modality, 'breast_ultrasound')
    await page.getByLabel(/This is a breast ultrasound/).check()
  }
  await expect(page.locator('.cw-step-upload h2')).toContainText('breast')
  assert.equal(await page.locator('.cw-preview img').getAttribute('src'), preview, 'Routing must preserve the original prepared image.')
  const classification = page.waitForResponse(response => response.url().endsWith('/api/cancer/analyze'))
  const outline = page.waitForResponse(response => response.url().endsWith('/api/cancer/localization/analyze'))
  await page.getByRole('button', { name: 'Analyse image', exact: true }).click()
  assert.equal((await classification).status(), 200)
  assert.equal((await outline).status(), 200)
  await expect(page.locator('.cw-region-frame svg.region-overlay')).toBeVisible()
  await expect(page.locator('.cw-clinical-review')).toContainText('Cancer stage: not determined')
  await expect(page.locator('.cw-clinical-review')).toContainText('Tumour grade: not determined')
  await page.locator('.cw-result').screenshot({ path: path.join(output, 'real-public-ultrasound-review.png') })
  const downloadPromise = page.waitForEvent('download')
  await page.getByRole('button', { name: 'Research data (JSON)', exact: true }).click()
  const download = await downloadPromise
  const exported = JSON.parse(await fs.readFile(await download.path(), 'utf8'))
  assert.equal(exported.clinical_review.stage.value, null)
  assert.equal(exported.clinical_review.grade.value, null)
  assert.equal(exported.clinical_review.cancer_type.confirmed, false)
  assert.equal(exported.localization.outcome, 'regions-proposed')
  await page.setViewportSize({ width: 390, height: 844 })
  assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 2))
  const chart = Buffer.from(await page.evaluate(() => {
    const canvas = document.createElement('canvas'); canvas.width = 640; canvas.height = 400
    const ctx = canvas.getContext('2d'); ctx.fillStyle = '#fff'; ctx.fillRect(0, 0, 640, 400)
    ctx.fillStyle = '#16324b'; ctx.font = 'bold 28px sans-serif'; ctx.fillText('Monthly sales chart', 60, 55)
    for (let index = 0; index < 6; index++) { ctx.fillStyle = ['#24a685', '#6388ea', '#db79aa'][index % 3]; ctx.fillRect(65 + index * 85, 330 - index * 32, 48, 40 + index * 32) }
    ctx.strokeStyle = '#20364d'; ctx.beginPath(); ctx.moveTo(45, 90); ctx.lineTo(45, 370); ctx.lineTo(605, 370); ctx.stroke()
    return canvas.toDataURL('image/png').split(',')[1]
  }), 'base64')
  await page.getByLabel('Choose an image file', { exact: true }).setInputFiles({ name: 'synthetic-sales-chart.png', mimeType: 'image/png', buffer: chart })
  await page.getByLabel('I understand this is a research tool and cannot diagnose cancer.', { exact: true }).check()
  await page.getByLabel(/I allow the local research models/).check()
  const unrelatedResponse = page.waitForResponse(response => response.url().endsWith('/api/cancer/image-type/identify'))
  await page.getByRole('button', { name: 'AI: recognize image type', exact: true }).click()
  const unrelated = await (await unrelatedResponse).json()
  assert.notEqual(unrelated.outcome, 'suggestion', 'An unrelated chart must not be selected as a supported medical image.')
  await expect(page.getByRole('button', { name: 'Analyse image', exact: true })).toBeDisabled()
  assert.equal(classifyRequests.length, 1)
  assert.deepEqual(errors, [])
  console.log(JSON.stringify({ passed: true, medicalImageTypeOutcome: kind.outcome, unrelatedImageOutcome: unrelated.outcome,
    checked: ['permission before image processing', 'learned image-kind suggestions', 'human confirmation of ambiguous type', 'single-upload classification and real mask', 'stage and grade remain undetermined', 'structured export', 'unrelated image not forced to cancer', 'mobile layout', 'no browser errors'] }))
} finally { await browser.close() }
