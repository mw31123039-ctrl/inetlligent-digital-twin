"""Safety screen and adaptive interview: typed wrappers around the local clinical v2 engine.

Both tools read the same transcript (request.history followed by request.goal) and share one engine and one
assessment per run. The engine here is always the local deterministic one: the engine mounted by
app.clinical.api may be configured with an external extraction model, which a run has not consented to.

Screening without a selected body area (see `_screen_words`): the engine cannot assess without anatomy, and
guessing one would invent a location (plain "pain" would become chest pain under the chest region). So a
warning sign counts only when it does not depend on the guess - it fires whichever region is assumed - or
when it fires for a region the user named in their own words. If the knowledge base cannot be loaded the
legacy English rules (app/triage.py) are used, and when nothing could be evaluated the result says
`screened=False` instead of pretending.
"""
from __future__ import annotations

import hashlib
import threading

from pydantic import BaseModel, ConfigDict

from ..brain_local import NOT_INTERVIEW
from ..core import Availability, ToolContext, ToolOutput
from ..schemas import AgentRunRequest, Citation, UrgencyResult
from .common import RANK, citation, clip, coerce, finding, is_urgent, limitation, never_lower, question, question_text

SAFETY = 'safety_screen'
INTERVIEW = 'clinical_interview'
CACHE_KEY = '_clinical_assessment'   # private blackboard entry (JSON-safe); not a tool name, never shown or forwarded
PRIOR_PATHWAY = {'emergency': 'emergency', 'same_day': 'urgent_same_day', 'soon': 'gp_soon', 'routine': 'gp_routine'}
STATUS_NOTE = {'no_supported_explanation': ('limit_none_supported', 'No source-supported explanation'),
               'conflicting': ('limit_conflicting', 'No explanation fits well'),
               'withheld_urgent': ('limit_withheld', 'Possible explanations withheld'),
               'insufficient_information': ('limit_insufficient', 'Not enough information yet')}
KB_ERRORS = (OSError, ValueError, KeyError)   # missing, unreadable or unsupported clinical contracts / snapshot
URGENCY_CAVEATS = ('Raised by draft warning-sign rules applied to your own words. It is guidance to seek care, not a diagnosis.',
                   'Urgent guidance stays in place even if later answers change; only a clinician can confirm it is safe to stand down.')

_engine = None
_lock = threading.Lock()


class SafetyScreenInput(BaseModel):
    """No arguments: the screen reads the user's own words and the selected body area from the run."""
    model_config = ConfigDict(extra='forbid')


class ClinicalInterviewInput(BaseModel):
    """No arguments: the interview reads the transcript and the selected body area from the run."""
    model_config = ConfigDict(extra='forbid')


def shared_engine():
    """The one local, deterministic clinical engine used by every agent tool (no language model attached)."""
    global _engine
    with _lock:
        if _engine is None:
            from ...clinical.engine import Engine
            _engine = Engine()
        return _engine


def clinical_available() -> Availability:
    try:
        shared_engine().kb
        return Availability(True)
    except Exception:
        return Availability(False, 'The local clinical knowledge base could not be loaded.')


def build_messages(request: AgentRunRequest) -> list[dict]:
    """The transcript as engine messages: history turns, then the goal as the newest user message.

    The goal is not repeated when the history already ends with it. An answer that names its question keeps
    that link even if the assistant turn before it was stored without the question identifier."""
    messages: list[dict] = []
    for index, turn in enumerate(request.history):
        # Only interview questions reach the engine. An image-kind confirmation or a body-area choice is an
        # agent-level question: its text stays in the transcript, its identifier and option codes do not.
        asked = turn.question_id if turn.question_id and not turn.question_id.startswith(NOT_INTERVIEW) else None
        if turn.role == 'user' and asked:
            if messages and messages[-1]['role'] == 'assistant':
                messages[-1]['question_id'] = messages[-1]['question_id'] or asked
            else:
                messages.append({'id': f'q{index}', 'role': 'assistant', 'text': '-', 'question_id': asked, 'answer_codes': []})
        messages.append({'id': f't{index}', 'role': turn.role, 'text': turn.text, 'question_id': asked, 'answer_codes': list(turn.answer_codes) if asked else []})
    last = messages[-1] if messages else None
    if not (last and last['role'] == 'user' and last['text'].strip() == request.goal.strip()):
        messages.append({'id': 'goal', 'role': 'user', 'text': request.goal, 'question_id': None, 'answer_codes': []})
    return messages


