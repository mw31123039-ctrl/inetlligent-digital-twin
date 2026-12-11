# Label guide: what to tick for a patient message

The extraction model reads one patient message (sometimes with the question the app asked just before) and ticks
symptoms from the closed list in [spec.json](spec.json). Each tick is `{"symptom_id", "status", "quote"}`. This guide is
the single source of truth for training labels and for the extraction answer key of the final exam.

## The four rules

1. **Only what the patient's own words say.** Never tick from the body area, a suspected illness, the question, or
   common sense ("I twisted my ankle" is `injury`; it is not also `pain` unless they say it hurts).
2. **`present`** when they say they have it now (or it is ongoing / keeps coming back). **`absent`** only for a clear
   denial of that symptom: "no fever", "I'm not dizzy", "breathing is fine", "ما عندي حرارة", "تام نییە".
3. **Nothing** when they are unsure ("maybe a bit feverish?"), ask a question ("could this be a stroke?"), mention
   someone else in passing ("my brother had the same thing") — but a parent or carer describing the person they are
   writing for is describing the patient ("my daughter keeps getting mouth ulcers, what can I give her" → `mouth_ulcer`), talk about the distant past ("I had a seizure as a child"), or use an idiom
   ("this job is a pain", "heartbroken", "سەرم لێ شێواوە" meaning confused about a matter, "روحي طلعت" meaning fed up).
4. **`quote`** is copied character for character from the message (same spelling, dialect, typos), short, and contains
   the words that carry the symptom. Each symptom at most once per message.

## Specific beats general

Use the specific id and **not** also `pain`:

| Patient says | Tick |
| --- | --- |
| head hurts / pounding head / pressure across forehead | `headache` |
| chest pain, chest pressure, tight / heavy / squeezed chest, sore breastbone | `chest_pain` |
| earache, ear hurts | `ear_pain` |
| a tooth hurts, toothache | `toothache` |
| tooth hurts with cold/hot/sweet | `tooth_sensitivity` (add `toothache` only if they also describe ongoing tooth pain) |
| tooth hurts when biting or chewing | `pain_on_biting` |
| jaw hurts when chewing/eating | `jaw_pain_eating` |
| sore / scratchy / raw throat | `sore_throat` |
| burning or stinging when peeing | `urinary_burning` |
| burning rising behind the breastbone, acid coming up | `heartburn` |
| hurts when pressed / tender to touch | `tender_on_press` (plus `chest_pain` if it is the chest) |

Pain anywhere else (eye, face, sinuses, jaw at rest, neck, back, belly, joints, arms, legs, skin, gums) is `pain`.
`pain_moves_right_lower` describes how belly pain moved, so it is ticked together with `pain`.

## Boundaries between close ids

- `shortness_of_breath` (breathless, can't catch breath, puffed out) vs `breathing_severe` (cannot breathe at all,
  gasping, can't speak a sentence). Mild wording never gets `breathing_severe`.
- `blurred_vision` (blurry, foggy, hard to focus, "can't see clearly") vs `vision_loss` (cannot see at all from an eye,
  sight went black). "Can't see clearly/properly" is `blurred_vision`.
- `curtain_shadow` (dark curtain, shade, veil or shadow over part of the view) vs `flashes_floaters` (sparks, flashing
  lights, floating dots, cobwebs, specks).
- `discharge` (pus, sticky goo, eyes glued shut in the morning, ear or wound oozing) vs `eyelid_crusting` (crusts,
  flakes or dandruff-like scales on the lid edges or lashes).
- `swelling` (any swelling/puffiness) vs `face_lip_tongue_swelling` (lips, tongue, face or throat swelling, usually
  allergic). Swollen lip/face from a tooth abscess: `swelling`.
- `throat_tight` (throat closing, tight, hard to get air or swallow in a reaction) vs `sore_throat` (painful throat) vs
  `swallowing_difficulty` (food gets stuck / hard or painful to swallow).
- `rash` vs `non_blanching_rash` (only when they say it does not fade when pressed / glass test).
- `radiating_pain` is pain spreading from the chest or upper body **to the arm, jaw, neck or back** (the heart-attack
  pattern). Pain shooting from the back down a leg (sciatica) or from a tooth to the ear is `pain` (or the specific
  pain id), never `radiating_pain`.
- `curtain_shadow` needs a curtain/shadow/shade/veil over **part** of the view; "can't see anything" is `vision_loss`
  alone.
- `stiffness` (stiff joint/back) vs `stiff_neck` (neck stiff, can't bend chin to chest).
- `weakness` (weak, can't lift, legs give out from weakness) vs `joint_locking` (knee locks, gives way at the joint).
- `injury` covers falls, blows, twists, sprains, accidents, sports knocks, and lifting strain when they say they hurt
  themselves doing it ("pulled my back lifting boxes"); a time reference alone ("since I moved house") is not an
  injury. `bleeding` only for heavy bleeding that will not stop; a small cut that bled is `injury`.
- `faint` (passed out, blacked out, nearly fainted) vs `dizziness` (dizzy, room spinning, lightheaded).
- `confusion` (confused, not making sense, very drowsy, not themselves) — for the patient or, when someone writes on
  the patient's behalf ("my father is confused"), still `confusion`. Other-person rule exception: a message clearly
  written *for* the patient by a carer describes the patient.
- `screen_use` and `contact_lens` are habits: tick `present` when they say they use screens a lot / wear contacts.
- `weight_loss` only for unintended weight loss.

## Warning signs

Ids with `"warning": true` in spec.json can trigger an urgent-care rule. Tick them only when stated plainly. When in
doubt, leave them out: a missed tick is asked about later by the app; a false tick can send someone to an emergency
department for nothing.

## Not symptoms

Duration, severity numbers, triggers ("worse when I lie down"), side, medicines, allergies, history and diagnoses
("I think it's a migraine") are handled elsewhere: tick nothing for them.

## Replies to a question

When `question` is present, the message answers it. A bare yes/no ("yes", "no", "a bit", "not really", "اي", "لا",
"بەڵێ", "نەخێر") gets **nothing** (the app records those itself). A longer reply is read with the question as context:
Q "Is your vision affected?" A "a bit blurry when I read" → `blurred_vision` present, quote "a bit blurry".
