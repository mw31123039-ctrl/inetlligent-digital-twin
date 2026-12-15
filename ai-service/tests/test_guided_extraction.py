"""The guided local extraction model: glossary prompt, question context, closed vocabulary and the per-message memory."""
import json

import httpx
import pytest

from app.clinical.engine import Engine
from app.clinical.kb import load_kb
from app.clinical.language_model import GUIDED_RULES, GuidedExtractionModel, examples, glossary
from app.clinical.schemas import AssessRequest, Message
from app.local_llm import LocalModel


def fake_llm(replies, seen):
    """A LocalModel whose Ollama server answers from `replies` (one per request) and records each request."""
    def handler(request):
        seen.append(json.loads(request.content))
        return httpx.Response(200, json={'message': {'role': 'assistant', 'content': json.dumps(replies[len(seen) - 1])}})
    llm = LocalModel('http://127.0.0.1:11434', 'test-model', timeout=5)
    llm.client = httpx.AsyncClient(base_url=llm.base_url, transport=httpx.MockTransport(handler))
    return llm


@pytest.mark.parametrize('term,expected', [
    (r'\b(pain|painful|hurts?|hurting)\b', ['pain', 'painful', 'hurts']),
    (r'\bmy head (hurts|is pounding|aches)\b', ['my head hurts']),
    (r'\b(spread\w*|radiat\w*)\b.{0,15}\b(to|into)\b.{0,12}\b(arm|jaw)\b', ['spread … to … arm']),
    (r"\b(can'?t|cannot) see\b(?! (clearly|properly|well))", ["can't see"]),
    ('ينتشر.{0,20}(الذراع|ذراعي)', ['ينتشر … الذراع']),
    ('ئازاری سنگ', ['ئازاری سنگ']),
    # A gap that may not cross a negation word (build-clinical-knowledge.py near()).
    (r"\bthroat\b(?:(?!\b(?:not|no|never)\b|n't\b)[^.,;:!?،؟؛\n]){0,25}\b(closing|closes up)\b", ['throat … closing']),
])
def test_vocabulary_patterns_become_readable_examples(term, expected):
    assert examples(term) == expected


def test_glossary_covers_every_symptom_and_marks_warning_signs():
    kb = load_kb()
    entries = {entry['id']: entry for entry in glossary(kb)}
    assert set(entries) == set(kb.symptoms)
    assert entries['chest_pain'].get('warning') and entries['vision_loss'].get('warning')
    assert set(entries['chest_pain']['meaning']) == {'en', 'ar', 'ckb'}
    assert all(not any(ch in word for ch in '\\()|[]{}') for entry in entries.values() for words in entry['examples'].values() for word in words)


async def test_sends_the_question_drops_unknown_ids_and_remembers_each_message():
    seen = []
    replies = [{'items': [{'message_id': 'u1', 'symptom_id': 'eyelid_lump', 'status': 'present', 'quote': 'bump on my eyelid'},
                          {'message_id': 'u1', 'symptom_id': 'made_up', 'status': 'present', 'quote': 'bump'}]},
               {'items': [{'message_id': 'u2', 'symptom_id': 'fever', 'status': 'absent', 'quote': 'no fever'}]}]
    model = GuidedExtractionModel(fake_llm(replies, seen), load_kb())
    first = Message(id='u1', role='user', text='A bump on my eyelid')
    out = await model.extract([first], ['eyelid_lump', 'fever'], context={'questions': {'u1': 'What is bothering you?'}})
    assert out == [{'message_id': 'u1', 'symptom_id': 'eyelid_lump', 'status': 'present', 'quote': 'bump on my eyelid'}]
    sent = json.loads(seen[0]['messages'][1]['content'])
    assert sent == {'messages': [{'id': 'u1', 'question': 'What is bothering you?', 'text': 'A bump on my eyelid'}]}
    assert seen[0]['messages'][0]['content'].startswith(GUIDED_RULES) and '"id": "eyelid_lump"' in seen[0]['messages'][0]['content']

    # The next turn sends only the new message; the first one is answered from memory under its new position.
    second = Message(id='u2', role='user', text='no fever though')
    out = await model.extract([first, second], ['eyelid_lump', 'fever'], context={'questions': {'u1': 'What is bothering you?'}})
    assert len(seen) == 2 and [m['id'] for m in json.loads(seen[1]['messages'][1]['content'])['messages']] == ['u2']
    assert [(o['message_id'], o['symptom_id'], o['status']) for o in out] == [('u1', 'eyelid_lump', 'present'), ('u2', 'fever', 'absent')]


