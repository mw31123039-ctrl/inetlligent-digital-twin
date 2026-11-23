<script setup lang="ts">
import { nextTick, ref, watch } from 'vue'
import AppIcon from '../components/AppIcon.vue'
import { translate, translateId, translateStatus, type StringKey } from './i18n'
import type { TimelineEntry } from './state'
import type { AgentLocale } from './types'

const props = defineProps<{ timeline: TimelineEntry[]; pending: boolean; stage: string; hasRun: boolean; locale: AgentLocale }>()
const t = (key: StringKey, values: Record<string, string | number> = {}) => translate(props.locale, key, values)
const list = ref<HTMLElement>()

/** Activity text is built from translated identifiers only; nothing the user wrote can appear here. */
function describe(entry: TimelineEntry) {
  const tool = translateId(props.locale, 'tool_', entry.tool)
  const action = t(`ev_${entry.kind}` as StringKey, { tool })
  return entry.tool && !action.includes(tool) ? `${action} · ${tool}` : action
}
watch(() => props.timeline.length, async () => { await nextTick(); if (list.value) list.value.scrollTop = list.value.scrollHeight })
</script>

<template>
  <section class="ct-panel ag-activity" :aria-label="t('activity_title')">
    <div class="ct-panel-head"><h3><AppIcon name="clock" :size="20" />{{ t('activity_title') }}</h3></div>
    <div v-if="pending" class="ct-stages" role="status">
      <span v-if="stage" class="done"><AppIcon name="check" :size="14" />{{ translateId(locale, 'stage_', stage) }}</span>
      <span class="active"><i class="ct-spinner" aria-hidden="true"></i>{{ t('sending') }}</span>
    </div>
    <ol v-if="timeline.length" ref="list" class="ag-timeline" role="log" aria-live="polite" :aria-busy="pending" :aria-label="t('activity_title')">
      <li v-for="entry in timeline" :key="entry.key" :class="entry.kind">
        <span class="ag-seq" aria-hidden="true">{{ entry.seq + 1 }}</span>
        <span><strong>{{ translateId(locale, 'agent_', entry.agent) }}</strong> {{ describe(entry) }}<template v-if="entry.status"> · {{ translateStatus(locale, entry.status) }}</template></span>
        <span v-if="entry.ms !== null" class="ag-time">{{ t('ms', { n: Math.round(entry.ms) }) }}</span>
      </li>
    </ol>
    <p v-else-if="!pending" class="ct-note">{{ hasRun ? t('activity_not_streamed') : t('activity_empty') }}</p>
    <p class="ct-note">{{ t('activity_note') }}</p>
  </section>
</template>
