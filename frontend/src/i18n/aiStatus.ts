import type { AiProvider, ModelUse } from '../types/ai'
import { t } from './index'

export function aiStatus(provider?: AiProvider | null, usage?: ModelUse, model?: string | null): string {
  if (usage?.provider_used === 'openai') return t('Online · OpenAI')
  if (usage?.external_requests) return usage.provider_used === 'local'
    ? t('OpenAI unavailable · Ollama used') : t('OpenAI unavailable · Built-in rules used')
  if (usage?.provider_used === 'local') return t('Local · Ollama')
  if (usage?.provider_used === null) return t('Built-in rules used')
  if (provider === 'auto') return t('Auto · OpenAI with Ollama fallback')
  if (provider === 'openai') return t('OpenAI configured')
  if (provider === 'local') return t('Local AI on this computer') + (model ? ' · ' + model : '')
  return t('AI configured')
}
