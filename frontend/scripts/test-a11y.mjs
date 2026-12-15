// Automatic accessibility check (axe-core, WCAG 2.1 A and AA).
//
// Serves the already-built app (`npm run build` first) with `vite preview` on a free port, opens every page in
// the light and dark themes and a set of pages in Arabic (right-to-left), and fails when axe reports a
// `serious` or `critical` violation. Moderate and minor findings are printed but do not fail the run.
// The 3D canvases are not excluded: axe does not read canvas pixels, and the labels, buttons and text around
// each viewer are ordinary DOM that it checks like any other.
//
// Options (environment variables):
//   A11Y_PAGES=cancer,dental   only check these page ids
//   A11Y_RUNS=light,dark,ar    only these runs (default: all)
//   A11Y_CONCURRENCY=3         page views checked at the same time (default: up to 3, one fewer than the CPUs)
//   A11Y_JSON=path.json        also write every violation, with all affected selectors, to this file
//   HUMANTWIN_BROWSER_CHANNEL  browser channel; defaults to installed Chrome on Windows, Playwright Chromium elsewhere
import { AxeBuilder } from '@axe-core/playwright'
import { chromium } from '@playwright/test'
import { spawn } from 'node:child_process'
import fs from 'node:fs'
import net from 'node:net'
import os from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const frontend = fileURLToPath(new URL('..', import.meta.url))
const failingImpacts = new Set(['serious', 'critical'])
const impactOrder = ['critical', 'serious', 'moderate', 'minor']
const tags = ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa']

// Sidebar order (src/components/AppSidebar.vue). Used to open the pages that have no URL hash and to confirm
// that the intended view is the active one, whatever the language.
const sidebar = ['Overview', 'Body explorer', 'Clinical assistant', 'Care team', 'Dental studio', 'Patient twin', 'Health dashboard', 'Cancer research', 'Cell Strike', 'Triage game', 'Surgery game', 'Twin simulator', 'Assessments', 'History', 'Settings']
// Dental studio mode tabs, in order (src/dental/DentalWorkspace.vue).
const dentalTabs = ['pain', 'braces', 'cases', 'research']

// `hash` pages load straight from the URL; `open` pages have no hash and are opened from the sidebar, starting on
// the triage game because the default view (the 3D body explorer) would otherwise load its models first.
const openFrom = '#triage'
const pages = [
  { id: 'body', hash: '', nav: 'Body explorer', ready: '.viewer-panel' },
  { id: 'eye', hash: '#eye', nav: 'Body explorer', ready: '[data-testid="eye-workspace"]' },
  { id: 'overview', open: 'Overview', nav: 'Overview', ready: '.overview-hero' },
  { id: 'assistant', hash: '#assistant', nav: 'Clinical assistant', ready: '.clinical-workspace:not(.agent-workspace)' },
  { id: 'agents', hash: '#agents', nav: 'Care team', ready: '.agent-workspace' },
  { id: 'dental', hash: '#dental', nav: 'Dental studio', ready: '.dental-workspace', dental: 'pain' },
  { id: 'orthodontics', hash: '#orthodontics', nav: 'Dental studio', ready: '.dental-workspace', dental: 'braces' },
  { id: 'dental-cases', hash: '#dental-cases', nav: 'Dental studio', ready: '.dental-workspace', dental: 'cases' },
  { id: 'dental-data', hash: '#dental-data', nav: 'Dental studio', ready: '.dental-workspace', dental: 'research' },
  { id: 'twin', hash: '#twin', nav: 'Patient twin', ready: '.patient-twin' },
  { id: 'dashboard', hash: '#dashboard', nav: 'Health dashboard', ready: '.hd-root' },
  { id: 'cancer', hash: '#cancer', nav: 'Cancer research', ready: '.cancer-workspace' },
  { id: 'game', hash: '#game', nav: 'Cell Strike', ready: '.cell-strike' },
  { id: 'triage', hash: '#triage', nav: 'Triage game', ready: '.triage-game' },
  { id: 'surgery', hash: '#surgery', nav: 'Surgery game', ready: '.surgery-game' },
  { id: 'sim', hash: '#sim', nav: 'Twin simulator', ready: '.sim-game' },
  { id: 'assessments', open: 'Assessments', nav: 'Assessments', ready: '.history-toolbar' },
  { id: 'history', open: 'History', nav: 'History', ready: '.cw-history' },
  { id: 'settings', open: 'Settings', nav: 'Settings', ready: '.settings-panel' },
]
const runs = [
  { id: 'light', theme: 'light', locale: 'en' },
  { id: 'dark', theme: 'dark', locale: 'en' },
  // Right-to-left layout and Arabic text, on the pages with the most custom layout.
  { id: 'ar', theme: 'light', locale: 'ar', pages: ['body', 'overview', 'assistant', 'dental', 'cancer', 'dashboard', 'game', 'triage', 'sim'] },
]

