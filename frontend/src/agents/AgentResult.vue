<script setup lang="ts">
import { computed, nextTick, onMounted, reactive, ref, watch } from 'vue'
import AppIcon from '../components/AppIcon.vue'
import AgentSourceCard from './AgentSourceCard.vue'
import { translate, translateId, type StringKey } from './i18n'
import { SUPPORTED_IMAGE_KINDS, groupFindings, isUrgent, urgencyTone } from './state'
import type { AgentId, AgentLocale, AgentRunResult, AgentTurn, ConsentRequest, ConsentScope, Option, Question, UrgencyResult } from './types'

const props = defineProps<{
  run: AgentRunResult; urgency: UrgencyResult; turns: AgentTurn[]; locale: AgentLocale; pending: boolean; readOnly: boolean
  hasImage: boolean; hasTwin: boolean; claudeAvailable: boolean; reducedMotion: boolean
}>()
const emit = defineEmits<{ answer: [question: Question, choice: Option | Option[] | string]; confirm: [modality: string, question: Question]; grant: [scope: ConsentScope] }>()
const t = (key: StringKey, values: Record<string, string | number> = {}) => translate(props.locale, key, values)
const ICONS: Record<AgentId, string> = { orchestrator: 'overview', safety: 'shield', intake: 'chat', evidence: 'book', imaging: 'scan', dental: 'tooth', twin: 'activity', critic: 'complete', reporter: 'clipboard' }
const picked = reactive<Record<string, string[]>>({}), texts = reactive<Record<string, string>>({})
const otherKind = ref(''), urgentBox = ref<HTMLElement>()
const sources = new Map<string, HTMLElement>()

const tone = computed(() => urgencyTone(props.urgency.level))
const urgent = computed(() => isUrgent(props.urgency.level))
const groups = computed(() => groupFindings(props.run))
const locked = computed(() => props.pending || props.readOnly)
const guardClean = computed(() => !props.run.guard.claims_blocked && !props.run.guard.findings_dropped && !props.run.guard.injection_flags && !props.run.guard.notes.length)
const versions = computed(() => Object.entries(props.run.versions ?? {}))
/** Sources are shown as 1, 2, 3 in the order they are listed; the internal ids stay in the export. */
const sourceNumber = computed(() => new Map(props.run.citations.map((citation, index) => [citation.id, index + 1])))
/** One card per scope, even when several tools asked for the same permission. */
const requests = computed(() => props.run.consent_requests.filter((request, index, all) => all.findIndex(item => item.scope === request.scope) === index))
const brainLines = computed(() => {
  const brain = props.run.brain, lines: { text: string; external: boolean }[] = []
  if (brain.fell_back_to_local) {
    lines.push({ text: t('brain_fallback'), external: false })
    if (brain.reason) lines.push({ text: t('fallback_reason', { reason: brain.reason }), external: false })
    if (brain.external_requests) lines.push({ text: t('brain_external_requests'), external: true })
  } else if (brain.kind === 'claude') lines.push({ text: t('brain_used_external', { model: brain.model || 'Claude' }), external: true })
  else lines.push(brain.external_requests ? { text: t('brain_external_requests'), external: true } : { text: t('brain_used_local'), external: false })
  return lines
})
const usage = computed(() => t('usage_line', { tools: props.run.usage.tool_calls, models: props.run.usage.model_calls, input: props.run.usage.input_tokens, output: props.run.usage.output_tokens, ms: Math.round(props.run.usage.duration_ms) }))

