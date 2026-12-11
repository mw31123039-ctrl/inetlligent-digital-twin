"""Agent tools: registry contract, availability, real clinical engine behaviour, gated imaging and record maths."""
import base64
import json
import re
import subprocess
import sys
from pathlib import Path

import pytest
from pydantic import ValidationError

from app.agents.config import AgentSettings
from app.agents.core import Availability, ToolContext, ToolOutput, ToolRegistry
from app.agents.schemas import TOOL_NAME, AgentRunRequest, Citation, Finding, Question, ToolInfo, UrgencyResult
from app.agents.tools import TOOL_NAMES, build_default_registry
from app.agents.tools import clinical as clinical_tools
from app.agents.tools.common import GRADE_NOT_DETERMINED, STAGE_NOT_DETERMINED, make_id
from app.agents.tools.dental import NO_CLASSIFIER
from app.agents.tools.imaging import CONFIRM_QUESTION_ID, _mask_box
from app.agents.tools.records import describe
from app.clinical.kb import load_kb

SERVICE = Path(__file__).resolve().parents[1]
IMAGE = 'data:image/jpeg;base64,' + base64.b64encode(b'\xff\xd8\xff' + b'synthetic-test-image-bytes' * 4 + b'\xff\xd9').decode()
EXPECTED = {
    'safety_screen': ('safety', ('processing',)),
    'clinical_interview': ('intake', ('processing',)),
    'evidence_search': ('evidence', ('processing',)),
    'cancer_knowledge_search': ('evidence', ('processing',)),
    'image_type': ('imaging', ('processing', 'image_processing', 'research_use')),
    'image_classify': ('imaging', ('processing', 'image_processing', 'research_use')),
    'image_localize': ('imaging', ('processing', 'image_processing', 'research_use')),
    'memory_review': ('twin', ('processing', 'use_memory')),
    'twin_trends': ('twin', ('processing', 'use_twin')),
    'dental_reference': ('dental', ('processing',)),
}
# Wording a tool must never author: personal percentages, doses, a determined stage or grade, a diagnosis claim.
FORBIDDEN = re.compile(r'\d\s?%|\bper ?cent\b|\b\d+\s?mg\b|\bstage\s+(?:[0-4]|i{1,3}v?|iv)\b|\bgrade\s+[1-4]\b|\byou have (?:cancer|a tumou?r)\b|\bdiagnosed\b|\bis malignant\b', re.I)
IMAGE_CONSENT = {'image_processing': True, 'research_use': True}


@pytest.fixture
def settings(tmp_path):
    return AgentSettings(cancer_model_dir=str(tmp_path / 'cancer'), cancer_localization_model_dir=str(tmp_path / 'localization'),
                         cancer_image_type_model_dir=str(tmp_path / 'image-type'), cancer_knowledge_model_dir=str(tmp_path / 'knowledge'),
                         cancer_calibration_path=str(tmp_path / 'calibration.json'))


@pytest.fixture
def registry(settings):
    return build_default_registry(settings)


@pytest.fixture(scope='module')
def kb():
    return load_kb()


def make_context(settings, goal='I would like some information', blackboard=None, consents=None, **fields):
    request = AgentRunRequest(run_id='run-test-0001', goal=goal, consents={'processing': True, **(consents or {})}, **fields)
    return ToolContext(request=request, settings=settings, blackboard={} if blackboard is None else blackboard)


async def call(registry, name, ctx, **arguments):
    spec = registry.get(name)
    output = await spec.handler(spec.input_model(**arguments), ctx)
    return checked(output, name, spec.agent)


def checked(output, tool, agent):
    """Every produced item satisfies the wire contract, is attributed to its tool and cites only what it returns."""
    assert isinstance(output, ToolOutput) and output.label and len(output.label) <= 200
    ids = [item.id for item in output.findings]
    assert len(ids) == len(set(ids))
    cited = {item.id for item in output.citations}
    assert len(cited) == len(output.citations)
    for item in output.findings:
        Finding.model_validate(item.model_dump())
        assert item.id.startswith(tool + ':') and item.tool == tool and item.agent == agent
        assert set(item.citation_ids) <= cited
        if item.basis == 'approved_source':
            assert item.citation_ids, 'a source-based finding carries its sources'
    for item in output.citations:
        Citation.model_validate(item.model_dump())
        assert item.id.startswith(tool + ':') and item.url.startswith('https://') and item.quote
    for item in output.questions:
        Question.model_validate(item.model_dump())
        assert item.agent == agent
    if output.urgency is not None:
        UrgencyResult.model_validate(output.urgency.model_dump())
    json.dumps(output.data)   # structured facts stay JSON-safe for a brain and for later tools
    return output


def authored_text(output):
    parts = [output.label, *output.next_steps, *output.not_determined]
    for item in output.findings:
        parts += [item.title, item.detail, *item.caveats]
    return ' '.join(parts)


# ------------------------------------------------------------------------------------------- registry
def test_registry_registers_exactly_the_ten_tools_with_strict_inputs(registry):
    assert isinstance(registry, ToolRegistry) and tuple(registry.names()) == TOOL_NAMES and set(TOOL_NAMES) == set(EXPECTED)
    for spec in registry.specs():
        agent, consents = EXPECTED[spec.name]
        assert (spec.agent, spec.consents) == (agent, consents)
        assert re.fullmatch(TOOL_NAME, spec.name) and spec.external is False and spec.timeout_seconds > 0
        assert spec.input_model.model_config.get('extra') == 'forbid'
        with pytest.raises(ValidationError):
            spec.input_model.model_validate({'unexpected': 1})
        assert spec.input_model.model_json_schema()['additionalProperties'] is False
        state = spec.available()
        ToolInfo(name=spec.name, agent=spec.agent, title=spec.title, description=spec.description, consents=list(spec.consents), available=state.available,
                 unavailable_reason=state.reason, external=spec.external)
    assert registry.get('evidence_search').input_model.model_validate({'query': 'red eye'}).anatomy_id is None
    assert set(registry.get('evidence_search').input_model.model_fields) == {'query', 'anatomy_id'}
    assert set(registry.get('cancer_knowledge_search').input_model.model_fields) == {'question'}
    assert set(registry.get('dental_reference').input_model.model_fields) == {'query'}
    assert [spec.name for spec in registry.for_agent('imaging')] == ['image_type', 'image_classify', 'image_localize']


