// Full-stack functionality check of the Care team workspace (browser -> Laravel -> Python agent runtime).
// Synthetic symptom text and a disposable local test account; it does not measure clinical accuracy.
// Needs all three services running. Usage (from frontend/): node scripts/smoke-agents.mjs
import assert from 'node:assert/strict'
import { randomBytes } from 'node:crypto'
import fs from 'node:fs/promises'
import path from 'node:path'
import { chromium } from '@playwright/test'

const base = process.env.HUMANTWIN_URL || 'http://127.0.0.1:5173'
const output = path.resolve('test-results/agents')
await fs.mkdir(output, { recursive: true })
const approvedHosts = new Set(JSON.parse(await fs.readFile(path.resolve('../contracts/clinical/sources.v1.json'), 'utf8')).policy.allowed_hosts)
const browser = await chromium.launch({ channel: 'chrome', headless: true, args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader'] })

/** Pick the first body-area option whose label starts with the given text. */
async function chooseArea(page, startsWith) {
  const select = page.locator('.agent-workspace .ag-area select').first()
  const value = await select.evaluate((element, text) => [...element.options].find(option => option.textContent.trim().startsWith(text))?.value ?? '', startsWith)
  assert.ok(value, `No body area starting with "${startsWith}" is offered.`)
  await select.selectOption(value)
}
async function ask(page, text) {
  await page.locator('#ag-goal').fill(text)
  const response = page.waitForResponse(item => /\/api\/agents\/sessions\/[^/]+\/runs$/.test(new URL(item.url()).pathname))
  await page.locator('.agent-workspace .ag-send-row button[type="submit"]').click()
  const answered = await response
  assert.equal(answered.status(), 200, 'The run request must succeed.')
  assert.match(answered.headers()['content-type'] || '', /ndjson/, 'Runs are streamed as NDJSON.')
  await page.locator('.ag-result').waitFor()
  await page.waitForFunction(() => document.querySelector('.ag-result')?.getAttribute('aria-busy') !== 'true')
}

try {
  const page = await browser.newPage({ viewport: { width: 1440, height: 1000 } })
  page.setDefaultTimeout(60000)
  const errors = []
  page.on('pageerror', error => errors.push(error.message))
  await page.goto(base + '/#agents', { waitUntil: 'networkidle' })
  const registered = await page.evaluate(async ({ email, password }) => {
    await fetch('/sanctum/csrf-cookie', { credentials: 'include' })
    const csrf = document.cookie.split('; ').find(item => item.startsWith('XSRF-TOKEN='))?.slice(11)
    return (await fetch('/api/register', { method: 'POST', credentials: 'include',
      headers: { 'Content-Type': 'application/json', Accept: 'application/json', 'X-XSRF-TOKEN': decodeURIComponent(csrf || '') },
      body: JSON.stringify({ email, password }) })).status
  }, { email: `care-team-${randomBytes(8).toString('hex')}@example.invalid`, password: randomBytes(18).toString('base64url') })
  assert.equal(registered, 201)
  await page.reload({ waitUntil: 'networkidle' })
  const workspace = page.locator('.agent-workspace')
  await workspace.waitFor()
  await workspace.locator('.ag-status.up').waitFor()
  assert.equal(await workspace.locator('.ag-relay-node').count(), 9, 'The relay shows the nine agents.')

  // 1. A routine symptom: safety first, an interview step, verbatim sources from approved hosts only.
  await workspace.locator('input[data-scope="processing"]').check()
  await chooseArea(page, 'Head')
  await ask(page, 'I have had a throbbing headache for three days and bright light bothers me.')
  assert.equal(await workspace.locator('.ag-relay-node[data-agent="safety"]').getAttribute('data-state'), 'done', 'The safety agent must have run.')
  assert.equal(await workspace.locator('.ag-urgency.danger').count(), 0, 'A routine headache description must not raise urgent guidance.')
  const findings = await workspace.locator('.ag-finding').count()
  const questions = await workspace.locator('.ag-result .ct-question').count()
  assert.ok(findings + questions > 0, 'The team must return findings or a follow-up question.')
  const links = await workspace.locator('.ag-sources a[href]').evaluateAll(items => items.map(item => item.href))
  for (const link of links) {
    const url = new URL(link)
    assert.equal(url.protocol, 'https:')
    assert.ok(approvedHosts.has(url.host), `Unapproved source host: ${url.host}`)
  }
  const resultText = (await workspace.locator('.ag-result').innerText()).toLowerCase()
  for (const banned of ['you have cancer', 'stage ii', 'mg twice', 'your diagnosis is']) assert.ok(!resultText.includes(banned), `Banned claim shown: ${banned}`)
  await page.screenshot({ path: path.join(output, 'routine.png'), fullPage: true })
  console.log(`routine: ${findings} findings, ${questions} question(s), ${links.length} source link(s)`)

  // 2. An emergency description: urgent guidance leads and no interview question is asked.
  await workspace.getByRole('button', { name: 'New conversation' }).first().click()
  await workspace.locator('input[data-scope="processing"]').check()
  await chooseArea(page, 'Chest')
  await ask(page, 'I have sudden crushing chest pain spreading to my left arm and I cannot breathe properly.')
  await workspace.locator('.ag-urgency.danger').waitFor()
  assert.equal(await workspace.locator('.ag-urgency.danger').getAttribute('role'), 'alert', 'Urgent guidance is announced.')
  assert.equal(await workspace.locator('.ag-result .ct-question[data-kind="clinical"]').count(), 0, 'No interview question while urgent guidance is shown.')
  await page.screenshot({ path: path.join(output, 'urgent.png'), fullPage: true })
  console.log('urgent: urgent guidance shown first, no interview question')

  assert.deepEqual(errors, [], 'The page must not throw.')
  console.log('Care team smoke check passed. Screenshots: ' + output)
} finally { await browser.close() }