const canGrant = (request: ConsentRequest) => !locked.value && !(request.scope === 'use_twin' && !props.hasTwin) && !(request.scope === 'external_ai' && !props.claudeAvailable)
function toggle(question: Question, code: string) {
  const current = picked[question.id] ?? []
  if (code === 'none') { picked[question.id] = current.includes('none') ? [] : ['none']; return }
  picked[question.id] = current.includes(code) ? current.filter(item => item !== code) : [...current.filter(item => item !== 'none'), code]
}
function choose(question: Question, option: Option) {
  if (locked.value) return
  if (question.kind === 'confirm_image_type') emit('confirm', option.code, question)
  else emit('answer', question, option)
}
function submitPicked(question: Question) {
  const options = question.options.filter(option => (picked[question.id] ?? []).includes(option.code))
  if (options.length && !locked.value) emit('answer', question, options)
}
function submitText(question: Question) {
  const text = (texts[question.id] ?? '').trim()
  if (text && !locked.value) emit('answer', question, text)
}
function confirmOther(question: Question) { if (otherKind.value && !locked.value) emit('confirm', otherKind.value, question) }
function setSource(id: string, element: unknown) { if (element instanceof HTMLElement) sources.set(id, element); else sources.delete(id) }
function showSource(id: string) {
  const element = sources.get(id)
  if (!element) return
  element.scrollIntoView({ behavior: props.reducedMotion ? 'auto' : 'smooth', block: 'nearest' })
  element.focus({ preventScroll: true })
}
async function focusUrgent() { if (urgent.value && !props.readOnly) { await nextTick(); urgentBox.value?.focus() } }
watch(() => props.run.run_id, () => {
  for (const key of Object.keys(picked)) delete picked[key]
  for (const key of Object.keys(texts)) delete texts[key]
  otherKind.value = ''
  void focusUrgent()
})
onMounted(focusUrgent)
</script>

