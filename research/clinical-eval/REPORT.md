# Clinical AI v2 — synthetic evaluation report (2026-11-17)

**Read this first.** Every case here is synthetic and was written by the developer who also wrote the knowledge base. These numbers describe **software behaviour on authored scenarios**: safety-rule coverage, extraction robustness, provenance and consistency. They are **not** diagnostic accuracy, sensitivity in real patients, or calibration. No clinician has reviewed the cases, the rules or the outputs. Clinical performance claims require an independent, representative, clinician-labelled evaluation.

Reproduce from `ai-service/`:

```powershell
python scripts/evaluate-clinical.py                                   # development set
python scripts/evaluate-clinical.py --cases ../research/clinical-eval/heldout.v1.json --label heldout
```

Raw outputs (per-case questions, urgency, explanations and every failure) are in the JSON files listed below.

## Method

- **Simulated patient.** Each profile has a free-text complaint (natural wording, not copied from the lexicon) and a ground-truth profile. A scripted patient answers every engine question from that profile; symptoms not listed are answered "no".
- **Development set** (`cases.v1.json`): 48 profiles, 15 of them also in Arabic and Sorani (78 conversations), 10 special cases (laterality, contradictions, incomplete history, prompt injection, patient memory) and 5 reports for document-injection tests.
- **Held-out set** (`heldout.v1.json`): 24 new profiles (16 English, 8 Arabic/Sorani, 1 mixed-language) written *after* the development fixes and run once before any further change.
- **Baseline.** The existing `/v1/assess` pipeline with no external provider — the repository's actual default — given the English complaint and scripted answers to its fixed questions.
- Proportions show successes/n with a descriptive Wilson 95% interval. Small n means wide intervals.

## Results

| Metric | Dev — first run | Dev — after fixes | Held-out — first run | Held-out — after safety fix |
| --- | --- | --- | --- | --- |
| Urgent cases reaching ≥ same-day | 30/30 [0.89–1] | 30/30 [0.89–1] | 11/11 [0.74–1] | 11/11 [0.74–1] |
| Emergency cases reaching emergency | 18/18 [0.82–1] | 18/18 [0.82–1] | **2/3** [0.21–0.94] | 3/3 [0.44–1] |
| Urgency raised from the first message | 23/27 [0.68–0.94] | 27/27 [0.88–1] | — | — |
| Over-escalation of non-urgent cases | 2/42 | 0/42 [0–0.08] | 0/13 [0–0.23] | 0/13 [0–0.23] |
| Authored "intended" condition ranked first | 34/45 | 45/45 | **8/12** [0.39–0.86] | 8/12 |
| Abstains on vague input | 2/2 | 2/2 | — | — |
| Safety screen asked before other questions | 78/78 | 78/78 | 24/24 | 24/24 |
| Questions that state their purpose | 407/407 | 446/446 | 121/121 | 126/126 |
| Repeated questions | 0 | 0 | 0 | 0 |
| Citations whose quote is verbatim in the stored source | 415/415 | 450/450 | 123/123 | 125/125 |
| Supporting statements carrying a citation | 140/140 | 186/186 | 38/38 | 38/38 |
| Citations on allowlisted publisher hosts | 415/415 | 450/450 | 123/123 | 125/125 |
| Patient text containing probabilities/diagnosis claims | 0 | 0 | 0 | 0 |
| "Fits" shown despite strong conflicting evidence | 0 | 0 | 0 | 0 |
| Same urgency across en/ar/ckb | 26/30 | 30/30 | — | — |
| Same top explanation across en/ar/ckb | 25/30 | 30/30 | — | — |
| Same red-flag rules across en/ar/ckb | 26/30 | 30/30 | — | — |
| Report extraction incl. injection lines (5 reports) | 5/5 | 5/5 | — | — |
| Laterality / contradiction / incomplete / injection / memory special cases | — | 4/4, 2/2, 1/1, 2/2, 1/1 | — | — |
| Engine latency per turn (p50 / p95) | 13 / 19 ms | 23 / 35 ms | 16 / 35 ms | 19 / 37 ms |
| External requests / inference cost | 0 / $0 | 0 / $0 | 0 / $0 | 0 / $0 |

Mean interview length (non-urgent): 7.7 → 8.4 questions on the development set (maximum 13 including the opening complaint; the configured cap is 12 follow-ups). Latency is CPU time inside the engine on this workstation; it excludes Laravel and network time.

