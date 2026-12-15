import asyncio
from types import SimpleNamespace
from unittest.mock import AsyncMock

import httpx
import pytest

from app.clinical.engine import Engine
from app.clinical.schemas import AssessRequest as ClinicalRequest
from app.engine import AssessmentEngine
from app.evidence import CATALOG, EvidenceRetriever
from app.main import Settings, model_routes
from app.model_routing import ModelRoute
from app.schemas import AssessRequest


def decision(**changes):
    return dict({'facts': [], 'next_question_field': None, 'explanations': [],
                 'suggested_urgency': 'not_established', 'urgency_fact_message_ids': []}, **changes)


def assistant(online, local, **options):
    return AssessmentEngine(ModelRoute(online=online, local=local, **options),
                            SimpleNamespace(retrieve=AsyncMock(return_value=[])))


def complaint(text='Dry eyes'):
    return AssessRequest(region='eyes', messages=[{'id': 'u1', 'role': 'user', 'text': text}])


async def test_auto_tries_online_again_on_the_very_next_turn():
    online = SimpleNamespace(decide=AsyncMock(side_effect=[decision(), httpx.ConnectError('offline'), decision()]))
    local = SimpleNamespace(decide=AsyncMock(return_value=decision()))
    engine = assistant(online, local)
    replies = [await engine.assess(complaint()) for _ in range(3)]
    assert [r.provider_used for r in replies] == ['openai', 'local', 'openai']
    assert all(r.external_requests and r.provider_status == 'ready' for r in replies)
    local.decide.assert_awaited_once()


async def test_auto_reserves_time_for_local_and_does_not_swallow_cancellation():
    entered = asyncio.Event()

    async def stall(_payload):
        entered.set()
        await asyncio.Event().wait()

    local = SimpleNamespace(decide=AsyncMock(return_value=decision()))
    engine = assistant(SimpleNamespace(decide=stall), local, online_timeout=0.01, timeout=1)
    result = await engine.assess(complaint())
    assert entered.is_set() and result.provider_used == 'local'
    entered.clear()
    pending = asyncio.create_task(engine.assess(complaint()))
    await asyncio.wait_for(entered.wait(), timeout=1)
    pending.cancel()
    with pytest.raises(asyncio.CancelledError):
        await pending
    local.decide.assert_awaited_once()


async def test_rejected_online_facts_do_not_leak_into_local_fallback():
    bad = decision(facts=[dict(field='onset', quote='Dry', value='Dry', message_id='u1')], next_question_field='onset')
    local = SimpleNamespace(decide=AsyncMock(return_value=decision()))
    result = await assistant(SimpleNamespace(decide=AsyncMock(return_value=bad)), local).assess(complaint())
    assert result.provider_used == 'local' and result.external_requests
    assert [f.field for f in result.facts] == ['symptoms']
    assert result.next_question.field == 'warning_signs'


async def test_neither_provider_can_answer_the_warning_screen_for_the_user():
    guess = decision(facts=[dict(field='warning_signs', quote='Dry eyes', value='Dry eyes', message_id='u1')],
                     next_question_field='duration')
    result = await assistant(None, SimpleNamespace(decide=AsyncMock(return_value=guess))).assess(complaint())
    assert result.provider_used == 'local' and not result.external_requests
    assert [f.field for f in result.facts] == ['symptoms']
    assert result.next_question.field == 'warning_signs'


async def test_both_down_keeps_limited_intake_and_records_the_online_attempt():
    broken = SimpleNamespace(decide=AsyncMock(side_effect=RuntimeError('private failure')))
    result = await assistant(broken, broken).assess(complaint())
    assert result.provider_status == 'unavailable' and result.provider_used is None
    assert result.external_requests and result.next_question and 'private failure' not in result.model_dump_json()


@pytest.mark.parametrize('allow,key,model', [(False, 'test-key', 'online'), (True, '', 'online'), (True, 'test-key', '')])
async def test_missing_permission_or_credentials_keeps_both_assistants_local(allow, key, model):
    config = Settings(_env_file=None, ai_provider='auto', clinical_lm_provider='auto', local_llm_model='downloaded',
                      allow_external_ai=allow, openai_api_key=key, openai_model=model, clinical_lm_model='')
    general, clinical = model_routes(config)
    try:
        assert general.name == clinical.name == 'local'
        assert general.local.llm is clinical.local.llm
    finally:
        await general.local.llm.close()


async def test_auto_routes_use_the_configured_openai_model_and_preserve_trained_local_extraction():
    config = Settings(_env_file=None, ai_provider='auto', clinical_lm_provider='auto', local_llm_model='downloaded',
                      allow_external_ai=True, openai_api_key='test-key', openai_model='online', clinical_lm_model='humantwin-extract:v0')
    general, clinical = model_routes(config)
    try:
        assert general.name == clinical.name == 'auto'
        assert general.online.model == clinical.online.model == 'online'
        assert general.local.model == 'downloaded' and clinical.local.model == 'humantwin-extract:v0'
    finally:
        for route in (general, clinical):
            await route.online.client.close()
            await route.local.llm.close()


def clinical_request(external=False):
    return ClinicalRequest(external_ai=external, anatomy={'id': 'body.skin'},
                           messages=[{'id': 'u1', 'role': 'user', 'text': 'My forearm feels prickly'}])


async def test_clinical_recovery_reports_the_actual_model_even_if_it_adds_nothing():
    invalid = [{'quote': 'invented', 'message_id': 'u1', 'symptom_id': 'itch', 'status': 'present'}]
    online = SimpleNamespace(model='web', external=True, extract=AsyncMock(side_effect=[invalid, []]))
    local = SimpleNamespace(model='offline', extract=AsyncMock(return_value=[{**invalid[0], 'quote': 'prickly'}]))
    engine = Engine(language_model=ModelRoute(local=local, online=online))
    private = await engine.assess(clinical_request())
    online.extract.assert_not_awaited()
    assert not private.processing.external_requests and private.processing.provider_used == 'local'
    fallback = await engine.assess(clinical_request(True))
    assert fallback.processing.external_requests and fallback.processing.provider_used == 'local'
    assert fallback.versions.language_model == 'offline' and fallback.processing.language_model_used
    restored = await engine.assess(clinical_request(True))
    assert restored.processing.external_requests and restored.processing.provider_used == 'openai'
    assert restored.versions.language_model == 'web' and restored.processing.language_model_used


async def test_clinical_avoids_model_calls_for_empty_and_emergency_turns():
    model = SimpleNamespace(extract=AsyncMock(return_value=[]))
    engine = Engine(language_model=ModelRoute(local=model, online=model))
    start = ClinicalRequest(external_ai=True, anatomy={'id': 'body.eyes'})
    await engine.assess(start)
    urgent = await engine.assess(ClinicalRequest(external_ai=True, anatomy=start.anatomy, messages=[
        {'id': 'u0', 'role': 'user', 'text': 'My eye is red'},
        {'id': 'u1', 'role': 'user', 'text': 'a bit blurry when I read'}]))
    assert urgent.urgency.level == 'emergency' and not urgent.processing.external_requests
    model.extract.assert_not_awaited()


@pytest.mark.parametrize('region', CATALOG)
async def test_offline_evidence_uses_only_matching_bundled_pages(region, monkeypatch):
    retriever = EvidenceRetriever()
    monkeypatch.setattr(retriever, '_fetch', AsyncMock(return_value=None))
    docs = await retriever.retrieve(region)
    assert [d.id for d in docs] == [item[0] for item in CATALOG[region]]
    assert all(d.text and d.url.startswith('https://www.nhs.uk/') and d.retrieved_at for d in docs)
