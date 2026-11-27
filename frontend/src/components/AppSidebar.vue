<script setup lang="ts">
import type { Navigation } from '../types'
import AppIcon from './AppIcon.vue'
defineProps<{ active: Navigation; open: boolean; demo: boolean }>()
defineEmits<{ navigate: [page: Navigation]; close: [] }>()
const links: { label: Navigation; icon: string }[] = [{ label: 'Overview', icon: 'overview' }, { label: 'Body explorer', icon: 'body' }, { label: 'Clinical assistant', icon: 'sparkles' }, { label: 'Care team', icon: 'team' }, { label: 'Dental studio', icon: 'tooth' }, { label: 'Patient twin', icon: 'activity' }, { label: 'Health dashboard', icon: 'activity' }, { label: 'Cancer research', icon: 'scan' }, { label: 'Assessments', icon: 'clipboard' }, { label: 'History', icon: 'history' }, { label: 'Settings', icon: 'settings' }]
</script>
<template>
  <button v-if="open" class="sidebar-scrim" :aria-label="$t('Close navigation')" @click="$emit('close')"></button>
  <aside class="sidebar" :class="{ 'is-open': open }" :aria-label="$t('Main navigation')">
    <div class="sidebar-eyebrow">{{ $t('YOUR WORKSPACE') }}</div>
    <nav><button v-for="link in links" :key="link.label" class="nav-link" :aria-label="$t(link.label)" :title="$t(link.label)" :class="{ active: active === link.label }" :aria-current="active === link.label ? 'page' : undefined" @click="$emit('navigate', link.label)"><AppIcon :name="link.icon" :size="21" /><span>{{ $t(link.label) }}</span><span v-if="active === link.label" class="nav-dot"></span></button></nav>
    <div class="sidebar-bottom"><div class="demo-card"><span class="demo-symbol"><AppIcon name="shield" :size="21" /></span><strong>{{ $t('A guided space to explore') }}</strong><p>{{ $t(active === 'Clinical assistant' ? 'Anatomy-aware interview with source-linked evidence. Draft rules; clinical review required.' : active === 'Care team' ? 'Cooperating agents plan, check and explain with sources. Research prototype; clinical review required.' : active === 'Cancer research' ? 'Skin, oral, lung and breast research. Models require independent evaluation.' : demo ? 'Explore the scripted questionnaire with mock inputs.' : 'AI symptom intake with explicit save consent. Clinical review is required.') }}</p><span class="local-note"><i></i> {{ $t(active === 'Clinical assistant' ? 'Runs locally; saving needs consent' : active === 'Care team' ? 'Local planner by default; images never leave this computer' : active === 'Cancer research' ? 'Image processing requires permission' : demo ? 'Demo data stays in this browser' : 'AI processing may use an external provider') }}</span></div><div class="sidebar-version"><span>HumanTwin</span><span>{{ $t('v{version} demo', { version: '1.0' }) }}</span></div></div>
  </aside>
</template>
