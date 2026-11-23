import labels from '../../../contracts/cancer-image-type-labels.v1.json'
import { activeObservations, metrics } from '../twin/model'
import type { TwinDocument } from '../twin/model'
import { AGENT_IDS, CONSENT_SCOPES, EVENT_KINDS, URGENCY_ORDER } from './types'
import type {
  AgentEnvelope, AgentEvent, AgentId, AgentLocale, AgentRunResult, AgentTurn, BrainKind, Citation, ConsentScope, Finding, RunConsents, StepStatus,
  TwinContext, TwinObservation, UrgencyLevel, UrgencyResult,
} from './types'

/** Pure state helpers of the care-team workspace. Nothing here touches the network, the DOM or storage. */

// ------------------------------------------------------------------------------------------- roster
export type AgentState = 'idle' | 'working' | 'done' | 'needs_consent' | 'blocked' | 'failed'
export type ChipState = 'running' | StepStatus
export interface ToolChip { tool: string; status: ChipState; ms: number | null; calls: number }
export interface RosterEntry {
  id: AgentId; status: AgentState; tools: ToolChip[]; ms: number | null
  /** True between agent_started and agent_finished. */
  active: boolean
  /** The safety agent raised urgent guidance in this run. */
  urgent: boolean
}
export type Roster = RosterEntry[]

const STEP_STATUSES: readonly string[] = ['ok', 'skipped', 'needs_consent', 'unavailable', 'failed', 'blocked', 'timeout']
const TOOL_PATTERN = /^[a-z][a-z0-9_]{1,47}$/
const STATUS_PATTERN = /^[a-z_]{2,24}$/

export function createRoster(): Roster {
  return AGENT_IDS.map(id => ({ id, status: 'idle', tools: [], ms: null, active: false, urgent: false }))
}

/** Accepts one streamed progress line only if it is identifiers and timings in the contract's shape. */
export function parseEvent(value: unknown): AgentEvent | null {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return null
  const item = value as Record<string, unknown>
  const allowed = ['type', 'seq', 'kind', 'agent', 'tool', 'status', 'ms']
  if (Object.keys(item).some(key => !allowed.includes(key))) return null
  if (typeof item.seq !== 'number' || !Number.isInteger(item.seq) || item.seq < 0) return null
  if (typeof item.kind !== 'string' || !(EVENT_KINDS as readonly string[]).includes(item.kind)) return null
  if (typeof item.agent !== 'string' || !(AGENT_IDS as readonly string[]).includes(item.agent)) return null
  const tool = item.tool ?? null, status = item.status ?? null, ms = item.ms ?? null
  if (tool !== null && (typeof tool !== 'string' || !TOOL_PATTERN.test(tool))) return null
  if (status !== null && (typeof status !== 'string' || !STATUS_PATTERN.test(status))) return null
  if (ms !== null && (typeof ms !== 'number' || !Number.isFinite(ms) || ms < 0)) return null
  return { type: 'event', seq: item.seq, kind: item.kind as AgentEvent['kind'], agent: item.agent as AgentId, tool, status, ms }
}

function stepStatus(status: string | null): StepStatus {
  return status !== null && STEP_STATUSES.includes(status) ? status as StepStatus : 'ok'
}
function attention(status: StepStatus): AgentState | null {
  if (status === 'needs_consent') return 'needs_consent'
  if (status === 'failed' || status === 'timeout') return 'failed'
  if (status === 'blocked' || status === 'unavailable') return 'blocked'
  return null
}
/** The most important unresolved state among an agent's tools: consent first, then failures, then blocks. */
function chipAttention(tools: ToolChip[]): AgentState | null {
  const states = tools.map(chip => chip.status === 'running' ? null : attention(chip.status))
  return (['needs_consent', 'failed', 'blocked'] as const).find(state => states.includes(state)) ?? null
}
function upsertChip(tools: ToolChip[], tool: string, status: ChipState, ms: number | null, countCall: boolean): ToolChip[] {
  const existing = tools.find(chip => chip.tool === tool)
  if (!existing) return [...tools, { tool, status, ms, calls: 1 }]
  return tools.map(chip => chip.tool === tool ? { tool, status, ms: ms ?? chip.ms, calls: chip.calls + (countCall ? 1 : 0) } : chip)
}

