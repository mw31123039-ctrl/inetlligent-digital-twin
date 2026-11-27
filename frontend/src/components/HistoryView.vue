<script setup lang="ts">
import { computed, ref } from 'vue'
import type { Assessment } from '../types'
import { getRegion, regions } from '../data/regions'
import { locale, t } from '../i18n'
import AppIcon from './AppIcon.vue'
const props = defineProps<{ assessments: Assessment[]; timeline?: boolean }>()
defineEmits<{ start: []; inspect: [assessment: Assessment]; remove: [id: string] }>()
const search = ref('')
const area = ref('all')
// Saved answers stay in English; search matches both the stored English and the displayed translation.
const filtered = computed(() => props.assessments.filter(a => {
  const label = getRegion(a.region).label
  const haystack = `${label} ${a.answers.symptom} ${a.answers.location} ${t(label)} ${t(a.answers.symptom)} ${t(a.answers.location)}`.toLowerCase()
  return (area.value === 'all' || a.region === area.value) && haystack.includes(search.value.toLowerCase())
}))
function date(value: string) { return new Intl.DateTimeFormat([`${locale.value}-u-nu-latn`, 'en'], { dateStyle: 'medium', timeStyle: 'short' }).format(new Date(value)) }
</script>
<template>
  <div class="history-toolbar"><div class="history-filters"><label class="sr-only" for="history-search">{{ $t('Search saved assessments') }}</label><input id="history-search" v-model="search" class="text-input" :placeholder="$t('Search assessments…')"/><label class="sr-only" for="area-filter">{{ $t('Filter by body area') }}</label><select id="area-filter" v-model="area" class="text-input"><option value="all">{{ $t('All body areas') }}</option><option v-for="region in regions" :key="region.id" :value="region.id">{{ $t(region.label) }}</option></select></div><span class="text-muted">{{ $t(filtered.length === 1 ? '{count} assessment' : '{count} assessments', { count: filtered.length }) }}</span></div>
  <div v-if="!filtered.length" v-reveal class="panel large-empty"><span class="empty-icon"><AppIcon :name="timeline ? 'history' : 'clipboard'" :size="34"/></span><h2>{{ $t(assessments.length ? 'No matching assessments' : 'Your story starts here') }}</h2><p>{{ $t(assessments.length ? 'Try another search or body area.' : 'Complete and save a demo assessment to see it here. Everything stays in this browser.') }}</p><button v-if="!assessments.length" class="button-primary" @click="$emit('start')">{{ $t('Start an assessment') }}<AppIcon name="arrowRight" :size="17"/></button><button v-else class="button-secondary" @click="search = ''; area = 'all'">{{ $t('Clear filters') }}</button></div>
  <div v-else v-reveal.stagger class="saved-assessments" :class="{ timeline }"><article v-for="item in filtered" :key="item.id" class="panel saved-assessment"><span class="saved-icon"><AppIcon :name="item.region" :size="25"/></span><div class="saved-main"><span class="saved-date">{{ date(item.createdAt) }}</span><h2>{{ $t('{area} assessment', { area: $t(getRegion(item.region).label) }) }}</h2><p>{{ $t(item.answers.symptom) }} <span>· {{ $t(item.answers.location) }}</span></p></div><div class="saved-pain"><span>{{ $t('Pain level') }}</span><strong class="ltr">{{ item.pain }}<small>/10</small></strong></div><span class="status-badge complete"><AppIcon name="complete" :size="14"/>{{ $t('Complete') }}</span><button class="button-secondary" @click="$emit('inspect', item)">{{ $t('View summary') }}<AppIcon name="chevronRight" :size="15"/></button><button class="icon-button danger-hover" :aria-label="$t('Delete {area} assessment', { area: $t(getRegion(item.region).label) })" @click="$emit('remove', item.id)"><AppIcon name="trash" :size="17"/></button></article></div>
</template>
