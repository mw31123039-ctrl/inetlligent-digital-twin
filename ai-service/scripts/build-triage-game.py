"""Build the "Beat the Triage" game content from the real clinical engine.

Usage (from ai-service/):  python scripts/build-triage-game.py [--check]

Each round is a synthetic development case from research/clinical-eval/cases.v1.json (never the held-out sets).
For every story language the deterministic clinical engine runs the same simulated interview as
evaluate-clinical.py, and its final urgency, rule reasons and question count are recorded, so the game shows what
the AI actually decided. The answer key is independent of the engine's run: the urgency of the case's authored
red flags or of its intended condition's pathway in the knowledge base (draft, NHS-sourced, not clinician-reviewed).
Symptom spans found in each story are stored for highlighting and as a parity fixture for the browser matcher.

--check rebuilds in memory and fails if contracts/game/triage-game.v1.json is out of date.
"""
import argparse
import asyncio
import importlib.util
import json
import sys
from datetime import date
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
sys.path.insert(0, str(ROOT / 'ai-service'))

from app.clinical.engine import ENGINE_VERSION, Engine  # noqa: E402
from app.clinical.extract import extract  # noqa: E402
from app.clinical.kb import load_kb  # noqa: E402

CASES = ROOT / 'research/clinical-eval/cases.v1.json'
OUTPUT = ROOT / 'contracts/game/triage-game.v1.json'
LEVELS = ['routine', 'soon', 'same_day', 'emergency']
REGION = {'body.eyes': 'eyes', 'body.head': 'head', 'body.mouth': 'head', 'body.neck': 'head', 'body.ears': 'head', 'body.chest': 'chest',
          'body.abdomen': 'abdomen', 'body.back': 'chest', 'body.arms': 'arms', 'body.legs': 'legs', 'body.skin': 'arms'}
LOCALES = ('en', 'ar', 'ckb')


def load_evaluator():
    spec = importlib.util.spec_from_file_location('evaluate_clinical', ROOT / 'ai-service/scripts/evaluate-clinical.py')
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    return module


def game_level(level):
    """The engine's 'not_established' means no warning sign was found: the game's lowest level."""
    return level if level in LEVELS else 'routine'


def satisfied(kb, group, truth, anatomy):
    """One `when` group of a red flag ('sym:a|sym:b@body.eyes', 'attr:duration>=504'), checked against the authored truth only."""
    for option in group.split('|'):
        if option.startswith('sym:'):
            symptom, _, place = option[4:].partition('@')
            if symptom in truth.get('present', []) and (not place or kb.within(anatomy, place.split('!')[0])):
                return True
        if option.startswith('attr:duration>='):
            if truth.get('duration') is not None and truth['duration'] >= float(option.split('>=')[1]):
                return True
        elif option.startswith('attr:') and '=' in option and '>=' not in option:
            name, value = option[5:].split('=')
            if str(truth.get(name)) == value:
                return True
    return False


def authored_flags(kb, knowledge, truth, level, anatomy):
    """Knowledge-base red flags that the authored truth meets at the given urgency (independent of any engine run)."""
    return [rule for rule in kb.red_flags.values() if knowledge['pathways'][rule['pathway']]['urgency'] == level
            and (not rule['scope'] or any(kb.within(anatomy, scope) for scope in rule['scope']))
            and not any(g.startswith('!') for g in rule['when']) and all(satisfied(kb, g, truth, anatomy) for g in rule['when'])]


def answer_key(kb, knowledge, profile):
    expect, truth = profile['expect'], profile['truth']
    pathways = knowledge['pathways']
    flags = [kb.red_flags[f] for f in truth.get('red_flags', []) if f in kb.red_flags]
    if not flags and expect.get('min_urgency'):
        flags = authored_flags(kb, knowledge, truth, expect['min_urgency'], profile['anatomy'])
    if flags:
        best = max((pathways[f['pathway']]['urgency'] for f in flags), key=LEVELS.index)
        strongest = max(flags, key=lambda f: LEVELS.index(pathways[f['pathway']]['urgency']))
        low = expect.get('min_urgency', best)
        return {'best': best, 'min': low if LEVELS.index(low) <= LEVELS.index(best) else best, 'max': expect.get('max_urgency', 'emergency'), 'basis': 'red_flag',
                'rule_ids': [f['id'] for f in flags], 'explanation': strongest['reason'], 'pathway': pathways[strongest['pathway']]['label']}
    intended = expect.get('intended') or expect.get('intended_any_or_withheld') or []
    condition = kb.conditions_by_id.get(intended[0]) if intended else None
    if condition is None and not expect.get('min_urgency'):
        return None
    if expect.get('min_urgency'):
        best = expect['min_urgency']
        top = expect.get('max_urgency', 'emergency')
        pathway = pathways[condition['pathway']] if condition and pathways[condition['pathway']]['urgency'] == best else None
        explanation = ({lang: f"{condition['name'][lang]}: {pathway['label'][lang]}" for lang in LOCALES} if pathway and condition else None)
        return {'best': best, 'min': best, 'max': top, 'basis': 'authored_minimum', 'rule_ids': [], 'explanation': explanation,
                'pathway': pathway['label'] if pathway else None}
    pathway = pathways[condition['pathway']]
    best = pathway['urgency'] if pathway['urgency'] in LEVELS else 'routine'
    top = expect.get('max_urgency', best)
    if LEVELS.index(top) < LEVELS.index(best):
        top = best
    return {'best': best, 'min': 'routine', 'max': top, 'basis': 'condition_pathway', 'rule_ids': [], 'condition_id': condition['id'],
            'explanation': {lang: f"{condition['name'][lang]}: {pathway['label'][lang]}" for lang in LOCALES}, 'pathway': pathway['label']}