def load_script(name):
    import importlib.util
    from pathlib import Path
    path = Path(__file__).resolve().parents[1] / 'scripts' / name
    spec = importlib.util.spec_from_file_location(name.replace('-', '_').removesuffix('.py'), path)
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    return module


async def test_the_trained_model_is_asked_exactly_as_it_was_trained():
    """Training conversations (scripts/extraction-data.py) and live requests must render the same system and user text."""
    import random
    data = load_script('extraction-data.py')
    example = {'lang': 'ar', 'question': 'منذ متى لديك هذا؟', 'text': 'من امبارح وعندي إسهال', 'source': 't',
               'items': [{'symptom_id': 'diarrhoea', 'status': 'present', 'quote': 'إسهال'}]}
    chat = data.to_chat([example], random.Random(1))
    mid = json.loads(chat['messages'][1]['content'])['messages'][0]['id']

    seen = []
    model = GuidedExtractionModel(fake_llm([{'items': []}], seen), load_kb(), trained=True)
    message = Message(id=mid, role='user', text=example['text'])
    await model.extract([message], ['diarrhoea'], context={'questions': {mid: example['question']}})
    sent = seen[0]['messages']
    assert sent[0] == chat['messages'][0]
    assert sent[1] == chat['messages'][1]
    assert json.loads(chat['messages'][2]['content']) == {'items': [{'message_id': mid, 'symptom_id': 'diarrhoea', 'status': 'present', 'quote': 'إسهال'}]}
    assert model.prompt_version != GuidedExtractionModel(fake_llm([], []), load_kb()).prompt_version


def test_training_text_close_to_an_evaluation_case_is_rejected():
    data = load_script('extraction-data.py')
    guard = data.OverlapGuard(['My right eye is suddenly extremely painful and red'])
    assert guard.too_close('Since lunch my right eye is suddenly extremely painful')
    assert not guard.too_close('My left knee aches after football')


async def test_the_engine_tells_the_model_which_question_each_reply_answers():
    class Recorder:
        configured, model, prompt_version = True, 'recorder', 'test'

        def __init__(self):
            self.calls = []

        async def extract(self, messages, allowed, context=None):
            self.calls.append(([m.id for m in messages], context))
            return []

    recorder = Recorder()
    request = AssessRequest(locale='en', anatomy={'id': 'body.eyes', 'side': 'left'}, messages=[
        {'id': 'u0', 'role': 'user', 'text': 'My eye feels dry'},
        {'id': 'a1', 'role': 'assistant', 'text': 'Is your vision affected?', 'question_id': 'q1'},
        {'id': 'u1', 'role': 'user', 'text': 'a bit blurry when I read'}])
    await Engine(language_model=recorder).assess(request)
    ids, context = recorder.calls[0]
    assert ids == ['u0', 'u1']
    assert context['questions'] == {'u1': 'Is your vision affected?'} and context['locale'] == 'en'


# ------------------------------------------------------------------------------------------- the urgency guard
class StubModel:
    """A configured local model that proposes (symptom id, status, quote) wherever the quote appears in a message."""
    configured, external, model, prompt_version = True, False, 'stub', 'stub-1'

    def __init__(self, *proposals):
        self.proposals = proposals

    async def extract(self, messages, allowed, context=None):
        return [{'message_id': m.id, 'symptom_id': s, 'status': status, 'quote': quote} for m in messages for s, status, quote in self.proposals if quote in m.text]


def facts(assessment):
    return {(f.key, f.status, f.extractor) for f in assessment.patient_facts if f.kind == 'symptom'}


async def test_the_model_alone_cannot_raise_urgency_so_the_patient_is_asked():
    """Held-out v3: "…I'm breathing fine" was read as severe breathing difficulty and sent hives to emergency."""
    from app.clinical.simulate import run
    engine = Engine(language_model=StubModel(('breathing_severe', 'present', 'I am breathing fine')))
    complaint = 'Itchy raised welts all over my arms, I am breathing fine'
    history, _ = await run(engine, 'body.arms', [complaint, {'codes': ['none']}])
    assert all(a.urgency.level != 'emergency' for a in history)
    assert ('breathing_severe', 'present', 'language_model') not in facts(history[-1])
    question = history[-1].next_question
    assert question.id == 'sym:breathing_severe' and 'warning sign' in question.purpose
    denied, _ = await run(engine, 'body.arms', [complaint, {'codes': ['none']}, {'codes': ['no']}])
    assert denied[-1].urgency.level != 'emergency' and ('breathing_severe', 'absent', 'structured_answer') in facts(denied[-1])
    confirmed, _ = await run(engine, 'body.arms', [complaint, {'codes': ['none']}, {'codes': ['yes']}])
    assert confirmed[-1].urgency.level == 'emergency' and 'severe-breathing' in {r.rule_id for r in confirmed[-1].urgency.reasons}


