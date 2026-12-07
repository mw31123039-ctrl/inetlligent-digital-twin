# Cancer image models: held-out evaluation summary

| Model | Test images | Accuracy | Balanced acc. | Macro F1 | Cancer sensitivity | Cancer specificity | Cancer AUC | Temperature | Inconclusive |
|---|---|---|---|---|---|---|---|---|---|
| oral-resnet18-mendeley-v1 | 48 | 85.4% | 85.5% | 0.854 | 87.0% | 84.0% | 0.894 | 0.7421 | 8.3% |
| lung-efficientnet-b0-506c398b-onnx | 98 | 96.9% | 96.9% | 0.959 | 98.9% | 100.0% | 0.998 | 0.6219 | 10.2% |
| breast-ultrasound-efficientnetv2s-20261207-4a4f7b2d | 1310 | 74.7% | 75.0% | 0.732 | 75.6% | 75.0% | 0.839 | 0.8438 | 30.5% |
| dermoscopy-efficientnetv2s-20261206-c17b92b9 | 1512 | 86.2% | 81.1% | 0.8 | 79.8% | 94.3% | 0.946 | 0.593 | 26.2% |

Per-model details, confusion matrices and charts are in each model folder. See research/CANCER_EVALUATION.md for the method.
