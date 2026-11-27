/**
 * Loads every module's translation table (English text -> Sorani Kurdish / Arabic).
 * Each section keeps its own file in src/i18n/locales/ so tables stay manageable.
 * Drafts pending native-speaker and medical review.
 */
import { registerTranslations } from './index'

const modules = import.meta.glob<{ default: Record<string, { ckb: string; ar: string }> }>('./locales/*.ts', { eager: true })
for (const module of Object.values(modules)) registerTranslations(module.default)