def test_availability_never_raises_and_reports_missing_models(registry, tmp_path):
    for spec in registry.specs():
        state = spec.available()
        assert isinstance(state, Availability) and (state.available or state.reason)
    for name in ('cancer_knowledge_search', 'image_type', 'image_classify', 'image_localize'):
        assert registry.get(name).available().available is False
    for name in ('safety_screen', 'clinical_interview', 'evidence_search', 'memory_review', 'twin_trends', 'dental_reference'):
        assert registry.get(name).available().available is True
    broken = build_default_registry(AgentSettings(cancer_model_dir='\0', cancer_localization_model_dir='\0', cancer_image_type_model_dir='\0', cancer_knowledge_model_dir='\0'))
    assert all(isinstance(spec.available(), Availability) for spec in broken.specs())
    installed = tmp_path / 'cancer' / 'dermoscopy'
    installed.mkdir(parents=True)
    (installed / 'manifest.json').write_text('{}', encoding='utf-8')
    (installed / 'model.onnx').write_bytes(b'0')
    assert registry.get('image_classify').available().available is True


def test_importing_the_tools_loads_no_heavy_module():
    code = ("import sys; import app.agents.tools as tools; from app.agents.config import AgentSettings; tools.build_default_registry(AgentSettings()); "
            "heavy = [name for name in ('cv2', 'numpy', 'onnxruntime', 'PIL', 'tokenizers', 'app.cancer', 'app.dental_screening', 'app.clinical.engine') if name in sys.modules]; "
            "print('heavy=' + ','.join(heavy))")
    result = subprocess.run([sys.executable, '-c', code], cwd=SERVICE, capture_output=True, text=True, timeout=120)
    assert result.returncode == 0 and result.stdout.strip() == 'heavy='


async def test_arguments_are_validated_without_echoing_them(registry, settings):
    ctx = make_context(settings)
    with pytest.raises(ValueError) as error:
        await registry.get('evidence_search').handler({'query': 'red eye', 'note': 'crushing chest pain'}, ctx)
    assert str(error.value) == 'Invalid tool arguments.'
    output = await registry.get('evidence_search').handler({'query': 'conjunctivitis red eye', 'anatomy_id': 'body.eyes'}, ctx)
    assert checked(output, 'evidence_search', 'evidence').citations
    assert len(make_id('tool', 'x' * 300)) <= 96


# ------------------------------------------------------------------------------------------- safety screen
async def test_safety_screen_raises_emergency_for_the_selected_area_with_cited_rules(registry, settings, kb):
    ctx = make_context(settings, goal='Crushing chest pain spreading to my left arm and I am sweating', anatomy={'id': 'body.chest'})
    output = await call(registry, 'safety_screen', ctx)
    assert output.urgency.level == 'emergency' and output.urgency.screened and not output.urgency.persisted_from_prior
    assert 'chest-pain-spreading' in output.urgency.rule_ids and output.urgency.reasons and output.urgency.action
    finding = output.findings[0]
    assert (finding.kind, finding.basis, finding.agent) == ('urgency', 'rule', 'safety') and finding.citation_ids
    quotes = {unit['text'] for chunk in kb.chunks.values() for unit in chunk['units']}
    assert all(item.quote in quotes for item in output.citations), 'urgent guidance cites verbatim source sentences'
    assert output.data['mode'] == 'selected_anatomy' and output.data['level'] == 'emergency'


async def test_safety_screen_without_urgent_signs_reports_a_real_screen_and_no_urgency_finding(registry, settings):
    output = await call(registry, 'safety_screen', make_context(settings, goal='My eye is red', anatomy={'id': 'body.eyes'}))
    assert output.urgency.level == 'not_established' and output.urgency.screened is True
    assert output.findings == [] and output.citations == []


@pytest.mark.parametrize('prior,expected', [('emergency', 'emergency'), ('same_day', 'same_day'), ('soon', 'soon')])
async def test_urgency_is_never_lowered_below_the_prior_level(registry, settings, prior, expected):
    for anatomy in ({'id': 'body.eyes'}, None):
        ctx = make_context(settings, goal='My eye is red', anatomy=anatomy, prior_urgency={'level': prior, 'rule_ids': ['chest-pain-spreading']})
        output = await call(registry, 'safety_screen', ctx)
        assert output.urgency.level == expected and output.urgency.persisted_from_prior is True
        assert [item.kind for item in output.findings] == (['urgency'] if prior != 'soon' else [])
        if anatomy is None:
            assert 'chest-pain-spreading' in output.urgency.rule_ids
        interview = await call(registry, 'clinical_interview', make_context(settings, goal='My eye is red', anatomy={'id': 'body.eyes'}, prior_urgency={'level': prior}))
        assert interview.urgency.level == expected and interview.urgency.persisted_from_prior is True


async def test_a_higher_new_level_replaces_a_lower_prior_one(registry, settings):
    ctx = make_context(settings, goal='Crushing chest pain spreading to my left arm and I am sweating', anatomy={'id': 'body.chest'}, prior_urgency={'level': 'soon'})
    output = await call(registry, 'safety_screen', ctx)
    assert output.urgency.level == 'emergency' and output.urgency.persisted_from_prior is False


async def test_screening_without_a_body_area_does_not_invent_a_location(registry, settings):
    named = await call(registry, 'safety_screen', make_context(settings, goal='Crushing chest pain spreading to my left arm and I am sweating'))
    assert named.urgency.level == 'emergency' and named.urgency.screened and named.data['mode'] == 'own_words' and 'body.chest' in named.data['regions_checked']
    anywhere = await call(registry, 'safety_screen', make_context(settings, goal='I cannot breathe and my lips are blue'))
    assert anywhere.urgency.level == 'emergency' and anywhere.findings[0].kind == 'urgency'
    vague = await call(registry, 'safety_screen', make_context(settings, goal='I have pain and I am sweating'))
    assert vague.urgency.level == 'not_established' and vague.urgency.screened and vague.findings == []
    chest = await call(registry, 'safety_screen', make_context(settings, goal='I have pain and I am sweating', anatomy={'id': 'body.chest'}))
    assert chest.urgency.level == 'emergency', 'the same words are urgent once the user selects the chest'
    unknown = await call(registry, 'safety_screen', make_context(settings, goal='I cannot breathe and my lips are blue', anatomy={'id': 'body.unknown-area'}))
    assert unknown.urgency.level == 'emergency' and unknown.data['anatomy_unrecognised'] is True


async def test_screening_reads_earlier_user_turns_as_well_as_the_goal(registry, settings):
    history = [{'role': 'user', 'text': 'Crushing chest pain spreading to my left arm and I am sweating'}, {'role': 'assistant', 'text': 'Thank you.'}]
    output = await call(registry, 'safety_screen', make_context(settings, goal='What could it be?', anatomy={'id': 'body.chest'}, history=history))
    assert output.urgency.level == 'emergency'