const listFilter = value => value ? new Set(value.split(',').map(item => item.trim()).filter(Boolean)) : null
const onlyPages = listFilter(process.env.A11Y_PAGES)
const onlyRuns = listFilter(process.env.A11Y_RUNS)
const concurrency = Math.max(1, Number(process.env.A11Y_CONCURRENCY) || Math.min(3, os.availableParallelism() - 1))

function freePort() {
  return new Promise((resolve, reject) => {
    const server = net.createServer()
    server.unref()
    server.on('error', reject)
    server.listen(0, '127.0.0.1', () => { const { port } = server.address(); server.close(() => resolve(port)) })
  })
}

async function startPreview() {
  if (!fs.existsSync(path.join(frontend, 'dist', 'index.html'))) throw new Error('dist/index.html is missing. Run `npm run build` first.')
  const port = await freePort()
  const vite = path.join(frontend, 'node_modules', 'vite', 'bin', 'vite.js')
  const child = spawn(process.execPath, [vite, 'preview', '--host', '127.0.0.1', '--port', String(port), '--strictPort'], { cwd: frontend, stdio: ['ignore', 'pipe', 'pipe'] })
  let log = ''
  child.stdout.on('data', chunk => { log += chunk })
  child.stderr.on('data', chunk => { log += chunk })
  const url = `http://127.0.0.1:${port}`
  const deadline = Date.now() + 30_000
  while (Date.now() < deadline) {
    if (child.exitCode !== null) throw new Error(`vite preview exited early:\n${log}`)
    try { if ((await fetch(url)).ok) return { url, child } } catch { /* not listening yet */ }
    await new Promise(resolve => setTimeout(resolve, 250))
  }
  child.kill()
  throw new Error(`vite preview did not start on ${url}:\n${log}`)
}

/** Wait until the view has rendered: its root is visible, requests have settled and nothing is animating. */
async function settle(page, selector) {
  await page.locator(selector).first().waitFor({ state: 'visible', timeout: 60_000 })
  await page.waitForLoadState('networkidle', { timeout: 15_000 }).catch(() => { /* 3D assets may keep streaming; carry on */ })
  await page.evaluate(() => document.fonts.ready)
  await page.waitForFunction(() => document.getAnimations().every(animation => animation.playState !== 'running' || animation.effect?.getComputedTiming().iterations === Infinity), null, { timeout: 5_000 }).catch(() => {})
  await page.waitForTimeout(400)
}

async function checkPage(context, base, run, spec) {
  const page = await context.newPage()
  const errors = []
  page.on('pageerror', error => errors.push(error.message))
  const started = Date.now()
  await page.goto(`${base}/${spec.hash ?? openFrom}`, { waitUntil: 'domcontentloaded' })
  await page.locator('.sidebar .nav-link').first().waitFor({ timeout: 60_000 })
  if (spec.open) await page.locator('.sidebar .nav-link').nth(sidebar.indexOf(spec.open)).click()
  await settle(page, spec.ready)

  // Confirm the intended view is showing (a stale hash or a failed async chunk would silently test the wrong page).
  const state = await page.evaluate(() => ({
    theme: document.documentElement.dataset.theme,
    dir: document.documentElement.dir,
    active: [...document.querySelectorAll('.sidebar .nav-link')].findIndex(link => link.getAttribute('aria-current') === 'page'),
    dental: [...document.querySelectorAll('.dental-mode-tabs button')].findIndex(button => button.getAttribute('aria-pressed') === 'true'),
  }))
  const problems = []
  if (state.theme !== run.theme) problems.push(`theme is "${state.theme}", expected "${run.theme}"`)
  if (state.dir !== (run.locale === 'en' ? 'ltr' : 'rtl')) problems.push(`document direction is "${state.dir}"`)
  if (state.active !== sidebar.indexOf(spec.nav)) problems.push(`active page is "${sidebar[state.active]}", expected "${spec.nav}"`)
  if (spec.dental && state.dental !== dentalTabs.indexOf(spec.dental)) problems.push(`dental mode is "${dentalTabs[state.dental]}", expected "${spec.dental}"`)
  if (problems.length) throw new Error(problems.join('; '))

  const loaded = Date.now()
  const results = await new AxeBuilder({ page }).withTags(tags).analyze()
  const seconds = ms => `${(ms / 1000).toFixed(1)} s`
  return { violations: results.violations, errors, timing: `load ${seconds(loaded - started)}, axe ${seconds(Date.now() - loaded)}` }
}

