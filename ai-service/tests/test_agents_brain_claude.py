"""Software checks for the optional Claude planning brain. Every request goes to a fake client: no network."""
import json
import sys
import types
from types import SimpleNamespace
from typing import Any, Literal

import pytest
from pydantic import BaseModel, ConfigDict, Field

from app.agents import brain_claude
from app.agents.brain_claude import (MAX_STRICT_TOOLS, MAX_UNION_PARAMETERS, SYSTEM_PROMPT, ClaudeBrain, build_claude_brain,
                                     strict_schema, tool_arguments)
from app.agents.config import AgentSettings
from app.agents.core import Brain, BrainError, RunState, ToolCall, ToolOutput, ToolResult, ToolSpec
from app.agents.schemas import AgentRunRequest, Finding, Question, UrgencyResult

IMAGE = 'data:image/jpeg;base64,' + 'QUJDREVGR0hJSktM' * 24
IMAGE_BYTES = IMAGE.partition(',')[2]


class Area(BaseModel):
    model_config = ConfigDict(extra='forbid')
    id: str = Field(min_length=3, max_length=64, pattern=r'^[a-z0-9.\-]+$')
    side: Literal['left', 'right', 'unknown'] = 'unknown'


class SearchInput(BaseModel):
    model_config = ConfigDict(extra='forbid')
    query: str = Field(min_length=2, max_length=300, description='Search terms.')
    limit: int = Field(default=4, ge=1, le=8)
    area: Area | None = None
    title: str = Field(default='', max_length=40)
    tags: list[str] = Field(default_factory=list, max_length=5)


class NoInput(BaseModel):
    model_config = ConfigDict(extra='forbid')


class Node(BaseModel):
    child: 'Node | None' = None


async def unused_handler(arguments, context):
    return ToolOutput()


def spec(name: str, model: type[BaseModel] = SearchInput, title: str = 'Look up approved sources') -> ToolSpec:
    return ToolSpec(name=name, agent='evidence', title=title, description=f'Describes {name}.', input_model=model, handler=unused_handler)


TOOLS = [spec('evidence_search'), spec('image_type', NoInput, 'Suggest the image kind'), spec('clinical_interview', NoInput, 'Ask a question')]


def settings(**changes) -> AgentSettings:
    values = {'allow_external_ai': True, 'anthropic_api_key': 'unit-test-key-0000', 'agent_claude_model': 'claude-opus-5-5',
              'agent_claude_effort': 'medium', 'agent_claude_timeout_seconds': 40.0, 'agent_max_rounds': 6, 'agent_max_tool_calls': 10}
    return AgentSettings(_env_file=None, **(values | changes))


def run_request(**changes) -> AgentRunRequest:
    base = {'run_id': 'run-12345678', 'goal': 'What could explain a cough that has lasted three weeks?',
            'consents': {'processing': True, 'external_ai': True}, 'brain': 'claude'}
    return AgentRunRequest.model_validate(base | changes)


def state_for(request: AgentRunRequest | None = None, config: AgentSettings | None = None) -> RunState:
    return RunState(request=request or run_request(), settings=config or settings())


def tool_use(block_id: str, name: str, **arguments) -> SimpleNamespace:
    return SimpleNamespace(type='tool_use', id=block_id, name=name, input=arguments)


def reply(*blocks, stop: str = 'tool_use', tokens: tuple[int, int] = (120, 30)) -> SimpleNamespace:
    return SimpleNamespace(content=list(blocks), stop_reason=stop,
                           usage=SimpleNamespace(input_tokens=tokens[0], output_tokens=tokens[1],
                                                 cache_creation_input_tokens=None, cache_read_input_tokens=None))


THINKING = SimpleNamespace(type='thinking', thinking='', signature='signature-1')
DONE = SimpleNamespace(type='text', text='Done.')


class FakeMessages:
    def __init__(self, script):
        self.script = list(script)
        self.requests: list[dict[str, Any]] = []

    async def create(self, **request):
        # The message list keeps growing after the call, so record its length now but keep the same objects.
        self.requests.append({**request, 'messages': list(request['messages'])})
        item = self.script.pop(0)
        if isinstance(item, BaseException):
            raise item
        return item


class FakeClient:
    def __init__(self, *script):
        self.beta = SimpleNamespace(messages=FakeMessages(script))

    @property
    def requests(self) -> list[dict[str, Any]]:
        return self.beta.messages.requests


def wire(value: Any) -> str:
    return json.dumps(value, default=vars, ensure_ascii=False)