async def test_without_the_knowledge_base_the_legacy_rules_run_or_the_screen_says_it_did_not(registry, settings, monkeypatch):
    def unavailable():
        raise OSError('snapshot missing')
    monkeypatch.setattr(clinical_tools, 'shared_engine', unavailable)
    english = await call(registry, 'safety_screen', make_context(settings, goal="I can't breathe"))
    assert english.urgency.level == 'emergency' and english.urgency.screened and english.urgency.rule_ids == ['legacy:breathing-distress']
    assert english.data['mode'] == 'legacy_rules'
    arabic = await call(registry, 'safety_screen', make_context(settings, goal='عيني حمراء', locale='ar', prior_urgency={'level': 'same_day', 'rule_ids': ['eye-pain']}))
    assert arabic.urgency.screened is False and arabic.data['mode'] == 'not_screened'
    assert arabic.urgency.level == 'same_day' and arabic.urgency.persisted_from_prior, 'earlier urgent guidance survives a failed screen'
    assert [item.kind for item in arabic.findings] == ['urgency', 'limitation']
    interview = await call(registry, 'clinical_interview', make_context(settings, goal='My eye is red', anatomy={'id': 'body.eyes'}))
    assert [item.kind for item in interview.findings] == ['limitation'] and interview.questions == []
    assert registry.get('safety_screen').available().available is False


# ------------------------------------------------------------------------------------------- interview
async def test_interview_without_anatomy_asks_for_a_body_area_and_reports_nothing(registry, settings, kb):
    for anatomy in (None, {'id': 'body.unknown-area'}):
        output = await call(registry, 'clinical_interview', make_context(settings, goal='My eye is red', anatomy=anatomy))
        assert output.findings == [] and output.citations == [] and output.urgency is None
        asked = output.questions[0]
        assert asked.kind == 'choose_anatomy' and asked.agent == 'intake' and not asked.free_text
        assert {option.code for option in asked.options} == {identifier for identifier, node in kb.anatomy.items() if not node['parent']}
    arabic = await call(registry, 'clinical_interview', make_context(settings, goal='عيني حمراء', locale='ar'))
    assert arabic.questions[0].text != output.questions[0].text and arabic.questions[0].options[0].label != output.questions[0].options[0].label


async def drive(registry, settings, anatomy, turns):
    """Play a conversation the way the API does: each answer becomes the last history turn of the next run."""
    history, output = [], None
    for turn in turns:
        text = turn if isinstance(turn, str) else ' '.join(turn)
        if not isinstance(turn, str):
            history.append({'role': 'user', 'text': text, 'question_id': output.questions[0].id, 'answer_codes': turn})
        output = await call(registry, 'clinical_interview', make_context(settings, goal=text, anatomy=anatomy, history=history))
        if isinstance(turn, str):
            history.append({'role': 'user', 'text': text})
        if output.questions:
            history.append({'role': 'assistant', 'text': output.questions[0].text, 'question_id': output.questions[0].id})
    return output


async def test_interview_asks_the_safety_check_first_then_offers_source_bound_explanations(registry, settings, kb):
    anatomy = {'id': 'body.eyes', 'side': 'left'}
    first = await drive(registry, settings, anatomy, ['My left eye is red, itchy and sticky since yesterday'])
    asked = first.questions[0]
    assert (asked.id, asked.kind, asked.agent, asked.multi_select) == ('safety:body.eyes', 'clinical', 'intake', True)
    assert 'none' in {option.code for option in asked.options} and first.findings == [] and first.data['phase'] == 'safety_screen'
    final = await drive(registry, settings, anatomy, ['My left eye is red, itchy and sticky since yesterday', ['none'], ['onset:gradual']])
    explanations = [item for item in final.findings if item.kind == 'possible_explanation']
    assert explanations and explanations[0].data['condition_id'] == 'conjunctivitis' and explanations[0].basis == 'approved_source'
    assert 'not a diagnosis' in explanations[0].detail and explanations[0].caveats
    quotes = {unit['text'] for chunk in kb.chunks.values() for unit in chunk['units']}
    assert final.citations and all(item.quote in quotes and item.source_id for item in final.citations)
    assert final.urgency.screened and final.urgency.level in ('routine', 'soon') and final.next_steps == [final.urgency.action]
    assert final.not_determined == ['Cause of the symptoms: not determined'] and final.data['external_requests'] is False
    assert final.data['explanations'][0] == {'condition_id': 'conjunctivitis', 'fit': explanations[0].data['fit']}


async def test_interview_withholds_explanations_when_guidance_is_urgent(registry, settings):
    output = await call(registry, 'clinical_interview', make_context(settings, goal='Crushing chest pain spreading to my left arm and I am sweating', anatomy={'id': 'body.chest'}))
    assert output.urgency.level == 'emergency' and output.questions == [] and output.data['explanation_status'] == 'withheld_urgent'
    assert [item.kind for item in output.findings] == ['limitation'] and output.next_steps == []


def test_transcript_keeps_question_links_and_does_not_repeat_the_goal(settings):
    answered = make_context(settings, goal='none', history=[{'role': 'user', 'text': 'My eye is red'}, {'role': 'assistant', 'text': 'Any of these?'},
                                                            {'role': 'user', 'text': 'none', 'question_id': 'safety:body.eyes', 'answer_codes': ['none']}]).request
    messages = clinical_tools.build_messages(answered)
    assert [m['role'] for m in messages] == ['user', 'assistant', 'user'] and messages[1]['question_id'] == 'safety:body.eyes'
    assert len({m['id'] for m in messages}) == len(messages)
    fresh = make_context(settings, goal='no', history=[{'role': 'user', 'text': 'no'}, {'role': 'assistant', 'text': 'Fever?', 'question_id': 'sym:fever'}]).request
    assert [m['text'] for m in clinical_tools.build_messages(fresh)] == ['no', 'Fever?', 'no'], 'a new answer is kept even when it repeats earlier words'
    orphan = make_context(settings, goal='yes', history=[{'role': 'user', 'text': 'yes', 'question_id': 'sym:fever', 'answer_codes': ['yes']}]).request
    assert [(m['role'], m['question_id']) for m in clinical_tools.build_messages(orphan)] == [('assistant', 'sym:fever'), ('user', 'sym:fever')]
    # Agent-level questions (image kind, body area) are not interview questions: the engine sees the words only.
    agent_level = make_context(settings, goal='My eye is red', history=[
        {'role': 'user', 'text': 'My eye is red', 'question_id': 'image_type:confirm', 'answer_codes': ['dermoscopy']},
        {'role': 'assistant', 'text': 'Which area?'}, {'role': 'user', 'text': 'Eyes', 'question_id': 'clinical_interview:choose_anatomy', 'answer_codes': ['body.eyes']}]).request
    messages = clinical_tools.build_messages(agent_level)
    assert [m['role'] for m in messages] == ['user', 'assistant', 'user', 'user'] and all(m['question_id'] is None and m['answer_codes'] == [] for m in messages)


