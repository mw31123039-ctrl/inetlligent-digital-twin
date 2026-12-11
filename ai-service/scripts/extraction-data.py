"""Training data for the local symptom-extraction model (the "zero to hero" project, research/clinical-lm/).

  python scripts/extraction-data.py spec    writes research/clinical-lm/spec.json: every symptom id with its meaning in
                                            en/ar/ckb, warning flag and vocabulary examples, plus the interview's real
                                            question texts. Data writers work from this file and the label guide only.
  python scripts/extraction-data.py build   checks every authored example (research/clinical-lm/data/*.jsonl), drops any
                                            that is close to an evaluation case, and writes the chat-formatted
                                            train/validation files to ai-service/training-data/clinical-extraction/.
  python scripts/extraction-data.py check FILES   format check for data writers.

Only hand-written examples are used: sentences composed from the vocabulary patterns were tried and dropped, because
context-free fragments (a bare "burns" labelled as gritty eyes) teach the wrong habits.

An authored example is one JSON line:
  {"lang": "en|ar|ckb", "question": "optional text the app asked", "text": "what the patient wrote",
   "items": [{"symptom_id": "...", "status": "present|absent", "quote": "exact words from text"}]}

The evaluation files (research/clinical-eval/*.json) are read only to *remove* overlapping examples; they are never
used as training text.
"""
import argparse
import hashlib
import json
import random
import re
import sys
from collections import Counter
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
sys.path.insert(0, str(ROOT / 'ai-service'))
from app.clinical import i18n  # noqa: E402
from app.clinical.kb import load_kb  # noqa: E402
from app.clinical.language_model import COMPACT_RULES, glossary  # noqa: E402

LAB = ROOT / 'research/clinical-lm'
OUT = ROOT / 'ai-service/training-data/clinical-extraction'
EVAL_FILES = sorted((ROOT / 'research/clinical-eval').glob('*.json'))
LANGS = ('en', 'ar', 'ckb')


def question_texts(kb):
    """The texts the interview really asks, per language (symptom questions filled with each symptom's label)."""
    out = {lang: [] for lang in LANGS}
    questions = kb.knowledge['questions']
    skip = {'clarify', 'laterality', 'memory'}
    for name, q in questions.items():
        if name in skip:
            continue
        for lang in LANGS:
            if name == 'symptom':
                out[lang].extend(q['text'][lang].format(label=s['label'][lang]) for s in kb.symptoms.values())
            else:
                out[lang].append(q['text'][lang])
    regions = [node_id for node_id in kb.anatomy if node_id.startswith('body.')]
    for lang in LANGS:
        out[lang].extend(i18n.t('complaint', lang, anatomy=kb.label(r, lang)) for r in regions)
    return out


def write_spec():
    kb = load_kb()
    doc = kb.symptoms_doc
    groups = {s['id']: s['group'] for s in doc['symptoms']}
    kinds = {s['id']: s['kind'] for s in doc['symptoms']}
    symptoms = []
    for entry in glossary(kb):
        symptoms.append({'id': entry['id'], 'group': groups[entry['id']], 'kind': kinds[entry['id']], 'warning': bool(entry.get('warning')),
                         'meaning': entry['meaning'], 'vocabulary_examples': entry['examples']})
    spec = {'about': 'Closed symptom list for the extraction model. Meanings and vocabulary come from contracts/clinical/symptoms.v1.json. '
                     '"warning": true marks symptoms that can trigger an urgent-care rule; label them only when stated plainly.',
            'symptoms': symptoms, 'questions': question_texts(kb)}
    LAB.mkdir(parents=True, exist_ok=True)
    (LAB / 'spec.json').write_text(json.dumps(spec, ensure_ascii=False, indent=1), encoding='utf-8')
    print('wrote', LAB / 'spec.json', len(symptoms), 'symptoms', {k: len(v) for k, v in spec['questions'].items()}, 'questions')


# ----------------------------------------------------------------------------------------------- evaluation overlap
def normalise(text):
    text = text.lower()
    text = re.sub(r'[ً-ْـ]', '', text)  # Arabic diacritics and tatweel
    text = re.sub(r'[^\w\s]', ' ', text)
    return ' '.join(text.split())


def shingles(text, n=4):
    words = normalise(text).split()
    if len(words) < n:
        return {' '.join(words)} if words else set()
    return {' '.join(words[i:i + n]) for i in range(len(words) - n + 1)}


