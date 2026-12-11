"""Supervised 2D masks, kept separate from classifier attention maps.

A localizer needs its own pixel-labelled training data and measured held-out mask
overlap. A lesion mask does not establish malignancy, and a semantic nuclei mask
does not establish an individual cell diagnosis. Inference never saves an image.
"""
import hashlib
import json
import threading
from pathlib import Path
from typing import Annotated, Literal

import cv2
import numpy as np
from pydantic import Field, model_validator

from .cancer import ClosedModel, decode_image
from .cancer_quality import ImageChecks, check_image

LocalizationModality = Literal['skin_photo', 'dermoscopy', 'oral_photo', 'lung_ct_slice',
                               'breast_ultrasound', 'mammogram', 'breast_mri_slice', 'histology_he']
INPUTS = {
    'skin_photo': ('Skin photograph', 'lesion'),
    'dermoscopy': ('Skin dermoscopy', 'lesion'),
    'oral_photo': ('Oral photograph', 'lesion'),
    'lung_ct_slice': ('Lung CT slice', 'lesion'),
    'breast_ultrasound': ('Breast ultrasound', 'lesion'),
    'mammogram': ('Mammogram', 'lesion'),
    'breast_mri_slice': ('Breast MRI slice', 'lesion'),
    'histology_he': ('H&E tissue microscopy', 'tumour-nuclei'),
}
_cache = {}
_lock = threading.Lock()


class MaskEvaluation(ClosedModel):
    reference: str = Field(min_length=1, max_length=240)
    validation_images: int = Field(strict=True, ge=1)
    test_images: int = Field(strict=True, ge=1)
    validation_dice: float = Field(ge=0, le=1)
    test_dice: float = Field(ge=0, le=1)
    test_iou: float = Field(ge=0, le=1)
    patient_disjoint: bool | None
    independent_clinical_validation: Literal[False] = False


class LocalizationManifest(ClosedModel):
    schema_version: Literal['humantwin-localizer-model-v1']
    modality: LocalizationModality
    model_version: str = Field(pattern=r'^[A-Za-z0-9][A-Za-z0-9._-]{0,79}$')
    target: Literal['lesion', 'tumour-nuclei']
    source_label: str = Field(min_length=1, max_length=120)
    source_url: str = Field(pattern=r'^https://[^\s]+$', max_length=500)
    license: str = Field(min_length=1, max_length=120)
    input_description: str = Field(min_length=1, max_length=240)
    weights_sha256: str = Field(pattern=r'^[a-f0-9]{64}$')
    input_size: int = Field(strict=True, ge=64, le=512)
    preprocessing: Literal['rgb-unit-letterbox-v1']
    output: Literal['binary-logits']
    threshold: float = Field(ge=.05, le=.95)
    evaluation: MaskEvaluation
    research_only: Literal[True]

    @model_validator(mode='after')
    def matching_target(self):
        if INPUTS[self.modality][1] != self.target or self.input_size % 16:
            raise ValueError('The mask target or input size is incompatible.')
        return self


class LocalizationRequest(ClosedModel):
    modality: LocalizationModality
    image_data_url: str = Field(pattern=r'^data:image/jpeg;base64,[A-Za-z0-9+/=]+$', max_length=1500000)
    consent_local: Literal[True]
    modality_confirmed: Literal[True]
    research_only_acknowledged: Literal[True]


class BinaryMask(ClosedModel):
    """Row-major run lengths, starting with background; covers the whole image."""
    width: int = Field(strict=True, ge=1, le=512)
    height: int = Field(strict=True, ge=1, le=512)
    encoding: Literal['rle-background-first'] = 'rle-background-first'
    counts: list[Annotated[int, Field(strict=True, ge=0)]] = Field(min_length=1, max_length=262145)

    @model_validator(mode='after')
    def complete_grid(self):
        if any(type(value) is not int or value < 0 for value in self.counts) or sum(self.counts) != self.width * self.height:
            raise ValueError('The binary mask does not cover its grid.')
        if any(value == 0 for value in self.counts[1:]):
            raise ValueError('Only the initial background run can be empty.')
        return self


