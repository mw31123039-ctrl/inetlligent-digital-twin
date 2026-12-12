// Browser check of the Twin simulator (#sim). Needs only the Vite dev server: the simulator runs in the browser.
// Usage: node scripts/smoke-sim.mjs   (HUMANTWIN_URL overrides the address)
import assert from 'node:assert/strict'
import fs from 'node:fs/promises'
import path from 'node:path'
import { AxeBuilder } from '@axe-core/playwright'
import { chromium, expect } from '@playwright/test'

const url = process.env.HUMANTWIN_URL || 'http://127.0.0.1:5173'
const output = path.resolve('test-results/sim')
await fs.mkdir(output, { recursive: true })
const browser = await chromium.launch({ channel: process.env.HUMANTWIN_BROWSER_CHANNEL || (process.platform === 'win32' ? 'chrome' : undefined), headless: true })
const context = await browser.newContext({ viewport: { width: 1600, height: 1000 } })
const page = await context.newPage()
page.setDefaultTimeout(20000)
const errors = []
page.on('pageerror', error => errors.push(error.message))
// The account and history calls go to the Laravel API, which this check does not need: their failures are not the simulator's.
const api = []
page.on('response', response => { if (response.status() >= 400) (new URL(response.url()).pathname.startsWith('/api/') ? api : errors).push(`${response.status()} ${response.url()}`) })
page.on('console', message => { if (message.type() === 'error' && !/Failed to load resource/.test(message.text())) errors.push(message.text()) })
const shot = name => page.screenshot({ path: path.join(output, `${name}.png`), fullPage: true })
const game = page.locator('.sim-game')
// Accessibility (axe, WCAG 2.1 A and AA) of the simulator's own screens: serious and critical findings fail the check.
const a11y = []
async function axe(where) {
  const result = await new AxeBuilder({ page }).include('.sim-game').withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa']).analyze()
  for (const item of result.violations) if (item.impact === 'serious' || item.impact === 'critical') a11y.push(`${where}: ${item.id} (${item.nodes.length}) ${item.nodes[0].target.join(' ')}`)
}

