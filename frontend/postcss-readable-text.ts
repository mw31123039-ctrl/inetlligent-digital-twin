/**
 * Build-time readability pass (PostCSS) applied to every stylesheet, including Vue <style> blocks.
 * 1. Enlarges text: each px font size grows by 10% + 1px, capped at +3px, so small labels gain the most.
 * 2. Darkens greyish text colours that are hard to read on white (contrast 2.2–4.5:1) to about 4.6:1 (WCAG AA).
 *    Rules written for the dark theme are left alone, and so is very light text meant for dark backgrounds.
 * Change TEXT_SCALE / TEXT_BOOST_PX below to tune, or remove the plugin from vite.config.ts to switch it off.
 */
/** Minimal shape of a PostCSS declaration (avoids a direct postcss type dependency). */
type Decl = { prop: string; value: string; parent?: { selector?: string } & object; __readable?: boolean }

const TEXT_SCALE = 1.1, TEXT_BOOST_PX = 1, TEXT_MAX_BOOST_PX = 3

const round = (value: number) => Math.round(value * 10) / 10
const biggerPx = (px: number) => round(px + Math.min(TEXT_MAX_BOOST_PX, px * (TEXT_SCALE - 1) + TEXT_BOOST_PX))
const scaleSizes = (value: string) => value
  .replace(/(^|[\s(,])(\d*\.?\d+)px\b/g, (_: string, lead: string, n: string) => `${lead}${biggerPx(Number(n))}px`)
  .replace(/(^|[\s(,])(\d*\.?\d+)rem\b/g, (_: string, lead: string, n: string) => `${lead}${round(biggerPx(Number(n) * 16) / 16 * 100) / 100}rem`)

const toRgb = (hex: string) => {
  let h = hex.slice(1)
  if (h.length === 3 || h.length === 4) h = [...h].map(c => c + c).join('')
  return { rgb: [0, 2, 4].map(i => parseInt(h.slice(i, i + 2), 16)), alpha: h.length === 8 ? h.slice(6) : '' }
}
const channel = (c: number) => { c /= 255; return c <= .03928 ? c / 12.92 : ((c + .055) / 1.055) ** 2.4 }
const luminance = ([r, g, b]: number[]) => .2126 * channel(r) + .7152 * channel(g) + .0722 * channel(b)
const contrastOnWhite = (rgb: number[]) => 1.05 / (luminance(rgb) + .05)
const saturation = (rgb: number[]) => { const max = Math.max(...rgb), min = Math.min(...rgb); return max === 0 ? 0 : (max - min) / max }
const toHex = (rgb: number[]) => '#' + rgb.map(c => Math.round(c).toString(16).padStart(2, '0')).join('')

function readableColour(hex: string) {
  const { rgb, alpha } = toRgb(hex)
  if (alpha && parseInt(alpha, 16) < 200) return hex // translucent overlays: leave as designed
  const contrast = contrastOnWhite(rgb)
  if (contrast < 2.2 || contrast >= 4.5 || saturation(rgb) > .35) return hex
  let factor = 1, darker = rgb
  while (contrastOnWhite(darker) < 4.6 && factor > .3) { factor -= .02; darker = rgb.map(c => c * factor) }
  return toHex(darker) + alpha
}

export default function readableText() {
  return {
    postcssPlugin: 'humantwin-readable-text',
    Declaration(decl: Decl) {
      if (decl.__readable) return
      decl.__readable = true
      if (decl.prop === 'font-size' || /^--ht-fs-/.test(decl.prop)) { decl.value = scaleSizes(decl.value); return }
      if (decl.prop !== 'color') return
      const selector = decl.parent?.selector ?? ''
      if (/dark/i.test(selector)) return
      decl.value = decl.value.replace(/#(?:[0-9a-f]{8}|[0-9a-f]{6}|[0-9a-f]{3,4})\b/gi, readableColour)
    },
  }
}
readableText.postcss = true as const