class LocalizationResult(ClosedModel):
    schema_version: Literal['humantwin-localization-result-v1'] = 'humantwin-localization-result-v1'
    modality: LocalizationModality
    model_version: str = Field(pattern=r'^[A-Za-z0-9][A-Za-z0-9._-]{0,79}$')
    weights_sha256: str = Field(pattern=r'^[a-f0-9]{64}$')
    input_sha256: str = Field(pattern=r'^[a-f0-9]{64}$')
    target: Literal['lesion', 'tumour-nuclei']
    source_label: str = Field(min_length=1, max_length=120)
    outcome: Literal['regions-proposed', 'no-region', 'input-rejected', 'inconclusive']
    mask: BinaryMask | None
    area_fraction: float = Field(ge=0, le=1)
    image_checks: ImageChecks
    evaluation: MaskEvaluation
    source_url: str = Field(pattern=r'^https://[^\s]+$', max_length=500)
    license: str = Field(min_length=1, max_length=120)
    input_description: str = Field(min_length=1, max_length=240)
    clinical_validation: Literal[False] = False
    cancer_confirmed: Literal[False] = False
    individual_cell_diagnosis: Literal[False] = False
    external_requests: Literal[False] = False

    @model_validator(mode='after')
    def mask_contract(self):
        if INPUTS[self.modality][1] != self.target:
            raise ValueError('The target does not match this image type.')
        if self.outcome == 'regions-proposed':
            if not self.mask or not 0 < self.area_fraction <= 1 or self.image_checks.decision == 'rejected':
                raise ValueError('A proposed region needs an accepted input and a nonempty mask.')
        elif self.mask is not None or self.area_fraction != 0:
            raise ValueError('Uncertain, rejected and empty results carry no region mask.')
        if self.mask:
            actual = sum(self.mask.counts[1::2]) / (self.mask.width * self.mask.height)
            if abs(actual - self.area_fraction) > 1e-6:
                raise ValueError('The mask and its measured area disagree.')
        if (self.outcome == 'input-rejected') != (self.image_checks.decision == 'rejected'):
            raise ValueError('The outcome must agree with image rejection.')
        if any(item.severity == 'limiting' for item in self.image_checks.findings) and self.outcome not in ('inconclusive', 'input-rejected'):
            raise ValueError('A limited input cannot produce a region proposal.')
        return self


class LocalizerStatusItem(ClosedModel):
    modality: LocalizationModality
    label: str = Field(min_length=1, max_length=80)
    target: Literal['lesion', 'tumour-nuclei']
    configured: bool
    state: Literal['not-trained', 'research-ready', 'invalid-artifacts', 'service-unavailable']
    model_version: str | None = Field(default=None, pattern=r'^[A-Za-z0-9][A-Za-z0-9._-]{0,79}$')
    weights_sha256: str | None = Field(default=None, pattern=r'^[a-f0-9]{64}$')
    source_label: str | None = Field(default=None, min_length=1, max_length=120)
    input_description: str | None = Field(default=None, min_length=1, max_length=240)
    evaluation: MaskEvaluation | None = None
    source_url: str | None = Field(default=None, pattern=r'^https://[^\s]+$', max_length=500)
    license: str | None = Field(default=None, min_length=1, max_length=120)

    @model_validator(mode='after')
    def readiness_contract(self):
        if INPUTS[self.modality][1] != self.target or self.configured != (self.state == 'research-ready'):
            raise ValueError('The localizer readiness flags or target disagree.')
        if self.configured and not all((self.model_version, self.weights_sha256, self.source_label,
                                       self.input_description, self.evaluation, self.source_url, self.license)):
            raise ValueError('A ready localizer needs model provenance and mask evaluation.')
        return self


class LocalizationStatus(ClosedModel):
    schema_version: Literal['humantwin-localization-status-v1'] = 'humantwin-localization-status-v1'
    available: bool
    clinical_validation: Literal[False] = False
    external_requests: Literal[False] = False
    models: list[LocalizerStatusItem] = Field(min_length=8, max_length=8)

    @model_validator(mode='after')
    def complete_registry(self):
        if {item.modality for item in self.models} != set(INPUTS) or (not self.available and any(item.configured for item in self.models)):
            raise ValueError('The localizer registry is incomplete or unavailable.')
        return self


