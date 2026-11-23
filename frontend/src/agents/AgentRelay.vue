<script setup lang="ts">
/**
 * The care team as a relay: safety screen -> coordinator -> specialists -> claims auditor -> brief writer.
 * It shows the real order of work and is lit live from stream events. Motion is decorative: every state is
 * also written as text, and reduced-motion settings switch the animation off.
 */
import { computed } from 'vue'
import AppIcon from '../components/AppIcon.vue'
import { translate, type StringKey } from './i18n'
import type { AgentState, Roster } from './state'
import type { AgentId, AgentLocale } from './types'

const props = defineProps<{ roster: Roster; locale: AgentLocale; running: boolean }>()
const t = (key: StringKey) => translate(props.locale, key)
const ICONS: Record<AgentId, string> = { orchestrator: 'overview', safety: 'shield', intake: 'chat', evidence: 'book', imaging: 'scan', dental: 'tooth', twin: 'activity', critic: 'complete', reporter: 'clipboard' }
const STAGES: { key: 'safety' | 'plan' | 'specialists' | 'audit' | 'brief'; agents: AgentId[] }[] = [
  { key: 'safety', agents: ['safety'] },
  { key: 'plan', agents: ['orchestrator'] },
  { key: 'specialists', agents: ['intake', 'evidence', 'imaging', 'dental', 'twin'] },
  { key: 'audit', agents: ['critic'] },
  { key: 'brief', agents: ['reporter'] },
]
const status = computed(() => Object.fromEntries(props.roster.map(entry => [entry.id, entry.status])) as Partial<Record<AgentId, AgentState>>)
const urgent = computed(() => new Set(props.roster.filter(entry => entry.urgent).map(entry => entry.id)))
const stateOf = (id: AgentId): AgentState => status.value[id] ?? 'idle'
/** A link is passed once any agent of the stage it leads to has started or finished. */
const reached = (index: number) => STAGES[index].agents.some(id => stateOf(id) !== 'idle')
</script>

<template>
  <section class="ag-relay" :class="{ running }" :aria-label="t('relay_title')">
    <div class="ag-relay-track">
      <template v-for="(stage, index) in STAGES" :key="stage.key">
        <span v-if="index > 0" class="ag-relay-link" :class="{ passed: reached(index), flowing: running && reached(index - 1) && !reached(index) }" aria-hidden="true"></span>
        <div :class="['ag-relay-stage', `is-${stage.key}`]">
          <span class="ag-relay-label">{{ t(`relay_${stage.key}` as StringKey) }}</span>
          <ul class="ag-relay-nodes">
            <li v-for="id in stage.agents" :key="id" :class="['ag-relay-node', stateOf(id), { urgent: urgent.has(id) }]" :data-agent="id" :data-state="stateOf(id)" :title="`${t(`agent_${id}` as StringKey)} · ${t(`role_${id}` as StringKey)}`">
              <span class="ag-relay-icon" aria-hidden="true"><AppIcon :name="ICONS[id]" :size="20" /></span>
              <span class="ag-relay-text"><strong>{{ t(`agent_${id}` as StringKey) }}</strong> <small>{{ t(`state_${stateOf(id)}` as StringKey) }}</small></span>
            </li>
          </ul>
        </div>
      </template>
    </div>
  </section>
</template>