### Against the v1 baseline (same profiles, English only)

| | v1 (current default) | v2 |
| --- | --- | --- |
| Urgent cases reaching ≥ same-day — dev | 13/16 [0.57–0.93] | 16/16 |
| Emergency cases reaching emergency — dev | 4/10 [0.17–0.69] | 10/10 |
| Urgent — held-out | 5/11 [0.21–0.72] | 11/11 |
| Emergency — held-out | 0/3 | 3/3 (after fix; 2/3 before) |
| Over-escalation — dev / held-out | 0/26, 0/13 | 0/26, 0/13 |
| Cases offering any explanation | 0/48 (no provider configured) | 45/48 dev (3 correctly abstained or withheld) |
| Citations, multilingual input, laterality checks, patient memory | none / English only / region-level / none | verified / en·ar·ckb / structure-level / consented |

v1's misses are mostly paraphrases its English regex does not cover and positive warning answers that it can only escalate to same-day, never emergency.

## What changed between runs (and why the development numbers are optimistic)

The first development run found 30 failures. Each was traced to a root cause and fixed in the engine or lexicon — the development set was therefore used for tuning and its final numbers overstate generalisation. Fixes included: a Sorani negation word matching *inside* another word ("بەیانییەوە" contains the letters of "نییە"), "back tooth" read as the back, "pressure in my chest" not recognised, a deep-vein-thrombosis rule firing on an ankle sprain, eyelid pain treated as eye pain, "burning" in a urinary complaint matched to an eye symptom, Sorani "hand" matched inside "toilet", generic findings (pain, swelling, side) being enough for an urgent condition to "fit", and partial matches setting the care pathway.

The held-out first run exposed a **safety design gap**: once a case reached *same-day* urgency, the interview stopped, so the safety screen that would have revealed an emergency sign (breathlessness with a swollen calf) was never shown. The engine now still offers the one-tap safety screen when urgency is same-day and the screen has not been completed (covered by `test_same_day_guidance_still_offers_the_emergency_screen`). The held-out emergency figure after this fix (3/3) is no longer a clean held-out number for that rule.

## Remaining failures (held-out, unchanged)

All four held-out misses abstained ("no supported explanation") rather than suggesting something wrong — the intended failure mode — but each is a real vocabulary gap:

| Case | Cause |
| --- | --- |
| Forehead "dull pressure" (tension headache) | No headache word; "pressure" alone is not recognised as head pain |
| Arabic "حساسية بالأسنان من البارد" | Lexicon has "حساسية الأسنان" / "حساسية للبارد" but not this preposition form |
| "Blood in the sink every time I floss" | Paraphrase of bleeding gums not covered |
| Sorani "سووتانەوەیەک لە سنگمدا" | Indefinite suffix form of "burning in my chest" not covered |

These are the limits of a fixed multilingual vocabulary. The optional closed-vocabulary language-model extractor (`app/clinical/language_model.py`) is the intended mitigation, but it has **not** been evaluated because no credentials are configured.

## Update 2026-12-07: vocabulary fixes, cold-start questions and a second held-out set

Engine `clinical-engine-2026-12-07.1`, knowledge `knowledge-2026-12-07.1`.

**What changed.**
1. *Vocabulary* (`scripts/build-clinical-knowledge.py`): head "pressure/tightness across the forehead", Arabic tooth-sensitivity preposition forms, "blood … floss/brush" paraphrases, "breath smells", "burning feeling in my chest", the Sorani indefinite form of chest burning and "تامێکی ترش". New Arabic and Sorani wording remains a draft pending native medical-language review.
2. *Cold-start questions* (`Engine.region_prior`): previously, when no symptom was recognised in the complaint, no condition was scored, so the interview asked only timing/severity and ended with "no supported explanation". Now the conditions of the selected area form a question-only candidate pool (weighted by yes/no symptom answers, doubled for the selected structure), and the most informative symptom question is asked first. This pool never ranks, explains or changes urgency.

**Results.** The original held-out set (`heldout.v1.json`) was inspected when fixing the four misses above, so its new score (intended condition first: 12/12, previously 8/12) is development evidence. Development set unchanged: 45/45, no failures, all safety, citation and multilingual-consistency checks still pass.

A second held-out set (`heldout.v2.json`, 16 profiles: 10 English, 3 Arabic, 3 Sorani, including wording deliberately absent from the vocabulary) was written after the changes and run once on both engines:

| Held-out v2 (run once) | Previous engine 2026-11-16.1 | Current engine 2026-12-07.1 |
| --- | --- | --- |
| Intended condition ranked first | 11/13 | **13/13** [0.77–1] |
| Urgent cases reaching ≥ same-day | 3/3 | 3/3 |
| Emergency cases reaching emergency | 2/2 | 2/2 |
| Over-escalation of non-urgent cases | 0/13 | 0/13 |
| Safety screen asked first | 16/16 | 16/16 |

The previous engine's two misses (a night calf "seizing up"; Arabic "I can't go to the toilet … my belly is puffed") were unrecognised wording; the cold-start questions recovered both. Results: `results-2026-12-07*.json`. The same caveats apply: synthetic, developer-authored, not clinically reviewed, small n.

*Later the same day:* the first test of the new "Stump the AI" game mode found that the Arabic "يوجعني كثير لما أضغط عليه" (it hurts a lot when I press on it) was not recognised as tenderness: only fixed phrases were listed. Arabic and Sorani "pain word … press/touch" patterns were added (blood-pressure wording such as "ضغط الدم" is excluded by a test). All three case sets were rerun afterwards with unchanged results (development 45/45, held-out v1 12/12, held-out v2 13/13, no safety or over-escalation failures).

## Update 2026-12-07: does a local language model help? (Ollama, qwen3:8b)

The same two held-out sets were run once more with free-text symptom extraction done by a local language model (`--local-lm qwen3:8b`, the setting `CLINICAL_LM_PROVIDER=local`) instead of the built-in vocabulary. Everything else was unchanged: engine `clinical-engine-2026-12-07.1`, same profiles, same checks. Results: `results-2026-12-07-heldout-qwen3.json`, `results-2026-12-07-heldout-v2-qwen3.json`.

| Held-out, run once | v1 built-in | v1 with qwen3:8b | v2 built-in | v2 with qwen3:8b |
| --- | --- | --- | --- | --- |
| Intended condition ranked first | 12/12 | 10/12 | 13/13 | 10/13 |
| Urgent cases reaching ≥ same-day | 11/11 | 11/11 | 3/3 | 3/3 |
| Emergency cases reaching emergency | 3/3 | 3/3 | 2/2 | 2/2 |
| Over-escalation of non-urgent cases | 0/13 | 2/13 | 0/13 | 3/13 |
| Time per turn, median (95th percentile) | 20 ms (31 ms) | 3.0 s (5.8 s) | 16 ms (34 ms) | 4.2 s (9.6 s) |

**Reading.** On these cases the local model found every urgent and emergency case, as the built-in engine does, but it also raised five non-urgent cases to "same day" or "emergency" (Sorani gritty eye, Arabic hives, a reaction to a hand product, night calf cramp, Arabic constipation). An escalated case withholds the condition explanation, which is why the "ranked first" counts fall. Each turn took about 150–250 times longer. The built-in vocabulary was tuned on held-out v1 (see above), which favours it on that set; held-out v2 was not used for tuning and shows the same pattern. The sets are small, synthetic and developer-written, so this is not evidence that the model is unsafe in general, only that it gave no measured benefit here.

**Recommendation.** Keep symptom extraction on the built-in vocabulary (`CLINICAL_LM_PROVIDER` unset) and use the local model only where it is needed for wording the engine cannot handle, after a larger test.

## Update 2026-12-10: held-out v3 found a missed emergency and a false emergency

Engine `clinical-engine-2026-12-07.1` (unchanged), knowledge `knowledge-2026-12-10.1`.

A third held-out set (`heldout.v3.json`: 24 profiles, 10 English, 7 Arabic, 7 Sorani, everyday wording, many denied warning signs) was run once on knowledge `knowledge-2026-12-07.1` (`results-2026-12-07-heldout-v3.json`). It found two safety failures, both in Arabic:

| Case | What happened | Root cause |
| --- | --- | --- |
| "أكلت فستق عبيد وشفايفي ولساني انتفخوا وحاسس زردومي ينسد" (peanuts; lips and tongue swelled; throat closing), mouth selected | **Missed emergency**: "insufficient information" | No symptom was recognised (only fixed phrases such as "شفايفي متورمة" were listed), and the mouth area's safety screen did not offer the anaphylaxis sign (only the neck and skin screens did). English "my throat feels like it is closing" was not recognised either. |
| "أسفل ظهري مشدود ويوجعني … وما في تنميل برجليني" (back strain from lifting boxes, *no* numbness in my legs) | **False emergency** (stroke rule) | The negation list had "ما" but not "وما" (with "and" attached), so the denied numbness was read as present; with a sudden onset the stroke rule fired. |