try {
  // Intro
  await page.goto(url + '/#sim')
  await expect(game.getByRole('heading', { name: 'Treat the twin and watch what happens' })).toBeVisible()
  await expect(game.getByRole('radio', { name: /A healthy adult/ })).toBeVisible()
  await expect(game.getByRole('heading', { name: 'Connect your Apple Watch' })).toBeVisible()
  await shot('01-intro')

  // Apple Health: a made-up export in Apple's format makes a personal twin (read in the browser, nothing uploaded)
  const days = Array.from({ length: 12 }, (_, i) => `2026-11-${String(i + 10).padStart(2, '0')}`)
  const record = (type, unit, date, value) => ` <Record type="HKQuantityTypeIdentifier${type}" sourceName="Apple Watch" unit="${unit}" creationDate="${date} 08:00:00 +0300" startDate="${date} 08:00:00 +0300" endDate="${date} 08:00:00 +0300" value="${value}"/>`
  const exportXml = ['<?xml version="1.0" encoding="UTF-8"?>', '<HealthData locale="en_US">', ' <ExportDate value="2026-12-01 09:00:00 +0300"/>',
    ' <Me HKCharacteristicTypeIdentifierDateOfBirth="1996-03-14" HKCharacteristicTypeIdentifierBiologicalSex="HKBiologicalSexMale"/>',
    ...days.flatMap((day, i) => [record('RestingHeartRate', 'count/min', day, 54 + (i % 3)), record('HeartRate', 'count/min', day, 61 + i), record('HeartRate', 'count/min', day, 96 + i)]),
    record('BodyMass', 'kg', days.at(-1), 81.5), record('OxygenSaturation', '%', days.at(-1), 0.97), '</HealthData>'].join('\n')
  const exportFile = path.join(output, 'export.xml')
  await fs.writeFile(exportFile, exportXml)
  let uploads = 0
  page.on('request', request => { if (request.method() !== 'GET' && !new URL(request.url()).pathname.startsWith('/api/')) uploads++ })
  await game.locator('.sm-watch input[type=file]').setInputFiles(exportFile)
  const watch = game.locator('.sm-watch')
  await expect(watch).toContainText('Your twin is ready.')
  await expect(watch.getByRole('row', { name: /^Resting heart rate/ })).toContainText('55 /min')
  await expect(watch.getByRole('row', { name: /^Weight/ })).toContainText('81.5 kg')
  await expect(watch.getByRole('row', { name: /^Age/ })).toContainText('30 years')
  await expect(watch.getByRole('row', { name: /^Blood pressure/ })).toContainText('Average adult')
  await game.getByRole('radio', { name: 'My own twin' }).click()
  await game.getByRole('button', { name: 'Start the case' }).click()
  await expect(game.locator('.sm-patient')).toContainText('Your twin')
  await expect(game.locator('.sm-patient')).toContainText('resting heart rate 55')
  await expect(game.locator('.sm-tile', { hasText: 'Heart rate' })).toContainText(/5[4-7]/)
  await shot('01b-my-twin')
  await game.getByRole('button', { name: 'Leave' }).click()
  await watch.getByRole('button', { name: 'Forget my data' }).click()
  await expect(game.getByRole('radio', { name: 'My own twin' })).toBeDisabled()
  assert.equal(uploads, 0, 'The health export must not be sent anywhere')

  // A severe allergic reaction, guided
  await game.getByRole('radio', { name: /Swollen lips after a cake/ }).click()
  await game.getByRole('button', { name: 'Start the case' }).click()
  await expect(game.locator('.sm-bar')).toContainText('Swollen lips after a cake')
  await game.getByRole('radio', { name: 'Pause' }).click()
  await game.getByRole('button', { name: /Examine the patient/ }).click()
  await game.getByRole('button', { name: 'Do it now' }).click()
  await expect(game.locator('.sm-feedback')).toContainText('rash')
  await expect(game.locator('.sm-found')).toContainText('Severe allergic reaction')
  await expect(game.locator('.sm-next')).toContainText('adrenaline')
  await shot('02-examined')

  // Try adrenaline on a copy first, then give it
  await game.getByRole('tab', { name: 'Medicines' }).click()
  await game.getByRole('button', { name: 'Adrenaline', exact: true }).click()
  await game.getByRole('button', { name: 'Try it on the twin first' }).click()
  const preview = game.locator('.sm-preview')
  await expect(preview.getByRole('columnheader', { name: 'With it' })).toBeVisible()
  await expect(preview.locator('tr.differs').first()).toBeVisible()
  await shot('03-try-first')
  await axe('playing, light')
  await game.getByRole('button', { name: 'Do it now' }).click()
  await expect(game.locator('.sm-feedback')).toContainText('Gave 0.5 mg of Adrenaline')
  await game.getByRole('button', { name: '+5 min' }).click()
  await game.locator('.sm-tile', { hasText: 'Heart rate' }).getByRole('button', { name: /^Why\?/ }).click()
  await expect(game.locator('.sm-why')).toContainText('At rest it is')
  // Crosshair on the trend chart
  const plot = game.locator('.sm-plot')
  await plot.scrollIntoViewIfNeeded()
  const box = await plot.boundingBox()
  await page.mouse.move(box.x + box.width * 0.5, box.y + 40)
  await expect(game.locator('.sm-tip')).toBeVisible()
  await shot('04-treated')
  await page.mouse.move(5, 5)

  // Rewind to the start: the abandoned run stays as a dashed line
  await game.getByRole('button', { name: /Go back to/ }).click()
  await expect(game.locator('.sm-legend')).toContainText('Before you rewound')
  await game.getByRole('button', { name: '+5 min' }).click()
  await shot('05-rewound')

  // Let it run untreated to the end, then the debrief
  for (let i = 0; i < 3 && !(await game.locator('.sm-banner.dead').count()); i++) await game.getByRole('button', { name: '+1 h' }).click()
  await game.getByRole('button', { name: /End the case|Click again/ }).click()
  if (!(await game.locator('.sm-debrief').count())) await game.getByRole('button', { name: /Click again/ }).click()
  await expect(game.locator('.sm-debrief')).toContainText('Score breakdown')
  await expect(game.locator('.sm-debrief')).toContainText('What happens next')
  await shot('06-debrief')
  await axe('debrief')

  // Exam mode: no advice, no "Why?"
  await game.getByRole('button', { name: 'Choose another patient' }).click()
  await game.getByRole('radio', { name: /A cut on the forearm/ }).click()
  await game.getByRole('radio', { name: 'Exam' }).click()
  await game.getByRole('button', { name: 'Start the case' }).click()
  await expect(game.locator('.sm-next')).toHaveCount(0)
  await expect(game.getByRole('button', { name: /^Why\?/ })).toHaveCount(0)
  await game.getByRole('button', { name: 'Leave' }).click()

  // The Operating theatre link: do the stitching by hand
  await game.getByRole('radio', { name: 'Guided' }).click()
  await game.getByRole('button', { name: 'Start the case' }).click()
  await game.getByRole('tab', { name: 'Procedures' }).click()
  await game.getByRole('button', { name: /Stitch the wound closed/ }).click()
  await game.getByRole('button', { name: 'Do it by hand in the Operating theatre' }).click()
  await expect(page.locator('.surgery-game .sg-bar')).toBeVisible()
  await shot('07-theatre')
  await page.getByRole('button', { name: 'Back to the twin without operating' }).click()
  await expect(game.locator('.sm-grid')).toBeVisible()

  // In exam mode: stop the operation early in theatre, and what was left undone comes back to the twin
  await game.getByRole('button', { name: 'Leave' }).click()
  await game.getByRole('radio', { name: 'Exam' }).click()
  await game.getByRole('button', { name: 'Start the case' }).click()
  await game.getByRole('tab', { name: 'Procedures' }).click()
  await game.getByRole('button', { name: /Stitch the wound closed/ }).click()
  await game.getByRole('button', { name: 'Do it by hand in the Operating theatre' }).click()
  await page.getByRole('button', { name: 'Finish', exact: true }).click()
  await page.getByRole('button', { name: 'Click again to finish' }).click()
  await page.getByRole('button', { name: 'Go back to the twin and see what happens' }).click()
  await expect(game.locator('.sm-log')).toContainText('Back from the operating theatre.')
  await game.getByRole('button', { name: 'Leave' }).click()
  await game.getByRole('radio', { name: 'Guided' }).click()
  await game.getByRole('button', { name: 'Start the case' }).click()
  await game.getByRole('tab', { name: 'Procedures' }).click()
  await game.getByRole('button', { name: /Stitch the wound closed/ }).click()

  // Dark theme and Arabic (right-to-left)
  await page.getByRole('button', { name: /Use dark theme/ }).click()
  await game.getByRole('button', { name: /Examine the patient/ }).first().click().catch(() => {})
  await shot('08-dark')
  await axe('playing, dark')
  await page.evaluate(() => localStorage.setItem('humantwin.locale', 'ar'))
  await page.reload()
  await expect(page.locator('html')).toHaveAttribute('dir', 'rtl')
  await page.locator('.sim-game .sm-case').nth(3).click()
  await page.locator('.sim-game .sm-setup .button-primary').click()
  await page.locator('.sim-game .sm-skips button').first().click()
  await page.locator('.sim-game .sm-skips button').first().click()
  await shot('09-arabic')
  await axe('playing, Arabic')
  await page.evaluate(() => { localStorage.removeItem('humantwin.locale'); localStorage.removeItem('humantwin.theme') })

  // A narrow phone screen
  await page.setViewportSize({ width: 390, height: 844 })
  await page.reload()
  await page.locator('.sim-game .sm-setup .button-primary').click()
  await expect(page.locator('.sim-game .sm-grid')).toBeVisible()
  const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)
  assert.ok(overflow <= 1, `The page scrolls sideways on a phone by ${overflow}px`)
  await shot('10-phone')

  assert.deepEqual(a11y, [], 'Accessibility: ' + a11y.join(' | '))
  assert.deepEqual(errors, [], 'Browser errors: ' + errors.join(' | '))
  console.log('Twin simulator smoke check passed. Screenshots: ' + output)
  if (api.length) console.log(`(${api.length} API calls failed because the backend is not running: ${[...new Set(api.map(item => item.replace(/^\d+ https?:\/\/[^/]+/, '')))].join(', ')})`)
} finally {
  await browser.close()
}
