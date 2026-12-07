# Model card: Breast: ultrasound image classifier

*Model version `breast-ultrasound-efficientnetv2s-20261207-4a4f7b2d` · weights SHA-256 `4a4f7b2d9f2c2da4…` · evaluated 2026-12-07 with `ai-service/scripts/evaluate-cancer-models.py`.*

## Intended use

Education and research demonstration inside the HumanTwin workspace: showing how an image classifier responds to one prepared image, with its confidence, an explanation map and its limits. **Not intended** for diagnosis, screening, triage or treatment decisions, and not a substitute for examination by a clinician.

## Model

- **Architecture:** EfficientNetV2-S (ImageNet-1k initialisation), fine-tuned by this project with scripts/train-cancer-advanced.py (30 epochs, seed 42, bf16 autocast, label smoothing 0.1, square-root inverse frequency sampling); selected epoch 6 (ema weights) by highest grouped-validation balanced accuracy, then lowest NLL. ONNX opset 17, checked against PyTorch.
- **Source:** Trained locally; training report in ai-service/models/cancer-experiments/breast-effnetv2s-v2-multisource/breast_ultrasound/report.json.
- **Licence:** Model trained by the project from BSD-3-Clause (torchvision) initial weights; BUSI breast ultrasound (Al-Dhabyani et al., Data in Brief 2020) images are CC0 1.0 (Kaggle release); cite the paper.
- **Classes (output order):** benign, malignant, normal
- **Classes counted as cancer in the binary view:** malignant

## Data

- **Training data:** BUSI breast ultrasound (Al-Dhabyani et al., Data in Brief 2020), split by exact + perceptual (dHash <= 3 bits) near-duplicate groups; 235 images held out for model selection. Plus 421 images from BUS-BRA (Gomez-Flores et al. 2024, CC BY 4.0) patients from the evaluation calibration split only.
- **Evaluation data:** BUS-BRA (Gomez-Flores et al. 2024, Zenodo 10.5281/zenodo.8231412, CC BY 4.0): 1,875 biopsy-proven breast ultrasound images from 1,064 patients in Brazil, external to the model's training data (BUSI). Split by patient: 30% calibration, 70% test. BUS-BRA has no "normal" images, so the model's normal class is never correct here. 421 calibration-split images used in the candidate's training were removed from calibration; the test split is unchanged.
- **Test split:** 1310 images (benign: 887, malignant: 423, normal: 0).

## Input and preprocessing

- **Accepted input:** One breast ultrasound image (not a mammogram or MRI).
- **Preprocessing:** RGB (grayscale replicated); exact resize to 384 x 384 with antialiased bilinear interpolation (PIL); scale 1/255; ImageNet mean and std.
- **Parity:** the service tensor matches the model's own reference pipeline within 1e-5 (`ai-service/tests/test_cancer_preprocessing.py`).
- **Explanation:** Grad-CAM on the final feature map; class-specific, equal to the class activation map for this head.

## Measured performance (held-out test split)

| Metric | Value (95% CI) |
|---|---|
| Accuracy | 74.7% (72.3-77.0) |
| Balanced accuracy | 75.0% |
| Macro F1 | 0.732 |
| Sensitivity (cancer vs not) | 75.6% (71.3-79.5) |
| Specificity (cancer vs not) | 75.0% (72.0-77.7) |
| AUC (cancer vs not) | 0.839 |
| F1 (cancer vs not) | 0.663 |

Full tables, the confusion matrix and charts: [`research/cancer-evaluation/breast_ultrasound/metrics.md`](../cancer-evaluation/breast_ultrasound/metrics.md).

## Confidence, "inconclusive" and input checks

- Temperature scaling fitted on 144 calibration images: T = 0.8438; expected calibration error on the test split 0.041 before and 0.045 after.
- A finding is shown only when the calibrated top-class probability is at least 0.7; otherwise the result is inconclusive (30.5% of test images; accuracy 81.9% when answered).
- Wrong-area and synthetic images: 116 of 172 were rejected by the input checks or reported as inconclusive; 56 would still receive a finding.

## Known limitations

- On the external BUS-BRA dataset (Brazil, different devices) it misses more than half of the cancers: this is a domain shift that the in-domain benchmark hides.
- The "normal" class could not be evaluated externally because BUS-BRA contains only biopsied lesions.
- Grayscale CT slices are not always recognised as the wrong image type.
- Not suitable for screening or for deciding whether a lump needs a biopsy.
- Validation is grouped by lesion or near-duplicate image group, not verified patients.
- Public research datasets; no clinical, device, skin-tone or geographic validation.
- Not a diagnosis, personal cancer probability, stage or tumour location.
- Confidence is a property of the model, not a personal probability of cancer. Results are research output and have no clinical validation.
