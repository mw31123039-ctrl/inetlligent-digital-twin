/**
 * Build-time readability pass (PostCSS) applied to every stylesheet, including Vue <style> blocks.
 * 1. Enlarges text: each px font size grows by 10% + 1px (capped at +3px), and no text is smaller than
 *    MIN_TEXT_PX. Sizes under 6px are decorative marks and only get the proportional increase.
 * 2. Thin/normal text weights (300, 400, normal) become medium (500), so long text is not faint; bold stays bold.
 * 3. Darkens text colours that are hard to read on white (contrast 2.2–5.5:1) to 5.5:1, so they pass WCAG AA (4.5:1) even on tinted panels, keeping
 *    the hue. Rules written for the dark theme are left alone, and so is very light text meant for dark backgrounds.
 * 4. Recolours the original teal/green brand colours to the blue (primary) / cyan (AI, Digital Twin) palette;
 *    see "Brand recolour" below. Success rules stay green; theme tokens (--ht-*) are untouched.
 * Tune the constants below, or remove the plugin from vite.config.ts to switch it all off.
 */
/** Minimal shape of a PostCSS declaration (avoids a direct postcss type dependency). */
type Decl = { prop: string; value: string; parent?: { selector?: string } & object; __readable?: boolean }

const TEXT_SCALE = 1.1, TEXT_BOOST_PX = 1, TEXT_MAX_BOOST_PX = 3, MIN_TEXT_PX = 14, READABLE_WEIGHT = '500', CONTRAST_TARGET = 5.5

const round = (value: number) => Math.round(value * 10) / 10
const biggerPx = (px: number) => {
  const scaled = round(px + Math.min(TEXT_MAX_BOOST_PX, px * (TEXT_SCALE - 1) + TEXT_BOOST_PX))
  return px < 6 ? scaled : Math.max(MIN_TEXT_PX, scaled)
}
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
const toHex = (rgb: number[]) => '#' + rgb.map(c => Math.round(c).toString(16).padStart(2, '0')).join('')

function readableColour(hex: string) {
  const { rgb, alpha } = toRgb(hex)
  if (alpha && parseInt(alpha, 16) < 200) return hex // translucent overlays: leave as designed
  const contrast = contrastOnWhite(rgb)
  // Target 5.5:1 on white so text still passes 4.5:1 on the app's lightly tinted panels.
  if (contrast < 2.2 || contrast >= CONTRAST_TARGET) return hex
  let factor = 1, darker = rgb
  while (contrastOnWhite(darker) < CONTRAST_TARGET && factor > .3) { factor -= .02; darker = rgb.map(c => c * factor) }
  return toHex(darker) + alpha
}

/* ---- Brand recolour: the original teal/green brand colours become the blue/cyan palette ----------------------
 * Hardcoded colours whose hue lies in the old brand band (teal, mint, green and green-tinted greys) are moved to
 * blue (primary) or, for AI / Digital Twin selectors, to cyan, keeping their lightness so hover/active/pressed
 * shades stay distinct. Success/positive rules keep their green. Theme tokens (--ht-*) are set explicitly in
 * theme.css and are never touched. Reds, oranges, yellows and purples are outside the band and unchanged. */
