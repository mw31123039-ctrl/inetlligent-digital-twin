"""The agent runtime: safety first, a planner that only chooses typed tool calls, a consent gate in front
of every tool, a critic over every statement and a deterministic reporter.

Rules enforced here (the tools and the planners cannot opt out of them):
- the safety screen runs before anything else; same-day or emergency urgency pauses every other step
  except the approved-source search, and urgency is only ever merged upwards;
- a tool runs only with valid typed arguments, every consent scope it needs and a confirmed image kind
  where a research model is involved; otherwise the step is reported as blocked / needs_consent;
- one failing, slow or misbehaving tool or planner never fails the run, and no exception text, argument
  or health content is copied into a status message, a trace label or a stream event;
- the reply is assembled from fixed templates and from tool outputs that passed the claims guard.
"""
from __future__ import annotations

import asyncio
import json
import re
import time
from typing import Awaitable, Callable

from .brain_local import INTENTS, LocalBrain, planned_call
from .config import AgentSettings
from .core import Availability, Brain, Decision, RunState, ToolCall, ToolContext, ToolOutput, ToolRegistry, ToolResult, ToolSpec
from .guardrails import (MAX_NOTES, audit_findings, check_claims, filter_claims, is_urgent, merge_urgency, missing_consents, record_text,
                         scan_input, source_text, unique_citations)
from .i18n import direction, t
from .schemas import (AGENTS_VERSION, RUN_SCHEMA_VERSION, TOOL_NAME, AgentCatalog, AgentEvent, AgentRunRequest, AgentRunResult, BrainInfo,
                      BrainReport, Brief, ConsentRequest, GuardReport, Limits, PlanStep, Question, ToolInfo, TraceStep, UrgencyResult, Usage)
from .specialists import AGENT_IDS, AGENT_NAMES, BRAIN_LABELS, CONSENTS, agent_infos

Emit = Callable[[AgentEvent], Awaitable[None]]

SAFETY_TOOL = 'safety_screen'
EVIDENCE_TOOL = 'evidence_search'
IMAGE_KIND_TOOL = 'image_type'
IMAGE_TOOLS = (IMAGE_KIND_TOOL, 'image_classify', 'image_localize')
RESEARCH_IMAGE_TOOLS = ('image_classify', 'image_localize')      # need an image kind the user confirmed
STAGE_GRADE_TOOLS = (*IMAGE_TOOLS, 'cancer_knowledge_search')
PLAN_STATUS = {'ok': 'done', 'timeout': 'failed', 'failed': 'failed', 'skipped': 'skipped', 'needs_consent': 'needs_consent',
               'unavailable': 'unavailable', 'blocked': 'blocked'}
MAX_PLAN = 24
MAX_TRACE = 96
MAX_QUESTIONS = 4
MAX_CONSENT_REQUESTS = 6
_TOOL_NAME = re.compile(TOOL_NAME)

# Fixed, content-free status lines. Nothing from a request, an argument or an exception is ever added.
MESSAGES = {
    'unknown': 'The planner asked for a tool that does not exist.',
    'invalid': 'The tool arguments were not valid.',
    'needs_consent': 'Waiting for your permission. The tool was not run.',
    'unavailable': 'The tool is not available on this server.',
    'external_off': 'External services are disabled on this server.',
    'timeout': 'The tool did not finish in time.',
    'failed': 'The tool could not complete.',
    'duplicate': 'An identical call already ran in this run.',
    'urgent': 'Paused so the urgent guidance stays clear.',
    'budget': 'The step limit of this run was reached.',
    'no_image': 'No image is attached to this run.',
    'unconfirmed_image': 'You must confirm the image kind before a research model runs.',
    'unrelated_image': 'The picture was not recognised as a supported image kind, so no research model was run.',
}


def _clip(text: str, limit: int) -> str:
    text = text if isinstance(text, str) else ''
    return text if len(text) <= limit else text[:limit - 1].rstrip() + '…'


def _count(value) -> int:
    return value if isinstance(value, int) and not isinstance(value, bool) and value > 0 else 0


