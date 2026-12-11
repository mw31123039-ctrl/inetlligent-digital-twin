"""Paraphrase (metamorphic) evaluation: the same complaint in other words must get the same answer.

Usage (from ai-service/):  python scripts/evaluate-paraphrases.py [--local-lm humantwin-extract:v0] [--label NAME]

Reads every research/clinical-eval/paraphrases/*.jsonl line ({"set", "case", "locale", "style", "text"}), puts the
rewrite in place of the case's complaint and runs the same simulated interview as evaluate-clinical.py (the scripted
patient answers every later question from the case's truth). Each rewrite is compared with the original wording:

- same urgency as the original wording (the metamorphic relation);
- safety against the case's own expectations: urgent cases still reach their minimum urgency, benign ones never pass
  their maximum;
- same first explanation as the original wording;
- facts recognised in the first message (symptoms, timing, triggers): which the rewrite lost or gained; lost symptoms
  are the list of vocabulary gaps.

The rewrites were written by language models from the case files only (not from the vocabulary) and have not been
reviewed by native speakers: a failure is either an engine gap or a rewrite that changed the meaning, and needs a look.
Synthetic, not clinical accuracy.
"""
import argparse
import asyncio
import copy
import importlib.util
import json
import statistics
import sys
from collections import Counter, defaultdict
from datetime import date
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
sys.path.insert(0, str(ROOT / 'ai-service'))
from app.clinical.engine import ENGINE_VERSION, LEVELS, Engine  # noqa: E402
from app.clinical.kb import load_kb  # noqa: E402

EVAL = ROOT / 'research/clinical-eval'
FIELDS = {'set', 'case', 'locale', 'style', 'text'}


def load_evaluator():
    spec = importlib.util.spec_from_file_location('evaluate_clinical', ROOT / 'ai-service/scripts/evaluate-clinical.py')
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    return module


def load_rewrites(folder, profiles):
    rows, problems = [], []
    for path in sorted(Path(folder).glob('*.jsonl')):
        for number, line in enumerate(path.read_text(encoding='utf-8').splitlines(), 1):
            if not line.strip():
                continue
            try:
                row = json.loads(line)
            except json.JSONDecodeError as error:
                problems.append(f'{path.name}:{number}: {error}')
                continue
            profile = profiles.get((row.get('set'), row.get('case')))
            if set(row) != FIELDS or not profile or row['locale'] not in profile['complaint'] or not row['text'].strip():
                problems.append(f'{path.name}:{number}: unknown case, locale or fields')
                continue
            rows.append({**row, 'file': path.name})
    return rows, problems


def first_message_facts(history):
    """Facts recorded after the complaint turn, (kind, key, value, status), from the vocabulary or a guarded model."""
    after = history[1] if len(history) > 1 else history[0]
    return {(f.kind, f.key, f.value, f.status) for f in after.patient_facts if f.provenance != 'patient_memory'}


def symptoms(facts):
    return {fact for fact in facts if fact[0] == 'symptom'}


def top(assessment):
    return assessment.possible_explanations[0].condition_id if assessment.possible_explanations else None


def rate(successes, n):
    return {'rate': round(successes / n, 3) if n else None, 'successes': successes, 'n': n}


