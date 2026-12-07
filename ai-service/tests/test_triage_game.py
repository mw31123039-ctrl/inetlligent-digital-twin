"""The triage game's stored engine answers and symptom spans must match the current engine and knowledge base."""
import asyncio
import importlib.util
import json
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]


def test_triage_game_content_is_up_to_date():
    spec = importlib.util.spec_from_file_location('build_triage_game', ROOT / 'ai-service/scripts/build-triage-game.py')
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    rebuilt = asyncio.run(module.build())
    stored = json.loads((ROOT / 'contracts/game/triage-game.v1.json').read_text(encoding='utf-8'))
    rebuilt.pop('version'), stored.pop('version')
    assert rebuilt == stored, 'contracts/game/triage-game.v1.json is out of date: run scripts/build-triage-game.py'
    assert stored['ai_outside_answer_range'] == []
