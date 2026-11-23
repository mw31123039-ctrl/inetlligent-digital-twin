import { computed, reactive } from 'vue'
import { readResearchImage } from '../cancer/model'
import { sideChoices } from '../clinical/anatomy'
import { clinicalApi } from '../clinical/api'
import type { AnatomyNode } from '../clinical/types'
import { ApiError } from '../services/aiApi'
import type { TwinDocument } from '../twin/model'
import { agentsApi } from './api'
import { translate, type StringKey } from './i18n'
import {
  acceptEnvelope, appendTimeline, buildTwinContext, consentGate, createRoster, effectiveBrain, emptyConsents, isKnownModality, isRunResult, reduceEvent,
  rosterFromRun, runConsents, settleRoster, stickyUrgency, withConsent,
} from './state'
import type { ConsentState, Roster, RunContext, TimelineEntry } from './state'
import type {
  AgentCatalog, AgentEnvelope, AgentLocale, AgentRunBody, AgentSide, AgentStatus, BrainKind, ConsentScope, Option, Question, SavedRunDetail, SavedRunSummary, UrgencyResult,
} from './types'

const LOCALE_KEY = 'humantwin.agents.locale'

function storedLocale(): AgentLocale {
  try { const value = localStorage.getItem(LOCALE_KEY); return value === 'ar' || value === 'ckb' ? value : 'en' } catch { return 'en' }
}

/** One prepared JPEG. It lives in this object only: never in storage, tokens, saved runs or exports. */
export interface AttachedImage { dataUrl: string; width: number; height: number; name: string; resized: boolean }
export interface RunExtra { question_id?: string; answer_codes?: string[]; confirmed_modality?: string }

export interface AgentSessionState {
  locale: AgentLocale
  status: AgentStatus | null
  catalog: AgentCatalog | null
  anatomy: AnatomyNode[]
  anatomyFailed: boolean
  consents: ConsentState
  anatomyId: string
  side: AgentSide
  image: AttachedImage | null
  imagePreparing: boolean
  imageError: string
  confirmedModality: string
  brain: BrainKind
  envelope: AgentEnvelope | null
  urgency: UrgencyResult | null
  lastGoal: string
  pending: boolean
  saving: boolean
  stage: string
  roster: Roster
  timeline: TimelineEntry[]
  error: string
  notice: string
  savedId: string
  savedRuns: SavedRunSummary[]
  savedLoading: boolean
  savedError: string
  viewing: SavedRunDetail | null
}

/**
 * The live care-team conversation. Generation guards make sure a late reply never overwrites a newer
 * state, and the attached image is dropped on reset, sign-out and unmount.
 */
