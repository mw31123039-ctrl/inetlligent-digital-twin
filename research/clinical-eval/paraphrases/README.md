# Paraphrase (metamorphic) test set

Every opening complaint in the four evaluation sets (`cases.v1.json`, `heldout.v1.json`, `heldout.v2.json`, `heldout.v3.json`) rewritten six ways, in the language it was written in: 142 complaints, 852 rewrites.

| File | Language | Complaints | Rewrites | Styles |
| --- | --- | --- | --- | --- |
| `en-dev.jsonl` | English | 48 | 288 | short, long, casual, reordered, phone, plain |
| `en-heldout.jsonl` | English | 35 | 210 | same as above |
| `ar.jsonl` | Arabic | 30 | 180 | short, long, iraqi, msa, phone, plain |
| `ckb.jsonl` | Sorani Kurdish | 29 | 174 | short, long, casual, reordered, phone, plain |

Styles: **short** (a few words), **long** (with background chatter about work, family, worry), **casual** / **iraqi** (everyday or dialect wording), **msa** (formal Arabic), **reordered** (same facts, different order), **phone** (typed quickly: typos, abbreviations, missing letters), **plain** (avoids the medical words used in the original).

One JSON object per line: `{"set", "case", "locale", "style", "text"}`. `tests/test_metamorphic.py` checks every row is valid and that every complaint has all six styles.

## How it is used

```
cd ai-service
python scripts/evaluate-paraphrases.py [--label NAME] [--limit N] [--local-lm]
```

Each rewrite replaces the case's opening message and the simulated patient conversation is run to the end. The check is that the meaning did not change, so the result should not change:

- **same urgency** as the original wording;
- **urgent still reached** and **benign not over-escalated**: the safety limits of the case still hold;
- **same first explanation** where the original had one;
- **first-message symptoms kept**: symptoms the engine found in the original first message are still found.

The output (`results-<date>-paraphrases[-label].json`) lists every safety failure and the symptoms most often lost, by language, with examples.

## Caveats

- The rewrites were written by a language model and checked by a script, not by native speakers or clinicians. Some Arabic and Sorani wording may be unnatural, and a rewrite can change the meaning; a failure is either an engine gap or a bad rewrite, and has to be read before acting on it.
- The cases are synthetic, so this measures robustness to wording, not clinical accuracy.
- Do not add the wording of these rewrites to the vocabulary one phrase at a time: that would make the test pass without making the engine better at language it has not seen. Fix the general rule (negation, sentence boundaries, word forms) and check it with a new test.