def evaluation_texts():
    texts = []
    for path in EVAL_FILES:
        try:
            data = json.loads(path.read_text(encoding='utf-8'))
        except (json.JSONDecodeError, UnicodeDecodeError):
            continue
        for profile in data.get('profiles', []) if isinstance(data, dict) else []:
            texts.extend(t for t in profile.get('complaint', {}).values() if t)
    return texts


class OverlapGuard:
    """Rejects a training text that shares a 4-word run with an evaluation complaint, or is a near copy of one."""

    def __init__(self, texts):
        self.grams = set()
        self.whole = []
        for text in texts:
            self.grams |= shingles(text)
            self.whole.append(set(normalise(text).split()))

    def too_close(self, text):
        if shingles(text) & self.grams:
            return True
        words = set(normalise(text).split())
        return any(words and len(words & other) / len(words | other) > 0.6 for other in self.whole)


# ----------------------------------------------------------------------------------------------- authored examples
def load_authored(kb, guard):
    kept, problems = [], Counter()
    seen = set()
    for path in sorted((LAB / 'data').glob('*.jsonl')):
        for number, line in enumerate(path.read_text(encoding='utf-8').splitlines(), 1):
            line = line.strip()
            if not line:
                continue
            try:
                ex = json.loads(line)
            except json.JSONDecodeError:
                problems['not json'] += 1
                continue
            text, lang = ex.get('text', ''), ex.get('lang')
            if lang not in LANGS or not text or len(text) > 600:
                problems['bad lang/text'] += 1
                continue
            items = ex.get('items', [])
            ok = True
            for item in items:
                if item.get('symptom_id') not in kb.symptoms or item.get('status') not in ('present', 'absent'):
                    problems['unknown id/status'] += 1
                    ok = False
                elif not item.get('quote') or item['quote'] not in text or len(item['quote']) < 2:
                    problems['quote not in text'] += 1
                    ok = False
            pairs = [(i.get('symptom_id'), i.get('status')) for i in items]
            if len(set(i.get('symptom_id') for i in items)) != len(items):
                problems['symptom twice'] += 1
                ok = False
            if not ok:
                continue
            key = normalise(text) + '|' + (ex.get('question') or '')
            if key in seen:
                problems['duplicate'] += 1
                continue
            seen.add(key)
            if guard.too_close(text):
                problems['close to evaluation case'] += 1
                continue
            kept.append({'lang': lang, 'question': ex.get('question') or None, 'text': text,
                         'items': [{'symptom_id': s, 'status': st, 'quote': i['quote']} for (s, st), i in zip(pairs, items)],
                         'source': path.stem})
    return kept, problems


def glossary_examples(kb):
    """Each symptom's own name in English, Arabic and Sorani as a message, ticked with its id: ties every id to its
    meaning in all three languages (the trained model does not see the glossary in its prompt). Training only."""
    return [{'lang': lang, 'question': None, 'text': s['label'][lang], 'source': 'glossary',
             'items': [{'symptom_id': symptom_id, 'status': 'present', 'quote': s['label'][lang]}]}
            for symptom_id, s in sorted(kb.symptoms.items()) for lang in LANGS]


# ----------------------------------------------------------------------------------------------- chat format
def message_id(rng):
    return rng.choice([f'u{rng.randint(0, 12)}', f'm{rng.randint(1, 40)}', 'msg-' + hashlib.sha1(str(rng.random()).encode()).hexdigest()[:8]])


def to_chat(batch, rng):
    """One training conversation: 1-3 patient messages in, the proposals out, in the deployed prompt format."""
    payload, answer = [], []
    for ex in batch:
        mid = message_id(rng)
        while any(m['id'] == mid for m in payload):
            mid = message_id(rng)
        entry = {'id': mid}
        if ex.get('question'):
            entry['question'] = ex['question']
        entry['text'] = ex['text']
        payload.append(entry)
        answer.extend({'message_id': mid, 'symptom_id': i['symptom_id'], 'status': i['status'], 'quote': i['quote']} for i in ex['items'])
    return {'messages': [{'role': 'system', 'content': COMPACT_RULES},
                         {'role': 'user', 'content': json.dumps({'messages': payload}, ensure_ascii=False)},
                         {'role': 'assistant', 'content': json.dumps({'items': answer}, ensure_ascii=False)}],
            'langs': sorted({ex['lang'] for ex in batch}), 'sources': sorted({ex['source'] for ex in batch})}


