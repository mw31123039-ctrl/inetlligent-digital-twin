/** Mirrors contracts/agents/*.schema.json field for field (source: ai-service/app/agents/schemas.py). */
export type AgentLocale = 'en' | 'ar' | 'ckb'
export type AgentSide = 'left' | 'right' | 'both' | 'midline' | 'unknown'
export type UrgencyLevel = 'not_established' | 'routine' | 'soon' | 'same_day' | 'emergency'
export type AgentId = 'orchestrator' | 'safety' | 'intake' | 'evidence' | 'imaging' | 'dental' | 'twin' | 'critic' | 'reporter'
export type ConsentScope = 'processing' | 'image_processing' | 'research_use' | 'use_memory' | 'use_twin' | 'external_ai'
export type BrainKind = 'local' | 'claude'
export type StepStatus = 'ok' | 'skipped' | 'needs_consent' | 'unavailable' | 'failed' | 'blocked' | 'timeout'
export type ToolName = 'safety_screen' | 'clinical_interview' | 'evidence_search' | 'cancer_knowledge_search' | 'image_type' | 'image_classify' | 'image_localize' | 'memory_review' | 'twin_trends' | 'dental_reference'

export const AGENT_IDS: readonly AgentId[] = ['orchestrator', 'safety', 'intake', 'evidence', 'imaging', 'dental', 'twin', 'critic', 'reporter']
export const TOOL_NAMES: readonly ToolName[] = ['safety_screen', 'clinical_interview', 'evidence_search', 'cancer_knowledge_search', 'image_type', 'image_classify', 'image_localize', 'memory_review', 'twin_trends', 'dental_reference']
export const CONSENT_SCOPES: readonly ConsentScope[] = ['processing', 'image_processing', 'research_use', 'use_memory', 'use_twin', 'external_ai']
export const URGENCY_ORDER: readonly UrgencyLevel[] = ['not_established', 'routine', 'soon', 'same_day', 'emergency']
/** The tools each agent owns. The live catalogue replaces this list when it loads. */
export const AGENT_TOOLS: Record<AgentId, readonly ToolName[]> = {
  orchestrator: [], safety: ['safety_screen'], intake: ['clinical_interview'], evidence: ['evidence_search', 'cancer_knowledge_search'],
  imaging: ['image_type', 'image_classify', 'image_localize'], dental: ['dental_reference'], twin: ['memory_review', 'twin_trends'], critic: [], reporter: [],
}

// ------------------------------------------------------------------------------------------- request
export interface AnatomySelection { id: string; side: AgentSide }
export interface TwinObservation { metric: string; label: string; value: number; unit: string; observed_at: string }
export interface TwinContext { subject_id: string; synthetic: boolean; observations: TwinObservation[] }
/** Optional consents sent with a run. `processing` is acknowledged once when the session is created. */
export interface RunConsents { image_processing?: boolean; research_use?: boolean; use_memory?: boolean; use_twin?: boolean; external_ai?: boolean }
export interface AgentRunBody {
  token: string; goal: string; anatomy?: AnatomySelection; image_data_url?: string; confirmed_modality?: string; consents?: RunConsents
  twin_context?: TwinContext; brain?: BrainKind; question_id?: string; answer_codes?: string[]; locale?: AgentLocale
}

