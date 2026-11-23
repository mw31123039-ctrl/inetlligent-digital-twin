"""Shared in-process interfaces of the agent system: tools, the registry, run state and the brain protocol.

Everything here is import-light on purpose (no models, no OpenCV, no SQLite) so the agent package can be
imported and tested on its own. Tool handlers import their heavy dependencies lazily.
"""
from __future__ import annotations

from dataclasses import dataclass, field
from typing import Any, Awaitable, Callable, Protocol, runtime_checkable

from pydantic import BaseModel

from .config import AgentSettings
from .schemas import AgentId, AgentRunRequest, BrainKind, Citation, ConsentScope, Finding, Question, StepStatus, UrgencyResult


@dataclass(frozen=True)
class Availability:
    available: bool
    reason: str | None = None


@dataclass
class ToolOutput:
    """What a tool hands back to the runtime.

    `label` is a short content-free status line for the trace. `data` holds structured facts for the brain
    and for later tools (for example the suggested image kinds); it is never shown to the user verbatim.
    """
    label: str = ''
    findings: list[Finding] = field(default_factory=list)
    citations: list[Citation] = field(default_factory=list)
    questions: list[Question] = field(default_factory=list)
    urgency: UrgencyResult | None = None
    next_steps: list[str] = field(default_factory=list)
    not_determined: list[str] = field(default_factory=list)
    data: dict[str, Any] = field(default_factory=dict)


@dataclass
class ToolContext:
    request: AgentRunRequest
    settings: AgentSettings
    # tool name -> ToolOutput.data of the most recent successful call in this run
    blackboard: dict[str, dict[str, Any]] = field(default_factory=dict)


ToolHandler = Callable[[Any, ToolContext], Awaitable[ToolOutput]]


@dataclass(frozen=True)
class ToolSpec:
    name: str
    agent: AgentId
    title: str
    description: str
    input_model: type[BaseModel]          # strict (extra='forbid'); also the JSON Schema given to a model brain
    handler: ToolHandler
    consents: tuple[ConsentScope, ...] = ('processing',)
    available: Callable[[], Availability] = lambda: Availability(True)
    timeout_seconds: float = 20.0
    external: bool = False                # True only if the tool itself contacts a service outside this machine


class ToolRegistry:
    def __init__(self) -> None:
        self._tools: dict[str, ToolSpec] = {}

    def register(self, spec: ToolSpec) -> ToolSpec:
        if spec.name in self._tools:
            raise ValueError(f'Tool {spec.name} is already registered.')
        self._tools[spec.name] = spec
        return spec

    def get(self, name: str) -> ToolSpec | None:
        return self._tools.get(name)

    def specs(self) -> list[ToolSpec]:
        return list(self._tools.values())

    def names(self) -> list[str]:
        return list(self._tools)

    def for_agent(self, agent: str) -> list[ToolSpec]:
        return [spec for spec in self._tools.values() if spec.agent == agent]


@dataclass
class ToolCall:
    tool: str
    arguments: dict[str, Any] = field(default_factory=dict)
    call_id: str = ''
    intent: str = ''                      # plain purpose shown in the plan; must not restate health content


@dataclass
class ToolResult:
    call: ToolCall
    agent: AgentId
    status: StepStatus
    output: ToolOutput | None = None
    message: str = ''                     # safe, content-free explanation when status is not ok
    duration_ms: float = 0.0


@dataclass
class Decision:
    calls: list[ToolCall] = field(default_factory=list)
    finish: bool = False
    model_calls: int = 0
    input_tokens: int = 0
    output_tokens: int = 0
    refused: bool = False                 # an external model declined; the runtime falls back to the local brain


@dataclass
class RunState:
    request: AgentRunRequest
    settings: AgentSettings
    results: list[ToolResult] = field(default_factory=list)
    blackboard: dict[str, dict[str, Any]] = field(default_factory=dict)
    urgency: UrgencyResult | None = None
    round: int = 0
    # Private scratch space for a brain (for example a model conversation). Never serialised.
    brain_memory: dict[str, Any] = field(default_factory=dict)

    def done(self, tool: str) -> bool:
        return any(result.call.tool == tool for result in self.results)

    def ok(self, tool: str) -> bool:
        return any(result.call.tool == tool and result.status == 'ok' for result in self.results)


class BrainError(Exception):
    """A brain could not produce a decision (misconfiguration, network failure, malformed output).

    The message must be safe to show: no health content, no credentials. The runtime answers by falling
    back to the local brain and recording the reason."""


@runtime_checkable
class Brain(Protocol):
    """Chooses the next tool calls. A brain never writes user-facing clinical text: the reporter assembles
    the reply deterministically from tool outputs that passed the claims guard."""
    kind: BrainKind
    model: str | None
    external: bool

    def availability(self) -> Availability: ...

    async def decide(self, state: RunState, tools: list[ToolSpec]) -> Decision: ...