def _call_key(call: ToolCall) -> str:
    """Identity of a call for the 'never run the same call twice' rule."""
    try:
        return json.dumps([call.tool, call.arguments], sort_keys=True, default=str)
    except Exception:
        return repr((call.tool, call.call_id))


def _availability(subject) -> Availability:
    """Availability of a tool or a planner, evaluated safely: a failing check means unavailable."""
    try:
        check = subject.available if isinstance(subject, ToolSpec) else subject.availability
        result = check()
        return result if isinstance(result, Availability) else Availability(False)
    except Exception:
        return Availability(False)


class AgentRuntime:
    def __init__(self, registry: ToolRegistry, brains: dict[str, Brain], settings: AgentSettings):
        self.registry = registry
        self.settings = settings
        self.brains: dict[str, Brain] = dict(brains)
        if getattr(self.brains.get('local'), 'external', True):
            self.brains['local'] = LocalBrain()      # the fallback planner must exist and must be local

    # --------------------------------------------------------------------------------------- catalog
    def catalog(self) -> AgentCatalog:
        tools = []
        for spec in self.registry.specs():
            availability = _availability(spec)
            if spec.external and not self.settings.allow_external_ai:
                availability = Availability(False, MESSAGES['external_off'])
            try:
                tools.append(ToolInfo(name=spec.name, agent=spec.agent, title=_clip(spec.title, 120), description=_clip(spec.description, 600),
                                      consents=list(dict.fromkeys(spec.consents)), available=availability.available, external=spec.external,
                                      unavailable_reason=None if availability.available else _clip(availability.reason or MESSAGES['unavailable'], 300)))
            except Exception:
                continue      # a malformed tool definition is left out rather than breaking the catalog
        brains = [BrainInfo(kind='local', label=BRAIN_LABELS['local'], available=True, external=False, model=None)]
        claude = self.brains.get('claude')
        if claude is None:
            brains.append(BrainInfo(kind='claude', label=BRAIN_LABELS['claude'], available=False, external=True, model=None,
                                    reason='The external planner is not installed.'))
        else:
            availability = _availability(claude)
            reason = None
            if not self.settings.allow_external_ai:
                reason = MESSAGES['external_off']
            elif not availability.available:
                reason = _clip(availability.reason or 'The external planner is not available.', 300)
            model = getattr(claude, 'model', None)
            brains.append(BrainInfo(kind='claude', label=BRAIN_LABELS['claude'], available=reason is None, reason=reason, external=True,
                                    model=_clip(model, 80) if isinstance(model, str) and model else None))
        known = {tool.name for tool in tools}
        agents = [info.model_copy(update={'tools': [name for name in info.tools if name in known]}) for info in agent_infos(self.registry)]
        return AgentCatalog(version=AGENTS_VERSION, agents=agents, tools=tools, brains=brains, consents=list(CONSENTS),
                            limits=Limits(max_steps=max(1, self.settings.agent_max_rounds), max_tool_calls=max(1, self.settings.agent_max_tool_calls),
                                          run_timeout_seconds=self.settings.agent_run_timeout_seconds))

    # --------------------------------------------------------------------------------------- run
    async def run(self, request: AgentRunRequest, emit: Emit | None = None) -> AgentRunResult:
        """Always returns a schema-valid result. A failure becomes status 'failed' (or 'urgent' when urgent
        guidance was already established) with a fixed safe reply."""
        run = _Run(self, request, emit)
        try:
            return await asyncio.wait_for(run.execute(), timeout=self.settings.agent_run_timeout_seconds)
        except asyncio.TimeoutError:
            run.note('run_timeout')
        except Exception:
            run.note('run_error')
        try:
            return await run.report(failed=True)
        except Exception:
            return _minimal_result(request)