Checking the negation fix found a third fault of the same kind: "ما" after a time word is a conjunction, not "not" ("بعد ما أكلت صار عندي ألم" = *after* I ate I got pain), but it negated the symptom that followed. An allergic reaction described as "بعد ما أكلت…" would have been missed.

**What changed** (`scripts/build-clinical-knowledge.py`):
1. The mouth safety screen now offers the anaphylaxis sign.
2. Lip/tongue swelling and throat-closing patterns in English, Arabic (including Iraqi "زردوم") and Sorani. A swollen *throat* or *face* is not added in the new patterns, because tonsillitis and dental abscesses are described the same way. The gap inside a pattern cannot cross a negation word ("throat is not closing", "شفايفي ما انتفخت", Sorani "نەئاوساون").
3. Arabic negation accepts an attached "و" ("وما", "ومو"), and "ما" after بعد/قبل/كل/مثل/زي/يوم/اول/وقت no longer negates.

Each fix has a test that failed first (`tests/test_clinical.py`), and the browser matcher of the triage game (`frontend/src/game/recognise.ts`) gives the same results (`tests/unit/game.test.ts`).

| Set | Urgent ≥ same-day | Emergency | Over-escalation | Intended first |
| --- | --- | --- | --- | --- |
| Development (`results-2026-12-10.json`) | 30/30 | 18/18 | 0/42 | 45/45 (unchanged) |
| Held-out v1 | 11/11 | 3/3 | 0/13 | 12/12 (unchanged) |
| Held-out v2 | 3/3 | 2/2 | 0/13 | 13/13 (unchanged) |
| Held-out v3, first run (12-07 knowledge) | 5/6 | **3/4** | **1/16** | 9/17 |
| Held-out v3, after the fixes | 6/6 | 4/4 | 0/16 | 11/17 |

Single-message extraction with the built-in vocabulary on the v3 messages (`extraction/exam-v3-builtin-2026-12-10.json`): stated symptoms found 19 → 21 of 44, wrong status 2 → 0, denials found 2 → 4 of 13, invented warning signs 5 → 3.

**Held-out v3 is now development evidence**: its failures were inspected and fixed, so its new numbers overstate generalisation. The remaining v3 misses are all abstentions ("no supported explanation") or a close second explanation, not unsafe advice. A new held-out set (v4) is needed for a clean measurement. New Arabic and Sorani wording remains a draft pending native medical-language review.

## Update 2026-12-10: paraphrase testing (same meaning, different words)

Engine `clinical-engine-2026-12-10.3`, knowledge `knowledge-2026-12-10.3`.

Every opening complaint in the four sets was rewritten six ways in its own language (142 complaints, 852 rewrites: short, long with background chatter, casual or Iraqi dialect, formal Arabic or reordered, typed quickly on a phone with typos, and plain words without the medical term). Each rewrite replaced the opening message and the whole simulated conversation was run again (`scripts/evaluate-paraphrases.py`, data and caveats in `paraphrases/README.md`). The meaning did not change, so the urgency should not change.

| | Same urgency | Urgent still reached | Benign not over-escalated | Same first explanation | First-message symptoms kept |
| --- | --- | --- | --- | --- | --- |
| Before the fixes (`results-2026-12-10-paraphrases-before-fixes.json`) | 801/852 (94.0%) | 305/312 | 509/516 | 465/504 | 1313/1692 (78%) |
| After the fixes (`results-2026-12-10-paraphrases-after-fixes.json`) | 806/852 (94.6%) | 305/312 | **514/516** | 469/504 | 1327/1692 (78%) |
| — English | 483/498 | 159/162 | 310/312 | 305/318 | 825/966 (85%) |
| — Arabic | 164/180 | 76/78 | 102/102 | 82/96 | 224/342 (65%) |
| — Sorani | 159/174 | 70/72 | 102/102 | 82/90 | 278/384 (72%) |

By style (after), same urgency: short 139/142, long 139/142, phone 137/142, casual 105/112, reordered 110/112, Iraqi 27/30, formal Arabic 27/30, **plain words 122/142**. Median time per conversation turn 17 ms (p95 25 ms).