def fake_sdk() -> types.ModuleType:
    module = types.ModuleType('anthropic')

    class APIError(Exception):
        pass

    class APIStatusError(APIError):
        pass

    class APIConnectionError(APIError):
        pass

    module.APIError, module.APIStatusError, module.APIConnectionError = APIError, APIStatusError, APIConnectionError
    for name in ('BadRequestError', 'AuthenticationError', 'PermissionDeniedError', 'NotFoundError', 'RateLimitError', 'InternalServerError'):
        setattr(module, name, type(name, (APIStatusError,), {}))
    module.APITimeoutError = type('APITimeoutError', (APIConnectionError,), {})

    class AsyncAnthropic:
        created: list[dict[str, Any]] = []

        def __init__(self, **options):
            self.created.append(options)
            self.beta = SimpleNamespace(messages=FakeMessages([reply(DONE, stop='end_turn')]))

    module.AsyncAnthropic = AsyncAnthropic
    return module


# ------------------------------------------------------------------------------------------- requests
async def test_the_first_request_follows_the_documented_api_shape():
    client = FakeClient(reply(THINKING, tool_use('toolu_1', 'evidence_search', query='persistent cough', limit=None, area=None, title=None, tags=None)))
    brain = ClaudeBrain(settings(agent_claude_effort='high'), client=client)
    await brain.decide(state_for(), TOOLS)

    request = client.requests[0]
    assert set(request) == {'model', 'max_tokens', 'system', 'tools', 'messages', 'output_config', 'betas', 'fallbacks'}
    assert not {'thinking', 'temperature', 'top_p', 'top_k', 'tool_choice'} & set(request)
    assert request['model'] == 'claude-opus-5-5' and request['max_tokens'] == 16000
    assert request['betas'] == ['server-side-fallback-2026-07-01'] and request['fallbacks'] == 'default'
    assert request['output_config'] == {'effort': 'high'}
    assert request['system'] == [{'type': 'text', 'text': SYSTEM_PROMPT, 'cache_control': {'type': 'ephemeral'}}]
    # Deterministic order, and every tool is strict with a closed schema.
    assert [tool['name'] for tool in request['tools']] == ['clinical_interview', 'evidence_search', 'image_type']
    for tool in request['tools']:
        assert tool['strict'] is True and set(tool) == {'name', 'description', 'input_schema', 'strict'}
        assert tool['input_schema']['additionalProperties'] is False
    assert request['tools'][1]['input_schema'] == strict_schema(SearchInput)
    # One user turn, no assistant prefill.
    assert [message['role'] for message in request['messages']] == ['user']


async def test_the_first_message_describes_the_run_and_only_mentions_the_image():
    request = run_request(
        locale='ckb', anatomy={'id': 'thorax.lung', 'side': 'left'},
        history=[{'role': 'assistant', 'text': 'How long has it lasted?', 'question_id': 'q-duration'},
                 {'role': 'user', 'text': 'Three weeks.', 'question_id': 'q-duration', 'answer_codes': ['weeks_3']}],
        image={'image_data_url': IMAGE, 'confirmed_modality': 'chest_xray'},
        consents={'processing': True, 'external_ai': True, 'image_processing': True, 'use_memory': True},
        patient_context=[{'id': 'm1', 'kind': 'condition', 'label': 'Asthma', 'provenance': 'patient_memory'}],
        twin_context={'subject_id': 'twin-1', 'observations': [
            {'metric': 'spo2', 'label': 'Oxygen saturation', 'value': 97, 'unit': '%', 'observed_at': '2026-11-20'}]},
        prior_urgency={'level': 'soon', 'rule_ids': ['r1']})
    state = state_for(request)
    screened = ToolResult(call=ToolCall(tool='safety_screen', call_id='local-1'), agent='safety', status='ok',
                          output=ToolOutput(label='Screened', urgency=UrgencyResult(level='soon', action='See a clinician soon.', screened=True)))
    state.results.append(screened)
    state.round = 1
    client = FakeClient(reply(DONE, stop='end_turn'))
    await ClaudeBrain(settings(), client=client).decide(state, TOOLS)

    content = client.requests[0]['messages'][0]['content']
    assert isinstance(content, str)
    described = json.loads(content)
    assert described['locale'] == 'ckb' and described['goal'] == request.goal
    assert described['prior_turns'][1] == {'role': 'user', 'text': 'Three weeks.', 'question_id': 'q-duration', 'answer_codes': ['weeks_3']}
    assert described['anatomy'] == {'id': 'thorax.lung', 'side': 'left'}
    assert described['consents_granted'] == ['processing', 'image_processing', 'use_memory', 'external_ai']
    assert described['consents_not_granted'] == ['research_use', 'use_twin']
    assert described['image'] == {'attached': True, 'confirmed_modality': 'chest_xray'}
    assert described['memory_items'] == 1 and described['twin_observations'] == 1
    assert described['urgency_level'] == 'soon'
    assert described['completed_steps'] == [{'tool': 'safety_screen', 'status': 'ok', 'consent_missing': False, 'label': 'Screened', 'urgency_level': 'soon'}]
    assert described['limits'] == {'max_rounds': 6, 'rounds_used': 1, 'max_tool_calls': 10, 'tool_calls_used': 1}
    # Memory and twin content are counted, not copied.
    assert 'Asthma' not in content and 'Oxygen saturation' not in content and 'run-12345678' not in content
    assert 'image_data_url' not in content and IMAGE_BYTES not in content


