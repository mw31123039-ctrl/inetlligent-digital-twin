# Candidate models trained on 2026-12-07

Every candidate below was trained with `ai-service/scripts/train-cancer-advanced.py`, `train-cancer-localizer.py` or
`train-dental-public.py` and evaluated with the same scripts, splits and test images as the active model it would
replace. Activation needs a person's decision: the classifier upgrade gate (`scripts/review-cancer-upgrade.py`) does not
accept public cohorts without patient identities.

## Activation record

On 2026-12-07 the project owner reviewed this report and decided to activate **two** candidates by hand. The gate
was not used: HAM10000 groups images by lesion, not by verified patient, so the upgrade gate cannot accept it.

| Area | Now active | Replaced | Check after installation |
| --- | --- | --- | --- |
| Dermoscopy classifier | `dermoscopy-efficientnetv2s-20261206-c17b92b9` (weights SHA-256 `c17b92b9…`) | `ham10000-vit-q8-25be9e61` | Re-evaluated in place with `evaluate-cancer-models.py --models dermoscopy --write-calibration`: identical to the candidate evaluation (accuracy 86.2%, AUC 0.946, wrong images caught 170/172). New calibration entry: temperature 0.593, decision threshold 0.85. Grad-CAM heatmaps verified. |
| Breast ultrasound outline | `breast_ultrasound-mask-20261207T105508Z` (weights SHA-256 `4b42dc35…`, 256 px) | `breast_ultrasound-mask-20261120T113446Z` (192 px) | Loader accepts it (`research-ready`); a verification image gives an accepted region proposal. |
| Breast ultrasound classifier (activated later the same day) | `breast-ultrasound-efficientnetv2s-20261207-4a4f7b2d` (weights SHA-256 `4a4f7b2d…`) | `busi-vit-257147b3-onnx` | Activated only after the wrong-input weakness below was fixed with a hard image-type check for the breast pathway ([`../breast_ultrasound/image-kind-gate.md`](../breast_ultrasound/image-kind-gate.md)). Re-evaluated in place with the check on (`evaluate-cancer-models.py --models breast_ultrasound --write-calibration --exclude-from-calibration …/training-exclusions.json`): accuracy 74.7%, cancer sensitivity 75.6%, specificity 75.0%, AUC 0.839, wrong images caught **172/172** (lung CT 60/60), 0 of 1,310 breast test images rejected. New calibration entry: temperature 0.844, decision threshold 0.70. |

Not activated: both oral candidates (no gain) and the dental YOLO11s candidate (no gain, see below).

**Rollback.** The replaced files are in `ai-service/models/cancer-backups/20261207-before-activation/`, with
`SHA256SUMS.txt`. Copy `cancer/dermoscopy` back to `ai-service/models/cancer/dermoscopy`,
`cancer-localization/breast_ultrasound` back to `ai-service/models/cancer-localization/breast_ultrasound`, and
`calibration/cancer-calibration.json` back to `ai-service/calibration/`. The old dermoscopy evaluation outputs are in
`research-dermoscopy-evaluation/` there. The old calibration entry is also still in the live calibration file, so
restoring only the model files works too.

The breast classifier was replaced separately: its old files are in
`ai-service/models/cancer-backups/20261207-breast-before-activation/` (with `SHA256SUMS.txt`). Copy
`cancer/breast_ultrasound` back to `ai-service/models/cancer/breast_ultrasound`; its calibration entry is still in the
live calibration file, and the file as it was before is in `calibration/` there.

All numbers are image-level results on public research datasets. They are not clinical accuracy and say nothing about
patients outside those datasets.

## Classifiers (calibrated test metrics; "cancer" = any malignant class)