def letterbox(rgb: np.ndarray, size: int, mask: np.ndarray | None = None):
    """Shared training/inference geometry; never stretch an image or its mask."""
    height, width = rgb.shape[:2]
    scale = size / max(height, width)
    resized_width, resized_height = max(1, round(width * scale)), max(1, round(height * scale))
    left, top = (size - resized_width) // 2, (size - resized_height) // 2
    canvas = np.zeros((size, size, 3), np.uint8)
    canvas[top:top + resized_height, left:left + resized_width] = cv2.resize(rgb, (resized_width, resized_height), interpolation=cv2.INTER_LINEAR)
    tensor = canvas.transpose(2, 0, 1).astype(np.float32) / 255
    geometry = (left, top, resized_width, resized_height)
    if mask is None:
        return tensor[None], geometry
    target = np.zeros((size, size), np.float32)
    target[top:top + resized_height, left:left + resized_width] = cv2.resize(mask.astype(np.float32), (resized_width, resized_height), interpolation=cv2.INTER_NEAREST)
    return tensor, target[None], geometry


def encode_mask(mask: np.ndarray) -> BinaryMask:
    flat = np.asarray(mask, dtype=np.uint8).reshape(-1)
    boundaries = np.flatnonzero(flat[1:] != flat[:-1]) + 1
    counts = np.diff(np.concatenate(([0], boundaries, [flat.size]))).tolist()
    if flat[0]:
        counts.insert(0, 0)
    return BinaryMask(width=mask.shape[1], height=mask.shape[0], counts=counts)


MASK_MAX_SIDE = 512  # the largest mask a result may carry (BinaryMask)
KEEP_FRACTION = .1  # separate regions smaller than this share of the largest one are dropped


def region_mask(logits: np.ndarray, image_size: tuple[int, int], threshold: float) -> np.ndarray:
    """The model's region at the photo's own resolution (longest side at most 512 px).

    The model grid (192 or 256 px) is resized smoothly before the threshold, so the edge follows the lesion
    instead of the grid's stair steps; specks under a tenth of the largest region are dropped and holes inside a
    region are filled. On held-out reference masks this matched or beat the grid mask (ISIC 2016 test Dice
    .897 -> .898, BUSI .751 -> .752); see research/CANCER_EVALUATION.md.
    """
    width, height = image_size
    scale = min(1.0, MASK_MAX_SIDE / max(width, height))
    size = (max(1, round(width * scale)), max(1, round(height * scale)))
    smooth = cv2.resize(logits.astype(np.float32), size, interpolation=cv2.INTER_LINEAR)
    mask = (1 / (1 + np.exp(-np.clip(smooth, -80, 80))) >= threshold).astype(np.uint8)
    count, labels, stats, _ = cv2.connectedComponentsWithStats(mask, connectivity=8)
    if count > 2:
        areas = stats[1:, cv2.CC_STAT_AREA]
        mask = np.isin(labels, 1 + np.flatnonzero(areas >= KEEP_FRACTION * areas.max())).astype(np.uint8)
    count, labels = cv2.connectedComponents(1 - mask, connectivity=4)
    outside = np.unique(np.concatenate([labels[0], labels[-1], labels[:, 0], labels[:, -1]]))
    return (mask == 1) | ~np.isin(labels, outside)


