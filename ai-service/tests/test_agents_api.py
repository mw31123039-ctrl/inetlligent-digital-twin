"""Agent HTTP routes on a standalone app: catalog, run, NDJSON stream ordering and safe failures."""
import json
import sys
import types
from pathlib import Path

import pytest
from fastapi import FastAPI
from fastapi.exceptions import RequestValidationError
from fastapi.responses import JSONResponse
from fastapi.testclient import TestClient
from pydantic import BaseModel, ConfigDict

from app.agents import api
from app.agents.config import AgentSettings
from app.agents.core import ToolOutput, ToolRegistry, ToolSpec
from app.agents.runtime import AgentRuntime
from app.agents.schemas import AgentCatalog, AgentEvent, AgentRunRequest, AgentRunResult, Citation, Finding, UrgencyResult

ROOT = Path(__file__).resolve().parents[2]
GOAL = 'What causes knee pain?'
BODY = {'run_id': 'run-12345678', 'goal': GOAL, 'consents': {'processing': True}}
SOURCE = Citation(id='src-1', title='Knee pain', publisher='NHS', url='https://www.nhs.uk/conditions/knee-pain/', quote='Knee pain can often be treated at home.')


class Query(BaseModel):
    model_config = ConfigDict(extra='forbid')
    query: str | None = None


async def safety_screen(_arguments, _context):
    return ToolOutput(label='screened', urgency=UrgencyResult(level='routine', action='No urgent warning signs were reported.', screened=True))


async def evidence_search(_arguments, _context):
    return ToolOutput(label='1 quote', citations=[SOURCE], findings=[
        Finding(id='ev-1', agent='evidence', tool='evidence_search', kind='evidence', title='NHS: Knee pain', detail=SOURCE.quote, basis='approved_source', citation_ids=['src-1'])])


def fake_runtime():
    registry = ToolRegistry()
    registry.register(ToolSpec(name='safety_screen', agent='safety', title='Safety screen', description='Fake tool.', input_model=Query, handler=safety_screen))
    registry.register(ToolSpec(name='evidence_search', agent='evidence', title='Evidence search', description='Fake tool.', input_model=Query, handler=evidence_search))
    return AgentRuntime(registry, {}, AgentSettings(_env_file=None, allow_external_ai=False))


class ExplodingRuntime:
    def catalog(self):
        raise RuntimeError('SECRET catalog failure')

    async def run(self, _request, emit=None):
        if emit is not None:
            await emit(AgentEvent(seq=0, kind='run_started', agent='orchestrator', status='started'))
        raise RuntimeError('SECRET knee pain')


@pytest.fixture
def client():
    app = FastAPI()

    @app.exception_handler(RequestValidationError)
    async def invalid_request(_request, _error):       # the same no-echo handler app.main installs
        return JSONResponse(status_code=422, content={'detail': 'Invalid assessment request.'})

    app.include_router(api.router)
    api.configure(fake_runtime())
    yield TestClient(app)
    api.configure(None)


def lines(response):
    return [json.loads(line) for line in response.text.strip().splitlines()]


def test_catalog_route_returns_the_contract(client):
    response = client.get('/v1/agents/catalog')
    assert response.status_code == 200
    catalog = AgentCatalog.model_validate(response.json())
    assert catalog.schema_version == 'humantwin-agent-catalog-v1' and len(catalog.agents) == 9 and catalog.clinical_review_required is True
    assert [tool.name for tool in catalog.tools] == ['safety_screen', 'evidence_search']
    assert [(brain.kind, brain.available) for brain in catalog.brains] == [('local', True), ('claude', False)]


def test_run_route_returns_a_schema_valid_result(client):
    response = client.post('/v1/agents/run', json=BODY)
    assert response.status_code == 200
    result = AgentRunResult.model_validate(response.json())
    assert result.run_id == BODY['run_id'] and result.status == 'completed' and result.schema_version == 'humantwin-agent-run-v1'
    assert [step.tool for step in result.plan] == ['safety_screen', 'evidence_search'] and [f.id for f in result.findings] == ['ev-1']
    assert result.brain.kind == 'local' and not result.brain.external_requests


@pytest.mark.parametrize('body', [
    {**BODY, 'consents': {'processing': False}},
    {**BODY, 'consents': {}},
    {**BODY, 'goal': ''},
    {**BODY, 'unexpected': 'SECRET-FIELD'},
    {**BODY, 'image': {'image_data_url': 'data:image/png;base64,AAAA'}},
    {**BODY, 'goal': 'SECRET-GOAL', 'run_id': 'short'},
])
def test_invalid_requests_are_rejected_without_echo(client, body):
    for path in ('/v1/agents/run', '/v1/agents/run/stream'):
        response = client.post(path, json=body)
        assert response.status_code == 422 and 'SECRET' not in response.text and 'knee' not in response.text


