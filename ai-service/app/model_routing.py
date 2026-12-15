"""Choose a model for one turn. Only a successful, verified response wins."""
import asyncio
from dataclasses import dataclass
from typing import Literal


@dataclass
class ModelUse:
    """Per-request provenance, including online attempts that may have sent data."""
    provider_used: Literal['local', 'openai'] | None = None
    external_requests: bool = False
    model: str | None = None
    prompt: str | None = None


@dataclass(frozen=True)
class ModelRoute:
    local: object | None = None
    online: object | None = None
    timeout: float = 18
    online_timeout: float = 7

    @classmethod
    def wrap(cls, adapter, timeout=18):
        if isinstance(adapter, cls):
            return adapter
        if not getattr(adapter, 'configured', False):
            return cls()
        if getattr(adapter, 'external', False):
            return cls(online=adapter, timeout=timeout)
        return cls(local=adapter, timeout=timeout)

    @property
    def name(self):
        if self.online:
            return 'auto' if self.local else 'openai'
        return 'local' if self.local else None

    @property
    def configured(self):
        return self.name is not None

    async def run(self, operation, usage: ModelUse, *, allow_external=True):
        # Every turn tries the real service again. A browser network flag cannot tell
        # whether the AI service can reach the provider, or whether its key works.
        online = self.online if allow_external else None
        async with asyncio.timeout(self.timeout):
            if online:
                usage.external_requests = True
                try:
                    # Leave room for Ollama within the same overall request deadline.
                    limit = min(self.online_timeout, self.timeout / 2) if self.local else None
                    async with asyncio.timeout(limit):
                        result = await operation(online)
                    adapter = online
                except Exception:
                    if not self.local:
                        raise
                    adapter = self.local
                    result = await operation(adapter)
            elif self.local:
                adapter = self.local
                result = await operation(adapter)
            else:
                raise RuntimeError('No permitted model configured.')
        usage.provider_used = 'openai' if adapter is online else 'local'
        usage.model = getattr(adapter, 'model', None)
        usage.prompt = getattr(adapter, 'prompt_version', None)
        return result
