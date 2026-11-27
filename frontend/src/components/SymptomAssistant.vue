<script setup lang="ts">
import { computed, nextTick, ref, watch } from 'vue'
import type { Message, RegionId } from '../types'
import { characterOptions, getRegion, onsetOptions, regions } from '../data/regions'
import AppIcon from './AppIcon.vue'
import { partLabel, type PatientSide } from '../data/bodyParts'
import EyeChatCard from '../eye/EyeChatCard.vue'
import { t } from '../i18n'
// Scripted messages, options and saved answers stay in English (they are stored and exported);
// they are translated only for display. Free text typed by the user has no entry and stays as typed.
const opening = /^You selected your (.+)\. What is bothering you\?$/
const scriptedAnswers = new Set([...regions.flatMap(r => [...r.symptomOptions, ...r.locations]), ...onsetOptions, ...characterOptions])
function display(text: string, role: string) {
  if (role === 'user') return scriptedAnswers.has(text) ? t(text) : text
  const match = opening.exec(text)
  return match ? t('You selected your {area}. What is bothering you?', { area: t(match[1]!) }) : t(text)
}
const props = defineProps<{ region: RegionId | null; side?: PatientSide; messages: Message[]; options: string[]; pain: number; step: number; pending: boolean; error: string; canRetry: boolean; complete: boolean }>()
const emit = defineEmits<{ send: [answer: string]; retry: []; clear: []; 'update:pain': [pain: number]; 'eye-details': [] }>()
const input = ref('')
const transcript = ref<HTMLDivElement>()
const painPercent = computed(() => (props.pain - 1) / 9 * 100)
async function scrollToEnd() { await nextTick(); if (transcript.value) transcript.value.scrollTop = transcript.value.scrollHeight }
watch(() => [props.messages.length, props.pending, props.error, props.options], scrollToEnd, { deep: true })
watch(() => props.region, () => { input.value = '' })
function submit() { if (!input.value.trim() || props.pending || props.canRetry) return; emit('send', input.value); input.value = '' }
</script>
<template>
  <EyeChatCard v-if="region === 'eyes'" @details="emit('eye-details')"/>
  <section v-else class="panel assistant-panel" aria-labelledby="assistant-title">
    <div class="assistant-header"><div><span class="assistant-heading-icon"><AppIcon name="chat" :size="23"/></span><h2 id="assistant-title">{{ t('Symptom assistant') }}</h2></div><span class="step-count">{{ t('{current} of {total}', { current: region ? Math.min(step + 1, 5) : 0, total: 5 }) }}</span><div class="step-dots" aria-hidden="true"><i v-for="n in 5" :key="n" :class="{ filled: region && n <= step + 1 }"></i></div></div>
    <div class="assistant-context"><span v-if="region" class="region-pill"><AppIcon :name="region" :size="19"/>{{ t(side ? partLabel(region, side) : getRegion(region).label) }}<button :aria-label="t('Clear selected area and conversation')" @click="$emit('clear')"><AppIcon name="x" :size="14"/></button></span><span class="scripted-label"><span></span> {{ t('SCRIPTED DEMO') }}</span></div>
    <div ref="transcript" class="conversation" role="log" aria-live="polite" aria-relevant="additions text" :aria-label="t('Symptom conversation')" :aria-busy="pending">
      <div v-if="!region" class="conversation-empty"><span><AppIcon name="body" :size="36"/></span><h3>{{ t('Let’s start with an area') }}</h3><p>{{ t('Select a body region on the model or use the area buttons. Your guided conversation will appear here.') }}</p></div>
      <TransitionGroup name="msg"><div v-for="message in messages" :key="message.id" class="message-row" :class="message.role"><span class="message-avatar"><AppIcon :name="message.role === 'assistant' ? 'bot' : 'user'" :size="20"/></span><div class="message-bubble" dir="auto">{{ display(message.text, message.role) }}</div></div></TransitionGroup>
      <Transition name="msg"><div v-if="pending" class="message-row assistant"><span class="message-avatar"><AppIcon name="bot" :size="20"/></span><div class="message-bubble typing" role="status" :aria-label="t('Assistant is preparing a simulated response')"><i></i><i></i><i></i></div></div></Transition>
      <div v-if="error" class="conversation-error" role="alert"><AppIcon name="error" :size="18"/><div><p>{{ t(error) }}</p><button v-if="canRetry" @click="$emit('retry')" :disabled="pending">{{ t(pending ? 'Retrying…' : 'Retry response') }}</button></div></div>
      <div v-if="options.length && !pending && !canRetry" class="answer-options" role="group" :aria-label="t('Suggested answers')"><button v-for="option in options" :key="option" type="button" @click="$emit('send', option)">{{ t(option) }}</button></div>
      <div v-if="complete && !pending" class="completion-note"><AppIcon name="complete" :size="17"/>{{ t('Your demo assessment is complete') }}</div>
    </div>
    <div class="pain-section"><div class="pain-heading"><label for="pain-level">{{ t('Pain level') }} <span class="info-tip" :title="t('Your self-reported pain, from 1 (minimal) to 10 (severe).')"><AppIcon name="info" :size="15"/></span></label><span>{{ t(pain <= 3 ? 'Mild discomfort' : pain <= 6 ? 'Moderate discomfort' : 'Severe discomfort') }}</span></div><div class="pain-slider-row"><span>1</span><div class="slider-container"><output for="pain-level" :style="{ left: `calc(10px + (100% - 20px) * ${painPercent / 100})` }">{{ pain }}</output><input id="pain-level" type="range" min="1" max="10" step="1" :value="pain" :disabled="!region" :style="{ '--pain-percent': `${painPercent}%` }" :aria-valuetext="t('{value} out of 10', { value: pain })" @input="emit('update:pain', Number(($event.target as HTMLInputElement).value))"/></div><span>10</span></div><div class="pain-labels"><span>{{ t('Minimal') }}</span><span>{{ t('Severe') }}</span></div></div>
    <form class="symptom-form" @submit.prevent="submit"><label for="symptoms" class="sr-only">{{ t('Describe your symptoms') }}</label><input id="symptoms" v-model="input" type="text" autocomplete="off" maxlength="500" :disabled="!region || pending || canRetry" :placeholder="t(complete ? 'Add a note to your summary…' : 'Describe your symptoms…')"/><button type="submit" class="button-primary" :disabled="!region || pending || canRetry || !input.trim()"><AppIcon name="send" :size="17"/><span>{{ t('Send') }}</span></button></form>
    <div class="assistant-footnote"><AppIcon name="shield" :size="12"/>{{ t('For exploration only. Not a medical diagnosis.') }}</div>
  </section>
</template>