def load_localizer(root: Path, modality: str):
    if modality not in INPUTS:
        raise ValueError('Unsupported localization image type.')
    directory = root.resolve() / modality
    if directory.resolve().parent != root.resolve():
        raise ValueError('The model directory escapes its registry.')
    weights, manifest_path = directory / 'model.onnx', directory / 'manifest.json'
    for path in (weights, manifest_path):
        if path.resolve().parent != directory.resolve():
            raise ValueError('Model artifacts must remain in the model directory.')
    if not weights.is_file() or not manifest_path.is_file():
        raise FileNotFoundError('No supervised localizer is installed for this image type.')
    if not 1 <= weights.stat().st_size <= 256 * 1024 * 1024 or manifest_path.stat().st_size > 20000:
        raise ValueError('Unsupported model artifact size.')
    metadata = manifest_path.read_bytes()
    manifest = LocalizationManifest.model_validate_json(metadata)
    raw = weights.read_bytes()
    digest = hashlib.sha256(raw).hexdigest()
    if manifest.modality != modality or digest != manifest.weights_sha256:
        raise ValueError('The mask model fingerprint or image type does not match.')
    key = str(directory.resolve()), digest, hashlib.sha256(metadata).hexdigest()
    with _lock:
        if key not in _cache:
            import onnxruntime as ort
            options = ort.SessionOptions()
            options.intra_op_num_threads = 2
            session = ort.InferenceSession(raw, sess_options=options, providers=['CPUExecutionProvider'])
            inputs, outputs = session.get_inputs(), session.get_outputs()
            expected = [1, 3, manifest.input_size, manifest.input_size]
            if len(inputs) != 1 or inputs[0].shape != expected or inputs[0].type != 'tensor(float)' or len(outputs) != 1:
                raise ValueError('Unsupported localization tensor contract.')
            prediction = session.run(None, {inputs[0].name: np.zeros(expected, np.float32)})[0]
            validate_logits(prediction, manifest.input_size)
            for old in list(_cache):
                if old[0] == key[0]:
                    del _cache[old]
            _cache[key] = session
        return manifest, _cache[key]


def validate_logits(logits: np.ndarray, size: int):
    if logits.shape != (1, 1, size, size) or not np.isfinite(logits).all():
        raise ValueError('The localizer did not return a finite, aligned binary mask.')


def localization_status(root: Path) -> dict:
    models = []
    for modality, (label, target) in INPUTS.items():
        item = {'modality': modality, 'label': label, 'target': target, 'configured': False, 'state': 'not-trained'}
        try:
            manifest, _ = load_localizer(root, modality)
            item.update(configured=True, state='research-ready', model_version=manifest.model_version,
                        weights_sha256=manifest.weights_sha256, source_label=manifest.source_label,
                        input_description=manifest.input_description, evaluation=manifest.evaluation.model_dump(),
                        source_url=manifest.source_url, license=manifest.license)
        except FileNotFoundError:
            pass
        except Exception:
            item['state'] = 'invalid-artifacts'
        models.append(item)
    return LocalizationStatus(available=True, models=models).model_dump()


def infer_localization(root: Path, request: LocalizationRequest) -> LocalizationResult:
    manifest, session = load_localizer(root, request.modality)
    image, raw = decode_image(request.image_data_url)
    # H&E has a different content domain, but uses the same conservative colour/quality checks.
    checks = check_image(image, 'oral_photo' if request.modality == 'histology_he' else request.modality)
    payload = dict(modality=request.modality, model_version=manifest.model_version,
                   weights_sha256=manifest.weights_sha256, input_sha256=hashlib.sha256(raw).hexdigest(),
                   target=manifest.target, source_label=manifest.source_label, image_checks=checks,
                   evaluation=manifest.evaluation, source_url=manifest.source_url, license=manifest.license,
                   input_description=manifest.input_description, mask=None, area_fraction=0)
    if checks.decision == 'rejected':
        return LocalizationResult(outcome='input-rejected', **payload)
    if any(item.severity == 'limiting' for item in checks.findings):
        return LocalizationResult(outcome='inconclusive', **payload)
    tensor, (left, top, width, height) = letterbox(cv2.cvtColor(image, cv2.COLOR_BGR2RGB), manifest.input_size)
    logits = session.run(None, {session.get_inputs()[0].name: tensor})[0]
    validate_logits(logits, manifest.input_size)
    mask = region_mask(logits[0, 0, top:top + height, left:left + width], (image.shape[1], image.shape[0]), manifest.threshold)
    if not mask.any():
        return LocalizationResult(outcome='no-region', **payload)
    payload.update(mask=encode_mask(mask), area_fraction=float(mask.mean()))
    return LocalizationResult(outcome='regions-proposed', **payload)
