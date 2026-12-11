"""Fast check of a closed-vocabulary extraction model on single patient messages (no conversation).

Usage (from ai-service/, Ollama running):
  python scripts/evaluate-extraction.py --model qwen3:8b --prompt v1 [--cases ../research/clinical-eval/cases.v1.json]

Labels. A profile with a "stated" answer key (written with research/clinical-lm/LABEL_GUIDE.md) uses it for every
language. Otherwise, for every case complaint, the built-in extractor is run on the English version; a symptom it finds is a
label when the case's authored truth agrees (present) or when it is stated as absent. The Arabic and Sorani
versions of the same complaint share those labels, so the model is asked to recover in Arabic and Sorani what the
vocabulary finds in English. Cases without an English complaint are skipped.

Measures (per language and overall):
  found      labelled present symptoms the model proposed as present (recall)
  invented   present proposals that are not in the case truth at all (false alarms; the safety-relevant error)
  invented_warning  invented symptoms that can fire a warning-sign rule
  wrong_status      labelled present proposed absent, or labelled absent proposed present
  bad_quote  proposals whose quote is not an exact substring of the message (the engine drops these)
  ms         time per message
Nothing here measures clinical accuracy; the cases are synthetic and developer-written.
"""
import argparse
import asyncio
import json
import statistics
import sys
import time
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
sys.path.insert(0, str(ROOT / 'ai-service'))
from app.clinical.extract import extract  # noqa: E402
from app.clinical.kb import load_kb  # noqa: E402
from app.clinical.schemas import Message  # noqa: E402


def warning_symptoms(kb):
    ids = set()
    for rule in kb.knowledge['red_flags']:
        for condition in rule.get('when', []):
            if isinstance(condition, str) and condition.startswith('sym:'):
                ids.add(condition[4:])
    return ids


def labels_for(kb, profile):
    truth = set(profile['truth'].get('present', []))
    if profile.get('stated'):  # an authored answer key (heldout.v3 onwards) for every language of the complaint
        present, absent = set(profile['stated']['present']), set(profile['stated'].get('absent', []))
        return present, absent, truth | present
    english = profile['complaint'].get('en')
    if not english:
        return None
    present, absent = set(), set()
    for finding in extract(kb, english):
        if finding.kind != 'symptom':
            continue
        if finding.status == 'present' and finding.key in truth:
            present.add(finding.key)
        elif finding.status == 'absent':
            absent.add(finding.key)
    return present, absent, truth


class BuiltIn:
    """The app's own vocabulary extractor, scored the same way (no language model)."""
    prompt_version = 'built-in'

    def __init__(self, kb):
        self.kb = kb

    async def extract(self, messages, allowed, context=None):
        return [{'message_id': m.id, 'symptom_id': f.key, 'status': f.status, 'quote': m.text[f.start:f.end]}
                for m in messages for f in extract(self.kb, m.text) if f.kind == 'symptom' and f.status in ('present', 'absent')]

    async def warm(self):
        pass

    async def close(self):
        pass


def build_model(name, prompt):
    if prompt == 'builtin':
        model = BuiltIn(load_kb())
        return model, model
    from app.local_llm import LocalModel
    llm = LocalModel('http://127.0.0.1:11434', name, timeout=180)
    if prompt == 'v1':
        from app.clinical.language_model import LocalExtractionModel
        return llm, LocalExtractionModel(llm)
    from app.clinical.language_model import GuidedExtractionModel
    return llm, GuidedExtractionModel(llm, load_kb(), trained=prompt == 'trained')


