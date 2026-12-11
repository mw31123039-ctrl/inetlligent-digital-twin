# Cancer image models: evaluation, calibration and explainability

This note documents how the four image models in the Cancer research module were evaluated and how
their confidence, "inconclusive" decision, input checks and heatmaps work. Results tables and
charts are generated, not hand-written: see `research/cancer-evaluation/` and the model cards in
`research/model-cards/`.

## 1. Pipeline (upload to report)

1. **Browser** (`frontend/src/cancer/model.ts`, `readResearchImage`): checks type (JPEG/PNG) and size,
   reads the header dimensions before decoding, draws the image on a white background, downsizes
   to at most 2,048 px with high-quality smoothing, re-encodes as JPEG (quality 0.95, which also
   strips metadata) and hashes it (SHA-256).
2. **Laravel** (`backend/app/Http/Controllers/CancerResearchController.php`): authentication,
   consent flags, JPEG marker check, forwards only the whitelisted fields to the AI service, then
   validates the answer against `contracts/cancer-result.schema.json` and re-checks the outcome
   rules (`backend/app/Services/CancerResultContract.php`). The result is kept for 30 minutes,
   encrypted, so the user can save exactly that output to History.
3. **AI service** (`ai-service/app/cancer.py`, `infer_cancer`):
   decode JPEG → input checks (`cancer_quality.py`) → if rejected, stop → preprocessing from the
   manifest → ONNX Runtime (CPU) → temperature scaling and familiarity check
   (`cancer_calibration.py`) → heatmap (`cancer_explain.py`) → outcome.
4. **Frontend report** (`CancerResultCard.vue`, `report.ts`): finding, calibrated confidence with the
   decision threshold, heatmap overlay, plain-language meaning, suggested next step, link to the
   knowledge guide, image checks, save to History and PDF export (browser print dialog).

## 2. Outcomes

| Outcome | When | What the user sees |
|---|---|---|
| `input-rejected` | An input check with severity `reject` fired (for example a colour photograph sent to the CT model, a grayscale image sent to the dermoscopy model, a blank image). The model is not run. | "Image not accepted", the reason, and what to upload instead. |
| `inconclusive` | Any of: a `limiting` input check (severe blur, very dark, mostly white, colour overlay on a scan); calibrated top-class probability below the model's decision threshold; image unlike the model's reference images (familiarity check). | "Inconclusive", the reasons, the closest category marked as *not* a finding. |
| `finding` | None of the above. | The category in plain language, confidence, heatmap and next step. |

## 3. Preprocessing parity

Each model's test-time preprocessing was re-derived from its own sources (Hugging Face
`preprocessor_config.json` for the two ViTs, the training code for the EfficientNet and ResNet)
and compared numerically with the service tensor. `ai-service/tests/test_cancer_preprocessing.py`
asserts agreement within 1e-5 against `transformers.ViTImageProcessor` (dermoscopy, breast) and the
torchvision training transform (lung, oral). All four already matched: exact 224 x 224 resize
with antialiased bilinear interpolation (no centre crop), scale 1/255, per-model mean and std,
RGB with grayscale replicated. The only browser-side change is high-quality smoothing when a large
upload is downscaled, so it behaves like the antialiased resize used in training.

*Update 2026-12-07:* the dermoscopy ViT was replaced by a locally trained EfficientNetV2-S (384 x 384,
ImageNet mean and std; see the [activation record](cancer-evaluation/candidates-2026-12-07/README.md)).
Its parity test compares the service tensor with the PIL stretch, `ToTensor` and `Normalize` evaluation
transform of `scripts/train-cancer-advanced.py`; the `ViTImageProcessor` test now covers breast only.

*Later on 2026-12-07:* the breast ViT was also replaced by a locally trained EfficientNetV2-S (BUSI plus BUS-BRA
development patients), with the same training-transform parity test, so no ViT remains among the active cancer
models. The breast pathway now also has a hard image-type check, because the new model's own familiarity check let
lung CT slices through: [breast_ultrasound/image-kind-gate.md](cancer-evaluation/breast_ultrasound/image-kind-gate.md).

## 4. Evaluation protocol

Script: `ai-service/scripts/evaluate-cancer-models.py`. Every image passes through the same path
as the app (browser-style JPEG preparation, `decode_image`, input checks, `prepare_input`, the
installed ONNX file). Model files are only read.

