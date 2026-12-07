# Breast ultrasound: image-type check as a hard gate

*Measured 2026-12-07. Code: `ai-service/app/cancer_image_type.py` (`image_kind_finding`, `GATED_MODALITIES`),
applied in `ai-service/app/cancer.py` (`with_image_kind`). Tests: `ai-service/tests/test_cancer_image_kind_gate.py`.*

## Why

The EfficientNetV2-S breast candidate (`breast-ultrasound-efficientnetv2s-20261207-4a4f7b2d`) finds far more cancers
on the external BUS-BRA test patients than the model it replaced (sensitivity 75.6% vs 43.5%). But its own
familiarity check is fitted on only 144 calibration images, because the BUS-BRA patients used in its training were
removed from calibration. With that check alone, **56 of 60 lung CT slices** received a breast finding: grey CT slices
pass the quality checks for ultrasound and look familiar enough to the model.

## What the gate does

Before the breast classifier runs, the image goes through the app's image-type check (CLIP ViT-B/32, model
`clip-image-kind-f32-3d74acf9`, in `ai-service/models/cancer-image-type/`). It compares the image with short text
descriptions of each supported image kind and uses the same decision rule as the image-type suggestion in the app
(top similarity at least 0.24 and at least 0.015 above the next kind).

- If the check is **decisive** that the image is **another kind** (for example a CT slice or a skin photo), the result
  is *input rejected* with the code `wrong-image-kind`.
- If it is decisive for breast ultrasound, or **not decisive**, the image goes on to the model and its usual quality,
  confidence and familiarity checks. An ambiguous image is never rejected by this gate alone.
- If the image-type check is **not installed**, every breast result is limited to *inconclusive*
  (`image-kind-unchecked`): the pathway fails closed.
- Only the breast pathway is gated. The dermoscopy, oral and lung pathways keep their own checks until their in-area
  images have been measured the same way.

## Results

Same images as the main evaluation: 1,310 BUS-BRA test images (752 patients, never used in training) and 172
other-area or synthetic images (60 dermoscopy, 60 lung CT slices, 48 oral photos, 4 synthetic).

| Rule | Breast test images stopped | Wrong images that still get a finding |
| --- | --- | --- |
| Model familiarity check only (fitted on 144 images) | 1.2% | 56 / 172 (all lung CT) |
| Stricter familiarity cut (10th percentile) | 8.7% | 11 / 172 |
| **Image-type check, decisive other kind (chosen)** | **0 / 1,310** | **0 / 172** |
| Image-type check, breast must be the top kind | 0.6% | 0 / 172 |

The chosen rule stops every wrong image without stopping any breast test image, and does not change which breast
images are answered (69.5% answered, 81.9% correct when answered). The image-type check put breast ultrasound first
for 1,302 of the 1,310 test images; the other 8 were "other ultrasound", which is not decisive enough to reject.

Re-evaluated after installation with `scripts/evaluate-cancer-models.py --models breast_ultrasound --write-calibration`
(the evaluation applies the same gate): wrong images caught **172 / 172** (lung CT 60 / 60), no breast test image
rejected. See [`metrics.md`](metrics.md).

## Limits

- 172 wrong images from four sources are a small sample. Other grey images (for example mammograms, MRI slices or
  other ultrasound) were not part of this set; ultrasound of other organs is the most likely to pass.
- CLIP was not trained for medical images. It recognises the *kind* of picture, not its content or quality.
- The decision rule and the text descriptions were chosen before this measurement, for the image-type suggestion, and
  were not tuned on these images.
