"""A free language model running on this computer through Ollama (https://ollama.com).

This is the local alternative to a paid external provider. Only a loopback address is accepted, so the
symptom text sent to the model never leaves this machine and no API key or account is needed. The model is
constrained to the caller's JSON schema by Ollama's grammar-based structured output, and every answer is
still validated by pydantic and then re-checked by the calling engine exactly as an external answer would be.

Configure on the private Python service only (never in the browser):
  AI_PROVIDER=local  LOCAL_LLM_MODEL=qwen3:8b          (the symptom assistant at /v1/assess)
  CLINICAL_LM_PROVIDER=local                            (free-text symptom extraction in /v2/clinical)
  optional: LOCAL_LLM_URL (default http://127.0.0.1:11434)  LOCAL_LLM_CONTEXT (default 8192)
"""
from __future__ import annotations

import json
from typing import TypeVar
from urllib.parse import urlparse

import httpx
from pydantic import BaseModel

LOOPBACK_HOSTS = {'127.0.0.1', 'localhost', '::1'}
KEEP_ALIVE = '30m'

Parsed = TypeVar('Parsed', bound=BaseModel)


class LocalModelError(Exception):
    """The local model could not produce a valid answer. The message never contains health text."""


def loopback_url(url: str) -> str:
    parsed = urlparse(url)
    if parsed.scheme != 'http' or parsed.hostname not in LOOPBACK_HOSTS:
        raise ValueError('LOCAL_LLM_URL must be an http address on this computer (127.0.0.1, localhost or ::1).')
    return url.rstrip('/')


class LocalModel:
    external = False

    def __init__(self, base_url: str, model: str, timeout: float, context: int = 8192):
        self.base_url = loopback_url(base_url)
        self.model = model
        self.context = context
        # trust_env=False: a system proxy must never receive the request.
        self.client = httpx.AsyncClient(base_url=self.base_url, timeout=timeout, trust_env=False)

    async def parse(self, system: str, payload: dict, schema: type[Parsed], max_tokens: int) -> Parsed:
        body = {
            'model': self.model,
            'stream': False,
            'think': False,
            'keep_alive': KEEP_ALIVE,
            'format': schema.model_json_schema(),
            'options': {'temperature': 0, 'num_ctx': self.context, 'num_predict': max_tokens},
            'messages': [
                {'role': 'system', 'content': system},
                {'role': 'user', 'content': json.dumps(payload, ensure_ascii=False)},
            ],
        }
        try:
            response = await self.client.post('/api/chat', json=body)
            response.raise_for_status()
            content = response.json()['message']['content']
            return schema.model_validate_json(content)
        except (httpx.HTTPError, KeyError, TypeError, ValueError) as error:
            raise LocalModelError('The local model did not return a valid answer.') from error

    async def warm(self) -> None:
        """Load the model into memory so the first real request is not slowed by loading it."""
        try:
            await self.client.post('/api/generate', json={
                'model': self.model, 'keep_alive': KEEP_ALIVE, 'stream': False, 'think': False,
                'prompt': 'Hello', 'options': {'num_ctx': self.context, 'num_predict': 1},
            }, timeout=120)
        except httpx.HTTPError:
            pass

    async def close(self) -> None:
        await self.client.aclose()
