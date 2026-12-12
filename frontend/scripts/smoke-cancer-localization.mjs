// Browser integration with a public validation image, not a medical accuracy test.
import assert from 'node:assert/strict'
import { randomBytes } from 'node:crypto'
import fs from 'node:fs/promises'
import path from 'node:path'
import { chromium, expect } from '@playwright/test'

const base = process.env.HUMANTWIN_EYE_URL || 'http://127.0.0.1:5173'
const dataset = path.resolve('../ai-service/training-data/cancer-localization-public')
const cohort = JSON.parse(await fs.readFile(path.join(dataset, 'cohort.json'), 'utf8'))
const reference = cohort.records.find(item => item.split === 'validation' && item.category === 'benign')
assert.ok(reference, 'Prepare the public BUSI cohort before this real-model integration check.')
const output = path.resolve('test-results/cancer-localization')
await fs.mkdir(output, { recursive: true })
const browser = await chromium.launch({ channel: process.env.HUMANTWIN_BROWSER_CHANNEL || 'chrome', headless: true,
  args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader'] })
try {
  const page = await browser.newPage({ viewport: { width: 1440, height: 1000 } })
  page.setDefaultTimeout(30000)
  const errors = []
  page.on('pageerror', error => errors.push(error.message))
  await page.goto(base + '/#cancer', { waitUntil: 'networkidle' })
  const identity = randomBytes(8).toString('hex')
  const status = await page.evaluate(async ({ email, password }) => {
    await fetch('/sanctum/csrf-cookie', { credentials: 'include' })
    const csrf = document.cookie.split('; ').find(item => item.startsWith('XSRF-TOKEN='))?.slice(11)
    const response = await fetch('/api/register', { method: 'POST', credentials: 'include',
      headers: { 'Content-Type': 'application/json', Accept: 'application/json', 'X-XSRF-TOKEN': decodeURIComponent(csrf || '') },
      body: JSON.stringify({ email, password }) })
    return response.status
  }, { email: `localizer-check-${identity}@example.invalid`, password: randomBytes(18).toString('base64url') })
  assert.equal(status, 201, 'Disposable local test registration must succeed.')
  await page.reload({ waitUntil: 'networkidle' })
  await page.getByRole('tab', { name: 'Locate lesions & cells' }).click()
  await expect(page.locator('.cl-registry button').filter({ hasText: 'Breast ultrasound' })).toContainText('Research outline model ready')
  await page.getByLabel('Choose image for localization').setInputFiles(path.join(dataset, reference.image))
  await expect(page.locator('.cl-image img')).toBeVisible()
  for (const checkbox of await page.locator('.cl-permissions input').all()) await checkbox.check()
  const responsePromise = page.waitForResponse(response => response.url().endsWith('/api/cancer/localization/analyze') && response.request().method() === 'POST')
  await page.getByRole('button', { name: 'Locate regions', exact: true }).click()
  const response = await responsePromise
  assert.equal(response.status(), 200)
  const result = await response.json()
  assert.equal(result.outcome, 'regions-proposed', 'The installed model should propose an outline for this public functionality reference.')
  assert.equal(result.cancer_confirmed, false)
  await expect(page.locator('.cl-result')).toContainText('A region is proposed for review')
  await expect(page.locator('.cl-image svg.region-overlay')).toBeVisible()
  await page.getByRole('button', { name: 'Original', exact: true }).click()
  await expect(page.locator('.cl-image svg.region-overlay')).toBeHidden()
  await page.getByRole('button', { name: 'Filled mask', exact: true }).click()
  await expect(page.locator('.cl-image svg.region-overlay')).toBeVisible()
  await page.locator('.cl-viewer').screenshot({ path: path.join(output, 'public-busi-mask.png') })
  const skinDataset = path.resolve('../ai-service/training-data/cancer-localization-isic2016')
  const skinCohort = JSON.parse(await fs.readFile(path.join(skinDataset, 'cohort.json'), 'utf8'))
  const skinReference = skinCohort.records.find(item => item.split === 'validation')
  await page.locator('.cl-registry button').filter({ hasText: 'Skin dermoscopy' }).click()
  await expect(page.locator('.cl-registry button').filter({ hasText: 'Skin dermoscopy' })).toContainText('Research outline model ready')
  await page.getByLabel('Choose image for localization').setInputFiles(path.join(skinDataset, skinReference.image))
  await expect(page.locator('.cl-image img')).toBeVisible()
  for (const checkbox of await page.locator('.cl-permissions input').all()) await checkbox.check()
  const skinResponsePromise = page.waitForResponse(response => response.url().endsWith('/api/cancer/localization/analyze') && response.request().method() === 'POST')
  await page.getByRole('button', { name: 'Locate regions', exact: true }).click()
  const skinResponse = await skinResponsePromise
  assert.equal(skinResponse.status(), 200)
  const skinResult = await skinResponse.json()
  assert.equal(skinResult.modality, 'dermoscopy')
  assert.equal(skinResult.outcome, 'regions-proposed')
  await expect(page.locator('.cl-result')).toContainText('A region is proposed for review')
  await expect(page.locator('.cl-image svg.region-overlay')).toBeVisible()
  await page.locator('.cl-viewer').screenshot({ path: path.join(output, 'public-isic-outline.png') })
  await page.locator('.cl-registry button').filter({ hasText: 'H&E tissue microscopy' }).click()
  await expect(page.locator('.cl-controls')).toContainText('No supervised outline model is installed')
  await expect(page.locator('.cl-controls').getByRole('button', { name: 'Locate regions', exact: true })).toBeDisabled()
  await expect(page.locator('.cl-image img')).toHaveCount(0)
  await page.setViewportSize({ width: 390, height: 844 })
  assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 2), 'Mobile layout must fit the viewport.')
  await page.screenshot({ path: path.join(output, 'mobile-localization.png'), fullPage: true })
  assert.deepEqual(errors, [])
  console.log(JSON.stringify({ passed: true, realModels: [result.modality, skinResult.modality],
    checked: ['local auth and consent', 'two real supervised models', 'original/mask controls', 'untrained microscopy disabled', 'image cleared on modality change', 'mobile layout', 'no browser runtime errors'] }))
} finally { await browser.close() }