<template>
  <section class="ct-panel ag-result" :aria-label="t('result_title')" :aria-busy="pending">
    <div class="ct-panel-head">
      <h3><AppIcon name="clipboard" :size="20" />{{ t('result_title') }}</h3>
      <span><span :class="['ct-badge', run.status === 'completed' ? 'ok' : run.status === 'urgent' || run.status === 'failed' ? 'danger' : 'warn']">{{ translateId(locale, 'run_', run.status) }}</span><span class="ct-badge warn">{{ t('review_required') }}</span></span>
    </div>

    <div ref="urgentBox" :class="['ag-urgency', tone]" :role="urgent ? 'alert' : undefined" :aria-live="urgent ? 'assertive' : undefined" tabindex="-1" :data-level="urgency.level">
      <template v-if="urgent">
        <span class="ct-small"><strong>{{ t('urgent_first') }}</strong></span>
        <p class="ag-urgency-action">{{ urgency.action }}</p>
        <div class="ag-urgency-head"><span :class="['ct-level', urgency.level]">{{ t(`lvl_${urgency.level}` as StringKey) }}</span></div>
      </template>
      <template v-else>
        <div class="ag-urgency-head"><strong>{{ t('urgency') }}</strong><span :class="['ct-level', urgency.level]">{{ t(`lvl_${urgency.level}` as StringKey) }}</span></div>
        <p v-if="urgency.action" class="ag-urgency-action">{{ urgency.action }}</p>
      </template>
      <ul v-if="urgency.reasons.length" :aria-label="t('reasons')"><li v-for="(reason, index) in urgency.reasons" :key="index">{{ reason }}</li></ul>
      <p class="ct-small">
        <span :class="['ct-badge', urgency.screened ? 'ok' : 'warn']">{{ urgency.screened ? t('screen_done') : t('screen_pending') }}</span>
        <span v-if="urgency.persisted_from_prior" class="ct-badge warn">{{ t('persisted') }}</span>
      </p>
      <p v-if="urgent" class="ct-small">{{ t('urgent_stays') }}</p>
    </div>

    <p v-if="run.reply" class="ag-reply">{{ run.reply }}</p>

    <details v-if="turns.length" class="ag-details">
      <summary>{{ t('conversation') }} <span class="ct-count">{{ turns.length }}</span></summary>
      <ol class="ct-transcript ag-turns">
        <li v-for="(turn, index) in turns" :key="index" :class="['ct-message', turn.role]">
          <span class="ct-avatar" aria-hidden="true"><AppIcon :name="turn.role === 'user' ? 'user' : 'team'" :size="16" /></span>
          <div class="ct-bubble"><span class="ct-tag">{{ turn.role === 'user' ? t('you') : t('team') }}</span><span dir="auto">{{ turn.text }}</span></div>
        </li>
      </ol>
    </details>

    <div v-if="requests.length" class="ag-stack" role="group" :aria-label="t('consent_title')">
      <div v-for="request in requests" :key="request.scope" class="ag-request" :data-scope="request.scope">
        <strong><AppIcon name="shield" :size="18" /> {{ t('consent_title') }}: {{ t(`consent_${request.scope}` as StringKey) }}</strong>
        <p>{{ t('consent_request', { agent: translateId(locale, 'agent_', request.agent), tool: translateId(locale, 'tool_', request.tool) }) }} <span v-if="request.reason" dir="auto">{{ request.reason }}</span></p>
        <p class="ct-small">{{ t(`consent_${request.scope}_note` as StringKey, { max: 120 }) }}</p>
        <p v-if="request.scope === 'use_twin' && !hasTwin" class="ct-small">{{ t('twin_missing') }}</p>
        <p v-else-if="request.scope === 'external_ai' && !claudeAvailable" class="ct-small">{{ t('brain_local_only') }}</p>
        <button v-if="!readOnly" type="button" class="button-primary" :disabled="!canGrant(request)" @click="emit('grant', request.scope)">{{ t('allow_continue') }}</button>
        <p v-if="!readOnly" class="ct-small">{{ t('consent_declined_note') }}</p>
      </div>
    </div>

    <div v-if="run.questions.length && !readOnly" class="ag-stack" role="group" :aria-label="t('questions_title')">
      <h4>{{ t('questions_title') }}</h4>
      <div v-for="question in run.questions" :key="question.id" class="ct-question" :data-kind="question.kind">
        <span class="ct-small ct-muted">{{ question.kind === 'confirm_image_type' ? t('confirm_kind_title') : t('asked_by', { agent: translateId(locale, 'agent_', question.agent) }) }}</span>
        <p class="ct-question-text">{{ question.text }}</p>
        <details v-if="question.purpose" class="ct-why"><summary>{{ t('why') }}</summary><p>{{ question.purpose }}</p></details>
        <template v-if="question.kind === 'confirm_image_type'">
          <p class="ct-note">{{ t('confirm_kind_note') }}</p>
          <p v-if="!hasImage" class="ct-warn" role="status">{{ t('confirm_kind_no_image') }}</p>
          <div v-if="question.options.length" class="ct-options" role="group" :aria-label="question.text">
            <button v-for="option in question.options" :key="option.code" type="button" class="ct-option" :disabled="locked || !hasImage" @click="choose(question, option)">{{ option.label }}</button>
          </div>
          <div class="ag-kind-other">
            <label class="ct-inline">{{ t('confirm_kind_other') }}
              <select v-model="otherKind" :disabled="locked || !hasImage">
                <option value="">{{ t('confirm_kind_pick') }}</option>
                <option v-for="kind in SUPPORTED_IMAGE_KINDS" :key="kind.modality" :value="kind.modality">{{ kind.label }}</option>
              </select>
            </label>
            <button type="button" class="button-secondary" :disabled="locked || !hasImage || !otherKind" @click="confirmOther(question)">{{ t('confirm_kind_apply') }}</button>
          </div>
        </template>
        <template v-else>
          <div v-if="question.options.length" class="ct-options" role="group" :aria-label="question.text">
            <template v-if="question.multi_select">
              <button v-for="option in question.options" :key="option.code" type="button" class="ct-option" :aria-pressed="(picked[question.id] ?? []).includes(option.code)" :disabled="locked" @click="toggle(question, option.code)">
                <AppIcon v-if="(picked[question.id] ?? []).includes(option.code)" name="check" :size="15" />{{ option.label }}
              </button>
              <button type="button" class="button-primary ct-submit" :disabled="locked || !(picked[question.id] ?? []).length" @click="submitPicked(question)">{{ t('submit_choices') }}</button>
            </template>
            <button v-for="option in question.options" v-else :key="option.code" type="button" class="ct-option" :disabled="locked" @click="choose(question, option)">{{ option.label }}</button>
          </div>
          <form v-if="question.free_text" class="ct-input" @submit.prevent="submitText(question)">
            <label class="sr-only" :for="`ag-answer-${question.id}`">{{ t('type_answer') }}</label>
            <input :id="`ag-answer-${question.id}`" v-model="texts[question.id]" type="text" maxlength="2000" autocomplete="off" :placeholder="t('type_answer')" :disabled="locked" />
            <button type="submit" class="button-primary" :disabled="locked || !(texts[question.id] ?? '').trim()"><AppIcon name="send" :size="16" />{{ t('answer_send') }}</button>
          </form>
        </template>
      </div>
    </div>

    <div class="ag-stack">
      <h4>{{ t('findings_title') }}</h4>
      <p v-if="!groups.length" class="ct-status">{{ t('findings_none') }}</p>
      <div v-for="group in groups" :key="group.agent" class="ag-group" :data-agent="group.agent">
        <div class="ag-group-head"><span class="ct-avatar" aria-hidden="true"><AppIcon :name="ICONS[group.agent]" :size="16" /></span><strong>{{ translateId(locale, 'agent_', group.agent) }}</strong><span class="ct-count">{{ group.findings.length }}</span></div>
        <article v-for="finding in group.findings" :key="finding.id" :class="['ag-finding', finding.basis]">
          <header>
            <strong>{{ finding.title }}</strong>
            <span class="ct-badge neutral">{{ translateId(locale, 'kind_', finding.kind) }}</span>
            <span :class="['ag-basis', finding.basis]"><span class="sr-only">{{ t('basis') }}: </span>{{ translateId(locale, 'basis_', finding.basis) }}</span>
          </header>
          <p v-if="finding.detail">{{ finding.detail }}</p>
          <p v-if="finding.basis === 'research_model_output'" class="ag-research-note">{{ t('research_output_note') }}</p>
          <template v-if="finding.caveats.length"><span class="ct-small"><strong>{{ t('caveats') }}</strong></span><ul class="ct-small"><li v-for="(caveat, index) in finding.caveats" :key="index">{{ caveat }}</li></ul></template>
          <p v-if="finding.citation_ids.length" class="ct-small">
            <button v-for="id in finding.citation_ids.filter(item => sourceNumber.has(item))" :key="id" type="button" class="ct-cite" :aria-label="t('show_source', { id: sourceNumber.get(id) ?? id })" @click="showSource(id)">{{ sourceNumber.get(id) }}</button>
          </p>
        </article>
      </div>
    </div>

    <div v-if="run.citations.length" class="ag-stack">
      <h4>{{ t('sources_title') }} <span class="ct-count">{{ run.citations.length }}</span></h4>
      <p class="ct-note">{{ t('sources_note') }}</p>
      <ul class="ag-sources">
        <li v-for="citation in run.citations" :key="citation.id" :ref="element => setSource(citation.id, element)" tabindex="-1"><AgentSourceCard :citation="citation" :number="sourceNumber.get(citation.id)" :locale="locale" /></li>
      </ul>
    </div>

    <div class="ag-brief">
      <h4>{{ t('brief_title') }}</h4>
      <p v-if="run.brief.headline" class="ag-brief-headline">{{ run.brief.headline }}</p>
      <div v-if="run.brief.summary_points.length || run.brief.next_steps.length" class="ag-brief-cols">
        <div v-if="run.brief.summary_points.length" class="ag-brief-card"><h5>{{ t('summary') }}</h5><ul><li v-for="(item, index) in run.brief.summary_points" :key="index">{{ item }}</li></ul></div>
        <div v-if="run.brief.next_steps.length" class="ag-brief-card next"><h5>{{ t('next_steps') }}</h5><ol><li v-for="(item, index) in run.brief.next_steps" :key="index">{{ item }}</li></ol></div>
      </div>
      <div class="ag-undetermined">
        <h4>{{ t('not_determined') }}</h4>
        <ul v-if="run.brief.not_determined.length"><li v-for="(item, index) in run.brief.not_determined" :key="index">{{ item }}</li></ul>
        <p v-else>{{ t('not_determined_default') }}</p>
      </div>
      <template v-if="run.brief.disclaimers.length || run.disclaimer">
        <h4>{{ t('disclaimers') }}</h4>
        <ul class="ct-small"><li v-for="(item, index) in run.brief.disclaimers" :key="index">{{ item }}</li><li v-if="run.disclaimer">{{ run.disclaimer }}</li></ul>
      </template>
    </div>

    <details class="ag-details ag-plan">
      <summary>{{ t('plan_trace', { steps: run.trace.length }) }}</summary>
      <template v-if="run.plan.length">
        <h4>{{ t('plan') }}</h4>
        <ol class="ct-small">
          <li v-for="step in run.plan" :key="step.id"><strong>{{ translateId(locale, 'agent_', step.agent) }}</strong><template v-if="step.tool"> · {{ translateId(locale, 'tool_', step.tool) }}</template><template v-if="step.intent"> — {{ step.intent }}</template> <span :class="['ct-badge', step.status === 'done' ? 'ok' : step.status === 'failed' ? 'danger' : step.status === 'planned' || step.status === 'skipped' ? 'neutral' : 'warn']">{{ translateId(locale, 'st_', step.status) }}</span></li>
        </ol>
      </template>
      <h4>{{ t('trace') }}</h4>
      <div class="ag-table-wrap" tabindex="0" role="region" :aria-label="t('trace')">
        <table class="ag-table">
          <thead><tr><th scope="col">{{ t('col_step') }}</th><th scope="col">{{ t('col_agent') }}</th><th scope="col">{{ t('col_kind') }}</th><th scope="col">{{ t('col_tool') }}</th><th scope="col">{{ t('col_status') }}</th><th scope="col">{{ t('col_note') }}</th><th scope="col">{{ t('col_time') }}</th></tr></thead>
          <tbody>
            <tr v-for="step in run.trace" :key="step.seq">
              <td class="num">{{ step.seq + 1 }}</td><td>{{ translateId(locale, 'agent_', step.agent) }}</td><td>{{ translateId(locale, 'trace_', step.kind) }}</td>
              <td>{{ step.tool ? translateId(locale, 'tool_', step.tool) : '—' }}</td><td>{{ translateId(locale, 'st_', step.status) }}</td><td dir="auto">{{ step.label }}</td><td class="num">{{ t('ms', { n: Math.round(step.duration_ms) }) }}</td>
            </tr>
          </tbody>
        </table>
      </div>
    </details>

    <div class="ag-guard ag-stack">
      <h4><AppIcon name="complete" :size="16" /> {{ t('guard_title') }}</h4>
      <p v-if="guardClean" class="ct-small">{{ t('guard_clean') }}</p>
      <template v-else>
        <dl>
          <div><dt>{{ t('guard_claims') }}</dt><dd>{{ run.guard.claims_blocked }}</dd></div>
          <div><dt>{{ t('guard_dropped') }}</dt><dd>{{ run.guard.findings_dropped }}</dd></div>
          <div><dt>{{ t('guard_injection') }}</dt><dd>{{ run.guard.injection_flags }}</dd></div>
        </dl>
        <ul v-if="run.guard.notes.length" class="ct-small"><li v-for="(note, index) in run.guard.notes" :key="index" dir="auto">{{ note }}</li></ul>
      </template>
    </div>

    <div class="ag-usage" :data-brain="run.brain.kind" :data-external="run.brain.external_requests">
      <strong>{{ t('usage_title') }}</strong>
      <span v-for="(line, index) in brainLines" :key="index" :class="{ external: line.external }">{{ line.text }}</span>
      <span>{{ usage }}</span>
      <details v-if="versions.length"><summary>{{ t('versions') }}</summary><dl class="ag-versions" dir="ltr"><div v-for="[name, value] in versions" :key="name"><dt>{{ name }}</dt><dd>{{ value }}</dd></div></dl></details>
    </div>
  </section>
</template>
