/**
 * Site-wide language: English, Sorani Kurdish (ckb) and Arabic (ar).
 *
 * Usage: wrap any English UI text in `t('English text')` (or `$t(...)` in templates). The English text is the
 * key; modules register their Arabic and Sorani translations with `registerTranslations`. Anything without a
 * translation falls back to English, so a missing entry never breaks the page.
 * Arabic and Sorani switch the document to right-to-left. The choice is remembered in this browser.
 * Translations are drafts pending native-speaker and medical review.
 */
import { computed, ref, watch, type App } from 'vue'

export type Locale = 'en' | 'ckb' | 'ar'
export interface Translation { ckb: string; ar: string }

export const LOCALES: { id: Locale; label: string; short: string }[] = [
  { id: 'en', label: 'English', short: 'EN' },
  { id: 'ckb', label: 'کوردی (سۆرانی)', short: 'کوردی' },
  { id: 'ar', label: 'العربية', short: 'عربي' },
]

const STORAGE_KEY = 'humantwin.locale'
const isLocale = (value: unknown): value is Locale => value === 'en' || value === 'ckb' || value === 'ar'

function initialLocale(): Locale {
  try { const stored = localStorage.getItem(STORAGE_KEY); if (isLocale(stored)) return stored } catch { /* storage blocked */ }
  return 'en'
}

export const locale = ref<Locale>(initialLocale())
export const direction = computed<'ltr' | 'rtl'>(() => (locale.value === 'en' ? 'ltr' : 'rtl'))

function applyToDocument() {
  if (typeof document === 'undefined') return
  document.documentElement.lang = locale.value
  document.documentElement.dir = direction.value
}
applyToDocument()
watch(locale, value => {
  try { localStorage.setItem(STORAGE_KEY, value) } catch { /* storage blocked */ }
  applyToDocument()
})

export function setLocale(value: Locale) { if (isLocale(value)) locale.value = value }

const dictionary = new Map<string, Translation>()
/** Bumped when tables arrive, so text already on screen re-renders in the chosen language. */
const revision = ref(0)

/** Register translations keyed by their exact English text. Later registrations win. */
export function registerTranslations(entries: Record<string, Translation>) {
  for (const [english, translation] of Object.entries(entries)) dictionary.set(english, translation)
  revision.value++
}

function interpolate(text: string, values?: Record<string, string | number>) {
  return values ? text.replace(/\{(\w+)\}/g, (match, name: string) => (name in values ? String(values[name]) : match)) : text
}

/** Translate English UI text into the current language (reactive inside templates and computed values). */
export function t(english: string, values?: Record<string, string | number>): string {
  const current = locale.value
  const entry = current === 'en' ? undefined : (revision.value, dictionary.get(english))
  return interpolate(entry?.[current as 'ckb' | 'ar'] || english, values)
}

/** Whether a given English text has a translation (used by tests and coverage checks). */
export const hasTranslation = (english: string) => dictionary.has(english)

export function installI18n(app: App) {
  app.config.globalProperties.$t = t
  app.config.globalProperties.$locale = locale
}

declare module 'vue' {
  interface ComponentCustomProperties {
    $t: typeof t
    $locale: typeof locale
  }
}