def _minimal_result(request: AgentRunRequest) -> AgentRunResult:
    """Last resort when even the reporter failed. Urgency raised earlier in the session is still shown."""
    locale = request.locale
    urgency = merge_urgency(None, None, request.prior_urgency, locale=locale)
    urgent = is_urgent(urgency)
    reply = t(locale, 'reply_urgent', action=urgency.action) if urgent else t(locale, 'reply_failed')
    return AgentRunResult(
        run_id=request.run_id, locale=locale, direction=direction(locale), status='urgent' if urgent else 'failed', reply=reply, urgency=urgency,
        brief=Brief(headline=t(locale, f'headline_{urgency.level}' if urgent else 'headline_failed'), next_steps=[t(locale, 'next_retry')],
                    not_determined=[t(locale, 'nd_diagnosis')], disclaimers=[t(locale, 'disclaimer')]),
        guard=GuardReport(claims_blocked=0, findings_dropped=0, injection_flags=0, notes=['reporter_failed']),
        brain=BrainReport(kind='local', external_requests=False, fell_back_to_local=request.brain == 'claude'),
        usage=Usage(tool_calls=0, model_calls=0, input_tokens=0, output_tokens=0, duration_ms=0),
        agents_used=['orchestrator'], versions={'agents': AGENTS_VERSION, 'run_schema': RUN_SCHEMA_VERSION}, disclaimer=t(locale, 'disclaimer'))