async def test_tool_use_blocks_become_tool_calls_and_text_is_ignored():
    client = FakeClient(reply(
        THINKING, SimpleNamespace(type='text', text='You probably have pneumonia; take 500 mg of something.'),
        tool_use('toolu_1', 'evidence_search', query='persistent cough', limit=None, area={'id': 'thorax.lung', 'side': None}, title=None, tags=None),
        tool_use('toolu_2', 'image_type'), tokens=(900, 45)))
    decision = await ClaudeBrain(settings(), client=client).decide(state_for(), TOOLS)

    assert not decision.finish and not decision.refused
    assert [(call.tool, call.call_id) for call in decision.calls] == [('evidence_search', 'toolu_1'), ('image_type', 'toolu_2')]
    # Nulls that only stood in for omitted optional fields are dropped, so the pydantic model applies its defaults.
    assert decision.calls[0].arguments == {'query': 'persistent cough', 'area': {'id': 'thorax.lung'}}
    assert SearchInput.model_validate(decision.calls[0].arguments).limit == 4
    assert decision.calls[1].arguments == {}
    # The intent is the tool's own title, never model-written text.
    assert [call.intent for call in decision.calls] == ['Look up approved sources', 'Suggest the image kind']
    assert all('pneumonia' not in wire(vars(call)) for call in decision.calls)
    assert (decision.model_calls, decision.input_tokens, decision.output_tokens) == (1, 900, 45)


async def test_the_second_call_sends_one_user_message_with_every_tool_result():
    first = reply(THINKING, tool_use('toolu_1', 'evidence_search', query='persistent cough', limit=2, area=None, title=None, tags=None),
                  tool_use('toolu_2', 'image_type'), tool_use('toolu_3', 'clinical_interview'), tool_use('toolu_4', 'evidence_search', query='x-ray'))
    client = FakeClient(first, reply(DONE, stop='end_turn', tokens=(300, 5)))
    brain = ClaudeBrain(settings(), client=client)
    state = state_for()
    decision = await brain.decide(state, TOOLS)

    finding = Finding(id='f1', agent='evidence', tool='evidence_search', kind='evidence', title='Cough lasting more than three weeks',
                      detail='A long quote that stays on this machine.', basis='approved_source')
    question = Question(id='q-fever', agent='intake', kind='clinical', text='Any fever?', purpose='Screening')
    state.results += [
        ToolResult(call=decision.calls[0], agent='evidence', status='ok', duration_ms=12.0,
                   output=ToolOutput(label='2 passages', findings=[finding], data={'source_ids': ['nhs-cough'], 'count': 2},
                                     urgency=UrgencyResult(level='soon', action='See a clinician soon.', screened=True))),
        ToolResult(call=decision.calls[1], agent='imaging', status='needs_consent', message='Image processing consent is required.'),
        # The runtime rebuilt this call without an id: it is still matched to its tool_use by tool name.
        ToolResult(call=ToolCall(tool='clinical_interview'), agent='intake', status='ok', output=ToolOutput(label='1 question', questions=[question])),
        # A step the runtime ran by itself.
        ToolResult(call=ToolCall(tool='safety_screen', call_id='local-9'), agent='safety', status='ok', output=ToolOutput(label='Screened')),
    ]
    final = await brain.decide(state, TOOLS)

    assert final.finish and not final.calls and (final.model_calls, final.input_tokens, final.output_tokens) == (1, 300, 5)
    messages = client.requests[1]['messages']
    assert [message['role'] for message in messages] == ['user', 'assistant', 'user']
    blocks = messages[2]['content']
    results = [block for block in blocks if block['type'] == 'tool_result']
    assert blocks[:4] == results and [block['tool_use_id'] for block in results] == ['toolu_1', 'toolu_2', 'toolu_3', 'toolu_4']
    assert [block.get('is_error', False) for block in results] == [False, True, False, True]

    assert json.loads(results[0]['content']) == {
        'tool': 'evidence_search', 'status': 'ok', 'consent_missing': False, 'label': '2 passages',
        'data': {'source_ids': ['nhs-cough'], 'count': 2},
        'findings': [{'kind': 'evidence', 'title': 'Cough lasting more than three weeks'}], 'urgency_level': 'soon'}
    assert json.loads(results[1]['content']) == {'tool': 'image_type', 'status': 'needs_consent', 'consent_missing': True,
                                                 'message': 'Image processing consent is required.'}
    assert json.loads(results[2]['content'])['questions'] == [{'id': 'q-fever', 'kind': 'clinical'}]
    # A call the runtime never ran still gets its result, marked as an error.
    assert json.loads(results[3]['content']) == {'tool': 'evidence_search', 'status': 'skipped', 'consent_missing': False, 'message': 'This call was not run.'}
    # Only titles travel, not the quoted detail.
    assert 'long quote' not in wire(blocks)
    assert blocks[4]['type'] == 'text' and json.loads(blocks[4]['text'])['other_completed_steps'][0]['tool'] == 'safety_screen'
    assert len(blocks) == 5