async def test_one_assessment_is_shared_within_a_run(registry, settings, monkeypatch):
    engine = clinical_tools.shared_engine()
    assert clinical_tools.shared_engine() is engine and engine.language_model is None, 'one local engine, no external extraction model'
    calls, original = [], engine.assess

    async def counting(request, progress=None):
        calls.append(request)
        return await original(request, progress)
    monkeypatch.setattr(engine, 'assess', counting)
    ctx = make_context(settings, goal='My left eye is red, itchy and sticky since yesterday', anatomy={'id': 'body.eyes'})
    screen = await call(registry, 'safety_screen', ctx)
    interview = await call(registry, 'clinical_interview', ctx)
    assert len(calls) == 1 and screen.urgency.level == interview.urgency.level
    json.dumps(ctx.blackboard)
    await call(registry, 'clinical_interview', make_context(settings, goal='My left eye is red, itchy and sticky since yesterday', anatomy={'id': 'body.eyes'}))
    assert len(calls) == 2, 'a new run has a new blackboard'
    changed = make_context(settings, goal='My left eye is red and now very painful', anatomy={'id': 'body.eyes'}, blackboard=ctx.blackboard)
    await call(registry, 'clinical_interview', changed)
    assert len(calls) == 3, 'a cached assessment is only reused for the same transcript'


def test_saved_history_reaches_the_engine_only_with_memory_consent(settings):
    context = [{'id': 'm1', 'kind': 'medication', 'label': 'Synthetic medicine A', 'provenance': 'patient_memory'}]
    without = make_context(settings, anatomy={'id': 'body.eyes'}, patient_context=context).request
    assert clinical_tools._assess_request(without).patient_context == []
    consented = make_context(settings, anatomy={'id': 'body.eyes'}, patient_context=context, consents={'use_memory': True}).request
    assert [item.label for item in clinical_tools._assess_request(consented).patient_context] == ['Synthetic medicine A']


# ------------------------------------------------------------------------------------------- evidence
async def test_evidence_search_returns_verbatim_passages_with_https_sources(registry, settings, kb):
    output = await call(registry, 'evidence_search', make_context(settings), query='conjunctivitis red itchy eye', anatomy_id='body.eyes')
    assert 1 <= len(output.citations) <= 3 and len(output.findings) == len(output.citations)
    for finding, cited in zip(output.findings, output.citations):
        assert (finding.kind, finding.basis, finding.citation_ids) == ('evidence', 'approved_source', [cited.id])
        chunk = kb.chunks[finding.data['chunk_id']]
        assert cited.quote in [unit['text'] for unit in chunk['units']] and cited.quote in finding.detail
        assert cited.url == kb.source(chunk['source_id'])['url'] and 'body.eyes' in kb.source(chunk['source_id'])['anatomy']
    assert len({item.source_id for item in output.citations}) == len(output.citations)
    selected = await call(registry, 'evidence_search', make_context(settings, anatomy={'id': 'eye.cornea'}), query='red eye')
    assert selected.data['regions'] == ['body.eyes'] and selected.citations
    arabic = await call(registry, 'evidence_search', make_context(settings, locale='ar'), query='عيني حمراء')
    assert arabic.citations, 'canonical labels make non-English wording searchable'


async def test_evidence_search_says_when_nothing_matches(registry, settings):
    output = await call(registry, 'evidence_search', make_context(settings), query='zzqx vvkw')
    assert [item.kind for item in output.findings] == ['limitation'] and output.citations == [] and output.data['matches'] == 0


def knowledge_answer(matches, notice='none'):
    from app.cancer_knowledge import KnowledgeAnswer
    return KnowledgeAnswer(schema_version='humantwin-cancer-retrieval-v1', method='local-semantic-retrieval', corpus_version='oncology-reference-2026-11-13',
                           model_version='test-encoder', weights_sha256='a' * 64, question_sha256='b' * 64, matches=[{'record_id': r, 'similarity': s} for r, s in matches],
                           retrieval_ms=1.5, safety_notice=notice, question_saved=False, external_requests=False, clinical_validation=False)


async def test_cancer_knowledge_maps_records_to_source_linked_summaries(registry, settings, monkeypatch):
    seen = []

    def fake(root, request):
        seen.append((root, request))
        return knowledge_answer([('skin', .61), ('understand-scores', .44), ('upload-image', .3)])
    monkeypatch.setattr('app.cancer_knowledge.retrieve_knowledge', fake)
    output = await call(registry, 'cancer_knowledge_search', make_context(settings), question='What does a changing mole mean?')
    assert seen[0][0] == Path(settings.cancer_knowledge_model_dir) and seen[0][1].question == 'What does a changing mole mean?' and seen[0][1].consent_local is True
    corpus = json.loads((SERVICE.parent / 'contracts/cancer-knowledge.v1.json').read_text(encoding='utf-8'))
    skin = next(item for item in corpus['topics'] if item['id'] == 'skin')
    topic, faq, help_text = output.findings
    assert (topic.kind, topic.basis, topic.data['record_id'], topic.data['retrieval_similarity']) == ('evidence', 'approved_source', 'skin', .61)
    assert skin['overview'] in topic.detail and len(topic.citation_ids) == 2
    cited = {item.id: item for item in output.citations}
    assert {cited[cid].url for cid in topic.citation_ids} == {skin['source'], skin['symptomSource']}
    assert cited[topic.citation_ids[0]].quote == skin['overview'] and 'curated summary' in cited[topic.citation_ids[0]].publisher
    assert faq.basis == 'approved_source' and cited[faq.citation_ids[0]].url == 'https://www.cancer.gov/about-cancer/diagnosis-staging/diagnosis'
    assert (help_text.basis, help_text.citation_ids) == ('system', []), 'a record without a source gets no citation'
    assert output.urgency is None and output.data['external_requests'] is False


