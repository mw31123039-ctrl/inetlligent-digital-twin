<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, onMounted, ref, watch } from 'vue'
import '../clinical/clinical.css'
import AppIcon from '../components/AppIcon.vue'
import type { TwinDocument } from '../twin/model'
import AgentComposer from './AgentComposer.vue'
import AgentPermissions from './AgentPermissions.vue'
import AgentRelay from './AgentRelay.vue'
import AgentResult from './AgentResult.vue'
import AgentRoster from './AgentRoster.vue'
import AgentSavedRuns from './AgentSavedRuns.vue'
import AgentTimeline from './AgentTimeline.vue'
import { direction, locales, translate, type StringKey } from './i18n'
import { locale as globalLocale, setLocale as setGlobalLocale } from '../i18n'
import { buildTwinContext, exportFileName, exportRun } from './state'
import type { AgentLocale, BrainKind, ConsentScope, Option, Question } from './types'
import { useAgentSession } from './useAgentSession'
import './agents.css'

const props = defineProps<{ user: { id: number; email: string } | null; twin: TwinDocument | null; reducedMotion: boolean }>()
const emit = defineEmits<{ 'sign-in': [] }>()
const session = useAgentSession({ twin: () => props.twin })
const { state, nodes, claudeAvailable, available, run, turns, readOnly, roster, urgency, gate } = session
const t = (key: StringKey, values: Record<string, string | number> = {}) => translate(state.locale, key, values)
const goal = ref(''), storageConsent = ref(false), resultBox = ref<HTMLElement>()

const twinSummary = computed(() => { const context = buildTwinContext(props.twin); return context ? { subject: context.subject_id, count: context.observations.length } : null })
const canExport = computed(() => !!run.value)
const canSave = computed(() => !!state.envelope?.run && !state.viewing)
const serviceDown = computed(() => !!state.status && !available.value)
const capabilities: { key: StringKey; icon: string }[] = [
  { key: 'empty_safety', icon: 'shield' }, { key: 'empty_intake', icon: 'chat' }, { key: 'empty_evidence', icon: 'book' },
  { key: 'empty_imaging', icon: 'scan' }, { key: 'empty_twin', icon: 'activity' }, { key: 'empty_critic', icon: 'complete' },
]

// The section follows the site-wide language; its own selector also changes the site language.
session.setLocale(globalLocale.value)
watch(globalLocale, value => { if (state.locale !== value) session.setLocale(value) })
function chooseLocale(value: AgentLocale) { session.setLocale(value); setGlobalLocale(value) }
function chooseBrain(value: BrainKind) { session.setBrain(value) }
async function reveal() {
  await nextTick()
  resultBox.value?.scrollIntoView({ behavior: props.reducedMotion ? 'auto' : 'smooth', block: 'start' })
}
async function submit() {
  storageConsent.value = false
  if (await session.send(goal.value)) { goal.value = ''; void reveal() }
}
async function answer(question: Question, choice: Option | Option[] | string) { storageConsent.value = false; if (await session.answer(question, choice)) void reveal() }
async function confirmKind(modality: string, question: Question) { storageConsent.value = false; if (await session.confirmImageType(modality, question)) void reveal() }
async function grant(scope: ConsentScope) { storageConsent.value = false; if (await session.grantConsent(scope)) void reveal() }
async function save() {
  if (!storageConsent.value) return
  if (await session.save(true)) storageConsent.value = false
}
function restart() { session.reset(true); goal.value = ''; storageConsent.value = false }
async function openSaved(id: string) { if (await session.openSaved(id)) void reveal() }
/** The export is built from the validated run and the turns only: there is no image in it to remove. */
function exportJson() {
  if (!run.value) return
  const exported = exportRun({ locale: state.viewing?.locale ?? state.locale, turns: turns.value, run: run.value })
  const link = document.createElement('a')
  link.href = URL.createObjectURL(new Blob([JSON.stringify(exported, null, 2)], { type: 'application/json' }))
  link.download = exportFileName(exported)
  link.click()
  setTimeout(() => URL.revokeObjectURL(link.href), 1000)
}