def build(seed, val_share):
    kb = load_kb()
    rng = random.Random(seed)
    guard = OverlapGuard(evaluation_texts())
    authored, problems = load_authored(kb, guard)
    print('authored kept', len(authored), 'dropped', dict(problems))
    rng.shuffle(authored)
    n_val = max(1, int(len(authored) * val_share))
    glossary_rows = [g for g in glossary_examples(kb) if not guard.too_close(g['text'])]
    val_examples, train_examples = authored[:n_val], authored[n_val:] + glossary_rows
    rng.shuffle(train_examples)

    def batches(examples, multi_share):
        out, i = [], 0
        while i < len(examples):
            size = rng.choice([2, 3]) if rng.random() < multi_share else 1
            out.append(to_chat(examples[i:i + size], rng))
            i += size
        return out

    train = batches(train_examples, 0.15)
    val = [to_chat([ex], rng) for ex in val_examples]
    OUT.mkdir(parents=True, exist_ok=True)
    for name, rows in (('train', train), ('val', val)):
        with open(OUT / f'{name}.jsonl', 'w', encoding='utf-8') as fh:
            for row in rows:
                fh.write(json.dumps(row, ensure_ascii=False) + '\n')
    counts = Counter(i['symptom_id'] for ex in authored for i in ex['items'] if i['status'] == 'present')
    missing = sorted(set(kb.symptoms) - set(counts))
    stats = {'authored': len(authored), 'glossary': len(glossary_rows), 'train_conversations': len(train), 'val_conversations': len(val),
             'authored_by_lang': dict(Counter(ex['lang'] for ex in authored)), 'authored_empty': sum(1 for ex in authored if not ex['items']),
             'authored_absent_items': sum(1 for ex in authored for i in ex['items'] if i['status'] == 'absent'),
             'authored_with_question': sum(1 for ex in authored if ex['question']), 'symptoms_without_authored_example': missing,
             'least_covered': counts.most_common()[-10:], 'dropped': dict(problems)}
    (OUT / 'stats.json').write_text(json.dumps(stats, ensure_ascii=False, indent=1), encoding='utf-8')
    print(json.dumps(stats, ensure_ascii=False, indent=1))


def check(paths):
    """Format check for data writers: ids, statuses, exact quotes. Prints line numbers of problems."""
    kb = load_kb()
    for path in paths:
        bad, total, ticks = [], 0, Counter()
        for number, line in enumerate(Path(path).read_text(encoding='utf-8').splitlines(), 1):
            if not line.strip():
                continue
            total += 1
            try:
                ex = json.loads(line)
            except json.JSONDecodeError as error:
                bad.append(f'line {number}: not JSON ({error.msg})')
                continue
            if ex.get('lang') not in LANGS or not ex.get('text'):
                bad.append(f'line {number}: lang must be en/ar/ckb and text non-empty')
            ids = [i.get('symptom_id') for i in ex.get('items', [])]
            if len(ids) != len(set(ids)):
                bad.append(f'line {number}: a symptom is ticked twice')
            for item in ex.get('items', []):
                if item.get('symptom_id') not in kb.symptoms:
                    bad.append(f'line {number}: unknown symptom_id {item.get("symptom_id")!r}')
                if item.get('status') not in ('present', 'absent'):
                    bad.append(f'line {number}: status must be present/absent')
                if not item.get('quote') or item['quote'] not in ex.get('text', ''):
                    bad.append(f'line {number}: quote {item.get("quote")!r} is not an exact substring of text')
                ticks[(item.get('symptom_id'), item.get('status'))] += 1
        print(f'{path}: {total} examples, {len(bad)} problems')
        for problem in bad[:40]:
            print('  ', problem)


if __name__ == '__main__':
    parser = argparse.ArgumentParser()
    parser.add_argument('command', choices=['spec', 'build', 'check'])
    parser.add_argument('files', nargs='*')
    parser.add_argument('--seed', type=int, default=7)
    parser.add_argument('--val-share', type=float, default=0.08)
    args = parser.parse_args()
    if args.command == 'spec':
        write_spec()
    elif args.command == 'check':
        check(args.files)
    else:
        build(args.seed, args.val_share)