| Area | Model | Test images | Accuracy | Balanced accuracy | Cancer sensitivity | Specificity | Cancer AUC | Calibration error (ECE) | Wrong images caught |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| Dermoscopy | active: ham10000-vit-q8-25be9e61 | 1512 | 68.4% | 44.6% | 81.1% | 80.8% | 0.886 | 0.128 | 164/172 |
| Dermoscopy | **candidate: EfficientNetV2-S** (`dermoscopy-efficientnetv2s-v1`) | 1512 | **86.2%** | **81.1%** | 79.8% | **94.3%** | **0.945** | **0.030** | **170/172** |
| Breast US | active: busi-vit-257147b3-onnx | 1310 | 76.2% | 67.6% | 43.5% | 92.8% | 0.817 | 0.057 | 162/172 |
| Breast US | candidate: EfficientNetV2-S, BUSI + BUS-BRA development patients (`breast-effnetv2s-v2-multisource`) | 1310 | 74.7% | 75.0% | **75.6%** | 75.0% | 0.839 | 0.045 | **116/172** |
| Oral photo | active: oral-resnet18-mendeley-v1 | 48 | 85.4% | 85.5% | 87.0% | 84.0% | 0.894 | 0.083 | 181/184 |
| Oral photo | candidate: EfficientNetV2-S (`oral-effnetv2s-v1`) | 48 | 79.2% | 79.3% | 82.6% | 76.0% | 0.845 | 0.093 | 182/184 |
| Oral photo | candidate: DINOv2-base (`oral-dinov2b-v1`) | 48 | 83.3% | 83.1% | 78.3% | 88.0% | 0.904 | 0.098 | 182/184 |

Test sets: dermoscopy, the official ISIC 2018 Task 3 test set (the candidate trained on HAM10000 grouped by lesion);
breast, BUS-BRA test patients (752 patients, never used in training; the candidate's BUS-BRA training and validation
patients are listed in its `training-exclusions.json` and were removed from the calibration split, leaving 144
calibration images instead of 565); oral, the fixed 48-image test split of the Mendeley oral dataset.

**Reading the results.**

- *Dermoscopy*: the candidate is better on every measure except cancer sensitivity at the default decision rule
  (79.8% vs 81.1%: 245 vs 249 of 307 cancers found). **Activated on 2026-12-07** (see the activation record).
- *Breast*: the candidate finds many more cancers (75.6% vs 43.5%) at the cost of more false alarms (specificity 75.0%
  vs 92.8%). But its familiarity check, fitted on only 144 calibration images, is much weaker: 56 of 60 lung CT slices
  would receive a breast finding (10 of 60 for the active model). **Not recommended until the wrong-input gate is
  fixed**, for example by fitting the familiarity reference on more in-area images or by making the image-type check a
  hard gate for the breast pathway. *Update:* the image-type check was made a hard gate for the breast pathway (172 of
  172 wrong images stopped, no breast test image stopped) and the candidate was then activated; see the activation
  record.
- *Oral*: neither candidate beats the active model; with 48 test images the differences (2–3 images) are within noise.
  More oral images, not a larger network, is the next step.

## Localizer (breast ultrasound lesion outline)

| Model | Test images | Dice | IoU | Lesion-image Dice | Mean false area on normal images |
| --- | --- | --- | --- | --- | --- |
| active: small U-Net, 192 px | 120 | 0.629 | 0.556 | 0.599 | 0.3% |
| **candidate: ResNet-34 U-Net, 256 px** (`breast-resnet34-v1`) | 120 | **0.752** | **0.687** | **0.745** | 1.0% |

Same BUSI split (seed 73). See `breast-localizer-resnet34-v1/report-summary.json`. **Activated on 2026-12-07**;
outlines remain model behaviour, not a measured tumour size.

## Dental detector (visible-tooth boxes)

| Model | Epochs | Test images / boxes | Precision | Recall | mAP50 | mAP50-95 | ONNX size |
| --- | --- | --- | --- | --- | --- | --- | --- |
| active: YOLO11n (`models/dental-public`) | 30 | 120 / 2011 | 0.957 | 0.956 | 0.965 | 0.681 | 10.6 MB |
| candidate: YOLO11s, mixed precision (`models/dental-experiments/yolo11s-v1`) | 58 (early stop) | 120 / 2011 | 0.961 | 0.948 | 0.965 | 0.681 | 37.9 MB |

Same public FDI intraoral dataset (DentalMate6v, CC BY 4.0; 2541 / 246 / 120 train / validation / test images, 34
numbering labels collapsed to one "visible tooth" box class). The larger network gives the same test mAP50-95
(0.6806 vs 0.6806) with 3.6 times the file size and slower CPU inference. **Not recommended.** On this dataset the
box task is saturated; better tooth outlines need supervised crown masks, and per-tooth numbering or condition labels
would need new annotations, not a larger detector.