| Model | Calibration split (fitting only) | Test split (reported) | Why this data |
|---|---|---|---|
| Skin (dermoscopy EfficientNetV2-S; the ViT until 2026-12-07) | ISIC 2018 Task 3 validation, 193 images | ISIC 2018 Task 3 test, 1,512 images | The model was fine-tuned on HAM10000 (the challenge training set); validation and test were released separately. |
| Oral (ResNet-18) | Project validation split, 49 images | Project test split, 48 images | Fixed image-group split from training. The test split was inspected during earlier development. |
| Lung (EfficientNet-B0) | 40% of the author's 165-image held-out split, by near-duplicate cluster | Remaining 60% (98 images) | The author's own held-out images; the public dataset's original "test" folder overlaps the training pool. |
| Breast (EfficientNetV2-S; the ViT until 2026-12-07) | 30% of BUS-BRA, by patient, minus the 421 images of patients used in training (144 images) | 70% of BUS-BRA (1,310 images, 752 patients, never used in training) | BUS-BRA test patients are external to training. BUS-BRA has no "normal" images. |

Metrics on the test split (argmax decision): accuracy, balanced accuracy, macro F1, per-class
sensitivity/specificity/precision/F1/one-vs-rest AUC, confusion matrix, and a binary "cancer vs not"
view (sensitivity, specificity, F1, AUC). Intervals: Wilson score (95%) for proportions; bootstrap
with 2,000 resamples for AUC. Calibration: expected calibration error (15 bins), negative
log-likelihood and multiclass Brier score, before and after temperature scaling.

**Fitted on the calibration split only:**
- *Temperature* minimising negative log-likelihood (golden-section search on log T).
- *Decision threshold*: the value in 0.50-0.95 (step 0.05) with the highest accuracy among answered
  images while answering at least 75% of the calibration images.
- *Familiarity reference*: per-class centroids of L2-normalised image embeddings (global-average-pooled
  feature map for the CNNs, CLS token for the ViTs); the minimum similarity is the 2nd percentile of
  the calibration images. Images below it are reported as "unfamiliar" (inconclusive).

The fitted values are stored in `ai-service/calibration/cancer-calibration.json`, keyed by the
SHA-256 of the model weights; an entry is ignored if the weights, version or labels change.

**Wrong-input analysis:** 60 test images from each of the other three datasets plus synthetic images
(noise, gradient, a coloured scene, gray noise) are passed to each model; the report counts how many
are rejected, flagged unfamiliar, or would still receive a finding.

## 5. Explainability

| Model family | Method | Notes |
|---|---|---|
| ResNet-18, EfficientNet-B0, EfficientNetV2-S (global average pooling + linear head) | Grad-CAM | For this head Grad-CAM's channel weights equal the classifier weights divided by the number of positions, so the map is `ReLU(W[c] · F)` on the last feature map (7 x 7 at 224 px, 12 x 12 for the 384 px EfficientNetV2-S). Computed without gradients from an extra ONNX output added in memory. At load time the head is replayed in NumPy and must reproduce the graph's logits, otherwise the method is disabled. |
| ViT-Base (CLS token) | Attention rollout | Head-averaged attention of all 12 layers with the residual identity, multiplied through; CLS-to-patch row on the 14 x 14 grid. Not class-specific. |
| Any other graph | Occlusion sensitivity | 4 x 4 patch occlusion, the original method, kept as a fallback. |

Heatmaps show model behaviour, not tumour boundaries; the result card and PDF say so.

### Lesion location (separate supervised models)

Only skin dermoscopy and breast ultrasound have an installed location model. Oral photographs have
a trained candidate that is deliberately not installed (below); lung CT slices are in progress.

Oral candidate, 2026-12-11 (`scripts/prepare-oral-localization.py`, OralTriD, Zenodo 15702341,
CC BY 4.0): 764 clinical photos of oral lichen planus (OLP), leukoplakia (OLK) and benign ulcers
(OBU) outlined by dental specialists. The release has 42 pairs of pixel-identical photos outlined
twice; 41 agree (same diagnosis, median Dice .91) and are merged into one photo with both outlines,
and one pair with different diagnoses and areas (OLK-n286 / OLP-n17) is dropped. The official val
photos are the test set. ResNet-34 U-Net, 384 px, threshold .7 from validation. Test at the shipped
512 px output: OLP .747 (62 photos, 5 below .5), OLK .737 (58, 8), OBU .621 (47, 14); published
oral lesion segmentation is about .80. OralTriD has no cancer class. On the oral classifier's own
held-out cancer photos (Mendeley, no outlines) the candidate outlined a plausible area on 4 of 6
but missed the main tumour on 2 (a large ulcerated lesion and a gingival mass). Because the app
would show the outline as "where to look" next to a cancer result, it is not installed; it is
kept in `models/cancer-localization-candidates/oral_photo-oraltrid-20261211/`. An oral cancer
outline set (Piyarathne et al., Zenodo 10664056, CC BY-NC-ND, on request) would be needed.