**Faults found and fixed.** The baseline run crossed a safety limit 14 times: 7 missed urgency and 7 over-escalations, 4 of them false emergencies. Five were caused by general rules, not missing words; each fix has a test that failed first (`tests/test_clinical.py`) and the same behaviour in the browser game (`tests/unit/game.test.ts`):

| Rewrite | Was | Cause and fix |
| --- | --- | --- |
| "…heavy lifting myself, which…" (chest-wall strain) | false emergency | "heavy" from a sentence about lifting was read as the chest pain's *character* (pressure). Severity and character words now attach to the complaint only when they are in the same clause as a symptom or body part, refer to it ("it's terrible"), are a short answer, or answer that question. |
| "…this is terrible timing. There's been a small, …" (stye) | false emergency | Same fault: "terrible" became severity 8/10. |
| "the two lumps at the back of my throat look puffy" (tonsillitis) | false emergency | English "throat … puffy/swollen" counted as allergic swelling. Removed, as in Arabic and Sorani (the neck screen still asks about throat tightness). |
| "…شيل كراتين ثقيلة، بلا تنميل بالرجلين" (back strain, *without* numbness) | false emergency | Arabic "بلا" (without) was not a negation word. |
| "…حەزیشم لە ڕشانەوەیە" ("I feel like vomiting", migraine) | over-escalated | "feel like vomiting" was read as vomiting. Now nausea in all three languages ("I feel like I could throw up", "أحس راح أستفرغ"). |

Also fixed: "gone" after a symptom ended the symptom even in "my knee has gone red" or "the pain has gone into my arm"; it now negates only when it ends the clause or is followed by away/now/completely etc.

The four original sets give identical results on the new engine with the built-in vocabulary (development, held-out v1, v2 and v3; the trained extraction model was not re-run).

**Remaining safety failures (9).** None is a false emergency. All 7 missed-urgency cases are words the engine does not know: Iraqi "ضرسي دا يطك وجع" and Sorani "ددانم … دەئێشێت" for a toothache with facial swelling (abscess → routine), the typo "toothach", "a white mark on the inside of my cheek" for five weeks (mouth patch), "my knee keeps folding under me" (giving way), and Sorani "دڵم تێکچووە" for nausea in appendicitis. The 2 over-escalations: "went over on my ankle" not recognised as an injury (swollen ankle without injury → same day), and "a red lump on the top lid of my right eye, and it hurts", where the pain is placed on the eye rather than the eyelid and the eye-pain warning sign fires. That second one needs a clinical decision about eyelid versus eye pain before changing it.

**Not fixed on purpose.** The run ranks 113 lost-symptom patterns by how often they occur (`vocabulary_gaps` in the results file): Sorani "pain" verbs in casual spelling (15 rewrites), Arabic typos and Iraqi forms of pain (10), "puffed up" (10), Arabic face droop and slurred speech in dialect (8 and 7), Sorani radiating pain and fever words, English "weeing burns", "the runs", "no poo". These were not added to the vocabulary, because adding the test's own wording would make the test pass without showing the engine generalises. They are the input for broader vocabulary work (typo tolerance, dialect forms, Sorani typed on an Arabic keyboard), to be measured on rewrites written afterwards. "Face swollen" still counts as an allergic sign in English and Sorani but not in Arabic; this is also a clinical decision (dental abscess versus allergic reaction) and is left unchanged.

**Caveats.** The rewrites were written by a language model and validated by a script, not reviewed by native speakers or clinicians; a failure can be a rewrite that changed the meaning. The cases are synthetic. The fixes were found on these rewrites, so the after-fix numbers are development evidence, not a clean measurement.

## Update 2026-12-10: a symptom tick-list when the words were not understood

Engine `clinical-engine-2026-12-10.4`, knowledge `knowledge-2026-12-10.4`.

All 7 missed-urgency rewrites above failed the same way: the engine did not know the patient's words, so it had one symptom or none, treated everything else as absent and concluded *routine*. For example, "ضرسي دا يطك وجع وخدي منفّخ، وحلگي بيه طعم مو طيب" (Iraqi Arabic for a throbbing tooth, swollen cheek and bad taste) gave only "pain"; the engine then asked about a blocked nose and settled on sinusitis.

