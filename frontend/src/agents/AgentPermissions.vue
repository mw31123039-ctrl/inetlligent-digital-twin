<script setup lang="ts">
import { computed } from 'vue'
import AppIcon from '../components/AppIcon.vue'
import { translate, type StringKey } from './i18n'
import { MAX_TWIN_OBSERVATIONS } from './state'
import type { ConsentState } from './state'
import type { AgentLocale, ConsentScope } from './types'

const props = defineProps<{ consents: ConsentState; twin: { subject: string; count: number } | null; disabled: boolean; locale: AgentLocale }>()
const emit = defineEmits<{ change: [scope: ConsentScope, value: boolean] }>()
const t = (key: StringKey, values: Record<string, string | number> = {}) => translate(props.locale, key, values)

/** External AI has its own consent next to the planner choice, where its disclosure is shown. */
const rows = computed(() => (['processing', 'image_processing', 'research_use', 'use_memory', 'use_twin'] as const).map(scope => ({
  scope, required: scope === 'processing', unavailable: scope === 'use_twin' && !props.twin, checked: props.consents[scope] && !(scope === 'use_twin' && !props.twin),
})))
function toggle(scope: ConsentScope, event: Event) { emit('change', scope, (event.target as HTMLInputElement).checked) }
</script>

<template>
  <section class="ct-panel ag-permissions-panel" :aria-label="t('permissions_title')">
    <div class="ct-panel-head"><h3><AppIcon name="shield" :size="20" />{{ t('permissions_title') }}</h3></div>
    <p class="ct-note">{{ t('permissions_intro') }}</p>
    <ul class="ag-permissions">
      <li v-for="row in rows" :key="row.scope" :class="['ag-permission', { on: row.checked, unavailable: row.unavailable }]">
        <label class="ct-consent">
          <input type="checkbox" :checked="row.checked" :disabled="disabled || row.unavailable" :data-scope="row.scope" :aria-describedby="`ag-consent-${row.scope}`" @change="toggle(row.scope, $event)" />
          <span>{{ t(`consent_${row.scope}` as StringKey) }} <span :class="['ct-badge', row.required ? 'warn' : 'prov']">{{ row.required ? t('required') : t('optional') }}</span></span>
        </label>
        <p :id="`ag-consent-${row.scope}`" class="ct-note">{{ t(`consent_${row.scope}_note` as StringKey, { max: MAX_TWIN_OBSERVATIONS }) }}</p>
        <p v-if="row.scope === 'use_twin'" class="ct-note">{{ twin ? t('twin_ready', { subject: twin.subject, count: twin.count }) : t('twin_missing') }}</p>
      </li>
    </ul>
  </section>
</template>