Update 2026-12-10, `app/cancer_localization.region_mask`: the region used to be the model's 192/256 px
grid, stretched to the photo, so its edge showed 5-10 px stair steps. It is now made at the photo's
own resolution (longest side at most 512 px): the model output (logits) is resized smoothly before
the threshold, separate specks under 10% of the largest region are dropped and holes inside a region
are filled. The page draws it as a vector path (marching squares, two rounds of corner cutting), with
a new default "Highlight" view: surroundings dimmed, region tinted, smooth outline.

Measured against the expert reference masks, at the same 512 px resolution (validation was used to
choose among 5 variants; test was run once):

| Set | Images | Dice before | Dice after | Mean HD95 before | after |
|---|---|---|---|---|---|
| ISIC 2016 dermoscopy, validation | 131 | .9185 | .9201 | 29.7 px | 28.7 px |
| ISIC 2016 dermoscopy, test | 379 | .8967 | .8983 | 33.8 px | 32.4 px |
| BUSI breast ultrasound, validation | 120 | .8033 | .8043 | not recorded | not recorded |
| BUSI breast ultrasound, test | 120 | .7514 | .7521 | 89.4 px | 88.9 px |

The accuracy gain is small; the change is mainly a truthful edge instead of a grid artefact.
Per-image test Dice after the change: dermoscopy median .934, 10th percentile .808, 8/379 below .5;
breast ultrasound median .895, 22/120 below .5 (missed lesions and regions proposed on normal
images). The outline marks the lesion, benign or malignant; it does not say where cancer is.

Update 2026-12-11, breast ultrasound location model retrained on BUSI plus BUS-BRA
(`scripts/prepare-breast-localization.py`; BUS-BRA from Zenodo record 8231412, 1,875 images from
1,064 patients with expert lesion outlines). BUS-BRA is split by patient with the dataset's own
5-fold assignment (fold 1 test, fold 2 validation, folds 3-5 training); BUSI keeps its earlier
split, which has no near-copies across splits (perceptual hash within 4 bits). Same architecture
(ResNet-34 U-Net, 256 px); threshold 0.3 chosen on validation. Test, at the shipped 512 px output:

| Test set | Lesion images | Mean Dice before | after | Median after | Below .5 before | after | Mean HD95 before | after |
|---|---|---|---|---|---|---|---|---|
| BUS-BRA (patients never seen) | 376 | .630 | .891 | .925 | 104 | 7 | 124.3 px | 16.5 px |
| BUSI | 101 | .746 | .731 | .884 | 18 | 21 | 88.8 px | 74.6 px |

On BUSI normal images both models leave 15 of 19 empty. The BUSI change is not significant: paired
bootstrap of the per-image Dice difference −.015, 95% interval −.049 to +.014 (12 images better,
14 worse). The old model failed on images from another hospital's scanner (BUS-BRA); the new one
does not, at no measurable cost on BUSI. The previous model is kept in
`models/cancer-localization-archive/breast_ultrasound-20261207/`.

External test, never used for training or threshold choice: BrEaST-Lesions_USG (The Cancer
Imaging Archive, CC BY 4.0; Pawłowska et al., Sci Data 2024), 256 images of 256 patients from
Poland, 197 biopsy-confirmed (`scripts/prepare-breast-external-test.py`; only the tumour outline is
the reference).

| BrEaST | Lesion images | Mean Dice | Median | Below .5 | Mean HD95 | Normal images left empty |
|---|---|---|---|---|---|---|
| Previous model | 252 | .561 | .818 | 91 | 217.0 px | 4/4 |
| New model | 252 | .689 | .873 | 57 | 110.8 px | 3/4 |

Published cross-hospital breast ultrasound segmentation Dice is about .49-.66, so .69 is in line
with, not beyond, the state of the art; one image in five is still outlined poorly on a new device.