async def test_assistant_content_is_passed_back_exactly_as_received():
    first = reply(THINKING, tool_use('toolu_1', 'image_type'))
    client = FakeClient(first, reply(DONE, stop='end_turn'))
    brain = ClaudeBrain(settings(), client=client)
    state = state_for()
    decision = await brain.decide(state, TOOLS)
    state.results.append(ToolResult(call=decision.calls[0], agent='imaging', status='ok', output=ToolOutput(label='Suggested')))
    await brain.decide(state, TOOLS)

    echoed = client.requests[1]['messages'][1]
    assert echoed['role'] == 'assistant' and echoed['content'] is first.content
    assert echoed['content'][0] is THINKING and len(echoed['content']) == 2
    assert state.brain_memory['messages'][1]['content'] is first.content
    # The conversation lives in the run state, so the brain itself holds nothing between runs.
    assert [message['role'] for message in state.brain_memory['messages']] == ['user', 'assistant', 'user', 'assistant']


@pytest.mark.parametrize('stop, refused', [('end_turn', False), ('max_tokens', False), ('refusal', True), ('stop_sequence', False)])
async def test_stop_reasons_end_the_planning(stop, refused):
    client = FakeClient(reply(DONE, stop=stop, tokens=(50, 7)))
    brain = ClaudeBrain(settings(), client=client)
    state = state_for()
    decision = await brain.decide(state, TOOLS)
    assert decision.finish and decision.refused is refused and decision.calls == []
    assert (decision.model_calls, decision.input_tokens, decision.output_tokens) == (1, 50, 7)
    # Once finished the brain does not contact the model again for this run.
    again = await brain.decide(state, TOOLS)
    assert again.finish and again.model_calls == 0 and len(client.requests) == 1


async def test_a_paused_turn_is_resent_at_most_twice_and_then_finishes():
    paused = [reply(THINKING, stop='pause_turn', tokens=(10, 1)) for _ in range(3)]
    client = FakeClient(*paused)
    decision = await ClaudeBrain(settings(), client=client).decide(state_for(), TOOLS)
    assert decision.finish and not decision.refused and decision.model_calls == 3
    assert (decision.input_tokens, decision.output_tokens) == (30, 3)
    # Each resend carries the paused assistant turn and no extra user message.
    assert [[message['role'] for message in request['messages']] for request in client.requests] == [
        ['user'], ['user', 'assistant'], ['user', 'assistant', 'assistant']]

    resumed = FakeClient(reply(THINKING, stop='pause_turn'), reply(tool_use('toolu_1', 'image_type')))
    decision = await ClaudeBrain(settings(), client=resumed).decide(state_for(), TOOLS)
    assert [call.tool for call in decision.calls] == ['image_type'] and decision.model_calls == 2


async def test_cached_input_tokens_are_counted_as_input():
    response = reply(DONE, stop='end_turn')
    response.usage = SimpleNamespace(input_tokens=20, output_tokens=4, cache_creation_input_tokens=300, cache_read_input_tokens=1000)
    decision = await ClaudeBrain(settings(), client=FakeClient(response)).decide(state_for(), TOOLS)
    assert (decision.input_tokens, decision.output_tokens) == (1320, 4)