def _assess_request(request: AgentRunRequest):
    from ...clinical.schemas import AssessRequest
    context = [item.model_dump() for item in request.patient_context] if request.consents.use_memory else []
    return AssessRequest(locale=request.locale, anatomy=request.anatomy.model_dump(), messages=build_messages(request), patient_context=context,
                         prior_urgency=request.prior_urgency.model_dump() if request.prior_urgency else None)


async def assess(ctx: ToolContext):
    """The clinical assessment of this run, computed once and shared through the blackboard."""
    from ...clinical.schemas import Assessment
    payload = _assess_request(ctx.request)
    fingerprint = hashlib.sha256(payload.model_dump_json().encode('utf-8')).hexdigest()
    cached = ctx.blackboard.get(CACHE_KEY)
    if isinstance(cached, dict) and cached.get('fingerprint') == fingerprint:
        return Assessment.model_validate(cached['assessment'])
    assessment = await shared_engine().assess(payload)
    ctx.blackboard[CACHE_KEY] = {'fingerprint': fingerprint, 'assessment': assessment.model_dump(mode='json')}
    return assessment


def _pathway(kb, pathway: str | None, field: str, locale: str) -> str | None:
    spec = kb.knowledge['pathways'].get(pathway or '')
    return spec[field].get(locale) or spec[field]['en'] if spec else None


def _action_for(kb, locale: str):
    from ...clinical import i18n

    def inner(level: str) -> str:
        return _pathway(kb, PRIOR_PATHWAY.get(level), 'action', locale) or i18n.t('not_established_action', locale)
    return inner


def _engine_citations(tool: str, assessment) -> dict[str, Citation]:
    """Engine citation id -> agent citation (verbatim quote, https source). Unusable ones are left out."""
    mapped = {}
    for item in assessment.citations:
        made = citation(tool, item.source_id, item.title, item.publisher, item.url, item.quote, review_overdue=item.review_overdue)
        if made is not None:
            mapped[item.id] = made
    return mapped


def _to_urgency(result) -> UrgencyResult:
    reasons = list(dict.fromkeys(clip(reason.text, 400) for reason in result.reasons))[:12]
    return UrgencyResult(level=result.level, action=clip(result.action, 600), reasons=reasons, rule_ids=list(dict.fromkeys(r.rule_id for r in result.reasons))[:40],
                         screened=True, persisted_from_prior=result.persisted_from_prior)


def _urgency_finding(tool: str, agent: str, urgency: UrgencyResult, title: str | None, citation_ids, data: dict):
    detail = ' '.join([urgency.action, *urgency.reasons[:4]])
    return finding(tool, agent, 'urgency', 'urgency', title or 'Urgent guidance', detail, 'rule', citation_ids=citation_ids, caveats=URGENCY_CAVEATS,
                   data={'level': urgency.level, 'rules': len(urgency.rule_ids), 'persisted_from_prior': urgency.persisted_from_prior, **data})


# ------------------------------------------------------------------------------------------- safety screen
async def _screen_selected(ctx: ToolContext, kb):
    """A body area is selected: the engine's own assessment (red flags, urgent conditions, earlier urgency)."""
    assessment = await assess(ctx)
    mapped = _engine_citations(SAFETY, assessment)
    cited = [mapped[cid] for reason in assessment.urgency.reasons for cid in reason.citation_ids if cid in mapped]
    data = {'mode': 'selected_anatomy', 'regions_checked': [kb.region(ctx.request.anatomy.id)], 'safety_checklist_completed': assessment.urgency.safety_screen_completed,
            'rules_version': assessment.urgency.rules_version}
    return _to_urgency(assessment.urgency), assessment.urgency.pathway_label, list({item.id: item for item in cited}.values()), data