### Breast classifier on the external BrEaST set

The installed breast classifier (EfficientNetV2-S, BUSI + 30% of BUS-BRA) was run on the same
external images through the app's own path (browser JPEG, input checks, calibration, familiarity).
By raw top category it does poorly away from its training devices: cancer AUC .797 (95% CI .738-.851;
biopsy-confirmed only .769), and it ranks "normal" first for 114 of 252 lesions, including 32 of 98
cancers. "Normal" was learned from a single source (BUSI). The app's existing checks hold this back:

| BrEaST, as the app reports it | Malignant (98) | Benign (154) | Normal (4) |
|---|---|---|---|
| Finding "malignant" | 35 | 6 | 0 |
| Finding "benign" | 7 | 39 | 0 |
| Finding "normal" | 0 | 0 | 0 |
| Inconclusive | 56 | 109 | 4 |

So no cancer is reported as normal, but on a new device the classifier answers for only 35% of
images; when it does answer it is right for 74 of 87 (85%), and 7 of 42 answered cancers are
called benign. Since 2026-12-12 a "normal" answer is also withheld when the breast outline model
marks a possible lesion (`app/cancer.py`, reason `lesion-outlined`). On BrEaST this changes no
outcome (those images were already inconclusive) but gives the clearer reason for 30 cancers and
51 benign lesions; it is a second, independent safeguard for images the familiarity check accepts.
A better fix is training data with normal images from other devices: BUS-UCLM (Spain, CC BY 4.0,
419 normal images) was identified, but its host returned a browser check instead of the files, so
it was not used.

## 6. Input checks

Rule-based measurements in `ai-service/app/cancer_quality.py` (no model): contrast, brightness,
share of saturated colour pixels, share of pure-white pixels, sharpness (variance of the Laplacian at
512 px) and a conservative frontal-face detector (privacy warning). Thresholds were set so that none
of the 323 local oral photographs and none of the installed verification images is rejected or
limited (`ai-service/tests/test_cancer_quality.py`), and so that colour/grayscale mismatches between
areas are rejected. On the held-out test splits above, no in-area image was rejected by these
checks (see "Input checks and familiarity" in each `metrics.md`).

## 7. Limitations to state in the thesis

- These are research evaluations on public datasets, not clinical validation.
- Oral and lung test sets are small (48 and 98 images); intervals are wide.
- Lung near-copy check (2026-12-11): the public dataset's original folders repeat many training
  images in "test", which is why the author's de-duplicated split is used. Within that split, 21 of
  the 165 held-out slices still have a training slice within 4 bits of perceptual hash. Accuracy on
  the 98 reported test slices is 96.9%; on the 86 with no training slice within 4 bits it is 96.5%,
  and on the 46 with none within 8 bits 95.7%. Near-copies therefore do not explain the result, but
  the dataset has no patient IDs, so neighbouring slices of one patient may still sit on both sides.
- The breast model finds 75.6% of cancers on external test patients but labels about a quarter of benign lesions as
  malignant (specificity 75.0%). The earlier ViT found only about 44% (domain shift).
- Skin results are for dermoscopy images from the ISIC archive; phone photographs and darker skin
  types are not represented.
- Splits are by image group, cluster or patient as available; the oral data has no patient IDs.
- Confidence is calibrated on one dataset per model and may not transfer to other devices.

## 8. Reproduce

```powershell
cd ai-service
# The venv's python.exe is blocked by Application Control on this machine; use the managed interpreter:
$env:PYTHONPATH = "$PWD\.venv\Lib\site-packages"
$py = "$env:APPDATA\uv\python\cpython-3.12-windows-x86_64-none\python.exe"
& $py scripts/evaluate-cancer-models.py --download            # once: ISIC 2018, LungCancer4Types + author split, BUS-BRA (~730 MB)
& $py scripts/evaluate-cancer-models.py --write-calibration   # about 15 minutes on CPU
& $py scripts/evaluate-cancer-models.py --cards-only          # regenerate model cards from metrics.json
```

Dataset licences: ISIC 2018 (CC BY-NC 4.0), LungCancer4Types (Apache-2.0), BUS-BRA (CC BY 4.0),
Mendeley Oral Images v2 (CC BY 4.0). Downloads are stored in the git-ignored
`ai-service/training-data/cancer-eval/`.
