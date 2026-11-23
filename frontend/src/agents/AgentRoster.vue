<script setup lang="ts">
import { computed } from 'vue'
import AppIcon from '../components/AppIcon.vue'
import { translate, translateId, type StringKey } from './i18n'
import type { Roster } from './state'
import { AGENT_TOOLS } from './types'
import type { AgentCatalog, AgentId, AgentLocale } from './types'

const props = defineProps<{ roster: Roster; catalog: AgentCatalog | null; locale: AgentLocale }>()
const t = (key: StringKey, values: Record<string, string | number> = {}) => translate(props.locale, key, values)
const ICONS: Record<AgentId, string> = { orchestrator: 'overview', safety: 'shield', intake: 'chat', evidence: 'book', imaging: 'scan', dental: 'tooth', twin: 'activity', critic: 'complete', reporter: 'clipboard' }

const cards = computed(() => props.roster.map(entry => {
  const info = props.catalog?.agents.find(agent => agent.id === entry.id)
  const owned: readonly string[] = info?.tools?.length ? info.tools : AGENT_TOOLS[entry.id]
  const names = [...new Set([...owned, ...entry.tools.map(chip => chip.tool)])]
  return {
    entry, alwaysOn: info?.always_on ?? entry.id === 'safety',
    tools: names.map(name => ({ name, chip: entry.tools.find(item => item.tool === name), installed: props.catalog?.tools.find(tool => tool.name === name)?.available !== false })),
  }
}))
const milliseconds = (value: number | null | undefined) => (typeof value === 'number' ? t('ms', { n: Math.round(value) }) : '')
</script>

<template>
  <section class="ct-panel ag-roster-panel" :aria-label="t('roster_title')">
    <div class="ct-panel-head"><h3><AppIcon name="team" :size="20" />{{ t('roster_title') }}</h3></div>
    <p class="ct-note">{{ t('roster_intro') }}</p>
    <ul class="ag-roster">
      <li v-for="card in cards" :key="card.entry.id" :class="['ag-agent', card.entry.status, { urgent: card.entry.urgent }]" :data-agent="card.entry.id" :data-state="card.entry.status">
        <div class="ag-agent-head">
          <span class="ag-agent-icon" aria-hidden="true"><AppIcon :name="ICONS[card.entry.id]" :size="18" /></span>
          <span class="ag-agent-name">{{ t(`agent_${card.entry.id}` as StringKey) }}</span>
        </div>
        <span class="ag-agent-role">{{ t(`role_${card.entry.id}` as StringKey) }}</span>
        <span class="ag-agent-state">
          <i v-if="card.entry.status === 'working'" class="ct-spinner" aria-hidden="true"></i>
          <AppIcon v-else-if="card.entry.status === 'done'" name="check" :size="14" />
          {{ t(`state_${card.entry.status}` as StringKey) }}<template v-if="card.entry.status !== 'working' && card.entry.ms !== null"> · {{ milliseconds(card.entry.ms) }}</template>
        </span>
        <span v-if="card.entry.urgent" class="ct-badge danger">{{ t('raised_urgent') }}</span>
        <span v-else-if="card.alwaysOn && card.entry.status === 'idle'" class="ct-badge prov">{{ t('always_on') }}</span>
        <ul v-if="card.tools.length" class="ag-tools">
          <li v-for="tool in card.tools" :key="tool.name" :class="['ag-tool', tool.chip?.status ?? (tool.installed ? 'idle' : 'off')]">
            {{ translateId(locale, 'tool_', tool.name) }}
            <small v-if="tool.chip">· {{ translateId(locale, 'st_', tool.chip.status) }}<template v-if="tool.chip.ms !== null"> · {{ milliseconds(tool.chip.ms) }}</template><template v-if="tool.chip.calls > 1"> ×{{ tool.chip.calls }}</template></small>
            <small v-else-if="!tool.installed">· {{ t('tool_unavailable') }}</small>
          </li>
        </ul>
      </li>
    </ul>
  </section>
</template>