async def test_two_model_guesses_that_together_raise_urgency_are_both_confirmed():
    """Held-out v3: a Sorani throbbing headache became palpitations plus dizziness, which fired an emergency rule."""
    from app.clinical.simulate import run
    engine = Engine(language_model=StubModel(('palpitations', 'present', 'like a heartbeat'), ('dizziness', 'present', 'light makes me feel off')))
    complaint = 'One side of my head beats like a heartbeat and light makes me feel off'
    history, _ = await run(engine, 'body.head', [complaint, {'codes': ['none']}])
    assert all(a.urgency.level != 'emergency' for a in history)
    assert history[-1].next_question.id in ('sym:palpitations', 'sym:dizziness')
    answered, _ = await run(engine, 'body.head', [complaint, {'codes': ['none']}, {'codes': ['no']}])
    assert answered[-1].urgency.level != 'emergency'


async def test_the_model_cannot_rule_out_a_warning_sign():
    """Held-out v3: "ما أقدر أرفع إيدي" (I can't lift my arm) was read as *no* weakness on a stroke case."""
    from app.clinical.simulate import run
    engine = Engine(language_model=StubModel(('weakness', 'absent', 'ما أقدر أرفع إيدي')))
    history, _ = await run(engine, 'body.arms', ['فجأة ما أقدر أرفع إيدي اليسرى'], locale='ar', side='left')
    assert not any(key == 'weakness' and status == 'absent' for key, status, _ in facts(history[-1]))


async def test_a_model_symptom_that_leaves_urgency_unchanged_is_used():
    from app.clinical.simulate import run
    engine = Engine(language_model=StubModel(('itch', 'present', 'prickly')))
    history, _ = await run(engine, 'body.skin', ['My forearm feels prickly'])
    assert ('itch', 'present', 'language_model') in facts(history[-1])
    assert history[-1].processing.language_model_used


async def test_a_sign_already_denied_in_the_safety_screen_is_not_asked_again():
    """The skin screen asks about severe breathing difficulty; after "none of these" the model's guess is dropped."""
    from app.clinical.simulate import run
    engine = Engine(language_model=StubModel(('breathing_severe', 'present', 'I am breathing fine')))
    history, _ = await run(engine, 'body.skin', ['Itchy raised welts all over my arms, I am breathing fine', {'codes': ['none']}])
    assert history[-1].urgency.level != 'emergency'
    assert history[-1].next_question is None or history[-1].next_question.id != 'sym:breathing_severe'


async def test_same_day_guidance_still_asks_about_a_possible_emergency_sign_from_the_model():
    """A swollen painful calf is same-day; chest pain would make it an emergency (dvt-breathing) and is not a screen option."""
    from app.clinical.simulate import run
    engine = Engine(language_model=StubModel(('chest_pain', 'present', 'my chest feels funny')))
    turns = ['My right calf is swollen and painful and my chest feels funny', {'codes': ['none']}]
    history, _ = await run(engine, 'leg.calf', turns, side='right')
    assert history[-1].urgency.level == 'same_day' and history[-1].next_question.id == 'sym:chest_pain'
    confirmed, _ = await run(engine, 'leg.calf', turns + [{'codes': ['yes']}], side='right')
    assert confirmed[-1].urgency.level == 'emergency' and 'dvt-breathing' in {r.rule_id for r in confirmed[-1].urgency.reasons}


def test_glossary_marks_every_red_flag_symptom_as_a_warning():
    """Alternatives inside one red-flag clause ("sym:weakness|sym:numbness_tingling") are warning signs too."""
    entries = {entry['id']: entry for entry in glossary(load_kb())}
    for key in ('weakness', 'numbness_tingling', 'face_lip_tongue_swelling', 'throat_tight', 'breathing_severe'):
        assert entries[key].get('warning'), key
