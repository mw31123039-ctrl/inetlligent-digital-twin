# Model card: Oral: mouth lesion photograph classifier

*Model version `oral-photo-efficientnetv2s-20261207-0928db5f` · weights SHA-256 `0928db5f50ac2b2b…` · evaluated 2026-12-07 with `ai-service/scripts/evaluate-cancer-models.py`.*

## Intended use

Education and research demonstration inside the HumanTwin workspace: showing how an image classifier responds to one prepared image, with its confidence, an explanation map and its limits. **Not intended** for diagnosis, screening, triage or treatment decisions, and not a substitute for examination by a clinician.

## Model

- **Architecture:** EfficientNetV2-S (ImageNet-1k initialisation), fine-tuned by this project with scripts/train-cancer-advanced.py (40 epochs, seed 42, bf16 autocast, label smoothing 0.1, square-root inverse frequency sampling); selected epoch 6 (raw weights) by highest grouped-validation balanced accuracy, then lowest NLL. ONNX opset 17, checked against PyTorch.
- **Source:** Trained locally; training report in ai-service/models/cancer-experiments/oral-effnetv2s-v1/oral_photo/report.json.
- **Licence:** Model trained by the project from BSD-3-Clause (torchvision) initial weights; Mendeley Oral Images Dataset v2 images are CC BY 4.0.
- **Classes (output order):** benign_lesion, malignant_lesion
- **Classes counted as cancer in the binary view:** malignant_lesion

## Data

- **Training data:** Mendeley Oral Images Dataset v2, split by the fixed image-group split used by the installed model; the test split is not read here; 49 images held out for model selection.
- **Evaluation data:** Mendeley Oral Images Dataset v2 (Chandrashekar et al., CC BY 4.0), fixed image-group split from training: validation split for calibration, test split for metrics. The test split was inspected during earlier development (research/CANCER_MODEL_IMPROVEMENT.md), so it is not a new blind test.
- **Test split:** 48 images (benign_lesion: 25, malignant_lesion: 23).

## Input and preprocessing

- **Accepted input:** One close-up colour photograph of a visible lesion inside the mouth.
- **Preprocessing:** RGB; exact resize to 384 x 384 with antialiased bilinear interpolation (PIL); scale 1/255; ImageNet mean and std.
- **Parity:** the service tensor matches the model's own reference pipeline within 1e-5 (`ai-service/tests/test_cancer_preprocessing.py`).
- **Explanation:** Grad-CAM on the final feature map; class-specific, equal to the class activation map for this head.

## Measured performance (held-out test split)

| Metric | Value (95% CI) |
|---|---|
| Accuracy | 79.2% (65.7-88.3) |
| Balanced accuracy | 79.3% |
| Macro F1 | 0.792 |
| Sensitivity (cancer vs not) | 82.6% (62.9-93.0) |
| Specificity (cancer vs not) | 76.0% (56.6-88.5) |
| AUC (cancer vs not) | 0.845 |
| F1 (cancer vs not) | 0.792 |

Full tables, the confusion matrix and charts: [`research/cancer-evaluation/oral_photo/metrics.md`](../cancer-evaluation/oral_photo/metrics.md).

## Confidence, "inconclusive" and input checks

- Temperature scaling fitted on 49 calibration images: T = 1.4742; expected calibration error on the test split 0.117 before and 0.093 after.
- A finding is shown only when the calibrated top-class probability is at least 0.5; otherwise the result is inconclusive (0.0% of test images; accuracy 79.2% when answered).
- Wrong-area and synthetic images: 182 of 184 were rejected by the input checks or reported as inconclusive; 2 would still receive a finding.

## Known limitations

- There is no "normal mouth" class: every image is treated as showing a lesion.
- No patient identifiers exist, so splits are by image group, not by patient.
- The 48-image test set gives wide confidence intervals and was inspected during earlier development.
- All photographs come from one published collection; other cameras, lighting and populations are untested.
- Validation is grouped by lesion or near-duplicate image group, not verified patients.
- Public research datasets; no clinical, device, skin-tone or geographic validation.
- Not a diagnosis, personal cancer probability, stage or tumour location.
- Confidence is a property of the model, not a personal probability of cancer. Results are research output and have no clinical validation.