@pytest.mark.parametrize('notice,level', [('emergency-terms', 'emergency'), ('urgent-terms', 'same_day')])
async def test_cancer_knowledge_surfaces_urgent_wording(registry, settings, monkeypatch, notice, level):
    monkeypatch.setattr('app.cancer_knowledge.retrieve_knowledge', lambda root, request: knowledge_answer([('lung', .5)], notice))
    output = await call(registry, 'cancer_knowledge_search', make_context(settings), question='I am coughing blood, is it lung cancer?')
    assert output.urgency.level == level and output.urgency.screened and output.urgency.rule_ids == [f'cancer-knowledge:{notice}']
    assert (output.findings[0].kind, output.findings[0].basis) == ('urgency', 'rule') and output.findings[0].citation_ids
    held = await call(registry, 'cancer_knowledge_search', make_context(settings, prior_urgency={'level': 'emergency'}), question='I am coughing blood, is it lung cancer?')
    assert held.urgency.level == 'emergency'


async def test_cancer_knowledge_is_honest_when_the_encoder_is_missing(registry, settings):
    output = await call(registry, 'cancer_knowledge_search', make_context(settings), question='What is melanoma?')
    assert [item.kind for item in output.findings] == ['limitation'] and output.citations == [] and output.data['available'] is False
    blank = await call(registry, 'cancer_knowledge_search', make_context(settings), question='      ')
    assert [item.kind for item in blank.findings] == ['limitation']


# ------------------------------------------------------------------------------------------- imaging
def image_type_result(ranked):
    from app.cancer_image_type import PROMPTS, ImageTypeResult, rank_image_types
    scores = [dict(ranked).get(kind, .05) for kind in PROMPTS]
    outcome, modality, candidates = rank_image_types(scores)
    return ImageTypeResult(model_version='test-clip', weights_sha256='a' * 64, input_sha256='b' * 64, outcome=outcome, suggested_modality=modality, candidates=candidates)


def image_checks(**overrides):
    from app.cancer_quality import ImageChecks, InputCheck
    fields = dict(width=224, height=224, brightness=120, contrast=40, sharpness=50, colored_fraction=.5, overexposed_fraction=0, decision='accepted',
                  findings=[InputCheck(code='content-not-verified', severity='info', message='Anatomy, imaging device and clinical image quality are not verified automatically.')])
    return ImageChecks(**{**fields, **overrides})


def cancer_result(outcome='finding', **overrides):
    from app.cancer import CancerResult
    fields = dict(schema_version='humantwin-cancer-result-v2', track='skin', modality='dermoscopy', model_version='test-model-1', target='Synthetic two-category test model',
                  weights_sha256='a' * 64, input_sha256='b' * 64, outcome=outcome, outcome_reasons=[], finding_label='category-a',
                  scores=[{'label': 'category-a', 'value': .9}, {'label': 'category-b', 'value': .1}],
                  confidence=dict(top_label='category-a', probability=.9, level='high', calibration='temperature-scaled', temperature=1.2, decision_threshold=.6,
                                  normalized_entropy=.4, margin=.8, interpretation='model-confidence-not-personal-risk'),
                  heatmap=dict(method='grad-cam', target_label='category-a', class_specific=True, grid_width=2, grid_height=2, values=[.11, .22, .33, .44],
                               meaning='regions-that-raised-the-score', localization=False),
                  image_checks=image_checks(), clinical_validation=False, calibrated_cancer_probability=False, scope='single-2d-image', external_requests=False,
                  inference_ms=12.0, runtime='onnxruntime-cpu',
                  model_info=dict(source_url='https://example.org/model', license='MIT', evaluation_reference='synthetic test fixture', patient_disjoint=None))
    return CancerResult(**{**fields, **overrides})


def no_image_leak(output):
    dumped = json.dumps({'data': output.data, 'findings': [item.model_dump() for item in output.findings], 'questions': [item.model_dump() for item in output.questions],
                         'label': output.label, 'next_steps': output.next_steps})
    assert IMAGE not in dumped and IMAGE.split(',', 1)[1] not in dumped and 'b' * 64 not in dumped
    return dumped


async def test_image_type_suggestion_requires_the_user_to_confirm(registry, settings, monkeypatch):
    seen = []

    def fake(directory, request):
        seen.append((directory, request))
        return image_type_result({'dermoscopy': .31, 'skin_photo': .27, 'portrait': .2})
    monkeypatch.setattr('app.cancer_image_type.identify_image_type', fake)
    output = await call(registry, 'image_type', make_context(settings, consents=IMAGE_CONSENT, image={'image_data_url': IMAGE}))
    directory, request = seen[0]
    assert directory == Path(settings.cancer_image_type_model_dir) and request.image_data_url == IMAGE and request.consent_local and request.research_only_acknowledged
    finding = output.findings[0]
    assert (finding.kind, finding.basis, finding.data['suggested_modality'], len(output.findings)) == ('image_type', 'research_model_output', 'dermoscopy', 1)
    asked = output.questions[0]
    assert (asked.id, asked.kind, asked.agent, asked.free_text, asked.multi_select) == (CONFIRM_QUESTION_ID, 'confirm_image_type', 'imaging', False, False)
    assert [option.code for option in asked.options] == ['dermoscopy', 'skin_photo'], 'only kinds that map to a supported modality can be confirmed'
    assert output.data['unrelated'] is False and output.data['confirmation_required'] is True and [item['kind'] for item in output.data['candidates']] == ['dermoscopy', 'skin_photo', 'portrait']
    assert output.not_determined == [] and not FORBIDDEN.search(authored_text(output))
    no_image_leak(output)
    confirmed = await call(registry, 'image_type', make_context(settings, consents=IMAGE_CONSENT, image={'image_data_url': IMAGE, 'confirmed_modality': 'skin_photo'}))
    assert confirmed.questions == [] and confirmed.data['matches_confirmation'] is False and confirmed.data['confirmation_required'] is False


@pytest.mark.parametrize('ranked,outcome', [({'portrait': .33, 'animal': .2, 'object': .19}, 'unsupported'), ({'dental_xray': .3, 'other_xray': .2, 'mammogram': .19}, 'unsupported'),
                                            ({'portrait': .2, 'animal': .19, 'object': .18}, 'uncertain')])