const OLD_BRAND_HUES: [number, number] = [138, 200], BLUE_HUE = 210, CYAN_HUE = 191
const SUCCESS_SELECTOR = /success|positive|healthy|is-valid|\bvalid\b|saved|(?<!in)complete|resolved|[.-]ok\b|good|\bpass/i
const AI_SELECTOR = /(^|[\s.#:(,>~+])(ai|ag|agents?|twin|assistant|chat|knowledge|viewer)(?=[-_\s.:,)>~+[]|$)/i
const ACTION_SELECTOR = /button|btn|primary|submit|nav-link|\ba\b|link/i

function toHsl([r, g, b]: number[]) {
  r /= 255; g /= 255; b /= 255
  const max = Math.max(r, g, b), min = Math.min(r, g, b), l = (max + min) / 2, d = max - min
  if (!d) return [0, 0, l]
  const s = d / (1 - Math.abs(2 * l - 1))
  const h = max === r ? ((g - b) / d + 6) % 6 : max === g ? (b - r) / d + 2 : (r - g) / d + 4
  return [h * 60, s, l]
}
function fromHsl([h, s, l]: number[]) {
  const c = (1 - Math.abs(2 * l - 1)) * s, x = c * (1 - Math.abs((h / 60) % 2 - 1)), m = l - c / 2
  const [r, g, b] = h < 60 ? [c, x, 0] : h < 120 ? [x, c, 0] : h < 180 ? [0, c, x] : h < 240 ? [0, x, c] : h < 300 ? [x, 0, c] : [c, 0, x]
  return [r, g, b].map(v => Math.round((v + m) * 255))
}
// Saturated mid/dark brand colours (fills, borders, text) snap to the palette by lightness, so filled buttons get
// the real primary while hover/pressed shades stay distinct. Pale tints keep their lightness and only change hue.
const LADDER: Record<number, [number, string][]> = {
  [BLUE_HUE]: [[.22, '#0b3d6e'], [.30, '#0f5ba3'], [.42, '#1677d2'], [.55, '#3a8fe0']],
  [CYAN_HUE]: [[.22, '#075266'], [.30, '#0b7c99'], [.42, '#1199b8'], [.55, '#2bb8d8']],
}
function recolour(rgb: number[], hue: number) {
  const [h, s, l] = toHsl(rgb)
  // Brand band: teal/mint/green; plus green- or olive-tinted near-neutrals (old surfaces and borders).
  const chroma = (Math.max(...rgb) - Math.min(...rgb)) / 255 // low chroma = near-neutral, however pale
  const inBand = (h >= OLD_BRAND_HUES[0] && h <= OLD_BRAND_HUES[1]) || (chroma < .2 && h >= 70 && h < OLD_BRAND_HUES[0])
  if (s < .02 || !inBand) return rgb
  if (s >= .3) for (const [maxL, hex] of LADDER[hue]) if (l < maxL) return toRgb(hex).rgb
  return fromHsl([hue, Math.min(.95, s * 1.35), l])
}
const HEX = /(?<!url\()#(?:[0-9a-f]{8}|[0-9a-f]{6}|[0-9a-f]{3,4})\b/gi
const RGB = /rgba?\(\s*(\d+)[\s,]+(\d+)[\s,]+(\d+)\s*([,/]\s*[\d.]+%?\s*)?\)/gi
function recolourValue(value: string, hue: number) {
  return value
    .replace(HEX, hex => { const { rgb, alpha } = toRgb(hex); return toHex(recolour(rgb, hue)) + alpha })
    .replace(RGB, (whole, r: string, g: string, b: string, alpha = '') => {
      const [nr, ng, nb] = recolour([+r, +g, +b], hue)
      return alpha ? `rgba(${nr}, ${ng}, ${nb}${alpha.trim().startsWith('/') ? ' ' + alpha.trim() : ', ' + alpha.replace(/^[,\s]+/, '').trim()})` : `rgb(${nr}, ${ng}, ${nb})`
    })
}

export default function readableText() {
  return {
    postcssPlugin: 'humantwin-readable-text',
    Declaration(decl: Decl) {
      if (decl.__readable) return
      decl.__readable = true
      if (decl.prop === 'font-size' || /^--ht-fs-/.test(decl.prop)) { decl.value = scaleSizes(decl.value); return }
      if (decl.prop === 'font-weight') { if (/^(normal|[1-4]00)$/.test(decl.value.trim())) decl.value = READABLE_WEIGHT; return }
      const selector = decl.parent?.selector ?? ''
      if (!decl.prop.startsWith('--ht-') && !SUCCESS_SELECTOR.test(selector) && (HEX.test(decl.value) || /rgba?\(/i.test(decl.value))) {
        HEX.lastIndex = 0
        decl.value = recolourValue(decl.value, AI_SELECTOR.test(selector) && !ACTION_SELECTOR.test(selector) ? CYAN_HUE : BLUE_HUE)
      }
      HEX.lastIndex = 0
      if (decl.prop !== 'color' || /dark/i.test(selector)) return
      decl.value = decl.value.replace(HEX, readableColour)
    },
  }
}
readableText.postcss = true as const
