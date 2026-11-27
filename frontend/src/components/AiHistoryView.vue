<script setup lang="ts">
import AppIcon from './AppIcon.vue'
import type { AiChatState } from '../types/ai'
import { locale, t } from '../i18n'
defineProps<{ state: AiChatState }>()
defineEmits<{ open: [id: string]; remove: [id: string]; explore: []; refresh: [] }>()
// Region ids come from the server; English shows them as-is, other languages show the translated area name.
const regionLabel = (region: string) => (locale.value === "en" || !region ? region : t(region.charAt(0).toUpperCase() + region.slice(1)))
const when = (value: string) => new Date(value).toLocaleString([`${locale.value}-u-nu-latn`, 'en'])
</script>
<template>
  <section v-reveal class="panel ai-summary">
    <div class="ai-summary-heading"><h2>{{ $t('Saved AI conversations') }}</h2><button v-if="state.user && state.savedChats.length" class="button-secondary" @click="$emit('refresh')">{{ $t('Refresh saved conversations') }}</button></div>
    <div v-if="!state.user" class="history-empty"><span class="empty-icon"><AppIcon name="user" :size="30"/></span><h2>{{ $t('Sign in to see saved conversations') }}</h2><p>{{ $t('Conversations are saved to your account only when you choose to, and you can delete them at any time.') }}</p><button class="button-primary" @click="$emit('explore')">{{ $t('Open body explorer') }}<AppIcon name="arrowRight" :size="17"/></button></div>
    <div v-else-if="!state.savedChats.length" class="history-empty"><span class="empty-icon"><AppIcon name="clipboard" :size="30"/></span><h2>{{ $t('No saved conversations yet') }}</h2><p>{{ $t('Finish an AI symptom conversation and choose to save it. Saving health information always asks for your consent first.') }}</p><div class="ai-history-empty-actions"><button class="button-primary" @click="$emit('explore')">{{ $t('Start in the body explorer') }}<AppIcon name="arrowRight" :size="17"/></button><button class="button-secondary" @click="$emit('refresh')">{{ $t('Check again') }}</button></div></div>
    <template v-else>
      <div v-for="record in state.savedChats" :key="record.id" class="ai-history-record"><div><strong>{{ $t('{area} conversation', { area: regionLabel(record.region) }) }}</strong><p>{{ when(record.created_at) }}</p></div><button class="button-secondary" @click="$emit('open', record.id)">{{ $t('View saved summary') }}</button><button class="ai-text-button" :aria-label="$t('Delete saved {area} conversation', { area: regionLabel(record.region) })" @click="$emit('remove', record.id)">{{ $t('Delete') }}</button></div>
      <button class="button-primary" @click="$emit('explore')">{{ $t('Open body explorer') }}</button>
    </template>
    <p v-if="state.error" role="alert">{{ $t(state.error) }}</p>
  </section>
</template>
<style scoped>
.ai-history-empty-actions{display:flex;flex-wrap:wrap;justify-content:center;gap:8px;margin-top:8px}
</style>