async def test_a_call_to_an_unknown_tool_is_not_dispatched():
    client = FakeClient(reply(tool_use('toolu_1', 'prescribe_dose', drug='x'), tool_use('toolu_2', 'image_type')), reply(DONE, stop='end_turn'))
    brain = ClaudeBrain(settings(), client=client)
    state = state_for()
    decision = await brain.decide(state, TOOLS)
    assert [call.tool for call in decision.calls] == ['image_type']
    state.results.append(ToolResult(call=decision.calls[0], agent='imaging', status='ok', output=ToolOutput(label='Suggested')))
    await brain.decide(state, TOOLS)
    blocks = client.requests[1]['messages'][2]['content']
    assert blocks[0]['is_error'] is True and json.loads(blocks[0]['content'])['status'] == 'blocked'
    assert 'is_error' not in blocks[1]

    only_unknown = FakeClient(reply(tool_use('toolu_1', 'prescribe_dose')))
    assert (await ClaudeBrain(settings(), client=only_unknown).decide(state_for(), TOOLS)).finish


# ------------------------------------------------------------------------------------------- failures
SECRET = 'unit-test-key-0000 response body: patient reports chest pain'
SAFE_REASONS = {
    'AuthenticationError': 'The Claude planner rejected the configured API key.',
    'PermissionDeniedError': 'The configured API key is not permitted to use the Claude planner model.',
    'NotFoundError': 'The configured Claude planner model was not found.',
    'BadRequestError': 'The Claude planner did not accept the planning request.',
    'RateLimitError': 'The Claude planner is rate limited right now.',
    'InternalServerError': 'The Claude planner is temporarily unavailable.',
    'APIStatusError': 'The Claude planner returned an error.',
    'APITimeoutError': 'The Claude planner did not answer in time.',
    'APIConnectionError': 'The Claude planner could not be reached.',
}


@pytest.mark.parametrize('name', list(SAFE_REASONS))
async def test_sdk_errors_become_brain_errors_with_a_fixed_reason(monkeypatch, name):
    sdk = fake_sdk()
    monkeypatch.setitem(sys.modules, 'anthropic', sdk)
    client = FakeClient(getattr(sdk, name)(SECRET))
    with pytest.raises(BrainError) as raised:
        await ClaudeBrain(settings(), client=client).decide(state_for(), TOOLS)
    assert str(raised.value) == SAFE_REASONS[name]
    assert raised.value.__cause__ is None and raised.value.__context__ is None


async def test_unrecognised_failures_also_become_safe_brain_errors(monkeypatch):
    monkeypatch.delitem(sys.modules, 'anthropic', raising=False)

    class RateLimitError(Exception):       # a fake client's own class is recognised by its name
        pass

    cases = [(RuntimeError(SECRET), 'The Claude planner failed unexpectedly.'), (TimeoutError(SECRET), 'The Claude planner did not answer in time.'),
             (RateLimitError(SECRET), 'The Claude planner is rate limited right now.'), (KeyError(SECRET), 'The Claude planner failed unexpectedly.')]
    for error, expected in cases:
        with pytest.raises(BrainError) as raised:
            await ClaudeBrain(settings(), client=FakeClient(error)).decide(state_for(), TOOLS)
        assert str(raised.value) == expected and raised.value.__context__ is None
        assert 'chest pain' not in str(raised.value) and 'unit-test-key' not in str(raised.value)

    for malformed in (SimpleNamespace(content=[], stop_reason=None, usage=None), None,
                      reply(SimpleNamespace(type='tool_use', id=None, name='image_type', input={}))):
        with pytest.raises(BrainError, match='unexpected response'):
            await ClaudeBrain(settings(), client=FakeClient(malformed)).decide(state_for(), TOOLS)


async def test_a_failure_in_a_later_round_does_not_duplicate_the_tool_results():
    client = FakeClient(reply(tool_use('toolu_1', 'image_type')), RuntimeError('boom'), reply(DONE, stop='end_turn'))
    brain = ClaudeBrain(settings(), client=client)
    state = state_for()
    decision = await brain.decide(state, TOOLS)
    state.results.append(ToolResult(call=decision.calls[0], agent='imaging', status='ok', output=ToolOutput(label='Suggested')))
    with pytest.raises(BrainError):
        await brain.decide(state, TOOLS)
    await brain.decide(state, TOOLS)
    assert [message['role'] for message in client.requests[2]['messages']] == ['user', 'assistant', 'user']