async def main():
    parser = argparse.ArgumentParser()
    parser.add_argument('--model', default='qwen3:8b')
    parser.add_argument('--prompt', default='v1', choices=['v1', 'guided', 'trained', 'builtin'])
    parser.add_argument('--cases', default=str(ROOT / 'research/clinical-eval/cases.v1.json'))
    parser.add_argument('--out', default='')
    parser.add_argument('--limit', type=int, default=0)
    parser.add_argument('--combine', action='store_true', help='score what the app would use: the built-in extractor plus the model\'s '
                        'proposals for symptoms the built-in one did not find (as the engine merges them)')
    args = parser.parse_args()
    kb = load_kb()
    warn = warning_symptoms(kb)
    llm, model = build_model(args.model, args.prompt)
    builtin = BuiltIn(kb)
    await llm.warm()
    data = json.loads(Path(args.cases).read_text(encoding='utf-8'))
    rows = []
    profiles = [p for p in data['profiles'] if p.get('stated') or p['complaint'].get('en')]
    if args.limit:
        profiles = profiles[:args.limit]
    for profile in profiles:
        present, absent, truth = labels_for(kb, profile)
        for locale, text in profile['complaint'].items():
            message = Message(id='u0', role='user', text=text)
            started = time.perf_counter()
            try:
                proposals = await model.extract([message], sorted(kb.symptoms), context={'anatomy': profile['anatomy'], 'locale': locale})
            except TypeError:
                proposals = await model.extract([message], sorted(kb.symptoms))
            except Exception as error:  # a failed call counts as no proposals
                proposals = []
                print('  error', profile['id'], locale, type(error).__name__)
            ms = (time.perf_counter() - started) * 1000
            if args.combine:
                own = await builtin.extract([message], [])
                known = {p['symptom_id'] for p in own}
                proposals = own + [p for p in proposals if p.get('symptom_id') not in known]
            valid = [p for p in proposals if p.get('symptom_id') in kb.symptoms and p.get('quote') and p['quote'] in text]
            said_present = {p['symptom_id'] for p in valid if p['status'] == 'present'}
            said_absent = {p['symptom_id'] for p in valid if p['status'] == 'absent'}
            invented = sorted(said_present - truth)
            rows.append({'id': profile['id'], 'locale': locale, 'text': text, 'labels_present': sorted(present), 'labels_absent': sorted(absent),
                         'proposed_present': sorted(said_present), 'proposed_absent': sorted(said_absent),
                         'found': len(present & said_present), 'labelled': len(present), 'invented': invented,
                         'invented_warning': sorted(set(invented) & warn),
                         'wrong_status': len(present & said_absent) + len(absent & said_present),
                         'denials_found': len(absent & said_absent), 'denials': len(absent),
                         'bad_quote': len(proposals) - len(valid), 'ms': round(ms, 1)})
            print(f"{profile['id']:<28} {locale:<3} found {len(present & said_present)}/{len(present)}  invented {invented or '-'}  {ms:6.0f} ms")

    def summary(selected):
        labelled = sum(r['labelled'] for r in selected)
        return {'messages': len(selected), 'found': sum(r['found'] for r in selected), 'labelled': labelled,
                'recall': round(sum(r['found'] for r in selected) / labelled, 3) if labelled else None,
                'invented': sum(len(r['invented']) for r in selected), 'messages_with_invented': sum(1 for r in selected if r['invented']),
                'invented_warning': sum(len(r['invented_warning']) for r in selected), 'wrong_status': sum(r['wrong_status'] for r in selected),
                'denials_found': sum(r['denials_found'] for r in selected), 'denials': sum(r['denials'] for r in selected),
                'bad_quote': sum(r['bad_quote'] for r in selected), 'ms_median': round(statistics.median(r['ms'] for r in selected), 1) if selected else None}

    result = {'model': args.model, 'prompt': args.prompt, 'combined_with_builtin': args.combine, 'prompt_version': getattr(model, 'prompt_version', None), 'cases': Path(args.cases).name,
              'overall': summary(rows), 'by_locale': {locale: summary([r for r in rows if r['locale'] == locale]) for locale in ('en', 'ar', 'ckb')}, 'rows': rows}
    print(json.dumps({k: result[k] for k in ('model', 'prompt', 'overall', 'by_locale')}, indent=1, ensure_ascii=False))
    if args.out:
        Path(args.out).parent.mkdir(parents=True, exist_ok=True)
        Path(args.out).write_text(json.dumps(result, indent=1, ensure_ascii=False), encoding='utf-8')
    await llm.close()


if __name__ == '__main__':
    asyncio.run(main())