def test_stream_sends_events_then_exactly_one_result(client):
    response = client.post('/v1/agents/run/stream', json=BODY)
    assert response.status_code == 200 and response.headers['content-type'].startswith('application/x-ndjson')
    assert response.headers['cache-control'] == 'no-store, private' and response.headers['x-accel-buffering'] == 'no'
    items = lines(response)
    assert [item['type'] for item in items[:-1]] == ['event'] * (len(items) - 1) and len(items) > 5
    assert items[-1]['type'] == 'result' and set(items[-1]) == {'type', 'run'}
    events = [AgentEvent.model_validate(item) for item in items[:-1]]
    assert [event.seq for event in events] == list(range(len(events))) and events[0].kind == 'run_started'
    started = [event.tool for event in events if event.kind == 'tool_started']
    assert started == ['safety_screen', 'evidence_search'], 'the safety screen is the first tool on the wire'
    result = AgentRunResult.model_validate(items[-1]['run'])
    assert result.status == 'completed' and events[-1].status == 'completed'
    wire = '\n'.join(json.dumps(item) for item in items[:-1])
    assert 'knee' not in wire.lower() and SOURCE.quote not in wire, 'events carry no goal text and no findings'


def test_stream_ends_with_a_fixed_error_line_when_the_runtime_fails(client):
    api.configure(ExplodingRuntime())
    response = client.post('/v1/agents/run/stream', json=BODY)
    items = lines(response)
    assert response.status_code == 200 and [item['type'] for item in items] == ['event', 'error']
    assert items[-1] == {'type': 'error', 'status': 503, 'message': api.RUN_FAILED}
    assert 'SECRET' not in response.text and 'knee' not in response.text
    plain = client.post('/v1/agents/run', json=BODY)
    assert plain.status_code == 503 and plain.json() == {'detail': api.RUN_FAILED}
    catalog = client.get('/v1/agents/catalog')
    assert catalog.status_code == 503 and 'SECRET' not in catalog.text


def test_default_runtime_degrades_when_tools_or_the_external_planner_are_missing(client, monkeypatch):
    monkeypatch.setitem(sys.modules, 'app.agents.tools', None)           # importing it now raises ImportError
    broken = types.ModuleType('app.agents.brain_claude')

    def build_claude_brain(_settings):
        raise RuntimeError('SECRET planner setup failure')
    broken.build_claude_brain = build_claude_brain
    monkeypatch.setitem(sys.modules, 'app.agents.brain_claude', broken)
    api.configure(None)
    runtime = api.get_runtime()
    assert runtime is api.get_runtime(), 'built once, lazily'
    assert runtime.registry.names() == [] and set(runtime.brains) == {'local'}
    catalog = client.get('/v1/agents/catalog').json()
    assert catalog['tools'] == [] and [brain['available'] for brain in catalog['brains']] == [True, False]
    result = AgentRunResult.model_validate(client.post('/v1/agents/run', json={**BODY, 'brain': 'claude'}).json())
    assert result.status == 'needs_input' and [q.kind for q in result.questions] == ['clarify_goal']
    assert result.brain.kind == 'local' and result.brain.fell_back_to_local and 'safety_screen_missing' in result.guard.notes


def test_default_runtime_uses_the_installed_builders(client, monkeypatch):
    tools = types.ModuleType('app.agents.tools')
    tools.build_default_registry = lambda _settings: fake_runtime().registry
    planner = types.ModuleType('app.agents.brain_claude')
    planner.build_claude_brain = lambda _settings: None
    monkeypatch.setitem(sys.modules, 'app.agents.tools', tools)
    monkeypatch.setitem(sys.modules, 'app.agents.brain_claude', planner)
    api.configure(None)
    assert api.get_runtime().registry.names() == ['safety_screen', 'evidence_search'] and set(api.get_runtime().brains) == {'local'}


def test_exported_contracts_match_the_models():
    for model, name in ((AgentRunResult, 'agent-run-result'), (AgentRunRequest, 'agent-run-request'), (AgentCatalog, 'agent-catalog'), (AgentEvent, 'agent-event')):
        schema = model.model_json_schema()
        schema['$schema'] = 'https://json-schema.org/draft/2020-12/schema'
        assert json.loads((ROOT / f'contracts/agents/{name}.schema.json').read_text(encoding='utf-8')) == schema, name