def found_symptoms(kb, text):
    seen, out = set(), []
    for item in extract(kb, text):
        if item.kind != 'symptom':
            continue
        key = (item.key, item.status, item.temporal, item.start, item.end)
        if key in seen:
            continue
        seen.add(key)
        out.append({'id': item.key, 'status': item.status, 'temporal': item.temporal, 'start': item.start, 'end': item.end})
    return sorted(out, key=lambda f: (f['start'], f['end'], f['id']))


async def build():
    evaluator = load_evaluator()
    kb = load_kb()
    knowledge = json.loads((ROOT / 'contracts/clinical/knowledge.v1.json').read_text(encoding='utf-8'))
    symptoms_doc = json.loads((ROOT / 'contracts/clinical/symptoms.v1.json').read_text(encoding='utf-8'))
    data = json.loads(CASES.read_text(encoding='utf-8'))
    engine = Engine()
    cases, skipped, disagreements = [], [], []
    for profile in data['profiles']:
        if profile['expect'].get('comment') or profile['expect'].get('no_explanations'):
            skipped.append(profile['id'])
            continue
        key = answer_key(kb, knowledge, profile)
        if key is None:
            skipped.append(profile['id'])
            continue
        stories = {}
        for locale, text in profile['complaint'].items():
            history, asked, _ = await evaluator.run_v2(engine, profile, locale)
            final = history[-1]
            level = game_level(final.urgency.level)
            first = evaluator.first_urgent_turn(history)
            stories[locale] = {
                'text': text,
                'found': found_symptoms(kb, text),
                'ai': {'level': level, 'engine_level': final.urgency.level, 'rule_ids': [r.rule_id for r in final.urgency.reasons],
                       'reasons': [r.text for r in final.urgency.reasons][:3], 'pathway_label': final.urgency.pathway_label,
                       'explanations': [e.name for e in final.possible_explanations][:3], 'questions': len(asked),
                       'flagged_from_story': first == 1},
            }
            if not (LEVELS.index(key['min']) <= LEVELS.index(level) <= LEVELS.index(key['max'])):
                disagreements.append({'case': profile['id'], 'locale': locale, 'ai': level, 'expected': f"{key['min']}..{key['max']}"})
        region_id = kb.region(profile['anatomy']) or profile['anatomy']
        cases.append({'id': profile['id'], 'anatomy': profile['anatomy'], 'region': REGION.get(region_id, 'body'),
                      'anatomy_label': {lang: kb.label(profile['anatomy'], lang) for lang in LOCALES}, 'answer': key, 'stories': stories})
    document = {
        'schema_version': 'humantwin-triage-game-v1',
        'version': f'triage-game-{date.today().isoformat()}.1',
        'generated_by': 'ai-service/scripts/build-triage-game.py',
        'status': 'Educational game. Synthetic developer-written stories; the answer key comes from the draft knowledge base '
                  '(NHS-sourced rules, not clinician-reviewed). Not medical advice.',
        'engine_version': ENGINE_VERSION,
        'knowledge_version': knowledge['version'],
        'symptoms_version': symptoms_doc['version'],
        'cases_version': data['version'],
        'levels': LEVELS,
        'skipped_cases': skipped,
        'ai_outside_answer_range': disagreements,
        'cases': cases,
    }
    return document


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument('--check', action='store_true')
    args = parser.parse_args()
    document = asyncio.run(build())
    text = json.dumps(document, ensure_ascii=False, indent=1) + '\n'
    if args.check:
        current = OUTPUT.read_text(encoding='utf-8') if OUTPUT.exists() else ''
        strip = lambda raw: {k: v for k, v in json.loads(raw).items() if k != 'version'} if raw else None
        if strip(current) != strip(text):
            raise SystemExit('contracts/game/triage-game.v1.json is out of date: run scripts/build-triage-game.py')
        print('triage game content is up to date')
        return
    OUTPUT.parent.mkdir(parents=True, exist_ok=True)
    OUTPUT.write_text(text, encoding='utf-8')
    stories = sum(len(c['stories']) for c in document['cases'])
    print(json.dumps({'cases': len(document['cases']), 'stories': stories, 'skipped': document['skipped_cases'],
                      'ai_outside_answer_range': document['ai_outside_answer_range']}, ensure_ascii=False, indent=1))


if __name__ == '__main__':
    main()
