"""FastAPI routes of the agent system (mounted by app.main behind the service-key dependency).

GET  /v1/agents/catalog     -> AgentCatalog
POST /v1/agents/run         -> AgentRunResult
POST /v1/agents/run/stream  -> NDJSON: {"type":"event",...}* then one {"type":"result","run":{...}} or {"type":"error",...}

Stream events carry identifiers and timings only. Error lines are fixed sentences: no exception text, no
request content.
"""
import asyncio
import json
import threading

from fastapi import APIRouter, HTTPException
from fastapi.responses import StreamingResponse

from .brain_local import LocalBrain
from .config import AgentSettings
from .core import ToolRegistry
from .runtime import AgentRuntime
from .schemas import AgentCatalog, AgentEvent, AgentRunRequest, AgentRunResult

router = APIRouter()
RUN_FAILED = 'The agent run could not be completed.'
_runtime: AgentRuntime | None = None
_lock = threading.Lock()


def configure(runtime: AgentRuntime | None) -> None:
    """Install a runtime (tests) or pass None to rebuild the default one on the next request."""
    global _runtime
    with _lock:
        _runtime = runtime


def build_runtime() -> AgentRuntime:
    """The default runtime. The tool set and the optional external planner are imported lazily and
    separately, so a missing or broken part degrades (no tools / no external planner) instead of taking
    the service down."""
    settings = AgentSettings()
    try:
        from .tools import build_default_registry
        registry = build_default_registry(settings)
        if not isinstance(registry, ToolRegistry):
            registry = ToolRegistry()
    except Exception:
        registry = ToolRegistry()
    brains = {'local': LocalBrain()}
    try:
        from .brain_claude import build_claude_brain
        claude = build_claude_brain(settings)
        if claude is not None:
            brains['claude'] = claude
    except Exception:
        pass
    return AgentRuntime(registry, brains, settings)


def get_runtime() -> AgentRuntime:
    global _runtime
    if _runtime is None:
        with _lock:
            if _runtime is None:
                _runtime = build_runtime()
    return _runtime


@router.get('/v1/agents/catalog', response_model=AgentCatalog)
def catalog():
    """Agents, tools, planners, consent scopes and limits for the UI. Contains no patient data."""
    try:
        return get_runtime().catalog()
    except Exception:
        raise HTTPException(status_code=503, detail='The agent catalog is unavailable.') from None


@router.post('/v1/agents/run', response_model=AgentRunResult)
async def run(request: AgentRunRequest):
    try:
        return await get_runtime().run(request)
    except Exception:
        raise HTTPException(status_code=503, detail=RUN_FAILED) from None


@router.post('/v1/agents/run/stream')
async def run_stream(request: AgentRunRequest):
    """Events are emitted as each step actually happens; nothing is invented to look busy."""
    queue: asyncio.Queue = asyncio.Queue()

    async def progress(event: AgentEvent):
        await queue.put(json.loads(event.model_dump_json()))

    async def execute():
        try:
            result = await get_runtime().run(request, progress)
            await queue.put({'type': 'result', 'run': json.loads(result.model_dump_json())})
        except Exception:
            await queue.put({'type': 'error', 'status': 503, 'message': RUN_FAILED})
        await queue.put(None)

    async def body():
        task = asyncio.create_task(execute())
        try:
            while True:
                item = await queue.get()
                if item is None:
                    break
                yield json.dumps(item, ensure_ascii=False) + '\n'
        finally:
            task.cancel()

    return StreamingResponse(body(), media_type='application/x-ndjson', headers={'Cache-Control': 'no-store, private', 'X-Accel-Buffering': 'no'})