function advance(entry: RosterEntry, event: AgentEvent): RosterEntry {
  switch (event.kind) {
    case 'agent_started':
      return { ...entry, status: 'working', active: true }
    case 'agent_finished': {
      const outcome = stepStatus(event.status)
      const held = chipAttention(entry.tools) ?? (['needs_consent', 'blocked', 'failed'].includes(entry.status) ? entry.status : null)
      const status = attention(outcome) ?? held ?? (outcome === 'skipped' && !entry.tools.length ? 'idle' : 'done')
      return { ...entry, status, active: false, ms: event.ms ?? entry.ms }
    }
    case 'tool_started':
      return event.tool ? { ...entry, status: 'working', tools: upsertChip(entry.tools, event.tool, 'running', null, true) } : { ...entry, status: 'working' }
    case 'tool_finished': {
      const outcome = stepStatus(event.status)
      const tools = event.tool ? upsertChip(entry.tools, event.tool, outcome, event.ms, false) : entry.tools
      const running = entry.active || tools.some(chip => chip.status === 'running')
      return { ...entry, tools, status: running ? 'working' : chipAttention(tools) ?? 'done' }
    }
    case 'handoff':
    case 'brain':
      return entry.status === 'idle' ? { ...entry, status: 'working' } : entry
    case 'guard':
      return { ...entry, status: attention(stepStatus(event.status)) === 'failed' ? 'failed' : 'done', active: false, ms: event.ms ?? entry.ms }
    case 'consent_required':
      return { ...entry, status: 'needs_consent', active: false, tools: event.tool ? upsertChip(entry.tools, event.tool, 'needs_consent', event.ms, false) : entry.tools }
    case 'urgent':
      return { ...entry, urgent: true }
    default:
      return entry
  }
}

/** Applies one stream event to the roster and returns a new roster (the input is never mutated). */
export function reduceEvent(roster: Roster, event: AgentEvent): Roster {
  if (!(AGENT_IDS as readonly string[]).includes(event.agent)) return roster
  if (event.kind === 'run_started') return createRoster().map(entry => entry.id === event.agent ? { ...entry, status: 'working', active: true } : entry)
  return roster.map(entry => entry.id === event.agent ? advance(entry, event) : entry)
}

// In a finished run the state that most needs the reader's attention wins.
const SNAPSHOT_RANK: readonly AgentState[] = ['idle', 'working', 'done', 'blocked', 'failed', 'needs_consent']

/** The roster of a finished run, rebuilt from its validated trace (used after the final line, for JSON replies and for saved runs). */
export function rosterFromRun(run: AgentRunResult): Roster {
  const roster = createRoster()
  const find = (id: AgentId) => roster.find(entry => entry.id === id)
  for (const step of [...run.trace].sort((a, b) => a.seq - b.seq)) {
    const entry = find(step.agent)
    if (!entry) continue
    entry.ms = (entry.ms ?? 0) + step.duration_ms
    if (step.kind === 'tool' && step.tool) {
      const seen = entry.tools.some(chip => chip.tool === step.tool)
      entry.tools = upsertChip(entry.tools, step.tool, step.status, step.duration_ms, seen)
    }
    // A guard step that blocked a claim is the critic doing its job, not a blocked agent.
    const state: AgentState | null = step.kind === 'guard' ? (attention(step.status) === 'failed' ? 'failed' : 'done') : attention(step.status) ?? (step.status === 'ok' ? 'done' : null)
    if (state && SNAPSHOT_RANK.indexOf(state) > SNAPSHOT_RANK.indexOf(entry.status)) entry.status = state
  }
  for (const id of run.agents_used) { const entry = find(id); if (entry && entry.status === 'idle') entry.status = 'done' }
  for (const request of run.consent_requests) {
    const entry = find(request.agent)
    if (!entry) continue
    entry.status = 'needs_consent'
    entry.tools = upsertChip(entry.tools, request.tool, 'needs_consent', null, false)
  }
  const safety = find('safety')
  if (safety && isUrgent(run.urgency.level)) safety.urgent = true
  return roster
}

