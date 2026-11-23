"""Wire contract for the HumanTwin agent system (/v1/agents/*).

The JSON Schemas in contracts/agents/ are exported from these models (scripts/export-schema.py) and
independently enforced by Laravel before a run result can reach a browser or the database.

Design rules carried by the contract:
- every finding names its basis (approved source, research model output, patient report, rule, system);
- a research-model output is never a diagnosis, and cancer stage / tumour grade are never determined;
- streamed events carry identifiers and timings only, never health content.
"""
from typing import Literal

from pydantic import BaseModel, ConfigDict, Field

RUN_SCHEMA_VERSION = 'humantwin-agent-run-v1'
CATALOG_SCHEMA_VERSION = 'humantwin-agent-catalog-v1'
AGENTS_VERSION = 'humantwin-agents-2026-11-23'

Locale = Literal['en', 'ar', 'ckb']
Side = Literal['left', 'right', 'both', 'midline', 'unknown']
UrgencyLevel = Literal['not_established', 'routine', 'soon', 'same_day', 'emergency']
AgentId = Literal['orchestrator', 'safety', 'intake', 'evidence', 'imaging', 'dental', 'twin', 'critic', 'reporter']
ConsentScope = Literal['processing', 'image_processing', 'research_use', 'use_memory', 'use_twin', 'external_ai']
BrainKind = Literal['local', 'claude']
StepStatus = Literal['ok', 'skipped', 'needs_consent', 'unavailable', 'failed', 'blocked', 'timeout']

URGENCY_ORDER: tuple[str, ...] = ('not_established', 'routine', 'soon', 'same_day', 'emergency')
TOOL_NAME = r'^[a-z][a-z0-9_]{1,47}$'


class Strict(BaseModel):
    model_config = ConfigDict(extra='forbid', allow_inf_nan=False)


# ------------------------------------------------------------------------------------------- request
class Turn(Strict):
    role: Literal['user', 'assistant']
    text: str = Field(min_length=1, max_length=2000)
    question_id: str | None = Field(default=None, max_length=120)
    answer_codes: list[str] = Field(default_factory=list, max_length=20)


class AnatomySelection(Strict):
    id: str = Field(min_length=3, max_length=64, pattern=r'^[a-z0-9.\-]+$')
    side: Side = 'unknown'


class ImageAttachment(Strict):
    """One JPEG held in memory for this run only. It is never stored, logged or sent to an external model."""
    image_data_url: str = Field(pattern=r'^data:image/jpeg;base64,[A-Za-z0-9+/=]+$', max_length=1500000)
    # The image kind the user explicitly confirmed. Suggestions are never applied silently.
    confirmed_modality: str | None = Field(default=None, min_length=2, max_length=40, pattern=r'^[a-z0-9_\-]+$')


class Consents(Strict):
    processing: Literal[True]
    image_processing: bool = False
    research_use: bool = False
    use_memory: bool = False
    use_twin: bool = False
    external_ai: bool = False


class PatientContextItem(Strict):
    id: str = Field(min_length=1, max_length=80)
    kind: Literal['condition', 'medication', 'allergy', 'procedure', 'risk_factor']
    label: str = Field(min_length=1, max_length=200)
    status: Literal['active', 'resolved', 'unknown'] = 'active'
    provenance: Literal['patient_memory', 'document_extract', 'clinician_confirmed']
    recorded_at: str | None = Field(default=None, max_length=40)


class TwinObservation(Strict):
    metric: str = Field(min_length=1, max_length=60, pattern=r'^[a-z0-9_.\-]+$')
    label: str = Field(min_length=1, max_length=120)
    value: float
    unit: str = Field(default='', max_length=24)
    observed_at: str = Field(min_length=4, max_length=40)


class TwinContext(Strict):
    """A summary of the on-screen research twin, supplied by the browser. Synthetic research inputs only."""
    subject_id: str = Field(min_length=1, max_length=80, pattern=r'^[A-Za-z0-9_.\-]+$')
    synthetic: bool = True
    observations: list[TwinObservation] = Field(default_factory=list, max_length=120)


