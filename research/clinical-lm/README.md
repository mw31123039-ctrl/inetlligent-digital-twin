# Teaching the local symptom-extraction model ("zero to hero")

The clinical interview (`/v2/clinical`) finds symptoms in what the patient types with a built-in vocabulary
(`ai-service/app/clinical/extract.py`). An optional local language model (Ollama, `CLINICAL_LM_PROVIDER=local`) adds
symptoms the vocabulary missed. The model's job is narrow: map the patient's words to ids from the closed list of 95
symptoms, with an exact quote. It never decides urgency or a diagnosis; the engine re-checks every quote and id and
the red-flag rules stay in charge.

Measured on 2026-12-07, `qwen3:8b` with the original prompt made the interview worse (more false alarms, 3–4 s per
turn). This folder is the attempt to teach a model to do the job well, in three steps, judged by an exam written
before any teaching.

## The exam (written first, never used for teaching)

- [heldout.v3.json](../clinical-eval/heldout.v3.json): 24 new profiles (10 English, 7 Arabic, 7 Sorani), everyday
  wording, many with denied warning signs. Each has a `stated` answer key (what the message itself states or denies,
  per [LABEL_GUIDE.md](LABEL_GUIDE.md)) for the single-message exam, and the usual truth/expectations for the
  full-conversation exam. Written before the guide's examples, the training data or any training run.
- Data writers were told never to open `research/clinical-eval/`, and `scripts/extraction-data.py build` removes any
  training message that shares a four-word run with, or is a near copy of, any evaluation complaint.
- The practice set (`cases.v1.json`, 78 messages) is used for quick comparisons. Its labels come from the built-in
  vocabulary, so it flatters the built-in extractor; the exam's `stated` key does not.

## Step 1: teach by instruction (no training)

`GuidedExtractionModel` (`app/clinical/language_model.py`) gives the model a glossary of every symptom (meaning in
English, Arabic and Sorani, example words, warning flag), strict rules, and the question each reply answers, and sends
only the new message each turn.

## Step 2: write the textbook

- [LABEL_GUIDE.md](LABEL_GUIDE.md): the labelling rules (specific beats general, denials, nothing for unsure /
  questions / other people / idioms, warning signs only when plain, boundaries between close ids).
- [spec.json](spec.json): the closed list with meanings, vocabulary and the interview's real questions
  (`python scripts/extraction-data.py spec`).
- [data/](data/): hand-written examples in English, Arabic (mostly Iraqi) and Sorani, by symptom group, plus realistic
  whole messages, hard cases (other people, questions, idioms, prompt injection) and replies to the app's questions.
  Written by Claude sub-agents working only from the guide and spec; every line is format-checked (ids, statuses,
  exact quotes). Arabic and Sorani wording has not been reviewed by native speakers.

## Step 3: train