/** A stream that ended without a result: nothing keeps pulsing. */
export function settleRoster(roster: Roster): Roster {
  return roster.map(entry => ({
    ...entry, active: false, status: entry.status === 'working' ? chipAttention(entry.tools) ?? 'idle' : entry.status,
    tools: entry.tools.map(chip => chip.status === 'running' ? { ...chip, status: 'skipped' as const } : chip),
  }))
}

export interface TimelineEntry extends AgentEvent { key: number }
export function appendTimeline(timeline: TimelineEntry[], event: AgentEvent, max = 160): TimelineEntry[] {
  const key = (timeline.at(-1)?.key ?? 0) + 1
  return [...timeline, { ...event, key }].slice(-max)
}

// ------------------------------------------------------------------------------------------- urgency
export type UrgencyTone = 'danger' | 'warn' | 'ok' | 'neutral'
export function urgencyTone(level: UrgencyLevel): UrgencyTone {
  return level === 'emergency' || level === 'same_day' ? 'danger' : level === 'soon' ? 'warn' : level === 'routine' ? 'ok' : 'neutral'
}
export const isUrgent = (level: UrgencyLevel) => level === 'emergency' || level === 'same_day'
const rank = (level: UrgencyLevel) => Math.max(0, URGENCY_ORDER.indexOf(level))
/**
 * Urgency is never downgraded inside one conversation. The server already persists it; this keeps the
 * banner on screen even if a later reply were to arrive with a lower level.
 */
export function stickyUrgency(previous: UrgencyResult | null, next: UrgencyResult): UrgencyResult {
  return previous && rank(previous.level) > rank(next.level) ? { ...previous, persisted_from_prior: true } : next
}