class PriorUrgency(Strict):
    level: UrgencyLevel
    rule_ids: list[str] = Field(default_factory=list, max_length=40)


class AgentRunRequest(Strict):
    run_id: str = Field(min_length=8, max_length=64, pattern=r'^[A-Za-z0-9\-]+$')
    locale: Locale = 'en'
    goal: str = Field(min_length=1, max_length=2000)
    history: list[Turn] = Field(default_factory=list, max_length=40)
    anatomy: AnatomySelection | None = None
    image: ImageAttachment | None = None
    consents: Consents
    patient_context: list[PatientContextItem] = Field(default_factory=list, max_length=60)
    twin_context: TwinContext | None = None
    prior_urgency: PriorUrgency | None = None
    brain: BrainKind = 'local'


# ------------------------------------------------------------------------------------------- result
class Citation(Strict):
    id: str = Field(min_length=1, max_length=96)
    title: str = Field(max_length=300)
    publisher: str = Field(max_length=160)
    url: str = Field(max_length=600, pattern=r'^https://')
    quote: str = Field(max_length=2000)
    source_id: str | None = Field(default=None, max_length=120)
    review_overdue: bool = False


class Finding(Strict):
    id: str = Field(min_length=1, max_length=96)
    agent: AgentId
    tool: str | None = Field(default=None, pattern=TOOL_NAME)
    kind: Literal['urgency', 'possible_explanation', 'evidence', 'image_type', 'image_classification', 'image_outline',
                  'record_summary', 'twin_trend', 'dental_reference', 'limitation']
    title: str = Field(min_length=1, max_length=200)
    detail: str = Field(max_length=1500)
    basis: Literal['approved_source', 'research_model_output', 'patient_reported', 'rule', 'system']
    citation_ids: list[str] = Field(default_factory=list, max_length=12)
    caveats: list[str] = Field(default_factory=list, max_length=6)
    data: dict[str, str | int | float | bool | None] = Field(default_factory=dict)


class Option(Strict):
    code: str = Field(min_length=1, max_length=80)
    label: str = Field(min_length=1, max_length=200)


class Question(Strict):
    id: str = Field(min_length=1, max_length=120)
    agent: AgentId
    kind: Literal['clinical', 'confirm_image_type', 'choose_anatomy', 'clarify_goal']
    text: str = Field(min_length=1, max_length=600)
    purpose: str = Field(max_length=600)
    options: list[Option] = Field(default_factory=list, max_length=24)
    multi_select: bool = False
    free_text: bool = True


class ConsentRequest(Strict):
    scope: ConsentScope
    agent: AgentId
    tool: str = Field(pattern=TOOL_NAME)
    reason: str = Field(max_length=300)


class PlanStep(Strict):
    id: str = Field(min_length=1, max_length=40)
    agent: AgentId
    tool: str | None = Field(default=None, pattern=TOOL_NAME)
    intent: str = Field(max_length=200)
    status: Literal['planned', 'done', 'skipped', 'needs_consent', 'unavailable', 'failed', 'blocked']


class TraceStep(Strict):
    seq: int = Field(ge=0)
    agent: AgentId
    kind: Literal['plan', 'tool', 'handoff', 'guard', 'decision', 'report']
    tool: str | None = Field(default=None, pattern=TOOL_NAME)
    status: StepStatus
    label: str = Field(max_length=200)
    duration_ms: float = Field(ge=0)


class UrgencyResult(Strict):
    level: UrgencyLevel
    action: str = Field(max_length=600)
    reasons: list[str] = Field(default_factory=list, max_length=12)
    rule_ids: list[str] = Field(default_factory=list, max_length=40)
    screened: bool
    persisted_from_prior: bool = False


class Brief(Strict):
    headline: str = Field(max_length=240)
    summary_points: list[str] = Field(default_factory=list, max_length=10)
    next_steps: list[str] = Field(default_factory=list, max_length=8)
    not_determined: list[str] = Field(default_factory=list, max_length=8)
    disclaimers: list[str] = Field(default_factory=list, max_length=6)


