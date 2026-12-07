/**
 * Draws the installable-app icons in public/brand/ from the HumanTwin mark.
 * Run after changing public/brand/humantwin-mark.svg: node scripts/make-app-icons.mjs
 * Needs Google Chrome (the same browser the end-to-end tests use).
 */
import fs from 'node:fs/promises'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { chromium } from '@playwright/test'

const brand = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../public/brand')
const mark = await fs.readFile(path.join(brand, 'humantwin-mark.svg'), 'utf8')

// "Maskable" icons are cut to a circle or other shape by the phone, so the people sit inside the
// central safe circle (radius 40%) and the background fills the whole square.
const maskable = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 64 64" fill="none">
<defs><linearGradient id="bg" x1="0" y1="0" x2="64" y2="64" gradientUnits="userSpaceOnUse"><stop stop-color="#1E4672"/><stop offset="1" stop-color="#0B1728"/></linearGradient>
<clipPath id="square"><rect width="64" height="64"/></clipPath></defs>
<rect width="64" height="64" fill="url(#bg)"/>
<g clip-path="url(#square)"><g transform="translate(32 32) scale(.78) translate(-32 -32)">
<path d="M45.6 18 48.4 15.2" stroke="#5AA5F0" stroke-width="2.2" stroke-linecap="round"/><circle cx="40" cy="24" r="6.5" stroke="#43CBE8" stroke-width="3"/>
<path d="M28 90V51c0-9.5 5.4-15.5 12-15.5S52 41.5 52 51v39" stroke="#43CBE8" stroke-width="3"/><circle cx="24" cy="24" r="7" fill="#F4F8FC"/>
<path d="M11 90V51c0-10 5.8-16 13-16s13 6 13 16v39z" fill="#F4F8FC"/><circle cx="51" cy="12.5" r="4.2" fill="#5AA5F0"/></g></g></svg>`

const icons = [
  { file: 'icon-192.png', size: 192, svg: mark },
  { file: 'icon-512.png', size: 512, svg: mark },
  { file: 'icon-maskable-512.png', size: 512, svg: maskable },
  // iOS rounds the corners itself and shows transparent corners as black, so it gets the full square.
  { file: 'apple-touch-icon.png', size: 180, svg: maskable },
]

const browser = await chromium.launch({ channel: 'chrome', headless: true })
try {
  for (const icon of icons) {
    const page = await browser.newPage({ viewport: { width: icon.size, height: icon.size } })
    const svg = icon.svg.replace('<svg ', `<svg width="${icon.size}" height="${icon.size}" `)
    await page.setContent(`<!doctype html><style>html,body{margin:0;background:transparent}svg{display:block}</style>${svg}`)
    await page.screenshot({ path: path.join(brand, icon.file), omitBackground: true })
    await page.close()
    console.log(`wrote public/brand/${icon.file} (${icon.size}x${icon.size})`)
  }
} finally {
  await browser.close()
}