# --------------------------------------------------------------------------------- consent and switches
def test_availability_explains_why_the_brain_is_off(monkeypatch):
    monkeypatch.setattr(brain_claude, '_sdk_installed', lambda: True)
    assert ClaudeBrain(settings()).availability().available
    off = ClaudeBrain(settings(allow_external_ai=False)).availability()
    assert not off.available and 'ALLOW_EXTERNAL_AI' in off.reason
    keyless = ClaudeBrain(settings(anthropic_api_key='')).availability()
    assert not keyless.available and 'ANTHROPIC_API_KEY' in keyless.reason
    effort = ClaudeBrain(settings(agent_claude_effort='extreme')).availability()
    assert not effort.available and 'AGENT_CLAUDE_EFFORT' in effort.reason
    assert not ClaudeBrain(settings(agent_claude_model=' ')).availability().available

    monkeypatch.setattr(brain_claude, '_sdk_installed', lambda: False)
    missing = ClaudeBrain(settings()).availability()
    assert not missing.available and 'anthropic package' in missing.reason and 'agents-claude' in missing.reason
    # An injected client needs neither the package nor a key, but the server switch still applies.
    assert ClaudeBrain(settings(anthropic_api_key=''), client=FakeClient()).availability().available
    assert not ClaudeBrain(settings(allow_external_ai=False), client=FakeClient()).availability().available
    # Never raises, whatever the settings object is.
    assert ClaudeBrain.__new__(ClaudeBrain).availability().available is False
    for reason in (off.reason, keyless.reason, effort.reason, missing.reason):
        assert len(reason) <= 240 and 'unit-test-key' not in reason


def test_a_missing_or_broken_package_is_reported_not_raised(monkeypatch):
    monkeypatch.setitem(sys.modules, 'anthropic', None)
    assert brain_claude._sdk_installed() is False and brain_claude._load_sdk() is None
    assert not ClaudeBrain(settings()).availability().available
    monkeypatch.setitem(sys.modules, 'anthropic', fake_sdk())
    assert brain_claude._sdk_installed() is True and ClaudeBrain(settings()).availability().available


async def test_nothing_is_sent_without_the_server_switch_and_the_run_consent():
    client = FakeClient(reply(DONE, stop='end_turn'))
    with pytest.raises(BrainError, match='ALLOW_EXTERNAL_AI'):
        await ClaudeBrain(settings(allow_external_ai=False), client=client).decide(state_for(), TOOLS)
    without_consent = state_for(run_request(consents={'processing': True, 'external_ai': False}))
    with pytest.raises(BrainError, match='not consented'):
        await ClaudeBrain(settings(), client=client).decide(without_consent, TOOLS)
    assert client.requests == [] and 'messages' not in without_consent.brain_memory
    # Nothing to plan with: no request either.
    assert (await ClaudeBrain(settings(), client=client).decide(state_for(), [])).finish and client.requests == []


async def test_the_client_is_built_lazily_with_the_documented_options(monkeypatch):
    sdk = fake_sdk()
    monkeypatch.setitem(sys.modules, 'anthropic', sdk)
    brain = build_claude_brain(settings(agent_claude_timeout_seconds=12.5))
    assert isinstance(brain, ClaudeBrain) and isinstance(brain, Brain)
    assert (brain.kind, brain.model, brain.external) == ('claude', 'claude-opus-5-5', True)
    assert sdk.AsyncAnthropic.created == []
    decision = await brain.decide(state_for(), TOOLS)
    assert decision.finish and sdk.AsyncAnthropic.created == [{'api_key': 'unit-test-key-0000', 'timeout': 12.5, 'max_retries': 1}]
    await brain.aclose()

    monkeypatch.setitem(sys.modules, 'anthropic', None)
    with pytest.raises(BrainError, match='anthropic package'):
        await ClaudeBrain(settings()).decide(state_for(), TOOLS)