class _Run:
    """State of one run. Kept apart from AgentRuntime so concurrent runs never share anything."""

    def __init__(self, runtime: AgentRuntime, request: AgentRunRequest, emit: Emit | None):
        self.registry = runtime.registry
        self.settings = runtime.settings
        self.brains = runtime.brains
        self.request = request
        self.locale = request.locale
        self.emit_callback = emit
        self.state = RunState(request=request, settings=runtime.settings)
        self.started = time.perf_counter()
        self.events = 0
        self.trace: list[TraceStep] = []
        self.intents: list[str] = []                 # aligned with state.results
        self.consent_requests: list[ConsentRequest] = []
        self.agents: list[str] = ['orchestrator']
        self.active: str | None = None
        self.active_since = self.started
        self.notes: list[str] = []
        self.injection_flags = 0
        self.local: Brain = runtime.brains['local']
        self.brain: Brain = self.local
        self.brain_reason: str | None = None         # i18n key
        self.fell_back = False
        self.external_requests = False
        self.model_calls = self.input_tokens = self.output_tokens = 0
        self.handler_calls = 0
        self.budget_used = 0
        self.seen: set[str] = set()
        self.urgent = False
        self.failed = False

    # --------------------------------------------------------------------------------------- bookkeeping
    def note(self, code: str) -> None:
        if code not in self.notes:
            self.notes.append(code)

    async def _emit(self, kind: str, agent: str, tool: str | None = None, status: str | None = None, ms: float | None = None) -> None:
        """Identifiers and timings only. A broken listener never breaks the run."""
        seq = self.events
        self.events += 1
        if self.emit_callback is None:
            return
        try:
            await self.emit_callback(AgentEvent(seq=seq, kind=kind, agent=agent, tool=tool, status=status, ms=None if ms is None else round(max(ms, 0.0), 1)))
        except Exception:
            pass

    def _step(self, agent: str, kind: str, status: str, label: str, ms: float = 0.0, tool: str | None = None) -> None:
        if len(self.trace) < MAX_TRACE - 2:          # room is kept for the critic and reporter steps
            self.trace.append(TraceStep(seq=len(self.trace), agent=agent, kind=kind, tool=tool, status=status, label=_clip(label, 200),
                                        duration_ms=round(max(ms, 0.0), 1)))

    def _elapsed(self, since: float) -> float:
        return (time.perf_counter() - since) * 1000

    async def _engage(self, agent: str) -> None:
        if agent not in self.agents:
            self.agents.append(agent)
        if self.active == agent:
            return
        await self._release()
        self.active, self.active_since = agent, time.perf_counter()
        await self._emit('handoff', agent)
        self._step(agent, 'handoff', 'ok', f'The orchestrator handed off to the {AGENT_NAMES[agent]} agent')
        await self._emit('agent_started', agent)

    async def _release(self) -> None:
        if self.active is not None:
            await self._emit('agent_finished', self.active, ms=self._elapsed(self.active_since))
            self.active = None

    # --------------------------------------------------------------------------------------- flow
    async def execute(self) -> AgentRunResult:
        request = self.request
        started = time.perf_counter()
        self.injection_flags = min(99, scan_input(request.goal) + sum(scan_input(turn.text) for turn in request.history if turn.role == 'user'))
        await self._emit('run_started', 'orchestrator', status='started')
        await self._emit('guard', 'orchestrator', status='flagged' if self.injection_flags else 'ok', ms=self._elapsed(started))
        self._step('orchestrator', 'guard', 'ok', 'Request text is treated as data; instruction-like text is counted, never followed', self._elapsed(started))
        # Urgency raised earlier in the session is in force before any tool runs.
        self.state.urgency = merge_urgency(None, None, request.prior_urgency, locale=self.locale)
        safety = self.registry.get(SAFETY_TOOL)
        if safety is not None:
            result = await self._call(planned_call(safety, request, 'safety-0'))
            if result.status != 'ok':
                self.note('safety_screen_incomplete')
        else:
            self.note('safety_screen_missing')
        await self._check_urgent()
        if not self.urgent:
            await self._choose_brain()
            await self._loop()
        elif request.brain == 'claude':
            self.fell_back, self.brain_reason = True, 'brain_urgent'
        if self.urgent:
            evidence = self.registry.get(EVIDENCE_TOOL)
            if evidence is not None and not self.state.done(EVIDENCE_TOOL):
                await self._call(planned_call(evidence, request, 'urgent-evidence'))
        await self._release()
        return await self.report()

    async def _check_urgent(self) -> None:
        if self.urgent or not is_urgent(self.state.urgency):
            return
        self.urgent = True
        await self._emit('urgent', 'safety', status=self.state.urgency.level)
        self._step('safety', 'decision', 'ok', 'Urgent guidance takes priority; other steps are paused')

    async def _choose_brain(self) -> None:
        reason = None
        if self.request.brain == 'claude':
            claude = self.brains.get('claude')
            if not self.settings.allow_external_ai:
                reason = 'brain_server_off'
            elif not self.request.consents.external_ai:
                reason = 'brain_no_consent'
            elif claude is None or not _availability(claude).available:
                reason = 'brain_unavailable'
            elif self.injection_flags:
                reason = 'brain_injection'
            else:
                self.brain = claude
        if reason is not None:
            self.fell_back, self.brain_reason = True, reason
        external = self.brain is not self.local
        await self._emit('brain', 'orchestrator', status='claude' if external else ('fallback' if reason else 'local'))
        self._step('orchestrator', 'decision', 'ok', 'An external planner chooses the steps; it receives no image' if external
                   else ('The external planner was not used; the local planner chooses the steps' if reason else 'The local planner chooses the steps'))

    async def _fall_back(self, reason: str) -> None:
        self.brain, self.fell_back, self.brain_reason = self.local, True, reason
        await self._emit('brain', 'orchestrator', status='fallback')
        self._step('orchestrator', 'decision', 'ok', 'The external planner stopped; the local planner continues')

    async def _decide(self, tools: list[ToolSpec]) -> Decision | None:
        """One planning step. None means the external planner was replaced and the round is planned again."""
        brain = self.brain
        external = brain is not self.local
        started = time.perf_counter()
        try:
            if external:
                self.external_requests = self.external_requests or bool(getattr(brain, 'external', True))
                decision = await asyncio.wait_for(brain.decide(self.state, tools), timeout=self.settings.agent_claude_timeout_seconds + 5)
            else:
                decision = await brain.decide(self.state, tools)
            if not isinstance(decision, Decision):
                raise TypeError('planner decision')
        except Exception:      # BrainError, timeout or a malformed decision: never surfaced verbatim
            if external:
                await self._fall_back('brain_error')
                return None
            self.failed = True
            self.note('planner_failed')
            self._step('orchestrator', 'plan', 'failed', 'The planner could not produce a plan', self._elapsed(started))
            return Decision(finish=True)
        self.model_calls += _count(decision.model_calls)
        self.input_tokens += _count(decision.input_tokens)
        self.output_tokens += _count(decision.output_tokens)
        if external and decision.refused:
            await self._fall_back('brain_refused')
            return None
        calls = decision.calls if isinstance(decision.calls, list) else []
        self._step('orchestrator', 'plan', 'ok', f'Planned {len(calls)} step(s) in round {self.state.round + 1}', self._elapsed(started))
        return decision

    async def _loop(self) -> None:
        tools = [spec for spec in self.registry.specs() if spec.name != SAFETY_TOOL]
        rounds, limit = 0, max(1, self.settings.agent_max_rounds)
        while rounds < limit and self.budget_used < self.settings.agent_max_tool_calls and not self.urgent and len(self.state.results) < MAX_PLAN:
            self.state.round = rounds
            decision = await self._decide(tools)
            if decision is None:
                continue
            progressed = False
            for call in (decision.calls if isinstance(decision.calls, list) else []):
                if len(self.state.results) >= MAX_PLAN:
                    break
                progressed = await self._dispatch(call) or progressed
            if decision.finish or not progressed:
                break
            rounds += 1

    async def _dispatch(self, call) -> bool:
        """Run one planned call unless it repeats an earlier one, urgency paused it or the budget is spent."""
        if not isinstance(call, ToolCall):
            return False
        key = _call_key(call)
        reason = None
        if key in self.seen:
            reason = 'duplicate'
        elif self.urgent and call.tool != EVIDENCE_TOOL:
            reason = 'urgent'
        elif self.budget_used >= self.settings.agent_max_tool_calls:
            reason = 'budget'
        if reason is not None:
            self._record(ToolResult(call=call, agent=self._agent_of(call), status='skipped', message=MESSAGES[reason]))
            return False
        self.seen.add(key)
        self.budget_used += 1
        await self._call(call)
        return True

    # --------------------------------------------------------------------------------------- tools
    def _spec(self, call: ToolCall) -> ToolSpec | None:
        spec = self.registry.get(call.tool) if isinstance(call.tool, str) else None
        if spec is None or not _TOOL_NAME.fullmatch(spec.name) or spec.agent not in AGENT_IDS:
            return None
        return spec

    def _agent_of(self, call: ToolCall) -> str:
        spec = self._spec(call)
        return spec.agent if spec is not None else 'orchestrator'

    def _policy(self, spec: ToolSpec) -> str | None:
        """Product rules no planner can override."""
        image = self.request.image
        if spec.name in IMAGE_TOOLS and image is None:
            return MESSAGES['no_image']
        if spec.name in RESEARCH_IMAGE_TOOLS and not image.confirmed_modality:
            return MESSAGES['unconfirmed_image']      # a suggested image kind is never applied silently
        return None

    async def _image_kind_first(self) -> None:
        """The image-kind check precedes every research image model, whichever planner asked for the model.

        It is how an unrelated picture is recognised, and each run starts with an empty blackboard, so a
        confirmation given in an earlier run is not enough on its own. Outside the planner's step budget,
        like the safety screen."""
        kind = self.registry.get(IMAGE_KIND_TOOL)
        if kind is None or self.state.done(IMAGE_KIND_TOOL):
            return
        call = planned_call(kind, self.request, 'image-kind-0')
        self.seen.add(_call_key(call))
        await self._call(call)

    def _record(self, result: ToolResult, label: str | None = None) -> ToolResult:
        spec = self._spec(result.call)
        intent = MESSAGES['unknown']
        if spec is not None:
            # A purpose written by an external planner is never shown; the fixed purpose of the tool is used.
            own = result.call.intent.strip() if isinstance(result.call.intent, str) else ''
            trusted = self.brain is self.local and own and not check_claims(own)
            intent = own if trusted else INTENTS.get(spec.name, spec.title)
        self.state.results.append(result)
        self.intents.append(_clip(intent, 200))
        text = label or (f'{spec.title}: {result.message}' if spec is not None else result.message)
        self._step(result.agent, 'tool', result.status, text, result.duration_ms, spec.name if spec is not None else None)
        return result

    async def _settle(self, spec: ToolSpec, call: ToolCall, status: str, message: str) -> ToolResult:
        await self._emit('tool_finished', spec.agent, spec.name, status=status, ms=0.0)
        return self._record(ToolResult(call=call, agent=spec.agent, status=status, message=message))

    async def _call(self, call: ToolCall) -> ToolResult:
        spec = self._spec(call)
        if spec is None:
            return self._record(ToolResult(call=call, agent='orchestrator', status='blocked', message=MESSAGES['unknown']))
        await self._engage(spec.agent)
        try:
            arguments = spec.input_model.model_validate(call.arguments)
        except Exception:      # the validation message would echo the arguments, so it is discarded
            return await self._settle(spec, call, 'blocked', MESSAGES['invalid'])
        refusal = self._policy(spec)
        if refusal is None and spec.name in RESEARCH_IMAGE_TOOLS:
            await self._image_kind_first()
            await self._engage(spec.agent)
            if (self.state.blackboard.get(IMAGE_KIND_TOOL) or {}).get('unrelated') is True:
                refusal = MESSAGES['unrelated_image']      # whatever kind was confirmed
        if refusal is not None:
            return await self._settle(spec, call, 'blocked', refusal)
        # Availability is checked before consent, so nobody is asked to permit a step that cannot run here.
        availability = _availability(spec)
        if spec.external and not self.settings.allow_external_ai:
            availability = Availability(False, MESSAGES['external_off'])
        if not availability.available:
            return await self._settle(spec, call, 'unavailable', _clip(availability.reason or MESSAGES['unavailable'], 160))
        missing = missing_consents(spec, self.request.consents)
        if missing:
            # Human in the loop: the tool is not run; the user is asked for exactly the missing scopes. A scope
            # is asked for once per run (naming the first step that needs it), however many steps wait on it.
            for scope in missing:
                if len(self.consent_requests) < MAX_CONSENT_REQUESTS and not any(r.scope == scope for r in self.consent_requests):
                    self.consent_requests.append(ConsentRequest(scope=scope, agent=spec.agent, tool=spec.name, reason=t(self.locale, f'consent_reason_{scope}')))
                await self._emit('consent_required', spec.agent, spec.name, status=scope)
            return await self._settle(spec, call, 'needs_consent', MESSAGES['needs_consent'])
        await self._emit('tool_started', spec.agent, spec.name)
        started = time.perf_counter()
        self.handler_calls += 1
        output: ToolOutput | None = None
        try:
            context = ToolContext(request=self.request, settings=self.settings, blackboard=self.state.blackboard)
            output = await asyncio.wait_for(spec.handler(arguments, context), timeout=spec.timeout_seconds)
            if not isinstance(output, ToolOutput):
                raise TypeError('tool output')
            status, message = 'ok', ''
        except asyncio.TimeoutError:
            status, message, output = 'timeout', MESSAGES['timeout'], None
        except Exception:      # isolated: the exception text may hold health content and is never kept
            status, message, output = 'failed', MESSAGES['failed'], None
        elapsed = self._elapsed(started)
        await self._emit('tool_finished', spec.agent, spec.name, status=status, ms=elapsed)
        label = None
        if output is not None:
            if isinstance(output.data, dict):
                self.state.blackboard[spec.name] = output.data
            if isinstance(output.urgency, UrgencyResult):
                self.state.urgency = merge_urgency(self.state.urgency, output.urgency, self.request.prior_urgency, locale=self.locale)
            written = output.label.strip() if isinstance(output.label, str) else ''
            label = f'{spec.title}: {written}' if written and not check_claims(written) else f'{spec.title}: done'
        result = self._record(ToolResult(call=call, agent=spec.agent, status=status, output=output, message=message, duration_ms=round(elapsed, 1)), label)
        await self._check_urgent()
        return result

    # --------------------------------------------------------------------------------------- critic + reporter
    async def report(self, failed: bool = False) -> AgentRunResult:
        locale, request = self.locale, self.request
        failed = failed or self.failed
        notes = list(self.notes)
        trace = list(self.trace)

        def step(agent: str, kind: str, label: str, ms: float) -> None:
            trace.append(TraceStep(seq=len(trace), agent=agent, kind=kind, status='ok', label=label, duration_ms=round(max(ms, 0.0), 1)))

        # ---- critic: nothing below this line reaches the user without passing the claims guard
        await self._release()
        if 'critic' not in self.agents:
            self.agents.append('critic')
        await self._emit('agent_started', 'critic')
        started = time.perf_counter()
        outputs = [result.output for result in self.state.results if result.status == 'ok' and isinstance(result.output, ToolOutput)]
        citations = unique_citations(citation for output in outputs for citation in output.citations)
        exempt = source_text(citations)
        candidates = [finding for output in outputs for finding in output.findings]
        urgency, claims_blocked = self._urgency(exempt)
        urgent = is_urgent(urgency)
        withheld = False
        if urgent:
            kept_candidates = [finding for finding in candidates if getattr(finding, 'kind', None) != 'possible_explanation']
            withheld = len(kept_candidates) < len(candidates)
            candidates = kept_candidates
        findings, dropped, blocked, audit_notes = audit_findings(candidates, citations, record_text(request))
        claims_blocked += blocked
        tool_steps, blocked = filter_claims((line for output in outputs for line in output.next_steps), exempt)
        claims_blocked += blocked
        tool_limits, blocked = filter_claims((line for output in outputs for line in output.not_determined), exempt)
        claims_blocked += blocked
        questions, blocked = ([], 0) if urgent else self._questions(outputs, exempt)
        claims_blocked += blocked
        for code in [*audit_notes, *(['explanations_withheld_urgent'] if withheld else [])]:
            if code not in notes:
                notes.append(code)
        elapsed = self._elapsed(started)
        await self._emit('guard', 'critic', status='blocked' if (dropped or claims_blocked) else 'ok', ms=elapsed)
        await self._emit('agent_finished', 'critic', ms=elapsed)
        step('critic', 'guard', f'Audited {len(candidates)} finding(s): {dropped} dropped, {claims_blocked} claim(s) blocked', elapsed)

        # ---- reporter: deterministic assembly from fixed templates
        if 'reporter' not in self.agents:
            self.agents.append('reporter')
        await self._emit('agent_started', 'reporter')
        started = time.perf_counter()
        planned = [result for result in self.state.results if result.call.tool != SAFETY_TOOL]
        consent_requests = [] if urgent else list(self.consent_requests)
        if not planned and not questions and not consent_requests and not urgent and not failed and request.anatomy is None:
            kind = 'choose_anatomy' if self.registry.get('clinical_interview') is not None else 'clarify_goal'
            questions = [Question(id=f'agent:{kind}', agent='orchestrator', kind=kind, text=t(locale, f'q_{kind}'), purpose=t(locale, f'q_{kind}_purpose'),
                                  free_text=kind == 'clarify_goal')]
        status = 'urgent' if urgent else 'failed' if failed else 'needs_input' if (questions or consent_requests) else 'completed'
        done = sum(1 for result in self.state.results if result.status == 'ok')
        if status == 'urgent':
            reply = t(locale, 'reply_urgent', action=urgency.action)
        elif status == 'failed':
            reply = t(locale, 'reply_failed')
        elif status == 'needs_input':
            asked = [t(locale, 'reply_choose_anatomy' if questions[0].agent == 'orchestrator' else 'reply_question')] if questions else []
            reply = ' '.join([*asked, *([t(locale, 'reply_consent')] if consent_requests else [])])
        elif findings or citations:
            reply = t(locale, 'reply_completed', n=done)
        else:
            reply = t(locale, 'reply_no_findings' if done else 'reply_no_tools')

        used_research = any(finding.basis == 'research_model_output' for finding in findings)
        stage_grade = request.image is not None or any(result.call.tool in STAGE_GRADE_TOOLS or result.agent == 'imaging' for result in self.state.results)
        external = self.external_requests
        next_steps = [urgency.action] if urgent else []
        next_steps += tool_steps[:4]
        if questions:
            next_steps.append(t(locale, 'next_confirm_image' if any(q.kind == 'confirm_image_type' for q in questions) else 'next_answer'))
        if consent_requests:
            next_steps.append(t(locale, 'next_consent'))
        if citations:
            next_steps.append(t(locale, 'next_sources'))
        if status == 'failed':
            next_steps.append(t(locale, 'next_retry'))
        next_steps = list(dict.fromkeys([*next_steps[:7], t(locale, 'next_clinician')]))
        not_determined = [t(locale, 'nd_diagnosis'), *([t(locale, 'nd_stage_grade')] if stage_grade else []),
                          *([t(locale, 'nd_urgency')] if urgency.level == 'not_established' and not urgency.screened else []), *tool_limits]
        disclaimers = [t(locale, 'disclaimer'), *([t(locale, 'disclaimer_translation')] if locale != 'en' else []),
                       *([t(locale, 'disclaimer_withheld')] if withheld else []), *([t(locale, 'disclaimer_research')] if used_research else []),
                       *([t(locale, 'disclaimer_image')] if request.image is not None else []), *([t(locale, 'disclaimer_sources')] if citations else []),
                       t(locale, 'disclaimer_external' if external else 'disclaimer_local')]
        headline = t(locale, f'headline_{urgency.level}') if urgent else t(locale, f'headline_{status}')
        brief = Brief(headline=headline, summary_points=list(dict.fromkeys(finding.title for finding in findings))[:10], next_steps=next_steps[:8],
                      not_determined=list(dict.fromkeys(not_determined))[:8], disclaimers=list(dict.fromkeys(disclaimers))[:6])
        plan = [PlanStep(id=f'step-{index + 1}', agent=result.agent, tool=spec.name if (spec := self._spec(result.call)) is not None else None,
                         intent=self.intents[index] if index < len(self.intents) else '', status=PLAN_STATUS.get(result.status, 'failed'))
                for index, result in enumerate(self.state.results[:MAX_PLAN])]
        planner = self.brain if self.brain is not self.local else None
        model = getattr(planner, 'model', None)
        brain = BrainReport(kind='claude' if getattr(planner, 'kind', 'local') == 'claude' else 'local',
                            model=_clip(model, 80) if isinstance(model, str) and model else None, external_requests=external, fell_back_to_local=self.fell_back,
                            reason=_clip(t(locale, self.brain_reason), 240) if self.brain_reason else None)
        elapsed = self._elapsed(started)
        step('reporter', 'report', 'Assembled the reply and the brief from fixed templates', elapsed)
        result = AgentRunResult(
            run_id=request.run_id, locale=locale, direction=direction(locale), status=status, reply=_clip(reply, 1500), urgency=urgency,
            plan=plan, trace=trace[:MAX_TRACE], findings=findings, citations=citations, questions=questions[:MAX_QUESTIONS],
            consent_requests=consent_requests[:MAX_CONSENT_REQUESTS], brief=brief,
            guard=GuardReport(claims_blocked=claims_blocked, findings_dropped=dropped, injection_flags=self.injection_flags, notes=notes[:MAX_NOTES]),
            brain=brain, usage=Usage(tool_calls=self.handler_calls, model_calls=self.model_calls, input_tokens=self.input_tokens,
                                     output_tokens=self.output_tokens, duration_ms=round(self._elapsed(self.started), 1)),
            agents_used=[agent for agent in self.agents if agent in AGENT_IDS], versions={'agents': AGENTS_VERSION, 'run_schema': RUN_SCHEMA_VERSION},
            disclaimer=t(locale, 'disclaimer'))
        await self._emit('agent_finished', 'reporter', status=status, ms=elapsed)
        return result

    def _urgency(self, exempt: list[str]) -> tuple[UrgencyResult, int]:
        """The urgency shown to the user. Tool-written guidance passes the claims guard like any other text."""
        urgency = self.state.urgency or merge_urgency(None, None, self.request.prior_urgency, locale=self.locale)
        action, blocked = urgency.action, 0
        if not action.strip() or check_claims(action, exempt):
            blocked += 1 if action.strip() else 0
            action = t(self.locale, f'urgency_action_{urgency.level}')
        reasons, dropped = filter_claims(urgency.reasons, exempt)
        return urgency.model_copy(update={'action': _clip(action, 600), 'reasons': reasons}), blocked + dropped

    def _questions(self, outputs: list[ToolOutput], exempt: list[str]) -> tuple[list[Question], int]:
        kept: list[Question] = []
        seen: set[str] = set()
        blocked = 0
        for output in outputs:
            for question in output.questions:
                if not isinstance(question, Question) or question.id in seen:
                    continue
                seen.add(question.id)
                if any(check_claims(text, exempt) for text in (question.text, question.purpose, *(option.label for option in question.options))):
                    blocked += 1
                elif len(kept) < MAX_QUESTIONS:
                    kept.append(question)
        return kept, blocked
