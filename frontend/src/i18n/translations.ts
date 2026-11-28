/**
 * Translation tables (English text -> Sorani Kurdish / Arabic), one file per section in src/i18n/locales/.
 * They are downloaded only when Kurdish or Arabic is in use, so English visitors never load them.
 * Drafts pending native-speaker and medical review.
 */
import { watch } from 'vue'
import { locale, registerTranslations, type Translation } from './index'

const modules = import.meta.glob<{ default: Record<string, Translation> }>('./locales/*.ts')
let loading: Promise<void> | null = null

export function loadTranslations() {
  return loading ??= Promise.all(Object.values(modules).map(load => load()))
    .then(list => registerTranslations(Object.assign({}, ...list.map(module => module.default))))
    .catch(error => { loading = null; throw error })
}

watch(locale, value => { if (value !== 'en') loadTranslations().catch(() => { /* English stays as the fallback */ }) })
