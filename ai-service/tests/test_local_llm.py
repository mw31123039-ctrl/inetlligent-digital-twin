import json

import httpx
import pytest

from app.clinical.language_model import LocalExtractionModel
from app.engine import AssessmentEngine
from app.evidence import Document
from app.local_llm import LocalModel, LocalModelError, loopback_url
from app.provider import LocalProvider
from app.schemas import AssessRequest, Message


def local_model(reply, seen=None):
    """A LocalModel whose Ollama server is replaced by an in-memory handler."""
    def handler(request):
        if seen is not None:
            seen.append(json.loads(request.content))
        return reply(request)
    llm = LocalModel('http://127.0.0.1:11434', 'test-model', timeout=5)
    llm.client = httpx.AsyncClient(base_url=llm.base_url, transport=httpx.MockTransport(handler))
    return llm


def chat_reply(content):
    return lambda _request: httpx.Response(200, json={'message': {'role': 'assistant', 'content': json.dumps(content)}})


@pytest.mark.parametrize('url', ['https://api.example.com', 'http://10.0.0.5:11434', 'http://example.com:11434', 'ftp://127.0.0.1'])
def test_only_this_computer_is_accepted(url):
    with pytest.raises(ValueError):
        loopback_url(url)


@pytest.mark.parametrize('url', ['http://127.0.0.1:11434', 'http://localhost:11434/', 'http://[::1]:11434'])
def test_loopback_addresses_are_accepted(url):
    assert loopback_url(url) == url.rstrip('/')


class Sources:
    async def retrieve(self, _region):
        return [Document('dry-eyes', 'Dry eyes', 'https://www.nhs.uk/conditions/dry-eyes/',
                         'Dry eyes may feel itchy, sore, gritty or blurry. A clinician can assess persistent symptoms.', '2026-10-20T00:00:00Z')]


async def test_warmup_uses_the_same_context_as_inference():
    seen = []
    llm = local_model(chat_reply({'items': []}), seen)
    llm.context = 4096
    await llm.warm()
    await LocalExtractionModel(llm).extract([], [])
    assert seen[0]['options']['num_ctx'] == seen[1]['options']['num_ctx'] == 4096
    assert seen[0]['prompt'] and seen[0]['options']['num_predict'] == 1


async def test_local_intake_sends_short_message_ids_and_restores_the_originals():
    seen = []
    decision = {'facts': [{'field': 'onset', 'quote': 'yesterday', 'value': 'yesterday', 'message_id': 'm0'}],
                'next_question_field': None, 'suggested_urgency': 'not_established', 'urgency_fact_message_ids': [], 'explanations': []}
    llm = local_model(chat_reply(decision), seen)
    mid = 'c71f84cf-5620-4a0a-8ea5-cc7099efb552'
    result = await AssessmentEngine(LocalProvider(llm), Sources()).assess(AssessRequest(
        region='eyes', messages=[Message(id=mid, role='user', text='Dry itchy eyes since yesterday')]))
    payload = json.loads(seen[0]['messages'][1]['content'])
    assert payload['messages'][0]['id'] == 'm0' and payload['evidence'] == []
    assert result.provider_status == 'ready' and result.provider_used == 'local'
    assert any(f.field == 'onset' and f.message_id == mid for f in result.facts)


async def test_local_decision_is_schema_constrained_and_verified_by_the_engine():
    seen = []
    decision = {'facts': [], 'next_question_field': None, 'suggested_urgency': 'not_established', 'urgency_fact_message_ids': [],
                'explanations': [{'condition_id': 'dry-eyes', 'supporting_quote': 'Dry eyes may feel itchy, sore, gritty or blurry.', 'fact_message_ids': ['u0']}]}
    llm = local_model(chat_reply(decision), seen)
    fields = [('symptoms', 'Dry itchy eyes'), ('warning_signs', 'No'), ('location', 'Both eyes'), ('onset', 'Gradually yesterday'),
              ('duration', 'Comes and goes'), ('severity', 'Mild'), ('related_symptoms', 'None')]
    messages = []
    for i, (field, text) in enumerate(fields):
        messages += [Message(id=f'a{i}', role='assistant', text='Question?', field=field), Message(id=f'u{i}', role='user', text=text)]
    result = await AssessmentEngine(LocalProvider(llm), Sources()).assess(AssessRequest(region='eyes', messages=messages))
    request = seen[0]
    assert request['model'] == 'test-model' and request['stream'] is False and request['options']['temperature'] == 0
    assert request['format']['title'] == 'ModelDecision'           # Ollama constrains the answer to this schema
    assert result.provider_status == 'ready'
    assert [e.condition for e in result.possible_explanations] == ['Dry eyes']


async def test_an_invented_quote_from_the_local_model_is_rejected():
    decision = {'facts': [], 'next_question_field': None, 'suggested_urgency': 'not_established', 'urgency_fact_message_ids': [],
                'explanations': [{'condition_id': 'dry-eyes', 'supporting_quote': 'This text is not in the reference page at all.', 'fact_message_ids': ['u1']}]}
    llm = local_model(chat_reply(decision))
    result = await AssessmentEngine(LocalProvider(llm), Sources()).assess(AssessRequest(region='eyes', messages=[Message(id='u1', role='user', text='Dry, itchy eyes')]))
    assert result.provider_status == 'invalid_response' and result.possible_explanations == []


async def test_an_unreachable_local_model_degrades_to_limited_intake():
    llm = local_model(lambda _request: httpx.Response(500, json={'error': 'model not found'}))
    result = await AssessmentEngine(LocalProvider(llm), Sources()).assess(AssessRequest(region='eyes', messages=[Message(id='u1', role='user', text='Dry, itchy eyes')]))
    assert result.provider_status == 'unavailable' and result.possible_explanations == []


async def test_malformed_output_raises_a_content_free_error():
    llm = local_model(lambda _request: httpx.Response(200, json={'message': {'content': 'my eyes hurt {not json'}}))
    with pytest.raises(LocalModelError) as caught:
        await LocalProvider(llm).decide({'messages': []})
    assert 'eyes' not in str(caught.value)


async def test_local_extraction_returns_closed_vocabulary_proposals():
    seen = []
    proposals = {'items': [{'message_id': 'u1', 'symptom_id': 'blurred_vision', 'status': 'present', 'quote': 'تاري'}]}
    model = LocalExtractionModel(local_model(chat_reply(proposals), seen))
    out = await model.extract([Message(id='u1', role='user', text='چاوم تاري دەبینێت')], ['blurred_vision', 'bleeding'])
    assert out == proposals['items']
    assert model.external is False
    assert json.loads(seen[0]['messages'][1]['content'])['allowed_symptoms'] == ['blurred_vision', 'bleeding']