watch(() => props.user?.id, id => { session.reset(true); goal.value = ''; storageConsent.value = false; if (id) void session.loadSaved(); else session.clearSaved() })
watch(() => props.twin, document => { if (!document && state.consents.use_twin) session.setConsent('use_twin', false) })
onMounted(async () => { await session.init(); if (props.user) void session.loadSaved() })
onBeforeUnmount(session.dispose)
</script>

<template>
  <div class="clinical-workspace agent-workspace" :dir="direction(state.locale)" :lang="state.locale">
    <header class="ct-header">
      <div>
        <h2 class="ct-title"><AppIcon name="team" :size="22" />{{ t('title') }}</h2>
        <p class="ct-muted">{{ t('subtitle') }}</p>
      </div>
      <div class="ct-header-actions">
        <span class="ct-badge warn">{{ t('draft_notice') }}</span>
        <label class="ct-inline">{{ t('language') }}
          <select :value="state.locale" @change="chooseLocale(($event.target as HTMLSelectElement).value as AgentLocale)">
            <option v-for="item in locales" :key="item.id" :value="item.id">{{ item.label }}</option>
          </select>
        </label>
      </div>
    </header>
    <p class="ct-emergency" role="note"><AppIcon name="error" :size="18" />{{ t('emergency_notice') }}</p>

    <!-- The whole team at a glance: who goes first, who is working now, who is waiting for permission. -->
    <AgentRelay :roster="roster" :locale="state.locale" :running="state.pending" />

    <p v-if="serviceDown" class="ct-warn" role="status">{{ t('service_down') }}</p>

    <div class="ag-grid">
      <div class="ag-stack ag-main">
        <section v-if="!user" class="ct-panel ct-signin">
          <h3>{{ t('sign_in_title') }}</h3><p>{{ t('sign_in_body') }}</p>
          <button type="button" class="button-primary" @click="emit('sign-in')">{{ t('sign_in') }}</button>
        </section>
        <template v-else>
          <div v-if="state.viewing" class="ct-viewing" role="status">{{ t('viewing_saved') }} <button type="button" class="ct-link" @click="session.closeSaved()">{{ t('back_live') }}</button></div>
          <AgentPermissions :consents="state.consents" :twin="twinSummary" :disabled="state.pending || readOnly" :locale="state.locale" @change="session.setConsent" />
          <AgentComposer v-model:goal="goal" :locale="state.locale" :pending="state.pending" :enabled="available && !readOnly" :nodes="nodes" :anatomy-failed="state.anatomyFailed" :anatomy-id="state.anatomyId" :side="state.side"
            :image="state.image" :image-preparing="state.imagePreparing" :image-error="state.imageError" :confirmed-modality="state.confirmedModality" :missing="gate.missing" :show-starters="!turns.length && !readOnly" :has-twin="!!twin"
            @send="submit" @anatomy="session.selectAnatomy" @side="session.setSide" @attach="session.attach" @remove-image="session.removeImage()" @allow="session.setConsent($event, true)" />
          <p v-if="state.error" class="ct-error" role="alert">{{ state.error }}</p>
          <p v-if="state.notice" class="ct-warn" role="status">{{ state.notice }} <button type="button" class="ct-link" @click="restart">{{ t('new_conversation') }}</button></p>
        </template>

        <!-- The answer appears directly under the question, not below the fold. -->
        <div ref="resultBox" class="ag-stack ag-result-anchor">
          <AgentResult v-if="run && urgency && user" :run="run" :urgency="urgency" :turns="turns" :locale="state.locale" :pending="state.pending" :read-only="readOnly"
            :has-image="!!state.image" :has-twin="!!twin" :claude-available="claudeAvailable" :reduced-motion="reducedMotion" @answer="answer" @confirm="confirmKind" @grant="grant" />
          <section v-else class="ct-panel ag-empty">
            <h3>{{ t('empty_title') }}</h3>
            <ul class="ag-capabilities">
              <li v-for="item in capabilities" :key="item.key"><span class="ag-capability-icon" aria-hidden="true"><AppIcon :name="item.icon" :size="18" /></span><span>{{ t(item.key) }}</span></li>
            </ul>
            <div class="ag-undetermined"><h4>{{ t('empty_limits_title') }}</h4><p>{{ t('empty_limits') }}</p></div>
          </section>

          <section v-if="user && (canExport || state.envelope)" class="ct-panel ag-actions" :aria-label="t('actions_title')">
            <h3>{{ t('actions_title') }}</h3>
            <div class="ag-actions-row">
              <button type="button" class="button-secondary" :disabled="!canExport || state.pending" @click="exportJson"><AppIcon name="download" :size="16" />{{ t('export_json') }}</button>
              <button type="button" class="button-secondary" :disabled="state.pending && !state.envelope" @click="restart"><AppIcon name="reset" :size="16" />{{ t('new_conversation') }}</button>
            </div>
            <p class="ct-note">{{ t('export_note') }} {{ t('new_conversation_note') }}</p>
            <template v-if="canSave">
              <p v-if="state.savedId" class="ct-ok" role="status"><AppIcon name="complete" :size="18" />{{ t('saved') }}</p>
              <template v-else>
                <label class="ct-consent"><input v-model="storageConsent" type="checkbox" data-consent="storage" :disabled="state.pending || state.saving" />{{ t('save_consent') }}</label>
                <button type="button" class="button-primary" :disabled="!storageConsent || state.pending || state.saving" @click="save">{{ state.saving ? t('saving') : t('save') }}</button>
              </template>
            </template>
          </section>
        </div>
      </div>

      <aside class="ag-stack ag-side">
        <section class="ct-panel ag-strip" :aria-label="t('status_title')">
          <div class="ag-strip-row">
            <span :class="['ag-status', state.status ? (available ? 'up' : 'down') : '']" role="status">
              <i class="ag-status-dot" aria-hidden="true"></i>{{ !state.status ? t('status_checking') : available ? t('status_available') : t('status_unavailable') }}
            </span>
            <span class="ct-badge warn">{{ t('review_required') }}</span>
          </div>
          <fieldset class="ag-brains" :disabled="state.pending || readOnly">
            <legend>{{ t('planner') }}</legend>
            <label class="ag-brain"><input type="radio" name="ag-brain" value="local" :checked="state.brain === 'local'" @change="chooseBrain('local')" /><span>{{ t('brain_local') }} <small>· {{ t('brain_local_hint') }}</small></span></label>
            <label v-if="claudeAvailable" class="ag-brain"><input type="radio" name="ag-brain" value="claude" :checked="state.brain === 'claude'" @change="chooseBrain('claude')" /><span>{{ t('brain_claude') }} <small>· {{ t('brain_claude_hint') }}</small></span></label>
          </fieldset>
          <div v-if="claudeAvailable && state.brain === 'claude'" class="ag-external">
            <p>{{ t('external_disclosure') }}</p>
            <label class="ct-consent"><input type="checkbox" data-scope="external_ai" :checked="state.consents.external_ai" :disabled="state.pending || readOnly" @change="session.setConsent('external_ai', ($event.target as HTMLInputElement).checked)" />{{ t('external_consent') }}</label>
          </div>
          <p v-else-if="state.status && !claudeAvailable" class="ct-note">{{ t('brain_local_only') }}</p>
          <p class="ct-note">{{ t('planner_note') }}</p>
        </section>
        <AgentTimeline :timeline="readOnly ? [] : state.timeline" :pending="state.pending" :stage="state.stage" :has-run="!!run" :locale="state.locale" />
        <details class="ct-panel ag-team-details">
          <summary><AppIcon name="team" :size="18" />{{ t('team_details') }}</summary>
          <AgentRoster :roster="roster" :catalog="state.catalog" :locale="state.locale" />
        </details>
      </aside>
    </div>

    <AgentSavedRuns v-if="user" :runs="state.savedRuns" :loading="state.savedLoading" :error="state.savedError" :active-id="state.viewing?.id ?? ''" :disabled="state.pending" :locale="state.locale"
      @open="openSaved" @remove="session.removeSaved" @refresh="session.loadSaved()" />
  </div>
</template>