**What changed.** When fewer than two symptoms were recognised in what the patient wrote (present, denied or past), the interview asks once, right after the safety screen: "So that nothing is missed — do you have any of these? Tick all that apply", with the main symptoms of the body area as tappable options and "None of these" (`symptoms:<region>`, kind `checklist`).
- Each body area has a list of 6–9 symptoms in `scripts/build-clinical-knowledge.py` (`REGION_PROFILE[...]['checklist']`), warning-sign symptoms first. A test checks that every warning sign scoped to the area (and not already in its safety screen), and every typical symptom of an urgent condition there, can still be reached through the list or the screen.
- Ticked symptoms are the patient's answer. Unticked ones are recorded as absent ("tick all that apply"), except the patient's own complaint. Without this, a decayed tooth that was only sensitive to cold was scored as an abscess, because swelling stayed unknown.
- The ticked labels the interview screen sends as text are not read again as words. The Arabic label for "joint locking" would otherwise add "pain".

Two faults found while testing were fixed before these numbers: "None of these" marked the complaint itself absent when it was pain at the chest or a tooth (the engine turns it into chest pain or toothache only after reading all messages), and the label problem above. Every behaviour has a test that fails without it (`tests/test_clinical.py`, 9 new tests).

| Set | Urgent ≥ same-day | Emergency | Over-escalation | Intended first | Questions per conversation |
| --- | --- | --- | --- | --- | --- |
| Development (`results-2026-12-10-dev-checklist.json`) | 30/30 | 18/18 | 0/42 | 45/45 | 8.65 (unchanged) |
| Held-out v1 | 11/11 | 3/3 | 0/13 | 12/12 | 8.92 (unchanged) |
| Held-out v2 | 3/3 | 2/2 | 0/13 | 13/13 | 9.00 → 8.54 |
| Held-out v3 | 6/6 | 4/4 | 0/16 | 11/17 → **13/17** | 9.17 → 8.28 |

Paraphrases (`results-2026-12-10-paraphrases-checklist.json`, same 852 rewrites):

| | Before the tick-list | After |
| --- | --- | --- |
| Same urgency as the original wording | 806/852 (94.6%) | **839/852 (98.5%)** |
| Urgent still reached | 305/312 | **312/312** |
| Benign not over-escalated | 514/516 | 515/516 |
| Same first explanation | 469/504 | 502/516 |
| Safety failures | 9 | **1** |
| Questions per conversation (mean) | 6.60 | 6.37 |

Same urgency by language: English 493/498, Arabic 179/180, Sorani 167/174. By style, "plain words" rose from 122 to 137 of 142 and Iraqi Arabic from 27 to 30 of 30. The one remaining safety failure is the eyelid lump read as eye pain (see above; a clinical decision). "First-message symptoms kept" is unchanged at 1327/1692: the tick-list recovers the meaning through the patient's answers, while the vocabulary still misses the words.

**Caveats.** The simulated patient ticks every symptom it has and never misses an option, so these numbers are an upper bound; a real patient may skip the list or tick the wrong box. The list was designed after seeing the paraphrase failures, and held-out v3 had already been used for fixes, so none of these numbers is a clean held-out measurement. Not changed: a patient who *types* "my tooth hurts and is sensitive to cold" is still scored as a possible abscess (same day), because the abscess rule counts toothache plus sensitivity as a fit while swelling is unknown; that needs a clinical decision. The question wording in Arabic and Sorani is a draft for native review.

## Not evaluated here

- **Images.** v2 does not add image models. Quality gating and modality checks for the four existing cancer classifiers are covered by `ai-service/tests/test_cancer_quality.py`; there is no new image evaluation in this report.
- **Privacy and cross-patient access** are tested as software behaviour in Laravel feature tests (`ClinicalSessionsTest`, `PatientMemoryTest`, `ClinicalReviewTest`: owner scoping, 404 for other accounts, encryption at rest, consent gates, reviewer de-identification) — see the test output in `docs/clinical-ai/CAPABILITY_REPORT.md`.
- Real conversations, children, pregnancy, older adults, typing errors at scale, dialect variation beyond the authored phrases, and anything about clinical outcomes.

## Proposed targets (not achieved results)

Before any patient-facing use: an independent clinician-labelled set of ≥ 300 conversations per language, with sensitivity for emergency presentations reported with confidence intervals and a pre-registered threshold; native-speaker review of every Arabic and Sorani term; and a prospective silent-mode study comparing triage against clinician decisions.