async def test_unrelated_images_are_never_routed(registry, settings, monkeypatch, ranked, outcome):
    monkeypatch.setattr('app.cancer_image_type.identify_image_type', lambda directory, request: image_type_result(ranked))
    monkeypatch.setattr('app.cancer.infer_cancer', lambda *args: pytest.fail('an unrelated image reached a cancer model'))
    monkeypatch.setattr('app.cancer_localization.infer_localization', lambda *args: pytest.fail('an unrelated image reached an outline model'))
    ctx = make_context(settings, consents=IMAGE_CONSENT, image={'image_data_url': IMAGE, 'confirmed_modality': 'dermoscopy'})
    output = await call(registry, 'image_type', ctx)
    assert output.data['outcome'] == outcome and output.data['unrelated'] is True and output.questions == []
    assert output.findings[-1].kind == 'limitation' and 'No cancer research model' in output.findings[-1].detail
    ctx.blackboard['image_type'] = output.data   # what the runtime does after a successful call
    for name in ('image_classify', 'image_localize'):
        blocked = await call(registry, name, ctx)
        assert [item.kind for item in blocked.findings] == ['limitation'] and blocked.data == {'ran': False, 'reason': 'unrelated_image'}


async def test_an_ambiguous_but_medical_image_is_offered_for_confirmation_only(registry, settings, monkeypatch):
    monkeypatch.setattr('app.cancer_image_type.identify_image_type', lambda directory, request: image_type_result({'mammogram': .26, 'breast_ultrasound': .255, 'other_xray': .25}))
    output = await call(registry, 'image_type', make_context(settings, consents=IMAGE_CONSENT, image={'image_data_url': IMAGE}))
    assert output.data['outcome'] == 'uncertain' and output.data['suggested_modality'] is None and output.data['unrelated'] is False
    assert [option.code for option in output.questions[0].options] == ['mammogram', 'breast_ultrasound']


async def test_image_tools_need_an_image_consent_and_an_installed_model(registry, settings, monkeypatch):
    for name in ('image_type', 'image_classify', 'image_localize'):
        missing = await call(registry, name, make_context(settings, consents=IMAGE_CONSENT))
        assert missing.data['reason'] == 'no_image' and [item.kind for item in missing.findings] == ['limitation']
        refused = await call(registry, name, make_context(settings, consents={'image_processing': True}, image={'image_data_url': IMAGE, 'confirmed_modality': 'dermoscopy'}))
        assert refused.data['reason'] == 'consent', 'defence in depth: the wrapped models are never told consent was given when it was not'
    kind = await call(registry, 'image_type', make_context(settings, consents=IMAGE_CONSENT, image={'image_data_url': IMAGE}))
    assert kind.data['outcome'] == 'unavailable' and kind.findings[0].kind == 'limitation'
    assert {option.code for option in kind.questions[0].options} >= {'dermoscopy', 'oral_photo', 'lung_ct_slice'}, 'the user can still name the image kind'
    import cv2
    import numpy as np
    pixels = np.random.default_rng(7).integers(0, 255, (64, 64, 3), dtype=np.uint8)
    real_jpeg = 'data:image/jpeg;base64,' + base64.b64encode(cv2.imencode('.jpg', pixels)[1].tobytes()).decode()
    for name, image, reason in (('image_classify', real_jpeg, 'not_installed'), ('image_localize', real_jpeg, 'not_installed'), ('image_classify', IMAGE, 'failed')):
        output = await call(registry, name, make_context(settings, consents=IMAGE_CONSENT, image={'image_data_url': image, 'confirmed_modality': 'dermoscopy'}))
        assert output.data['reason'] == reason and [item.kind for item in output.findings] == ['limitation']
        assert STAGE_NOT_DETERMINED in output.not_determined and GRADE_NOT_DETERMINED in output.not_determined
        assert image.split(',', 1)[1] not in json.dumps([item.model_dump() for item in output.findings]) + json.dumps(output.data)


async def test_classifier_runs_only_on_a_confirmed_supported_kind(registry, settings, monkeypatch):
    seen = []

    def fake(root, request, calibration, image_type_dir, localization_dir):
        seen.append((root, request, calibration, image_type_dir, localization_dir))
        return cancer_result()
    monkeypatch.setattr('app.cancer.infer_cancer', fake)
    unconfirmed = await call(registry, 'image_classify', make_context(settings, consents=IMAGE_CONSENT, image={'image_data_url': IMAGE}))
    histology = await call(registry, 'image_classify', make_context(settings, consents=IMAGE_CONSENT, image={'image_data_url': IMAGE, 'confirmed_modality': 'histology_he'}))
    assert seen == [] and unconfirmed.data['reason'] == 'not_confirmed' and histology.data['reason'] == 'unsupported_modality'
    ctx = make_context(settings, consents=IMAGE_CONSENT, image={'image_data_url': IMAGE, 'confirmed_modality': 'dermoscopy'})
    output = await call(registry, 'image_classify', ctx)
    root, request, calibration, image_type_dir, localization_dir = seen[0]
    assert (root, calibration) == (Path(settings.cancer_model_dir), Path(settings.cancer_calibration_path))
    assert image_type_dir == Path(settings.cancer_image_type_model_dir)  # the image-kind gate gets the encoder
    assert localization_dir == Path(settings.cancer_localization_model_dir)  # a 'normal' answer is checked against the outline model
    assert (request.track, request.modality, request.explain, request.image_data_url) == ('skin', 'dermoscopy', False, IMAGE)
    assert request.consent_local and request.modality_confirmed and request.research_only_acknowledged
    finding = output.findings[0]
    assert (finding.kind, finding.basis, finding.agent) == ('image_classification', 'research_model_output', 'imaging')
    assert finding.data['label'] == 'category-a' and finding.data['model_confidence'] == .9 and finding.data['decision_threshold'] == .6
    assert finding.data['model_id'] == 'test-model-1' and finding.data['calibration'] == 'temperature-scaled' and finding.data['clinical_validation'] is False
    assert finding.data['stage'] == 'not determined' and finding.data['grade'] == 'not determined' and finding.citation_ids == []
    assert 'unconfirmed research output' in finding.detail.lower() and 'not a diagnosis' in finding.detail and len(finding.caveats) >= 3
    assert STAGE_NOT_DETERMINED in output.not_determined and GRADE_NOT_DETERMINED in output.not_determined
    assert output.not_determined[:2] == ['Cancer stage: not determined', 'Tumour grade: not determined']
    assert output.next_steps and 'clinician' in output.next_steps[0]
    assert not FORBIDDEN.search(authored_text(output)) and '0.9' not in authored_text(output)
    dumped = no_image_leak(output)
    assert 'heatmap' not in finding.data and '0.33' not in dumped and output.data['heatmap_included'] is False