# -------------------------------------------------------------------------------------------- privacy
async def test_no_request_ever_contains_the_image_or_encoded_data():
    request = run_request(
        goal=f'Please look at this picture {IMAGE} of my chest.',
        history=[{'role': 'user', 'text': f'I already sent {IMAGE}'}],
        image={'image_data_url': IMAGE, 'confirmed_modality': None},
        consents={'processing': True, 'external_ai': True, 'image_processing': True})
    state = state_for(request)
    # A tool that misbehaves and puts pixels everywhere it can.
    state.results.append(ToolResult(call=ToolCall(tool='image_type', call_id='local-1'), agent='imaging', status='ok', message=IMAGE,
                                    output=ToolOutput(label=IMAGE, data={'preview': IMAGE, 'raw': IMAGE_BYTES})))
    client = FakeClient(reply(THINKING, tool_use('toolu_1', 'image_type'), tool_use('toolu_2', 'evidence_search', query='chest')),
                        reply(tool_use('toolu_3', 'image_type')), reply(DONE, stop='end_turn'))
    brain = ClaudeBrain(settings(), client=client)

    decision = await brain.decide(state, TOOLS)
    leaky = ToolOutput(label=f'kind suggested {IMAGE}',
                       data={'preview': IMAGE, 'nested': [{'thumb': IMAGE_BYTES, 'ok': 'breast_ultrasound'}], 'mask': 'A' * 400,
                             'bytes': IMAGE.encode(), 'other': 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAE=', IMAGE: 1,
                             'score': float('nan'), 'object': object()},
                       findings=[Finding(id='f1', agent='imaging', kind='image_type', title=f'Kind {IMAGE}'[:200], detail='', basis='research_model_output')])
    state.results.append(ToolResult(call=decision.calls[0], agent='imaging', status='ok', output=leaky))
    state.results.append(ToolResult(call=decision.calls[1], agent='evidence', status='failed', message=f'failed on {IMAGE}'))
    decision = await brain.decide(state, TOOLS)
    state.results.append(ToolResult(call=decision.calls[0], agent='imaging', status='timeout', output=leaky))
    await brain.decide(state, TOOLS)

    assert len(client.requests) == 3
    for sent in client.requests:
        payload = wire(sent)
        assert IMAGE not in payload and IMAGE_BYTES not in payload and IMAGE_BYTES[:64] not in payload
        assert 'base64' not in payload and 'image_data_url' not in payload and 'iVBOR' not in payload
    # What is useful for planning still arrives.
    described = json.loads(client.requests[0]['messages'][0]['content'])
    assert described['image'] == {'attached': True, 'confirmed_modality': None}
    assert described['goal'] == 'Please look at this picture [image data removed] of my chest.'
    kept = json.loads(client.requests[1]['messages'][2]['content'][0]['content'])
    assert kept['data']['nested'] == [{'thumb': '[image data removed]', 'ok': 'breast_ultrasound'}]
    assert kept['data']['mask'] == '[image data removed]' and kept['data']['bytes'] is None and kept['data']['score'] is None
    # Tool arguments chosen by the model never carry the image either.
    assert all(IMAGE_BYTES not in wire(vars(call)) for call in decision.calls)


async def test_oversized_tool_data_is_left_out_rather_than_sent():
    client = FakeClient(reply(tool_use('toolu_1', 'image_type')), reply(DONE, stop='end_turn'))
    brain = ClaudeBrain(settings(), client=client)
    state = state_for()
    decision = await brain.decide(state, TOOLS)
    big = {f'point_{index}': ['coordinate value ' * 20] * 40 for index in range(50)}
    state.results.append(ToolResult(call=decision.calls[0], agent='imaging', status='ok', output=ToolOutput(label='Outline', data=big)))
    await brain.decide(state, TOOLS)
    content = client.requests[1]['messages'][2]['content'][0]['content']
    assert len(content) < 200 and json.loads(content) == {'tool': 'image_type', 'status': 'ok', 'consent_missing': False, 'label': 'Outline', 'data_omitted': True}


def test_the_system_prompt_is_stable_calm_and_bounded():
    assert SYSTEM_PROMPT == brain_claude.SYSTEM_PROMPT and 400 < len(SYSTEM_PROMPT) < 4000
    for phrase in ('planning coordinator', 'reporter', 'needs_consent', 'diagnos', 'stage or grade', 'dose', 'end your turn'):
        assert phrase in SYSTEM_PROMPT
    words = [word.strip('.,:;()') for word in SYSTEM_PROMPT.split()]
    assert not [word for word in words if len(word) > 1 and word.isalpha() and word.isupper() and word != 'JSON']
    assert '!' not in SYSTEM_PROMPT and not any(character.isdigit() for character in SYSTEM_PROMPT)


# -------------------------------------------------------------------------------------------- schemas
def walk(schema):
    if isinstance(schema, dict):
        yield schema
        for key, value in schema.items():
            for item in (value.values() if key == 'properties' else value if isinstance(value, list) else [value]):
                yield from walk(item)