export function useAgentSession(options: { twin?: () => TwinDocument | null | undefined } = {}) {
  const state = reactive<AgentSessionState>({
    locale: storedLocale(), status: null, catalog: null, anatomy: [], anatomyFailed: false, consents: emptyConsents(), anatomyId: '', side: 'unknown',
    image: null, imagePreparing: false, imageError: '', confirmedModality: '', brain: 'local', envelope: null, urgency: null, lastGoal: '', pending: false, saving: false,
    stage: '', roster: createRoster(), timeline: [], error: '', notice: '', savedId: '', savedRuns: [], savedLoading: false, savedError: '', viewing: null,
  })
  let generation = 0, imageRevision = 0
  let controller: AbortController | undefined
  const t = (key: StringKey) => translate(state.locale, key)
  const twinDocument = () => options.twin?.() ?? null

  const nodes = computed(() => new Map<string, AnatomyNode>(state.anatomy.map(node => [node.id, node])))
  const claudeAvailable = computed(() => (state.catalog?.brains ?? state.status?.brains ?? []).some(brain => brain.kind === 'claude' && brain.available))
  const available = computed(() => !!state.status?.available)
  const run = computed(() => state.viewing?.run ?? state.envelope?.run ?? null)
  const turns = computed(() => state.viewing?.turns ?? state.envelope?.turns ?? [])
  const readOnly = computed(() => !!state.viewing)
  const roster = computed(() => state.viewing ? rosterFromRun(state.viewing.run) : state.roster)
  const urgency = computed(() => state.viewing ? state.viewing.run.urgency : state.urgency ?? state.envelope?.run?.urgency ?? null)
  const context = computed<RunContext>(() => ({ hasImage: !!state.image, hasTwin: !!twinDocument(), brain: state.brain, claudeAvailable: claudeAvailable.value }))
  const gate = computed(() => consentGate(state.consents, context.value))

  async function init() {
    const version = generation
    try { const status = await agentsApi.status(); if (version === generation) state.status = status } catch { if (version === generation) state.status = { available: false, brains: [], clinical_review_required: true } }
    try { const catalog = await agentsApi.catalog(); if (version === generation && catalog?.schema_version === 'humantwin-agent-catalog-v1') state.catalog = catalog } catch { /* the roster falls back to its built-in tool list */ }
    try { const catalog = await clinicalApi.catalog(); if (version === generation) { state.anatomy = (catalog.anatomy ?? []).filter(node => node.status === 'active'); state.anatomyFailed = false } } catch { if (version === generation) state.anatomyFailed = true }
  }

  function setLocale(locale: AgentLocale) {
    state.locale = locale
    try { localStorage.setItem(LOCALE_KEY, locale) } catch { /* per-viewer convenience only */ }
  }

  function selectAnatomy(id: string) {
    state.anatomyId = nodes.value.has(id) ? id : ''
    const choices = sideChoices(nodes.value.get(state.anatomyId))
    if (!choices.includes(state.side)) state.side = choices[0] ?? 'unknown'
  }
  function setSide(side: AgentSide) { if (sideChoices(nodes.value.get(state.anatomyId)).includes(side)) state.side = side }

  function setConsent(scope: ConsentScope, value: boolean) { state.consents = withConsent(state.consents, scope, value) }
  function setBrain(brain: BrainKind) {
    state.brain = brain === 'claude' && claudeAvailable.value ? 'claude' : 'local'
    if (state.brain === 'local') state.consents = withConsent(state.consents, 'external_ai', false)
  }

  async function attach(file: File) {
    const revision = ++imageRevision
    state.imagePreparing = true; state.imageError = ''
    try {
      const prepared = await readResearchImage(file)
      if (revision !== imageRevision) return false
      if (!/^data:image\/jpeg;base64,[A-Za-z0-9+/=]+$/.test(prepared.dataUrl)) throw new Error(t('attach_failed'))
      state.image = { dataUrl: prepared.dataUrl, width: prepared.width, height: prepared.height, name: (prepared.name ?? '').slice(0, 120), resized: !!prepared.resized }
      state.confirmedModality = ''
      return true
    } catch (error) {
      if (revision === imageRevision) state.imageError = error instanceof Error && error.message ? error.message : t('attach_failed')
      return false
    } finally { if (revision === imageRevision) state.imagePreparing = false }
  }
  function removeImage() { imageRevision++; state.image = null; state.imagePreparing = false; state.imageError = ''; state.confirmedModality = '' }

  function fail(error: unknown, version: number) {
    if (version !== generation) return
    state.roster = settleRoster(state.roster)
    state.error = error instanceof Error && error.message ? error.message : t('error_generic')
    if (error instanceof ApiError && [409, 410].includes(error.status)) state.notice = t('error_expired')
  }

  /** Creates the server session. The required processing acknowledgement must already be ticked. */
  async function start() {
    if (state.envelope) return true
    if (state.pending || !state.consents.processing) return false
    const version = ++generation
    controller = new AbortController()
    state.pending = true; state.error = ''; state.notice = ''
    try {
      const envelope = acceptEnvelope(await agentsApi.start({ locale: state.locale, processing_acknowledged: true }, controller.signal))
      if (version !== generation) return false
      state.envelope = envelope
      return true
    } catch (error) { fail(error, version); return false }
    finally { if (version === generation) state.pending = false }
  }

  /** Sends one message to the team and follows its progress. Returns true when a validated result arrived. */
  async function send(goal: string, extra: RunExtra = {}) {
    const text = goal.trim()
    if (!text || state.pending || state.viewing) return false
    if (text.length > 2000) { state.error = t('error_too_long'); return false }
    const missing = gate.value.missing[0]
    if (missing) { state.error = missing === 'image_processing' || missing === 'external_ai' ? t(`gate_${missing}`) : t('gate_processing'); return false }
    const version = ++generation
    controller = new AbortController()
    const signal = controller.signal
    state.pending = true; state.error = ''; state.notice = ''; state.stage = ''; state.roster = createRoster(); state.timeline = []; state.viewing = null
    try {
      let current = state.envelope
      if (!current) {
        current = acceptEnvelope(await agentsApi.start({ locale: state.locale, processing_acknowledged: true }, signal))
        if (version !== generation) return false
        state.envelope = current
      }
      const body: AgentRunBody = { token: current.token, goal: text, locale: state.locale, brain: effectiveBrain(state.consents, context.value), consents: runConsents(state.consents, context.value) }
      if (state.anatomyId) body.anatomy = { id: state.anatomyId, side: state.side }
      if (state.image) {
        body.image_data_url = state.image.dataUrl
        const modality = extra.confirmed_modality ?? state.confirmedModality
        if (isKnownModality(modality)) body.confirmed_modality = modality
      }
      const twin = state.consents.use_twin ? buildTwinContext(twinDocument()) : null
      if (twin) body.twin_context = twin
      if (extra.question_id) { body.question_id = extra.question_id; body.answer_codes = extra.answer_codes ?? [] }
      else state.lastGoal = text
      const envelope = await agentsApi.run(current.id, body, {
        onStage: stage => { if (version === generation) state.stage = stage },
        onEvent: event => { if (version === generation) { state.roster = reduceEvent(state.roster, event); state.timeline = appendTimeline(state.timeline, event) } },
      }, signal)
      if (version !== generation) return false
      if (envelope.id !== current.id || !envelope.run) throw new Error(t('error_invalid'))
      state.envelope = envelope
      state.urgency = stickyUrgency(state.urgency, envelope.run.urgency)
      state.roster = rosterFromRun(envelope.run)
      state.savedId = ''
      if (body.confirmed_modality) state.confirmedModality = body.confirmed_modality
      return true
    } catch (error) { fail(error, version); return false }
    finally { if (version === generation) { state.pending = false; state.stage = '' } }
  }

  /** The user's explicit choice of image kind. A kind the classifiers do not support is recorded as an answer only. */
  function confirmImageType(modality: string, question?: Question) {
    if (!state.image) { state.error = t('confirm_kind_no_image'); return Promise.resolve(false) }
    const label = question?.options.find(option => option.code === modality)?.label ?? modality
    const answer = question ? { question_id: question.id, answer_codes: [modality] } : {}
    if (!isKnownModality(modality)) return question ? send(label, answer) : Promise.resolve(false)
    return send(state.lastGoal || label, { ...answer, confirmed_modality: modality })
  }

  /** Answers a follow-up question with one option, several options or free text. */
  function answer(question: Question, choice: Option | Option[] | string) {
    if (typeof choice === 'string') return send(choice, { question_id: question.id, answer_codes: [] })
    const picked = Array.isArray(choice) ? choice : [choice]
    if (!picked.length) return Promise.resolve(false)
    if (question.kind === 'confirm_image_type' && picked.length === 1) return confirmImageType(picked[0]!.code, question)
    if (question.kind === 'choose_anatomy' && picked.length === 1 && nodes.value.has(picked[0]!.code)) selectAnatomy(picked[0]!.code)
    return send(picked.map(option => option.label).join(', '), { question_id: question.id, answer_codes: picked.map(option => option.code) })
  }

  /** Human in the loop: grant one scope, then run the last request again with the new permission. */
  function grantConsent(scope: ConsentScope) {
    if (scope === 'use_twin' && !twinDocument()) { state.error = t('twin_missing'); return Promise.resolve(false) }
    if (scope === 'external_ai') { if (!claudeAvailable.value) return Promise.resolve(false); state.brain = 'claude' }
    state.consents = withConsent(state.consents, scope, true)
    return state.lastGoal && state.envelope && !state.viewing ? send(state.lastGoal) : Promise.resolve(false)
  }

  /** Saves the turns and the last run (never an image). The caller must have collected explicit consent. */
  async function save(consented: boolean) {
    const current = state.envelope
    if (!consented || !current?.run || state.pending || state.saving || state.savedId) return null
    const version = generation
    state.saving = true; state.error = ''
    try {
      const result = await agentsApi.save(current.id, current.token)
      if (version !== generation) return null
      state.savedId = result.id
      void loadSaved()
      return result.id
    } catch (error) { fail(error, version); return null }
    finally { if (version === generation) state.saving = false }
  }

  /** New conversation: drops the server session, the image and (optionally) every permission. */
  function reset(clearConsents = false) {
    generation++
    controller?.abort()
    const id = state.envelope?.id
    if (id && !state.savedId) void agentsApi.discard(id).catch(() => undefined)
    removeImage()
    state.envelope = null; state.urgency = null; state.lastGoal = ''; state.pending = false; state.saving = false; state.stage = ''; state.roster = createRoster(); state.timeline = []
    state.error = ''; state.notice = ''; state.savedId = ''; state.viewing = null
    if (clearConsents) { state.consents = emptyConsents(); state.brain = 'local' }
  }

  async function loadSaved() {
    const version = generation
    state.savedLoading = true; state.savedError = ''
    try {
      const list = await agentsApi.list()
      if (version === generation) state.savedRuns = Array.isArray(list?.runs) ? [...list.runs].sort((a, b) => String(b.created_at).localeCompare(String(a.created_at))) : []
    } catch (error) { if (version === generation) state.savedError = error instanceof Error && error.message ? error.message : t('error_generic') }
    finally { if (version === generation) state.savedLoading = false }
  }
  async function openSaved(id: string) {
    if (state.pending) return false
    const version = generation
    state.savedError = ''
    try {
      const detail = await agentsApi.show(id)
      if (version !== generation) return false
      if (!detail || !isRunResult(detail.run) || !Array.isArray(detail.turns)) throw new Error(t('error_invalid'))
      state.viewing = detail
      return true
    } catch (error) { if (version === generation) state.savedError = error instanceof Error && error.message ? error.message : t('error_generic'); return false }
  }
  function closeSaved() { state.viewing = null }
  async function removeSaved(id: string) {
    const version = generation
    state.savedError = ''
    try {
      await agentsApi.remove(id)
      if (version !== generation) return false
      state.savedRuns = state.savedRuns.filter(item => item.id !== id)
      if (state.viewing?.id === id) state.viewing = null
      if (state.savedId === id) state.savedId = ''
      return true
    } catch (error) { if (version === generation) state.savedError = error instanceof Error && error.message ? error.message : t('error_generic'); return false }
  }
  function clearSaved() { state.savedRuns = []; state.savedError = ''; state.viewing = null }

  function dispose() { generation++; controller?.abort(); imageRevision++; state.image = null }

  return {
    state, nodes, claudeAvailable, available, run, turns, readOnly, roster, urgency, context, gate,
    init, setLocale, selectAnatomy, setSide, setConsent, setBrain, attach, removeImage, start, send, answer, confirmImageType, grantConsent, save, reset,
    loadSaved, openSaved, closeSaved, removeSaved, clearSaved, dispose,
  }
}
