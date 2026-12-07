# Model card: Skin: dermoscopy lesion classifier

*Model version `dermoscopy-efficientnetv2s-20261206-c17b92b9` · weights SHA-256 `c17b92b93f8ef7a8…` · evaluated 2026-12-07 with `ai-service/scripts/evaluate-cancer-models.py`.*

## Intended use

Education and research demonstration inside the HumanTwin workspace: showing how an image classifier responds to one prepared image, with its confidence, an explanation map and its limits. **Not intended** for diagnosis, screening, triage or treatment decisions, and not a substitute for examination by a clinician.

## Model

- **Architecture:** EfficientNetV2-S (ImageNet-1k initialisation), fine-tuned by this project with scripts/train-cancer-advanced.py (20 epochs, seed 42, bf16 autocast, label smoothing 0.1, square-root inverse frequency sampling); selected epoch 6 (ema weights) by highest grouped-validation balanced accuracy, then lowest NLL. ONNX opset 17, checked against PyTorch.
- **Source:** Trained locally; training report in ai-service/models/cancer-experiments/derm-effnetv2s-v1/dermoscopy/report.json.
- **Licence:** Model trained by the project from BSD-3-Clause (torchvision) initial weights; HAM10000 (ISIC 2018 Task 3 training set) images are CC BY-NC 4.0 (non-commercial).
- **Classes (output order):** benign_keratosis-like_lesions, basal_cell_carcinoma, actinic_keratoses, vascular_lesions, melanocytic_Nevi, melanoma, dermatofibroma
- **Classes counted as cancer in the binary view:** melanoma, basal_cell_carcinoma, actinic_keratoses

## Data

- **Training data:** HAM10000 (ISIC 2018 Task 3 training set), split by HAM10000 lesion_id (one lesion never spans train/validation); 1493 images held out for model selection.
- **Evaluation data:** ISIC 2018 Task 3 (HAM10000 challenge; CC BY-NC 4.0, attribution: ISIC Archive, Tschandl et al. 2018, Codella et al. 2019): official validation set (193 images) for calibration and official test set (1,512 images) for metrics. The model was fine-tuned on HAM10000, i.e. the challenge training set; the validation and test images were released separately.
- **Test split:** 1512 images (benign_keratosis-like_lesions: 217, basal_cell_carcinoma: 93, actinic_keratoses: 43, vascular_lesions: 35, melanocytic_Nevi: 909, melanoma: 171, dermatofibroma: 44).

## Input and preprocessing

- **Accepted input:** One dermoscopy image of a single skin lesion (not an ordinary phone photograph).
- **Preprocessing:** RGB; exact resize to 384 x 384 with antialiased bilinear interpolation (PIL); scale 1/255; ImageNet mean and std.
- **Parity:** the service tensor matches the model's own reference pipeline within 1e-5 (`ai-service/tests/test_cancer_preprocessing.py`).
- **Explanation:** Grad-CAM on the final feature map; class-specific, equal to the class activation map for this head.

## Measured performance (held-out test split)

| Metric | Value (95% CI) |
|---|---|
| Accuracy | 86.2% (84.4-87.9) |
| Balanced accuracy | 81.1% |
| Macro F1 | 0.8 |
| Sensitivity (cancer vs not) | 79.8% (75.0-83.9) |
| Specificity (cancer vs not) | 94.3% (92.8-95.5) |
| AUC (cancer vs not) | 0.946 |
| F1 (cancer vs not) | 0.789 |

Full tables, the confusion matrix and charts: [`research/cancer-evaluation/dermoscopy/metrics.md`](../cancer-evaluation/dermoscopy/metrics.md).

## Confidence, "inconclusive" and input checks

- Temperature scaling fitted on 193 calibration images: T = 0.593; expected calibration error on the test split 0.181 before and 0.03 after.
- A finding is shown only when the calibrated top-class probability is at least 0.85; otherwise the result is inconclusive (26.2% of test images; accuracy 94.8% when answered).
- Wrong-area and synthetic images: 170 of 172 were rejected by the input checks or reported as inconclusive; 2 would still receive a finding.

## Known limitations

- Trained on a dataset dominated by moles (about two thirds of images) and by lighter skin types; performance on darker skin is unknown.
- Several images per lesion exist in HAM10000; image-level evaluation can be optimistic.
- Not trained on phone photographs; such images are often rejected or flagged as unfamiliar.
- Validation is grouped by lesion or near-duplicate image group, not verified patients.
- Public research datasets; no clinical, device, skin-tone or geographic validation.
- Not a diagnosis, personal cancer probability, stage or tumour location.
- Confidence is a property of the model, not a personal probability of cancer. Results are research output and have no clinical validation.