function summarize(violations) {
  return violations
    .map(violation => ({ id: violation.id, impact: violation.impact ?? 'minor', count: violation.nodes.length, example: violation.nodes[0]?.target.join(' ') ?? '', help: violation.help, selectors: violation.nodes.map(node => node.target.join(' ')) }))
    .sort((a, b) => impactOrder.indexOf(a.impact) - impactOrder.indexOf(b.impact) || a.id.localeCompare(b.id))
}

const { url: base, child: server } = await startPreview()
const channel = process.env.HUMANTWIN_BROWSER_CHANNEL || (process.platform === 'win32' ? 'chrome' : undefined)
// Software WebGL so the 3D viewers render in headless CI as they do in the other browser smoke tests.
const browser = await chromium.launch({ channel, headless: true, args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader'] })

const tasks = runs
  .filter(run => !onlyRuns || onlyRuns.has(run.id))
  .flatMap(run => pages.filter(spec => (!onlyPages || onlyPages.has(spec.id)) && (!run.pages || run.pages.includes(spec.id))).map(spec => ({ run, spec })))
const outcomes = new Array(tasks.length)
let printed = 0
let failures = 0
let blocked = 0

/** Check one page view in a fresh browser context, so no page inherits storage or state from another. */
async function check({ run, spec }) {
  const context = await browser.newContext({ viewport: { width: 1440, height: 1000 }, reducedMotion: 'reduce', locale: run.locale === 'en' ? 'en-GB' : run.locale })
  try {
    await context.addInitScript(([theme, locale]) => { try { localStorage.setItem('humantwin.theme', theme); localStorage.setItem('humantwin.locale', locale) } catch {} }, [run.theme, run.locale])
    // No backend in this check: answer API calls the way an offline Laravel API would, so pages show their
    // signed-out guest state, and nothing reaches a server another checkout may have running on port 8000.
    await context.route(/\/(api|sanctum)\//, route => route.fulfill({ status: 503, contentType: 'application/json', body: JSON.stringify({ message: 'The API is offline in the accessibility check.' }) }))
    const { violations, errors, timing } = await checkPage(context, base, run, spec)
    return { run: run.id, page: spec.id, violations: summarize(violations), pageErrors: errors, timing }
  } catch (error) {
    return { run: run.id, page: spec.id, error: error.message }
  } finally {
    await context.close()
  }
}

/** Print finished results in the fixed run/page order, whatever order the workers finish them in. */
function flush() {
  while (printed < tasks.length && outcomes[printed]) {
    const { run, spec } = tasks[printed]
    const outcome = outcomes[printed]
    if (printed === 0 || tasks[printed - 1].run !== run) console.log(`\n== ${run.id} (theme ${run.theme}, language ${run.locale})`)
    printed++
    const label = `${run.id}/${spec.id}`
    if (outcome.error) {
      blocked++
      console.log(`FAIL ${label} - could not be checked: ${outcome.error.split('\n')[0]}`)
      continue
    }
    const serious = outcome.violations.filter(row => failingImpacts.has(row.impact))
    failures += serious.length
    console.log(`${serious.length ? 'FAIL' : 'ok  '} ${label}${outcome.violations.length ? '' : ' - no violations'} (${outcome.timing})`)
    for (const row of outcome.violations) console.log(`     ${row.impact.padEnd(8)} ${row.id} x${row.count}  e.g. ${row.example}`)
    for (const error of outcome.pageErrors) console.log(`     (page error) ${error}`)
  }
}

// A few page views at a time: most of the wait is 3D assets loading and software WebGL rendering.
let next = 0
try {
  await Promise.all(Array.from({ length: Math.min(concurrency, tasks.length) }, async () => {
    while (next < tasks.length) {
      const index = next++
      outcomes[index] = await check(tasks[index])
      flush()
    }
  }))
} finally {
  await browser.close()
  server.kill()
}

if (process.env.A11Y_JSON) fs.writeFileSync(process.env.A11Y_JSON, JSON.stringify(outcomes, null, 2))
console.log(`\n${tasks.length - blocked} page views checked; ${failures} serious/critical rule violations; ${blocked} page views could not be checked.`)
if (failures || blocked || !tasks.length) process.exitCode = 1