def _screen_words(request: AgentRunRequest, engine, kb):
    """No (recognised) body area: evaluate the red-flag rules without inventing a location."""
    from ...clinical import i18n
    from ...clinical.schemas import AssessRequest
    messages = build_messages(request)
    regions = [identifier for identifier, node in kb.anatomy.items() if not node['parent']]
    fired, mentioned = {}, set()
    for region in regions:
        case = engine.build_case(AssessRequest(locale=request.locale, anatomy={'id': region}, messages=messages))
        side, _conflict = engine.resolve_side(case)
        fired[region] = {rule['id']: rule for rule in engine.red_flags(case, side)}
        mentioned |= engine.case_regions(case) - {region}
    everywhere = set.intersection(*(set(rules) for rules in fired.values())) if fired else set()
    selected = {}
    for region in regions:
        for rule_id, rule in fired[region].items():
            if rule_id in everywhere or region in mentioned:
                selected.setdefault(rule_id, rule)
    rules = sorted(selected.values(), key=lambda rule: (-RANK[rule['urgency']], rule['id']))
    citations = {}
    for rule in rules:
        binding = rule['binding']
        source = kb.source(binding.source_id) if binding else None
        made = citation(SAFETY, binding.source_id, source['title'], source['publisher'], source['url'], binding.text,
                        review_overdue=kb.review_overdue(binding.source_id)) if source else None
        if made is not None:
            citations[made.id] = made
    top = rules[0] if rules else None
    urgency = UrgencyResult(level=top['urgency'] if top else 'not_established',
                            action=clip(_pathway(kb, top['pathway'], 'action', request.locale) if top else i18n.t('not_established_action', request.locale), 600),
                            reasons=list(dict.fromkeys(clip(rule['reason'][request.locale], 400) for rule in rules))[:12], rule_ids=[rule['id'] for rule in rules][:40], screened=True)
    data = {'mode': 'own_words', 'regions_checked': sorted(mentioned), 'safety_checklist_completed': False, 'rules_version': kb.knowledge['version']}
    return urgency, (_pathway(kb, top['pathway'], 'label', request.locale) if top else None), list(citations.values()), data


def _screen_legacy(request: AgentRunRequest):
    """The clinical knowledge base is unavailable: the legacy English rules, or an honest 'not screened'."""
    from ...clinical import i18n
    try:
        from ... import triage
        from ...schemas import Message
        result = triage.screen([Message(id=item['id'], role='user', text=item['text']) for item in build_messages(request) if item['role'] == 'user'])
    except (OSError, ValueError, ImportError):
        triage, result = None, None

    def action_for(level: str) -> str:
        return triage.action(level) if triage else i18n.t('prior_urgency', request.locale)

    fired = bool(result and result.rule_ids)
    screened = bool(result) and (request.locale == 'en' or fired)   # the legacy rules read English only
    urgency = UrgencyResult(level=result.level if fired else 'not_established', action=clip(action_for(result.level) if fired else i18n.t('not_established_action', request.locale), 600),
                            reasons=[clip(reason, 400) for reason in result.reasons][:12] if fired else [], rule_ids=[f'legacy:{rule}' for rule in result.rule_ids][:40] if fired else [],
                            screened=screened)
    data = {'mode': 'legacy_rules' if screened else 'not_screened', 'regions_checked': [], 'safety_checklist_completed': False,
            'rules_version': triage.RULESET['version'] if triage else None}
    return urgency, None, [], data, action_for


async def safety_screen(arguments, ctx: ToolContext) -> ToolOutput:
    coerce(SafetyScreenInput, arguments)
    request = ctx.request
    try:
        engine = shared_engine()
        kb = engine.kb
    except KB_ERRORS:
        engine = kb = None
    if kb is None:
        urgency, title, citations, data, action_for = _screen_legacy(request)
    else:
        action_for = _action_for(kb, request.locale)
        if request.anatomy is not None and request.anatomy.id in kb.anatomy:
            urgency, title, citations, data = await _screen_selected(ctx, kb)
        else:
            urgency, title, citations, data = _screen_words(request, engine, kb)
            data['anatomy_unrecognised'] = request.anatomy is not None
    raised = urgency.level
    urgency = never_lower(urgency, request.prior_urgency, action_for)
    if urgency.level != raised:   # earlier, higher guidance stays in place: name the level that now applies
        from ...clinical import i18n
        title = _pathway(kb, PRIOR_PATHWAY.get(urgency.level), 'label', request.locale) if kb is not None else None
        if is_urgent(urgency.level):
            urgency = urgency.model_copy(update={'reasons': [*urgency.reasons, i18n.t('prior_urgency', request.locale)][:12]})
    findings = []
    if is_urgent(urgency.level):
        findings.append(_urgency_finding(SAFETY, 'safety', urgency, title, [item.id for item in citations], {'mode': data['mode'], 'rules_version': data['rules_version']}))
    if not urgency.screened:
        findings.append(limitation(SAFETY, 'safety', 'not-screened', 'Warning-sign screening could not run',
                                   'The warning-sign rules could not be evaluated for this text, so urgency was not screened. ' + urgency.action))
    label = 'Warning-sign screening could not run' if not urgency.screened else 'Warning-sign screen completed: urgent guidance' if is_urgent(urgency.level) else 'Warning-sign screen completed'
    return ToolOutput(label=label, findings=findings, citations=citations if findings else [], urgency=urgency,
                      data={**data, 'level': urgency.level, 'screened': urgency.screened, 'rule_ids': list(urgency.rule_ids), 'persisted_from_prior': urgency.persisted_from_prior})


