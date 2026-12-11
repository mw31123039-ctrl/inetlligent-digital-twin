"""Metamorphic tests: rewriting a complaint without changing its meaning must not change the symptoms found.

Every complaint of every evaluation set (development and held-out, en / ar / ckb) is rewritten the way real patients
type: a greeting, capitals, double spaces, no punctuation, Arabic diacritics and letter variants, Sorani typed on an
Arabic keyboard, a leading "after I ate" clause or a trailing "and no fever". The built-in extractor must find the same
symptoms with the same status (plus "fever: absent" for the denial rewrites). Natural rewrites written by people or
models are checked over whole conversations by scripts/evaluate-paraphrases.py.
"""
import json
import re
from pathlib import Path

import pytest

from app.clinical.extract import extract
from app.clinical.kb import load_kb

ROOT = Path(__file__).resolve().parents[2]
SETS = ['cases.v1.json', 'heldout.v1.json', 'heldout.v2.json', 'heldout.v3.json']
DIACRITICS = 'ًٌٍَُِّْ'


def complaints(locale):
    out = []
    for name in SETS:
        data = json.loads((ROOT / 'research/clinical-eval' / name).read_text(encoding='utf-8'))
        out += [(f"{name}:{p['id']}", p['complaint'][locale]) for p in data['profiles'] if locale in p['complaint']]
    return out


def add_diacritics(text):
    return re.sub(r'([ا-ي])', lambda m: m.group(1) + DIACRITICS[ord(m.group(1)) % 4 + 2], text, count=6)


def add_tatweel(text):
    return re.sub(r'([بتثجحخسشصضطظعغفقكلمنهي])(?=[ا-ي])', r'\1ـ', text, count=3)


# name -> (rewrite, symptom finding the rewrite adds or None)
REWRITES = {
    'en': {
        'greeting': (lambda t: 'Hi doctor, ' + t, None),
        'please': (lambda t: t.rstrip('.') + '. Please help.', None),
        'lowercase': (str.lower, None),
        'uppercase': (str.upper, None),
        'double spaces': (lambda t: t.replace(' ', '  '), None),
        'no punctuation': (lambda t: re.sub(r'[.,;!?]', '', t), None),
        'contractions': (lambda t: re.sub(r'\bI am\b', "I'm", re.sub(r'\bdo not\b', "don't", re.sub(r'\bit is\b', "it's", t))), None),
        'expanded': (lambda t: re.sub(r"\bI'm\b", 'I am', re.sub(r"\bdon't\b", 'do not', re.sub(r"\bit's\b", 'it is', t))), None),
        'time first': (lambda t: 'Since this morning, ' + t[0].lower() + t[1:], None),
        'and no fever': (lambda t: t.rstrip('.') + '. No fever.', ('fever', 'absent')),
    },
    'ar': {
        'greeting': (lambda t: 'السلام عليكم، ' + t, None),
        'please': (lambda t: t + ' الله يخليك', None),
        'diacritics': (add_diacritics, None),
        'tatweel': (add_tatweel, None),
        'plain alef': (lambda t: re.sub('[أإآ]', 'ا', t), None),
        'ى for final ي': (lambda t: re.sub(r'ي\b', 'ى', t), None),
        'ه for final ة': (lambda t: re.sub(r'ة\b', 'ه', t), None),
        'double spaces': (lambda t: t.replace(' ', '  '), None),
        'no punctuation': (lambda t: re.sub(r'[.,;!?،؛؟]', '', t), None),
        'after I ate': (lambda t: 'بعد ما أكلت، ' + t, None),
        'and no fever': (lambda t: t.rstrip('.') + '، وما عندي حرارة', ('fever', 'absent')),
    },
    'ckb': {
        'greeting': (lambda t: 'سڵاو، ' + t, None),
        'please': (lambda t: t + ' تکایە', None),
        'Arabic ي and ك': (lambda t: t.replace('ی', 'ي').replace('ک', 'ك'), None),
        'Arabic ه for ە': (lambda t: t.replace('ە', 'ه'), None),
        'zero-width joiners': (lambda t: t.replace('ە', 'ە‌', 2), None),
        'double spaces': (lambda t: t.replace(' ', '  '), None),
        'no punctuation': (lambda t: re.sub(r'[.,;!?،؛؟]', '', t), None),
        'and no fever (تام نییە)': (lambda t: t + '، تام نییە', ('fever', 'absent')),
        'and no fever (پلەی گەرمی)': (lambda t: t + '، پلەی گەرمیم نییە', ('fever', 'absent')),
    },
}


@pytest.fixture(scope='module')
def kb():
    return load_kb()


def statuses(kb, text):
    return {(f.key, f.status) for f in extract(kb, text) if f.kind == 'symptom' and not f.extra.get('derived_from')}


@pytest.mark.parametrize('locale,name', [(locale, name) for locale, rewrites in REWRITES.items() for name in rewrites])
def test_a_rewrite_that_keeps_the_meaning_keeps_the_symptoms(kb, locale, name):
    rewrite, added = REWRITES[locale][name]
    changed = []
    for case, text in complaints(locale):
        expected = statuses(kb, text)
        if added:
            if any(key == added[0] for key, _ in expected):
                continue  # the complaint already mentions it
            expected = expected | {added}
        got = statuses(kb, rewrite(text))
        if got != expected:
            changed.append(f'{case}: lost {sorted(expected - got)}, gained {sorted(got - expected)}')
    assert not changed, f'{len(changed)} complaints changed:\n' + '\n'.join(changed)


def test_every_language_has_complaints_to_rewrite():
    assert {locale: len(complaints(locale)) for locale in REWRITES} == {'en': 83, 'ar': 30, 'ckb': 29}


def test_natural_rewrites_cover_every_complaint_in_six_styles():
    """research/clinical-eval/paraphrases: model-written rewrites run through whole conversations by evaluate-paraphrases.py."""
    rows = [json.loads(line) for path in sorted((ROOT / 'research/clinical-eval/paraphrases').glob('*.jsonl'))
            for line in path.read_text(encoding='utf-8').splitlines() if line.strip()]
    assert all(set(row) == {'set', 'case', 'locale', 'style', 'text'} and row['text'].strip() for row in rows)
    styles = {}
    for row in rows:
        styles.setdefault((row['set'], row['case'], row['locale']), []).append(row['style'])
    assert all(len(found) == len(set(found)) == 6 for found in styles.values())
    expected = {(name, case.split(':', 1)[1], locale) for locale in REWRITES for name in SETS
                for case, _ in complaints(locale) if case.startswith(name + ':')}
    assert set(styles) == expected