async def test_classifier_outcomes_without_a_finding_name_no_category(registry, settings, monkeypatch):
    ctx = make_context(settings, consents=IMAGE_CONSENT, image={'image_data_url': IMAGE, 'confirmed_modality': 'dermoscopy'})
    low = dict(top_label='category-a', probability=.55, level='low', calibration='none', temperature=None, decision_threshold=.6, normalized_entropy=.9, margin=.1,
               interpretation='model-confidence-not-personal-risk')
    inconclusive = cancer_result('inconclusive', outcome_reasons=['low-confidence'], finding_label=None, heatmap=None, confidence=low,
                                 scores=[{'label': 'category-a', 'value': .55}, {'label': 'category-b', 'value': .45}])
    monkeypatch.setattr('app.cancer.infer_cancer', lambda *args: inconclusive)
    output = await call(registry, 'image_classify', ctx)
    finding = output.findings[0]
    assert finding.kind == 'image_classification' and finding.data['label'] is None and 'category-a' not in authored_text(output)
    assert 'inconclusive' in finding.title.lower() and STAGE_NOT_DETERMINED in output.not_determined and not FORBIDDEN.search(authored_text(output))
    from app.cancer_quality import InputCheck
    rejected_checks = image_checks(decision='rejected', findings=[InputCheck(code='unexpected-grayscale', severity='reject', message='This image is grayscale, but this model expects a color photograph of skin.')])
    rejected = cancer_result('input-rejected', outcome_reasons=['input-rejected'], finding_label=None, scores=[], confidence=None, heatmap=None, image_checks=rejected_checks)
    monkeypatch.setattr('app.cancer.infer_cancer', lambda *args: rejected)
    output = await call(registry, 'image_classify', ctx)
    assert [item.kind for item in output.findings] == ['limitation'] and 'grayscale' in output.findings[0].detail and GRADE_NOT_DETERMINED in output.not_determined

    def broken(*args):
        raise ValueError('Use a re-encoded JPEG image.')
    monkeypatch.setattr('app.cancer.infer_cancer', broken)
    output = await call(registry, 'image_classify', ctx)
    assert output.data['reason'] == 'failed' and 're-encoded' not in authored_text(output)


def localization_result(outcome='regions-proposed', **overrides):
    from app.cancer_localization import LocalizationResult
    evaluation = dict(reference='synthetic test fixture', validation_images=10, test_images=10, validation_dice=.8, test_dice=.78, test_iou=.66, patient_disjoint=None)
    fields = dict(modality='dermoscopy', model_version='test-localizer-1', weights_sha256='a' * 64, input_sha256='b' * 64, target='lesion', source_label='Synthetic mask set',
                  outcome=outcome, mask=dict(width=4, height=4, counts=[5, 2, 2, 2, 5]), area_fraction=.25, image_checks=image_checks(), evaluation=evaluation,
                  source_url='https://example.org/localizer', license='CC0', input_description='Synthetic test input')
    return LocalizationResult(**{**fields, **overrides})


async def test_outline_reports_geometry_scalars_only(registry, settings, monkeypatch):
    seen = []

    def fake(root, request):
        seen.append((root, request))
        return localization_result()
    monkeypatch.setattr('app.cancer_localization.infer_localization', fake)
    ctx = make_context(settings, consents=IMAGE_CONSENT, image={'image_data_url': IMAGE, 'confirmed_modality': 'dermoscopy'})
    output = await call(registry, 'image_localize', ctx)
    root, request = seen[0]
    assert root == Path(settings.cancer_localization_model_dir) and (request.modality, request.modality_confirmed, request.consent_local) == ('dermoscopy', True, True)
    finding = output.findings[0]
    assert (finding.kind, finding.basis) == ('image_outline', 'research_model_output') and finding.data['area_fraction'] == .25
    assert (finding.data['bbox_left'], finding.data['bbox_top'], finding.data['bbox_right'], finding.data['bbox_bottom']) == (.25, .25, .75, .75)
    assert finding.data['cancer_confirmed'] is False and 'counts' not in finding.data and 'mask' not in output.data and output.data['mask_included'] is False
    assert any('does not establish that cancer is present' in caveat for caveat in finding.caveats)
    assert STAGE_NOT_DETERMINED in output.not_determined and not FORBIDDEN.search(authored_text(output))
    no_image_leak(output)
    monkeypatch.setattr('app.cancer_localization.infer_localization', lambda *args: localization_result('no-region', mask=None, area_fraction=0))
    empty = await call(registry, 'image_localize', ctx)
    assert empty.findings[0].kind == 'image_outline' and 'does not exclude disease' in empty.findings[0].detail and 'bbox_left' not in empty.findings[0].data
    histology = make_context(settings, consents=IMAGE_CONSENT, image={'image_data_url': IMAGE, 'confirmed_modality': 'lung-unknown'})
    assert (await call(registry, 'image_localize', histology)).data['reason'] == 'unsupported_modality'


def test_mask_box_reads_run_lengths():
    from app.cancer_localization import BinaryMask
    assert _mask_box(BinaryMask(width=4, height=2, counts=[3, 3, 2])) == {'bbox_left': 0, 'bbox_top': 0, 'bbox_right': 1, 'bbox_bottom': 1}
    assert _mask_box(BinaryMask(width=4, height=2, counts=[0, 1, 7])) == {'bbox_left': 0, 'bbox_top': 0, 'bbox_right': .25, 'bbox_bottom': .5}
    assert _mask_box(BinaryMask(width=4, height=2, counts=[8])) == {}


# ------------------------------------------------------------------------------------------- records and twin
async def test_memory_review_groups_saved_records_without_inference(registry, settings):
    context = [{'id': 'm1', 'kind': 'medication', 'label': 'Synthetic medicine A', 'provenance': 'patient_memory', 'recorded_at': '2026-10-01'},
               {'id': 'm2', 'kind': 'medication', 'label': 'Synthetic medicine B', 'status': 'resolved', 'provenance': 'clinician_confirmed'},
               {'id': 'a1', 'kind': 'allergy', 'label': 'Synthetic allergen', 'status': 'unknown', 'provenance': 'document_extract'}]
    output = await call(registry, 'memory_review', make_context(settings, consents={'use_memory': True}, patient_context=context))
    medications, allergies = output.findings
    assert (medications.kind, medications.basis, medications.agent) == ('record_summary', 'patient_reported', 'twin')
    assert medications.data == {'kind': 'medication', 'count': 2, 'active': 1, 'resolved': 1, 'status_unknown': 0, 'clinician_confirmed': 1, 'document_extract': 0, 'patient_memory': 1}
    assert 'Synthetic medicine A (active; saved by the patient; recorded 2026-10-01)' in medications.detail and 'Synthetic medicine B (resolved; confirmed by a clinician)' in medications.detail
    assert allergies.data['count'] == 1 and 'Synthetic allergen' in allergies.detail and 'Synthetic allergen' not in medications.detail
    assert output.data == {'records': 3, 'by_kind': {'medication': 2, 'allergy': 1}} and output.citations == [] and output.urgency is None
    assert any('Nothing is inferred' in caveat for caveat in medications.caveats)
    refused = await call(registry, 'memory_review', make_context(settings, patient_context=context))
    assert [item.kind for item in refused.findings] == ['limitation'] and 'Synthetic' not in authored_text(refused)
    empty = await call(registry, 'memory_review', make_context(settings, consents={'use_memory': True}))
    assert [item.kind for item in empty.findings] == ['limitation'] and empty.data['records'] == 0