async def main():
    parser = argparse.ArgumentParser()
    parser.add_argument('--dir', default=str(EVAL / 'paraphrases'))
    parser.add_argument('--out', default=str(EVAL))
    parser.add_argument('--label', default='')
    parser.add_argument('--local-lm', default='', metavar='MODEL', help='also extract with a local Ollama model (guarded, see Engine._augment_with_language_model)')
    parser.add_argument('--lm-prompt', default='trained', choices=['guided', 'trained'])
    parser.add_argument('--limit', type=int, default=0, help='only the first N rewrites (quick checks)')
    args = parser.parse_args()

    evaluator = load_evaluator()
    kb = load_kb()
    profiles, versions = {}, {}
    for name in ('cases.v1.json', 'heldout.v1.json', 'heldout.v2.json', 'heldout.v3.json'):
        data = json.loads((EVAL / name).read_text(encoding='utf-8'))
        versions[name] = data['version']
        for profile in data['profiles']:
            profiles[(name, profile['id'])] = profile
    rewrites, problems = load_rewrites(args.dir, profiles)
    if args.limit:
        rewrites = rewrites[:args.limit]
    if args.local_lm:
        from app.clinical.language_model import GuidedExtractionModel
        from app.local_llm import LocalModel
        llm = LocalModel('http://127.0.0.1:11434', args.local_lm, timeout=120)
        await llm.warm()
        engine = Engine(language_model=GuidedExtractionModel(llm, kb, trained=args.lm_prompt == 'trained'))
    else:
        engine = Engine()

    originals = {}
    for key in sorted({(r['set'], r['case'], r['locale']) for r in rewrites}):
        profile = profiles[key[:2]]
        history, _, _ = await evaluator.run_v2(engine, profile, key[2])
        originals[key] = {'level': history[-1].urgency.level, 'top': top(history[-1]), 'facts': first_message_facts(history)}

    rows, latencies = [], []
    for rewrite in rewrites:
        key = (rewrite['set'], rewrite['case'], rewrite['locale'])
        profile = copy.deepcopy(profiles[key[:2]])
        profile['complaint'] = {rewrite['locale']: rewrite['text']}
        history, asked, timings = await evaluator.run_v2(engine, profile, rewrite['locale'])
        latencies.extend(timings)
        final, original = history[-1], originals[key]
        expect = profile['expect']
        facts = first_message_facts(history)
        rows.append({
            **{k: rewrite[k] for k in ('set', 'case', 'locale', 'style', 'text')},
            'original_level': original['level'], 'level': final.urgency.level,
            'same_level': final.urgency.level == original['level'],
            'missed_urgent': bool(expect.get('min_urgency')) and LEVELS[final.urgency.level] < LEVELS[expect['min_urgency']],
            'over_escalated': bool(expect.get('max_urgency')) and LEVELS[final.urgency.level] > LEVELS[expect['max_urgency']],
            'original_top': original['top'], 'top': top(final),
            'lost': sorted(original['facts'] - facts), 'gained': sorted(facts - original['facts']),
            'symptoms_kept': len(symptoms(original['facts']) & facts), 'symptoms_before': len(symptoms(original['facts'])),
            'questions': len(asked),
        })

    def summary(items):
        urgent = [r for r in items if profiles[(r['set'], r['case'])]['expect'].get('min_urgency')]
        benign = [r for r in items if profiles[(r['set'], r['case'])]['expect'].get('max_urgency')]
        explained = [r for r in items if r['original_top']]
        found, total = sum(r['symptoms_kept'] for r in items), sum(r['symptoms_before'] for r in items)
        return {'rewrites': len(items), 'same_urgency': rate(sum(r['same_level'] for r in items), len(items)),
                'urgent_still_reached': rate(sum(not r['missed_urgent'] for r in urgent), len(urgent)),
                'benign_not_over_escalated': rate(sum(not r['over_escalated'] for r in benign), len(benign)),
                'same_first_explanation': rate(sum(r['top'] == r['original_top'] for r in explained), len(explained)),
                'first_message_symptoms_kept': rate(found, total)}

    by = lambda field: {value: summary([r for r in rows if r[field] == value]) for value in sorted({r[field] for r in rows})}
    lost = Counter((r['locale'], kind, key, status) for r in rows for kind, key, _, status in r['lost'] if kind == 'symptom')
    examples = defaultdict(list)
    for r in rows:
        for kind, key, _, status in r['lost']:
            if kind == 'symptom' and len(examples[(r['locale'], kind, key, status)]) < 3:
                examples[(r['locale'], kind, key, status)].append(r['text'])
    latencies.sort()
    report = {
        'generated_on': date.today().isoformat(), 'engine_version': ENGINE_VERSION, 'knowledge_version': kb.knowledge['version'],
        'symptoms_version': kb.symptoms_doc['version'], 'language_model': args.local_lm or None, 'cases_versions': versions,
        'interpretation': 'Model-written rewrites of synthetic developer-written cases, not reviewed by native speakers. '
                          'A failure is an engine gap or a rewrite that changed the meaning. Not clinical accuracy.',
        'input_problems': problems, 'overall': summary(rows), 'by_locale': by('locale'), 'by_style': by('style'), 'by_set': by('set'),
        'latency_ms_per_turn': {'p50': round(statistics.median(latencies), 2), 'p95': round(latencies[int(.95 * (len(latencies) - 1))], 2)} if latencies else None,
        'safety_failures': [r for r in rows if r['missed_urgent'] or r['over_escalated']],
        'vocabulary_gaps': [{'locale': locale, 'symptom': key, 'status': status, 'lost_in': n, 'examples': examples[(locale, kind, key, status)]}
                            for (locale, kind, key, status), n in lost.most_common()],
        'rows': rows,
    }
    out = Path(args.out)
    out.mkdir(parents=True, exist_ok=True)
    name = f"results-{date.today().isoformat()}-paraphrases{('-' + args.label) if args.label else ''}.json"
    (out / name).write_text(json.dumps(report, ensure_ascii=False, indent=1) + '\n', encoding='utf-8')
    print(json.dumps({'file': name, 'input_problems': len(problems), 'overall': report['overall'], 'by_locale': report['by_locale'],
                      'safety_failures': len(report['safety_failures'])}, ensure_ascii=False, indent=1))


if __name__ == '__main__':
    asyncio.run(main())