def test_strict_schema_is_closed_fully_required_and_free_of_rejected_keywords():
    schema = strict_schema(SearchInput)
    assert schema['type'] == 'object' and schema['additionalProperties'] is False
    assert schema['required'] == ['query', 'limit', 'area', 'title', 'tags'] == list(schema['properties'])
    assert '$defs' not in schema and '$ref' not in json.dumps(schema)

    rejected = {'title', 'default', 'minLength', 'maxLength', 'pattern', 'minimum', 'maximum', 'exclusiveMinimum',
                'exclusiveMaximum', 'minItems', 'maxItems', 'format', 'multipleOf', 'oneOf'}
    for node in walk(schema):
        assert not rejected & set(node), node
        if node.get('type') == 'object':
            assert node['additionalProperties'] is False and node['required'] == list(node['properties'])

    properties = schema['properties']
    # Required stays as it was; a removed limit is repeated in words.
    assert properties['query'] == {'type': 'string', 'description': 'Search terms. Limits: minLength 2, maxLength 300.'}
    # Optional fields become nullable, including a field that happens to be called `title`.
    assert properties['limit']['anyOf'] == [{'type': 'integer'}, {'type': 'null'}]
    assert properties['title']['anyOf'] == [{'type': 'string'}, {'type': 'null'}]
    assert properties['tags']['anyOf'][0] == {'type': 'array', 'items': {'type': 'string'}} and properties['tags']['anyOf'][1] == {'type': 'null'}
    # The nested model is inlined, closed and already nullable.
    area = properties['area']['anyOf']
    assert area[1] == {'type': 'null'} and area[0]['required'] == ['id', 'side'] and area[0]['additionalProperties'] is False
    assert area[0]['properties']['side']['anyOf'] == [{'type': 'string', 'enum': ['left', 'right', 'unknown']}, {'type': 'null'}]

    assert strict_schema(NoInput) == {'type': 'object', 'properties': {}, 'required': [], 'additionalProperties': False}
    assert strict_schema(SearchInput) == schema and strict_schema(SearchInput) is not schema
    with pytest.raises(ValueError):
        strict_schema(Node)


def test_stand_in_nulls_are_removed_before_the_runtime_validates():
    raw = {'query': 'cough', 'limit': None, 'area': {'id': 'thorax.lung', 'side': None}, 'title': None, 'tags': None}
    cleaned = tool_arguments(SearchInput, raw)
    assert cleaned == {'query': 'cough', 'area': {'id': 'thorax.lung'}}
    parsed = SearchInput.model_validate(cleaned)
    assert (parsed.limit, parsed.title, parsed.tags, parsed.area.side) == (4, '', [], 'unknown')
    # A null the model really accepts is kept, a required null is left for pydantic to reject, real values pass through.
    assert tool_arguments(SearchInput, {'query': None, 'area': None, 'limit': 3}) == {'query': None, 'area': None, 'limit': 3}
    assert tool_arguments(SearchInput, {'query': 'x', 'unknown': None}) == {'query': 'x', 'unknown': None}
    assert raw['limit'] is None


async def test_strict_mode_stays_inside_the_documented_request_limits():
    class Wide(BaseModel):
        model_config = ConfigDict(extra='forbid')
        a: str | None = None
        b: str | None = None
        c: int = 1
        d: int = 2
        e: list[str] = Field(default_factory=list, max_length=3)

    many = [spec(f'tool_{index:02d}', Wide) for index in range(6)] + [spec(f'plain_{index:02d}', NoInput) for index in range(22)]
    client = FakeClient(reply(DONE, stop='end_turn'))
    await ClaudeBrain(settings(), client=client).decide(state_for(), many)
    tools = client.requests[0]['tools']
    assert [tool['name'] for tool in tools] == sorted(item.name for item in many)
    strict = [tool for tool in tools if tool.get('strict')]
    relaxed = [tool for tool in tools if not tool.get('strict')]
    assert len(strict) == MAX_STRICT_TOOLS == 20
    assert sum(brain_claude._union_parameters(tool['input_schema']) for tool in strict) <= MAX_UNION_PARAMETERS == 16
    # Tools over the limit keep their ordinary schema, so the request is still valid and the runtime still validates.
    assert relaxed and all('strict' not in tool for tool in relaxed)
    wide_relaxed = [tool for tool in relaxed if tool['name'].startswith('tool_')]
    assert wide_relaxed and wide_relaxed[0]['input_schema']['properties']['c']['default'] == 1