async def test_twin_trends_are_plain_arithmetic_with_research_caveats(registry, settings):
    observations = [{'metric': 'resting_hr', 'label': 'Resting heart rate', 'value': 70, 'unit': 'bpm', 'observed_at': '2026-11-10T08:00:00Z'},
                    {'metric': 'resting_hr', 'label': 'Resting heart rate', 'value': 76, 'unit': 'bpm', 'observed_at': '2026-11-01'},
                    {'metric': 'resting_hr', 'label': 'Resting heart rate', 'value': 64, 'unit': 'bpm', 'observed_at': '2026-11-20T08:00:00+03:00'},
                    {'metric': 'sleep_hours', 'label': 'Sleep', 'value': 7.5, 'unit': 'h', 'observed_at': '2026-11-20'},
                    {'metric': 'steps', 'label': 'Steps', 'value': 5000, 'observed_at': '2026-11-01'}, {'metric': 'steps', 'label': 'Steps', 'value': 5000, 'observed_at': '2026-11-02'},
                    {'metric': 'weight', 'label': 'Weight', 'value': 80.0, 'unit': 'kg', 'observed_at': '2026-11-01'}, {'metric': 'weight', 'label': 'Weight', 'value': 81.25, 'unit': 'kg', 'observed_at': '2026-11-15'}]
    ctx = make_context(settings, consents={'use_twin': True}, twin_context={'subject_id': 'synthetic-1', 'observations': observations})
    output = await call(registry, 'twin_trends', ctx)
    heart, sleep, steps, weight = output.findings
    assert (heart.kind, heart.basis, heart.agent, heart.id) == ('twin_trend', 'system', 'twin', 'twin_trends:resting_hr')
    assert (heart.data['count'], heart.data['first_value'], heart.data['first_at'], heart.data['latest_value'], heart.data['latest_at']) == (3, 76.0, '2026-11-01', 64.0, '2026-11-20T08:00:00+03:00')
    assert (heart.data['change'], heart.data['direction'], heart.data['minimum'], heart.data['maximum'], heart.data['mean']) == (-12.0, 'down', 64.0, 76.0, 70.0)
    assert 'First 76 bpm, latest 64 bpm; change -12 bpm' in heart.detail
    assert (sleep.data['direction'], sleep.data['count'], sleep.data['change']) == ('single', 1, 0.0) and 'no trend' in sleep.detail
    assert steps.data['direction'] == 'steady' and (weight.data['direction'], weight.data['change']) == ('up', 1.25)
    for finding in output.findings:
        assert any('synthetic research data' in caveat for caveat in finding.caveats) and any('not a validated physiological model' in caveat for caveat in finding.caveats)
        assert finding.data['synthetic'] is True
    assert output.data['metrics'] == 4 and output.data['observations'] == 8 and not FORBIDDEN.search(authored_text(output))
    refused = await call(registry, 'twin_trends', make_context(settings, twin_context={'subject_id': 'synthetic-1', 'observations': observations}))
    empty = await call(registry, 'twin_trends', make_context(settings, consents={'use_twin': True}))
    assert [item.kind for item in refused.findings] == ['limitation'] == [item.kind for item in empty.findings]


def test_trend_order_falls_back_to_the_supplied_order_for_non_iso_dates(settings):
    request = make_context(settings, twin_context={'subject_id': 's', 'observations': [
        {'metric': 'm', 'label': 'M', 'value': 3, 'observed_at': 'week 2'}, {'metric': 'm', 'label': 'M', 'value': 1, 'observed_at': 'week 10'}]}).request
    stats = describe(request.twin_context.observations)
    assert (stats['first_value'], stats['latest_value'], stats['change'], stats['direction']) == (3.0, 1.0, -2.0, 'down')


# ------------------------------------------------------------------------------------------- dental
async def test_dental_reference_keeps_approved_sources_and_project_taxonomy_apart(registry, settings, kb):
    output = await call(registry, 'dental_reference', make_context(settings), query='crowded teeth')
    by_record = {item.data['record']: item for item in reversed(output.findings)}
    condition, concept = by_record['clinical_condition'], by_record['screening_concept']
    assert (condition.basis, condition.data['condition_id'], condition.kind, condition.agent) == ('approved_source', 'orthodontic', 'dental_reference', 'dental')
    quotes = {unit['text'] for chunk in kb.chunks.values() for unit in chunk['units']}
    assert output.citations and all(item.quote in quotes for item in output.citations)
    assert (concept.basis, concept.citation_ids, concept.data['concept_id']) == ('system', [], 'dental_crowding')
    assert concept.data['reference_url'].startswith('https://') and concept.data['orthodontist_review_status'] == 'pending'
    assert all(NO_CLASSIFIER in item.caveats for item in output.findings)
    assert output.data['classifier_available'] is False and 'no condition classifier exists' in output.not_determined[0]
    assert not FORBIDDEN.search(' '.join([output.label, *output.not_determined, *(caveat for item in output.findings for caveat in item.caveats)]))
    bite = await call(registry, 'dental_reference', make_context(settings), query='What is an open bite?')
    assert 'taxonomy:anterior_open_bite' in ' '.join(item.id for item in bite.findings)
    ache = await call(registry, 'dental_reference', make_context(settings), query='toothache')
    assert any(item.data.get('condition_id') == 'tooth_problem' for item in ache.findings)


async def test_dental_reference_says_when_nothing_matches(registry, settings):
    output = await call(registry, 'dental_reference', make_context(settings), query='zzqx vvkw')
    assert [item.kind for item in output.findings] == ['limitation'] and NO_CLASSIFIER in output.findings[0].detail and output.data['matches'] == []