class GuardReport(Strict):
    claims_blocked: int = Field(ge=0)
    findings_dropped: int = Field(ge=0)
    injection_flags: int = Field(ge=0)
    notes: list[str] = Field(default_factory=list, max_length=12)


class BrainReport(Strict):
    kind: BrainKind
    model: str | None = Field(default=None, max_length=80)
    external_requests: bool
    fell_back_to_local: bool = False
    reason: str | None = Field(default=None, max_length=240)


class Usage(Strict):
    tool_calls: int = Field(ge=0)
    model_calls: int = Field(ge=0)
    input_tokens: int = Field(ge=0)
    output_tokens: int = Field(ge=0)
    duration_ms: float = Field(ge=0)


class AgentRunResult(Strict):
    schema_version: Literal['humantwin-agent-run-v1'] = RUN_SCHEMA_VERSION
    run_id: str = Field(min_length=8, max_length=64, pattern=r'^[A-Za-z0-9\-]+$')
    locale: Locale
    direction: Literal['ltr', 'rtl']
    status: Literal['completed', 'needs_input', 'urgent', 'blocked', 'failed']
    reply: str = Field(max_length=1500)
    urgency: UrgencyResult
    plan: list[PlanStep] = Field(default_factory=list, max_length=24)
    trace: list[TraceStep] = Field(default_factory=list, max_length=96)
    findings: list[Finding] = Field(default_factory=list, max_length=24)
    citations: list[Citation] = Field(default_factory=list, max_length=30)
    questions: list[Question] = Field(default_factory=list, max_length=4)
    consent_requests: list[ConsentRequest] = Field(default_factory=list, max_length=6)
    brief: Brief
    guard: GuardReport
    brain: BrainReport
    usage: Usage
    agents_used: list[AgentId] = Field(default_factory=list, max_length=9)
    versions: dict[str, str] = Field(default_factory=dict)
    clinical_review_required: Literal[True] = True
    disclaimer: str = Field(max_length=600)


# ------------------------------------------------------------------------------------------- stream
class AgentEvent(Strict):
    """One NDJSON progress line. Identifiers and timings only: no symptoms, findings or free text."""
    type: Literal['event'] = 'event'
    seq: int = Field(ge=0)
    kind: Literal['run_started', 'agent_started', 'agent_finished', 'tool_started', 'tool_finished', 'handoff',
                  'guard', 'consent_required', 'urgent', 'brain']
    agent: AgentId
    tool: str | None = Field(default=None, pattern=TOOL_NAME)
    status: str | None = Field(default=None, pattern=r'^[a-z_]{2,24}$')
    ms: float | None = Field(default=None, ge=0)


# ------------------------------------------------------------------------------------------- catalog
class ToolInfo(Strict):
    name: str = Field(pattern=TOOL_NAME)
    agent: AgentId
    title: str = Field(max_length=120)
    description: str = Field(max_length=600)
    consents: list[ConsentScope]
    available: bool
    unavailable_reason: str | None = Field(default=None, max_length=300)
    external: bool


class AgentInfo(Strict):
    id: AgentId
    name: str = Field(max_length=80)
    role: str = Field(max_length=160)
    description: str = Field(max_length=600)
    tools: list[str]
    always_on: bool


class BrainInfo(Strict):
    kind: BrainKind
    label: str = Field(max_length=120)
    available: bool
    reason: str | None = Field(default=None, max_length=300)
    external: bool
    model: str | None = Field(default=None, max_length=80)


class ConsentInfo(Strict):
    scope: ConsentScope
    label: str = Field(max_length=160)
    description: str = Field(max_length=400)
    required: bool


class Limits(Strict):
    max_steps: int = Field(ge=1)
    max_tool_calls: int = Field(ge=1)
    run_timeout_seconds: float = Field(gt=0)


class AgentCatalog(Strict):
    schema_version: Literal['humantwin-agent-catalog-v1'] = CATALOG_SCHEMA_VERSION
    version: str
    agents: list[AgentInfo]
    tools: list[ToolInfo]
    brains: list[BrainInfo]
    consents: list[ConsentInfo]
    limits: Limits
    clinical_review_required: Literal[True] = True