// ------------------------------------------------------------------------------------------- result
export interface Citation { id: string; title: string; publisher: string; url: string; quote: string; source_id: string | null; review_overdue: boolean }
export type FindingKind = 'urgency' | 'possible_explanation' | 'evidence' | 'image_type' | 'image_classification' | 'image_outline' | 'record_summary' | 'twin_trend' | 'dental_reference' | 'limitation'
export type FindingBasis = 'approved_source' | 'research_model_output' | 'patient_reported' | 'rule' | 'system'
export interface Finding {
  id: string; agent: AgentId; tool: string | null; kind: FindingKind; title: string; detail: string; basis: FindingBasis
  citation_ids: string[]; caveats: string[]; data: Record<string, string | number | boolean | null>
}
export interface Option { code: string; label: string }
export type QuestionKind = 'clinical' | 'confirm_image_type' | 'choose_anatomy' | 'clarify_goal'
export interface Question { id: string; agent: AgentId; kind: QuestionKind; text: string; purpose: string; options: Option[]; multi_select: boolean; free_text: boolean }
export interface ConsentRequest { scope: ConsentScope; agent: AgentId; tool: string; reason: string }
export type PlanStatus = 'planned' | 'done' | 'skipped' | 'needs_consent' | 'unavailable' | 'failed' | 'blocked'
export interface PlanStep { id: string; agent: AgentId; tool: string | null; intent: string; status: PlanStatus }
export type TraceKind = 'plan' | 'tool' | 'handoff' | 'guard' | 'decision' | 'report'
export interface TraceStep { seq: number; agent: AgentId; kind: TraceKind; tool: string | null; status: StepStatus; label: string; duration_ms: number }
export interface UrgencyResult { level: UrgencyLevel; action: string; reasons: string[]; rule_ids: string[]; screened: boolean; persisted_from_prior: boolean }
export interface Brief { headline: string; summary_points: string[]; next_steps: string[]; not_determined: string[]; disclaimers: string[] }
export interface GuardReport { claims_blocked: number; findings_dropped: number; injection_flags: number; notes: string[] }
export interface BrainReport { kind: BrainKind; model: string | null; external_requests: boolean; fell_back_to_local: boolean; reason: string | null }
export interface Usage { tool_calls: number; model_calls: number; input_tokens: number; output_tokens: number; duration_ms: number }
export type RunStatus = 'completed' | 'needs_input' | 'urgent' | 'blocked' | 'failed'
export interface AgentRunResult {
  schema_version: 'humantwin-agent-run-v1'; run_id: string; locale: AgentLocale; direction: 'ltr' | 'rtl'; status: RunStatus; reply: string
  urgency: UrgencyResult; plan: PlanStep[]; trace: TraceStep[]; findings: Finding[]; citations: Citation[]; questions: Question[]
  consent_requests: ConsentRequest[]; brief: Brief; guard: GuardReport; brain: BrainReport; usage: Usage; agents_used: AgentId[]
  versions: Record<string, string>; clinical_review_required: true; disclaimer: string
}

// ------------------------------------------------------------------------------------------- stream
export type AgentEventKind = 'run_started' | 'agent_started' | 'agent_finished' | 'tool_started' | 'tool_finished' | 'handoff' | 'guard' | 'consent_required' | 'urgent' | 'brain'
/** One progress line: identifiers and timings only, never health content. */
export interface AgentEvent { type?: 'event'; seq: number; kind: AgentEventKind; agent: AgentId; tool: string | null; status: string | null; ms: number | null }
export const EVENT_KINDS: readonly AgentEventKind[] = ['run_started', 'agent_started', 'agent_finished', 'tool_started', 'tool_finished', 'handoff', 'guard', 'consent_required', 'urgent', 'brain']

// ------------------------------------------------------------------------------------------- catalog
export interface ToolInfo { name: string; agent: AgentId; title: string; description: string; consents: ConsentScope[]; available: boolean; unavailable_reason: string | null; external: boolean }
export interface AgentInfo { id: AgentId; name: string; role: string; description: string; tools: string[]; always_on: boolean }
export interface BrainInfo { kind: BrainKind; label: string; available: boolean; reason: string | null; external: boolean; model: string | null }
export interface ConsentInfo { scope: ConsentScope; label: string; description: string; required: boolean }
export interface Limits { max_steps: number; max_tool_calls: number; run_timeout_seconds: number }
export interface AgentCatalog {
  schema_version: 'humantwin-agent-catalog-v1'; version: string; agents: AgentInfo[]; tools: ToolInfo[]; brains: BrainInfo[]; consents: ConsentInfo[]
  limits: Limits; clinical_review_required: true
}

// ------------------------------------------------------------------------------------------- Laravel envelopes
export interface AgentStatus { available: boolean; brains: BrainInfo[]; clinical_review_required: boolean }
export interface AgentTurn { role: 'user' | 'assistant'; text: string }
export interface AgentEnvelope { id: string; revision: number; token: string; locale: AgentLocale; turns: AgentTurn[]; run: AgentRunResult | null }
export interface SavedRunSummary { id: string; created_at: string; headline: string; status: RunStatus; urgency_level: UrgencyLevel; agents_used: AgentId[] }
export interface SavedRunDetail { id: string; created_at: string; locale: AgentLocale; turns: AgentTurn[]; run: AgentRunResult }
/** Browser-facing NDJSON lines of POST /api/agents/sessions/{id}/runs. */
export type AgentStreamLine =
  | { type: 'stage'; stage: string }
  | { type: 'event'; event: AgentEvent }
  | { type: 'final'; envelope: AgentEnvelope }
  | { type: 'error'; status: number; message: string }