// ------------------------------------------------------------------------------------------- findings
export interface FindingGroup { agent: AgentId; findings: Finding[] }
export function groupFindings(run: Pick<AgentRunResult, 'findings'>): FindingGroup[] {
  return AGENT_IDS.map(agent => ({ agent, findings: run.findings.filter(finding => finding.agent === agent) })).filter(group => group.findings.length)
}
export function citationsFor(finding: Pick<Finding, 'citation_ids'>, citations: Citation[]): Citation[] {
  return finding.citation_ids.flatMap(id => citations.filter(citation => citation.id === id))
}
/** Only https links from the approved-source registry are rendered as links. */
export const safeSourceUrl = (url: unknown) => (typeof url === 'string' && /^https:\/\/[^\s"'<>]+$/.test(url) ? url : null)

// ------------------------------------------------------------------------------------------- research twin
const METRIC_PATTERN = /^[a-z0-9_.-]+$/
const SUBJECT_PATTERN = /^[A-Za-z0-9_.-]{1,80}$/
export const MAX_TWIN_OBSERVATIONS = 120

/**
 * A compact summary of the open research twin for the twin agent: the newest active (non-superseded)
 * observations, oldest first. Returns null when no twin document is open.
 */
export function buildTwinContext(document: TwinDocument | null | undefined): TwinContext | null {
  if (!document || !Array.isArray(document.observations) || !SUBJECT_PATTERN.test(String(document.subject_id ?? ''))) return null
  const observations: TwinObservation[] = activeObservations(document)
    .filter(item => typeof item.value === 'number' && Number.isFinite(item.value) && METRIC_PATTERN.test(item.metric) && item.metric.length <= 60
      && typeof item.observed_at === 'string' && item.observed_at.length >= 4 && item.observed_at.length <= 40)
    .slice(-MAX_TWIN_OBSERVATIONS)
    .map(item => {
      const name: string = Object.hasOwn(metrics, item.metric) ? metrics[item.metric].label : item.metric
      const place = item.region && item.region !== 'systemic' ? ` · ${item.region}${item.side && item.side !== 'unspecified' ? ` (${item.side})` : ''}` : ''
      return { metric: item.metric, label: `${name}${place}`.slice(0, 120), value: item.value, unit: String(item.unit ?? '').slice(0, 24), observed_at: item.observed_at }
    })
  return { subject_id: document.subject_id, synthetic: document.use === 'synthetic-research', observations }
}

// ------------------------------------------------------------------------------------------- consent
export type ConsentState = Record<ConsentScope, boolean>
export const emptyConsents = (): ConsentState => ({ processing: false, image_processing: false, research_use: false, use_memory: false, use_twin: false, external_ai: false })
export function withConsent(consents: ConsentState, scope: ConsentScope, value = true): ConsentState {
  return (CONSENT_SCOPES as readonly string[]).includes(scope) ? { ...consents, [scope]: value } : consents
}
export interface RunContext {
  /** An image is attached in this browser tab. */
  hasImage: boolean
  /** A research-twin document is open. */
  hasTwin: boolean
  /** The planner the user selected. */
  brain: BrainKind
  /** The catalogue reports the external planner as available on this server. */
  claudeAvailable: boolean
}
/** The planner that will be requested: external only when selected, available and consented for this run. */
export function effectiveBrain(consents: ConsentState, context: RunContext): BrainKind {
  return context.brain === 'claude' && context.claudeAvailable && consents.external_ai ? 'claude' : 'local'
}
/**
 * What must be granted before a run may be sent. An attached image never leaves the browser without the
 * image-analysis permission, and the external planner is never requested without its own consent.
 */
export function consentGate(consents: ConsentState, context: RunContext): { allowed: boolean; missing: ConsentScope[] } {
  const missing: ConsentScope[] = []
  if (!consents.processing) missing.push('processing')
  if (context.hasImage && !consents.image_processing) missing.push('image_processing')
  if (context.brain === 'claude' && context.claudeAvailable && !consents.external_ai) missing.push('external_ai')
  return { allowed: missing.length === 0, missing }
}
/** The optional consents sent with a run. A scope that cannot apply to this run is always sent as false. */
export function runConsents(consents: ConsentState, context: RunContext): Required<RunConsents> {
  return {
    image_processing: consents.image_processing, research_use: consents.research_use, use_memory: consents.use_memory,
    use_twin: consents.use_twin && context.hasTwin, external_ai: effectiveBrain(consents, context) === 'claude',
  }
}

// ------------------------------------------------------------------------------------------- image kinds
/** Image kinds the research classifiers support (contracts/cancer-image-type-labels.v1.json). */
export const SUPPORTED_IMAGE_KINDS: { modality: string; label: string }[] = Object.values(labels as Record<string, { modality: string | null; label: string }>)
  .flatMap(item => item.modality ? [{ modality: item.modality, label: item.label }] : [])
const MODALITIES = new Set(SUPPORTED_IMAGE_KINDS.map(item => item.modality))
/** Anything outside the supported kinds is never sent as a confirmed image kind. */
export const isKnownModality = (code: unknown): code is string => typeof code === 'string' && MODALITIES.has(code)
export const imageKindLabel = (modality: string) => SUPPORTED_IMAGE_KINDS.find(item => item.modality === modality)?.label ?? modality

// ------------------------------------------------------------------------------------------- validation
const isObject = (value: unknown): value is Record<string, unknown> => !!value && typeof value === 'object' && !Array.isArray(value)
const isText = (value: unknown): value is string => typeof value === 'string'
const isList = (value: unknown, each: (item: unknown) => boolean = () => true) => Array.isArray(value) && value.every(each)

/** Structural check of a run result before anything is rendered. Laravel enforces the full JSON Schema. */
export function isRunResult(value: unknown): value is AgentRunResult {
  if (!isObject(value) || value.schema_version !== 'humantwin-agent-run-v1' || value.clinical_review_required !== true) return false
  const { urgency, brief, guard, brain, usage } = value
  if (!isText(value.run_id) || !isText(value.reply) || !isText(value.disclaimer) || !isText(value.status)) return false
  if (!isObject(urgency) || !(URGENCY_ORDER as readonly unknown[]).includes(urgency.level) || !isText(urgency.action) || !isList(urgency.reasons, isText)) return false
  if (!isObject(brief) || !isText(brief.headline) || !['summary_points', 'next_steps', 'not_determined', 'disclaimers'].every(key => isList(brief[key], isText))) return false
  if (!isObject(guard) || !['claims_blocked', 'findings_dropped', 'injection_flags'].every(key => typeof guard[key] === 'number') || !isList(guard.notes, isText)) return false
  if (!isObject(brain) || (brain.kind !== 'local' && brain.kind !== 'claude') || typeof brain.external_requests !== 'boolean') return false
  if (!isObject(usage) || !['tool_calls', 'model_calls', 'input_tokens', 'output_tokens', 'duration_ms'].every(key => typeof usage[key] === 'number')) return false
  const agent = (item: unknown) => isObject(item) && (AGENT_IDS as readonly unknown[]).includes(item.agent)
  return isList(value.plan, agent) && isList(value.trace, agent) && isList(value.questions, item => agent(item) && isObject(item) && isText(item.id) && isText(item.text) && isList(item.options, isObject))
    && isList(value.findings, item => agent(item) && isObject(item) && isText(item.title) && isText(item.detail) && isList(item.citation_ids, isText) && isList(item.caveats, isText))
    && isList(value.citations, item => isObject(item) && isText(item.id) && isText(item.quote) && isText(item.title))
    && isList(value.consent_requests, item => agent(item) && isObject(item) && (CONSENT_SCOPES as readonly unknown[]).includes(item.scope))
    && isList(value.agents_used, item => (AGENT_IDS as readonly unknown[]).includes(item))
}
const isTurn = (item: unknown) => isObject(item) && (item.role === 'user' || item.role === 'assistant') && isText(item.text)
const INVALID = 'An invalid service response was rejected.'

/** Accepts a session envelope only in the agreed shape; `expectedId` binds a reply to the open session. */
export function acceptEnvelope(value: unknown, expectedId?: string): AgentEnvelope {
  if (!isObject(value) || !isText(value.id) || !value.id || !isText(value.token) || !value.token || !isList(value.turns, isTurn)) throw new Error(INVALID)
  if (expectedId !== undefined && value.id !== expectedId) throw new Error(INVALID)
  if (value.run !== null && value.run !== undefined && !isRunResult(value.run)) throw new Error(INVALID)
  const locale: AgentLocale = value.locale === 'ar' || value.locale === 'ckb' ? value.locale : 'en'
  return { id: value.id, revision: typeof value.revision === 'number' ? value.revision : 0, token: value.token, locale, turns: value.turns as AgentTurn[], run: (value.run as AgentRunResult | null | undefined) ?? null }
}

// ------------------------------------------------------------------------------------------- export
const IMAGE_KEYS = new Set(['image', 'image_data_url', 'image_url', 'thumbnail', 'preview', 'pixels', 'token'])
const IMAGE_DATA = /data:\s*image\/|;base64,/i
function withoutImages(value: unknown): unknown {
  if (typeof value === 'string') return IMAGE_DATA.test(value) ? '[removed]' : value
  if (Array.isArray(value)) return value.map(withoutImages)
  if (!isObject(value)) return value
  return Object.fromEntries(Object.entries(value).filter(([key]) => !IMAGE_KEYS.has(key)).map(([key, item]) => [key, withoutImages(item)]))
}
export interface RunExport {
  schema_version: 'humantwin-agent-run-export-v1'; exported_at: string; notice: string; clinical_review_required: true; image_included: false
  locale: AgentLocale; turns: AgentTurn[]; run: AgentRunResult | null
}
/**
 * The conversation and its last run as a JSON document. It never contains an image, a session token or
 * anything shaped like embedded image data.
 */
export function exportRun(envelope: { locale: AgentLocale; turns: AgentTurn[]; run: AgentRunResult | null }, exportedAt = new Date().toISOString()): RunExport {
  return {
    schema_version: 'humantwin-agent-run-export-v1', exported_at: exportedAt,
    notice: 'Research prototype output for clinical review. Not a diagnosis. Cancer stage and tumour grade are not determined. Research-model outputs are unconfirmed.',
    clinical_review_required: true, image_included: false, locale: envelope.locale,
    turns: withoutImages(envelope.turns.map(turn => ({ role: turn.role, text: turn.text }))) as AgentTurn[],
    run: withoutImages(envelope.run) as AgentRunResult | null,
  }
}
export const exportFileName = (exported: Pick<RunExport, 'exported_at'>) => `humantwin-care-team-${exported.exported_at.slice(0, 10)}.json`