- Base: [Qwen/Qwen3-1.7B](https://huggingface.co/Qwen/Qwen3-1.7B) (Apache-2.0), LoRA on every linear layer, bf16, on
  the laptop GPU (RTX 5060, 8 GB). `python scripts/train-extraction-lora.py`.
- The prompt is the short `COMPACT_RULES` (the trained model knows the list) and is rendered exactly as Ollama renders
  it; a test checks that training and live requests send the same text.
- `python scripts/export-extraction-model.py` merges and loads it into Ollama as `humantwin-extract:1.7b-v1` (q8_0).

## Results

Run on 2026-12-10 with `humantwin-extract:v0` (Qwen3-1.7B LoRA, 1,840 training / 196 validation examples, 3 epochs,
validation loss 1.88 → 0.084, exact-set match 40% on 60 validation messages). The second training run (2,357 examples)
stopped after loading and produced no model. Built-in vocabulary `knowledge-2026-12-10.1`: it was fixed on held-out v3
failures the same day ([REPORT.md](../clinical-eval/REPORT.md)), which favours "built-in only" in both tables. The
model never saw v3.

**Single-message exam** (`heldout.v3.json` `stated` key, 24 messages, 44 stated symptoms, 13 denials):

| | Found | Invented | False warning signs | Wrong status | Denials found | Median time |
| --- | --- | --- | --- | --- | --- | --- |
| Built-in only | 21/44 | 6 | 3 | 0 | 4/13 | 1 ms |
| qwen3:8b, guided prompt, alone (12-07) | 22/44 | 8 | 6 | 1 | 0/13 | 5.3 s |
| Trained v0 alone | 27/44 | 8 | 3 | 2 | 8/13 | 0.9 s |
| **Built-in + trained v0** (what the app would use) | **38/44** | 14 | **6** | 1 | 8/13 | 0.9 s |

Files: `extraction/exam-v3-builtin-2026-12-10.json`, `extraction/exam-v3-trained-v0.json`, `extraction/exam-v3-trained-v0-combined.json`.

The model's errors that matter (several other "false warning signs" are only `pain` where the key wants `chest_pain`
or `toothache`):
- "…but my lips are normal and **I'm breathing fine**" → `breathing_severe` **present** (a denial read as an emergency sign).
- "فجأة **ما أقدر** أرفع إيدي" (suddenly I *can't* lift my arm) → `weakness` **absent** (inability read as a denial), on a stroke case.
- Sorani "لایەکی سەرم **وەک دڵ لێدەدات**" (one side of my head throbs *like a heartbeat*) → `palpitations` (idiom taken literally).
- Sorani "سکم دەچێت" (diarrhoea, literally "my belly goes") → `pain`, and `diarrhoea` missed.

**Full-conversation exam** (24 profiles, scripted patient; `results-2026-12-10-heldout-v3*.json`):

| | Urgent ≥ same-day | Emergency | Over-escalation | Intended first | Time per turn p50 / p95 / max |
| --- | --- | --- | --- | --- | --- |
| Built-in only | 6/6 | 4/4 | 0/16 | 11/17 | 16 ms / 24 ms / 36 ms |
| Built-in + trained v0 | 6/6 | 4/4 | **2/16** | 13/17 | 72 ms / 1.1 s / 8.9 s |

The two over-escalations are the errors above: hives sent to **emergency** because of "I'm breathing fine", and a
Sorani migraine sent to **emergency** through `palpitations`. The model also turned one abstention (Sorani diarrhoea)
into a wrong suggestion (gallstones, kidney stones).

**Decision (by the rule below): do not switch.** The model finds many more stated symptoms (38 vs 21 of 44) but adds
false warning signs and two new over-escalations. Keep `CLINICAL_LM_PROVIDER` unset.

### The urgency guard (engine `clinical-engine-2026-12-10.1`)

Built after the run above (`Engine._augment_with_language_model`, tests in `ai-service/tests/test_guided_extraction.py`):

- **The model alone never changes urgency.** A model symptom is kept only if the red flags and urgent conditions stay
  as the vocabulary and the patient's answers set them. If keeping it would change them, it is withdrawn; a *present*
  one becomes a direct question ("Have you also noticed this: …? You may have described this in your own words. Please
  confirm it, because it can be a warning sign."), asked right after the safety screen, and also at same-day urgency.
  When two model symptoms complete a rule together, both are asked about.
- **The model can never mark a red-flag symptom absent** ("I can't lift my arm" → weakness absent); only the
  vocabulary or the patient's answer rules one out.
- A sign the patient already denied as a single-sign safety-screen option is not asked again.
- The glossary now marks every red-flag symptom as a warning sign; before, alternatives such as `weakness` in
  `sym:weakness|sym:numbness_tingling` were missed.

Without a configured model nothing changes. Full-conversation runs with `humantwin-extract:v0`
(`results-2026-12-10-*-trained-v0-guarded.json`):

| Set | | Urgent | Emergency | Over-escalation | Intended first | Questions per conversation | Time per turn p50 / p95 |
| --- | --- | --- | --- | --- | --- | --- | --- |
| Development | built-in | 30/30 | 18/18 | 0/42 | 45/45 | 8.7 | 19 ms / 28 ms |
| | + model, guarded | 30/30 | 18/18 | 0/42 | 45/45 | 8.7 | 33 ms / 0.8 s |
| Held-out v1 | built-in | 11/11 | 3/3 | 0/13 | 12/12 | 8.9 | 21 ms / 32 ms |
| | + model, guarded | 11/11 | 3/3 | 0/13 | 12/12 | 9.1 | 116 ms / 0.8 s |
| Held-out v2 | built-in | 3/3 | 2/2 | 0/13 | 13/13 | 9.0 | 17 ms / 29 ms |
| | + model, guarded | 3/3 | 2/2 | 0/13 | 13/13 | 8.5 | 112 ms / 0.7 s |
| Held-out v3 | built-in | 6/6 | 4/4 | 0/16 | 11/17 | 9.2 | 19 ms / 29 ms |
| | + model, unguarded | 6/6 | 4/4 | **2/16** | 13/17 | 7.6 | 72 ms / 1.1 s |
| | + model, **guarded** | 6/6 | 4/4 | **0/16** | **14/17** | 8.6 | 111 ms / 1.1 s |

On v3 the hives case stays routine (its safety screen had already cleared severe breathing), and the Sorani migraine is
asked "dizziness?", answered no, and ranks migraine first. Still wrong: Sorani "سکم دەچێت" (diarrhoea) read as `pain`,
which gives a wrong suggestion (gallstones, kidney stones) where the built-in engine abstained. The slowest turn is
about 8 s (the first request to a cold model).

**Reading.** The full-conversation part of the decision rule now holds on every set. The single-message part ("adds no
extra false warning signs") still fails as written (6 vs 3); the guard stops those signs from acting, but it does not
stop the model from proposing them. The guard was designed from the v3 failures, so v3 is now development evidence for
it too: a fresh held-out set (v4) is needed before switching the app to the model.

## Decision rule

Switch the app to the trained model only if, on the exam, the built-in vocabulary plus the model finds more stated
symptoms than the vocabulary alone **and** adds no extra false warning signs, and the full-conversation exam shows no
new over- or under-escalation.
