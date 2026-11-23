<script setup lang="ts">
import AppIcon from '../components/AppIcon.vue'
import { dateLocale, translate, translateId, type StringKey } from './i18n'
import { urgencyTone } from './state'
import type { AgentLocale, SavedRunSummary } from './types'

const props = defineProps<{ runs: SavedRunSummary[]; loading: boolean; error: string; activeId: string; disabled: boolean; locale: AgentLocale }>()
const emit = defineEmits<{ open: [id: string]; remove: [id: string]; refresh: [] }>()
const t = (key: StringKey, values: Record<string, string | number> = {}) => translate(props.locale, key, values)
function date(value: string) {
  const time = new Date(value)
  if (Number.isNaN(time.getTime())) return value
  try { return time.toLocaleString(dateLocale(props.locale), { dateStyle: 'medium', timeStyle: 'short' }) } catch { return time.toISOString().slice(0, 16).replace('T', ' ') }
}
function remove(id: string) { if (window.confirm(t('delete_confirm'))) emit('remove', id) }
</script>

<template>
  <section class="ct-panel ag-saved-panel" :aria-label="t('saved_title')">
    <div class="ct-panel-head">
      <h3><AppIcon name="history" :size="20" />{{ t('saved_title') }}</h3>
      <button type="button" class="ct-link" :disabled="loading" @click="emit('refresh')">{{ t('refresh') }}</button>
    </div>
    <p v-if="error" class="ct-error" role="alert">{{ error }}</p>
    <p v-if="loading && !runs.length" role="status">{{ t('loading') }}</p>
    <p v-else-if="!runs.length" class="ct-note">{{ t('saved_empty') }}</p>
    <ul v-else class="ag-saved">
      <li v-for="item in runs" :key="item.id" :class="[urgencyTone(item.urgency_level), { current: item.id === activeId }]">
        <div>
          <strong dir="auto">{{ item.headline || t('saved_untitled') }}</strong>
          <p class="ct-small ct-muted">{{ date(item.created_at) }} · {{ translateId(locale, 'run_', item.status) }} · {{ t('saved_agents', { n: item.agents_used?.length ?? 0 }) }}</p>
          <span :class="['ct-level', item.urgency_level]">{{ translateId(locale, 'lvl_', item.urgency_level) }}</span>
        </div>
        <div class="ct-actions">
          <button type="button" class="button-secondary" :disabled="disabled" :aria-current="item.id === activeId ? 'true' : undefined" @click="emit('open', item.id)">{{ t('open') }}</button>
          <button type="button" class="ct-link danger" :disabled="disabled" @click="remove(item.id)">{{ t('delete') }}</button>
        </div>
      </li>
    </ul>
  </section>
</template>