# ------------------------------------------------------------------------------------------- interview
def _choose_anatomy(kb, locale: str, unrecognised: bool) -> ToolOutput:
    regions = [(identifier, kb.label(identifier, locale)) for identifier, node in kb.anatomy.items() if not node['parent']]
    ask = question('intake', 'choose_anatomy', f'{INTERVIEW}:choose_anatomy', question_text('choose_anatomy', 'text', locale),
                   question_text('choose_anatomy', 'purpose', locale), regions, free_text=False)
    return ToolOutput(label='Interview needs a body area', questions=[ask], data={'phase': 'needs_anatomy', 'anatomy_unrecognised': unrecognised})


async def clinical_interview(arguments, ctx: ToolContext) -> ToolOutput:
    coerce(ClinicalInterviewInput, arguments)
    request = ctx.request
    try:
        kb = shared_engine().kb
    except KB_ERRORS:
        return ToolOutput(label='Interview unavailable', data={'phase': 'unavailable'}, findings=[
            limitation(INTERVIEW, 'intake', 'unavailable', 'Clinical interview unavailable', 'The local clinical knowledge base could not be loaded, so no interview step was produced.')])
    if request.anatomy is None or request.anatomy.id not in kb.anatomy:
        return _choose_anatomy(kb, request.locale, request.anatomy is not None)
    from ...clinical import i18n
    assessment = await assess(ctx)
    mapped = _engine_citations(INTERVIEW, assessment)
    findings, citations = [], {}
    for explanation in assessment.possible_explanations:
        engine_ids = dict.fromkeys(cid for item in [*explanation.supporting, *explanation.conflicting] for cid in item.citation_ids)
        cited = [mapped[cid] for cid in engine_ids if cid in mapped]
        if not cited:
            continue   # an explanation without a usable verbatim source is not offered
        statements = [item.statement for item in explanation.supporting[:4]] + [item.statement for item in explanation.conflicting[:2]]
        findings.append(finding(INTERVIEW, 'intake', 'possible_explanation', explanation.condition_id, explanation.name, ' '.join([explanation.plain_language, *statements]),
                                'approved_source', citation_ids=[item.id for item in cited], caveats=[explanation.scope_note, *assessment.limitations],
                                data={'condition_id': explanation.condition_id, 'fit': explanation.fit, 'pathway': explanation.pathway, 'pathway_label': explanation.pathway_label,
                                      'supporting': len(explanation.supporting), 'conflicting': len(explanation.conflicting), 'missing': len(explanation.missing),
                                      'urgent_condition': explanation.urgent_condition}))
        citations.update((item.id, item) for item in cited)
    asked = assessment.next_question
    if not findings and assessment.phase != 'complaint' and (assessment.explanation_status != 'insufficient_information' or asked is None):
        key, title = STATUS_NOTE.get(assessment.explanation_status, STATUS_NOTE['insufficient_information'])
        findings.append(limitation(INTERVIEW, 'intake', assessment.explanation_status, title, i18n.t(key, request.locale), caveats=assessment.limitations[:1],
                                   data={'explanation_status': assessment.explanation_status}))
    questions = [question('intake', 'clinical', asked.id, asked.text, asked.purpose, [(option.code, option.label) for option in asked.options],
                          multi_select=asked.multi_select, free_text=asked.free_text)] if asked else []
    urgency = never_lower(_to_urgency(assessment.urgency), request.prior_urgency, _action_for(kb, request.locale))
    versions = assessment.versions
    return ToolOutput(
        label=f'Interview step: {assessment.phase}', findings=findings, citations=list(citations.values()), questions=questions, urgency=urgency,
        next_steps=[urgency.action] if urgency.level in ('routine', 'soon') else [],
        not_determined=['Cause of the symptoms: not determined'],
        data={'phase': assessment.phase, 'explanation_status': assessment.explanation_status, 'anatomy_id': assessment.anatomy.id, 'side': assessment.anatomy.side,
              'urgency_level': urgency.level, 'next_question_id': asked.id if asked else None, 'next_question_kind': asked.kind if asked else None,
              'explanations': [{'condition_id': item.condition_id, 'fit': item.fit} for item in assessment.possible_explanations],
              'missing': [item.key for item in assessment.missing_information][:14], 'contradictions': len(assessment.contradictions),
              'safety_checklist_completed': assessment.urgency.safety_screen_completed, 'memory_used': bool(request.consents.use_memory and request.patient_context),
              'external_requests': assessment.processing.external_requests,
              'versions': {'engine': versions.engine, 'knowledge': versions.knowledge, 'snapshot': versions.snapshot, 'anatomy': versions.anatomy}})
