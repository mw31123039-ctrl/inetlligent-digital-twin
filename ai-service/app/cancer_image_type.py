"""Local CLIP suggestions of image kind, never cancer diagnosis or staging.

The general image encoder compares an image with fixed descriptions. A suggestion
requires user confirmation before any matching cancer classifier can run. Unknown,
unrelated and ambiguous inputs do not default to a cancer category.
"""
import hashlib
import json
import threading
from pathlib import Path
from typing import Literal

import cv2
import numpy as np
from PIL import Image
from pydantic import Field, model_validator

from .cancer import ClosedModel, decode_image
from .cancer_localization import LocalizationModality

# Descriptions distinguish acquisition types. They never ask CLIP to identify a disease.
PROMPTS = {
    'dermoscopy': ('dermoscopy', 'Skin dermoscopy', ['a dermoscopic close-up image of a pigmented skin lesion', 'a dermatoscope photograph of a mole on skin']),
    'skin_photo': ('skin_photo', 'Ordinary skin photograph', ['a clinical color photograph of human skin with a visible skin lesion', 'a close-up ordinary photograph of a patch of skin']),
    'oral_photo': ('oral_photo', 'Oral photograph', ['an intraoral photograph of the tongue gums and inside of a human mouth', 'a clinical color photograph of an oral mucosal lesion']),
    'lung_ct_slice': ('lung_ct_slice', 'Chest CT slice', ['an axial computed tomography CT scan of the lungs in the chest', 'a grayscale cross-sectional CT image showing both lungs']),
    'breast_ultrasound': ('breast_ultrasound', 'Breast ultrasound', ['a grayscale breast ultrasound sonogram showing breast tissue', 'a B-mode ultrasound image of a breast mass']),
    'mammogram': ('mammogram', 'Mammogram', ['a mammography X-ray image of a breast', 'a grayscale mammogram showing compressed breast tissue']),
    'breast_mri_slice': ('breast_mri_slice', 'Breast MRI slice', ['a magnetic resonance MRI image of the breasts', 'an axial breast magnetic resonance scan']),
    'histology_he': ('histology_he', 'H&E tissue microscopy', ['a pink and purple hematoxylin and eosin stained tissue histology microscope image', 'a microscopic H and E histopathology image of tissue cells and nuclei']),
    'dental_xray': (None, 'Dental X-ray (unsupported)', ['a panoramic dental X-ray showing teeth and jaws', 'a periapical dental radiograph of tooth roots']),
    'other_xray': (None, 'Other X-ray (unsupported)', ['a chest X-ray radiograph showing ribs and lungs', 'an X-ray radiograph of a human bone or joint']),
    'other_mri': (None, 'Other MRI (unsupported)', ['a magnetic resonance MRI scan of the brain', 'an MRI scan of the spine or a joint']),
    'other_ultrasound': (None, 'Other ultrasound (unsupported)', ['an obstetric ultrasound image of a fetus in the uterus', 'an ultrasound scan of an abdominal organ']),
    'other_ct': (None, 'Other CT (unsupported)', ['an axial computed tomography scan of the brain', 'a cross-sectional CT scan of the abdomen']),
    'other_microscopy': (None, 'Other microscopy (unsupported)', ['a microscope image of a blood smear with red blood cells', 'a fluorescence microscopy image of cells']),
    'eye_photo': (None, 'Eye photograph (unsupported)', ['a photograph of a human eye', 'a retinal fundus photograph']),
    'portrait': (None, 'Portrait or body photograph', ['a photograph of a person posing for a portrait', 'a full body photograph of a person']),
    'animal': (None, 'Animal photograph', ['a photograph of an animal or pet', 'a photograph of a bird cat or dog']),
    'landscape': (None, 'Landscape or building', ['a photograph of a landscape with trees mountains and sky', 'a photograph of a building or a street']),
    'document': (None, 'Document or screenshot', ['a screenshot of a computer application or website', 'a photograph of a printed document with text']),
    'illustration': (None, 'Illustration or synthetic image', ['a colorful cartoon drawing or illustration', 'an abstract synthetic graphic with colored shapes']),
    'object': (None, 'Everyday object', ['a photograph of food or an everyday object', 'a photograph of a household object on a table']),
}
MINIMUM_SIMILARITY = .24
MINIMUM_MARGIN = .015
_cache = {}
_lock = threading.Lock()


def prompt_fingerprint():
    return hashlib.sha256(json.dumps(PROMPTS, sort_keys=True, separators=(',', ':')).encode()).hexdigest()


class ImageTypeRequest(ClosedModel):
    image_data_url: str = Field(pattern=r'^data:image/jpeg;base64,[A-Za-z0-9+/=]+$', max_length=1500000)
    consent_local: Literal[True]
    research_only_acknowledged: Literal[True]


class ImageTypeCandidate(ClosedModel):
    kind: str = Field(min_length=1, max_length=40)
    label: str = Field(min_length=1, max_length=80)
    modality: LocalizationModality | None
    similarity: float = Field(ge=-1, le=1)


class ImageTypeResult(ClosedModel):
    schema_version: Literal['humantwin-image-type-result-v1'] = 'humantwin-image-type-result-v1'
    model_version: str = Field(pattern=r'^[A-Za-z0-9][A-Za-z0-9._-]{0,79}$')
    weights_sha256: str = Field(pattern=r'^[a-f0-9]{64}$')
    input_sha256: str = Field(pattern=r'^[a-f0-9]{64}$')
    outcome: Literal['suggestion', 'uncertain', 'unsupported', 'unusable-image']
    suggested_modality: LocalizationModality | None
    candidates: list[ImageTypeCandidate] = Field(max_length=3)
    method: Literal['clip-image-text-similarity'] = 'clip-image-text-similarity'
    interpretation: Literal['image-kind-only-not-cancer-risk'] = 'image-kind-only-not-cancer-risk'
    user_confirmation_required: Literal[True] = True
    cancer_diagnosis: None = None
    stage: None = None
    grade: None = None
    clinical_validation: Literal[False] = False
    image_saved: Literal[False] = False
    external_requests: Literal[False] = False

    @model_validator(mode='after')
    def suggestion_contract(self):
        if len({item.kind for item in self.candidates}) != len(self.candidates):
            raise ValueError('Duplicate image-type candidates.')
        for candidate in self.candidates:
            if candidate.kind not in PROMPTS or (candidate.modality, candidate.label) != PROMPTS[candidate.kind][:2]:
                raise ValueError('Unsupported image-kind description.')
        if self.outcome == 'unusable-image':
            if self.candidates or self.suggested_modality is not None:
                raise ValueError('An unusable image carries no type suggestion.')
            return self
        if len(self.candidates) != 3 or self.candidates != sorted(self.candidates, key=lambda item: -item.similarity):
            raise ValueError('Return three distinct, ranked image-kind candidates.')
        first, second = self.candidates[:2]
        decisive = first.similarity >= MINIMUM_SIMILARITY and first.similarity - second.similarity >= MINIMUM_MARGIN
        expected = 'uncertain' if not decisive else 'suggestion' if first.modality is not None else 'unsupported'
        if self.outcome != expected or self.suggested_modality != (first.modality if expected == 'suggestion' else None):
            raise ValueError('An ambiguous or unrelated image cannot be routed to a cancer classifier.')
        return self


def prepare_image_type(rgb: np.ndarray):
    image = Image.fromarray(rgb).convert('RGB')
    width, height = image.size
    if width < height:
        size = (224, int(height * 224 / width))
    else:
        size = (int(width * 224 / height), 224)
    image = image.resize(size, Image.Resampling.BICUBIC)
    left, top = (image.width - 224) // 2, (image.height - 224) // 2
    pixels = np.asarray(image.crop((left, top, left + 224, top + 224)), np.float32) / 255
    pixels = (pixels - np.array([.48145466, .4578275, .40821073], np.float32)) / np.array([.26862954, .26130258, .27577711], np.float32)
    return pixels.transpose(2, 0, 1)[None].astype(np.float32)


def rank_image_types(similarities):
    scores = np.asarray(similarities, np.float64)
    if scores.shape != (len(PROMPTS),) or not np.isfinite(scores).all() or (np.abs(scores) > 1.00001).any():
        raise ValueError('Invalid image/text cosine similarities.')
    kinds = list(PROMPTS)
    indices = np.argsort(-scores)[:3]
    candidates = [ImageTypeCandidate(kind=kinds[index], label=PROMPTS[kinds[index]][1], modality=PROMPTS[kinds[index]][0],
                                     similarity=float(np.clip(scores[index], -1, 1))) for index in indices]
    first, second = candidates[:2]
    decisive = first.similarity >= MINIMUM_SIMILARITY and first.similarity - second.similarity >= MINIMUM_MARGIN
    outcome = 'uncertain' if not decisive else 'suggestion' if first.modality is not None else 'unsupported'
    return outcome, first.modality if outcome == 'suggestion' else None, candidates


def load_image_type_model(directory: Path):
    directory = directory.resolve()
    paths = [directory / name for name in ('manifest.json', 'model.onnx', 'text-features.json')]
    if any(path.resolve().parent != directory for path in paths):
        raise ValueError('Image-kind artifacts must remain in the model directory.')
    if not all(path.is_file() for path in paths):
        raise FileNotFoundError('The image-kind encoder is not installed.')
    if paths[0].stat().st_size > 20000:
        raise ValueError('Unsupported image-kind manifest size.')
    manifest_raw = paths[0].read_bytes()
    manifest = json.loads(manifest_raw)
    if manifest.get('schema_version') != 'humantwin-image-type-model-v1' or manifest.get('prompt_sha256') != prompt_fingerprint() or manifest.get('clinical_validation') is not False:
        raise ValueError('Unsupported image-kind model manifest.')
    if not 1 <= paths[1].stat().st_size <= 400 * 1024 * 1024 or paths[2].stat().st_size > 1000000:
        raise ValueError('Unsupported image-kind artifact size.')
    raw, text_raw = paths[1].read_bytes(), paths[2].read_bytes()
    weights = hashlib.sha256(raw).hexdigest()
    if weights != manifest.get('weights_sha256') or hashlib.sha256(text_raw).hexdigest() != manifest.get('text_sha256'):
        raise ValueError('Image-kind model fingerprints do not match.')
    text_features = np.asarray(json.loads(text_raw), np.float32)
    if text_features.shape != (len(PROMPTS), 512) or not np.isfinite(text_features).all() or not np.allclose(np.linalg.norm(text_features, axis=1), 1, atol=1e-4):
        raise ValueError('Invalid image-kind reference embeddings.')
    key = str(directory), weights, hashlib.sha256(manifest_raw).hexdigest()
    with _lock:
        if key not in _cache:
            import onnxruntime as ort
            options = ort.SessionOptions(); options.intra_op_num_threads = 2
            session = ort.InferenceSession(raw, sess_options=options, providers=['CPUExecutionProvider'])
            if len(session.get_inputs()) != 1 or session.get_inputs()[0].shape != [1, 3, 224, 224] or len(session.get_outputs()) != 1:
                raise ValueError('Unsupported image-kind encoder tensors.')
            probe = session.run(None, {session.get_inputs()[0].name: np.zeros((1, 3, 224, 224), np.float32)})[0]
            if probe.shape != (1, 512) or not np.isfinite(probe).all() or np.linalg.norm(probe) < 1e-8:
                raise ValueError('The image-kind encoder failed its runtime check.')
            _cache.clear(); _cache[key] = session
        return manifest, _cache[key], text_features


def image_type_status(directory: Path):
    try:
        manifest, _, _ = load_image_type_model(directory)
        return {'configured': True, 'model_version': manifest['model_version'], 'weights_sha256': manifest['weights_sha256'],
                'clinical_validation': False, 'external_requests': False, 'purpose': 'suggest-image-kind-only'}
    except Exception:
        return {'configured': False, 'clinical_validation': False, 'external_requests': False, 'purpose': 'suggest-image-kind-only'}


def identify_image_type(directory: Path, request: ImageTypeRequest):
    manifest, session, text_features = load_image_type_model(directory)
    image, raw = decode_image(request.image_data_url)
    payload = dict(model_version=manifest['model_version'], weights_sha256=manifest['weights_sha256'], input_sha256=hashlib.sha256(raw).hexdigest())
    if cv2.cvtColor(image, cv2.COLOR_BGR2GRAY).std() < 6:
        return ImageTypeResult(outcome='unusable-image', suggested_modality=None, candidates=[], **payload)
    outcome, modality, candidates = rank_image_types(kind_similarities(session, text_features, image))
    return ImageTypeResult(outcome=outcome, suggested_modality=modality, candidates=candidates, **payload)


def kind_similarities(session, text_features: np.ndarray, image_bgr: np.ndarray) -> np.ndarray:
    tensor = prepare_image_type(cv2.cvtColor(image_bgr, cv2.COLOR_BGR2RGB))
    feature = np.asarray(session.run(None, {session.get_inputs()[0].name: tensor})[0], np.float64)
    if feature.shape != (1, 512) or not np.isfinite(feature).all() or np.linalg.norm(feature) < 1e-8:
        raise ValueError('The image-kind encoder returned an invalid embedding.')
    return text_features @ (feature[0] / np.linalg.norm(feature))


# Classifier pathways that must not run on an image the encoder decisively recognises as another kind.
# Breast ultrasound, measured 2026-12-07 (research/cancer-evaluation/breast_ultrasound/image-kind-gate.md): the rule
# stopped 172 of 172 wrong-area and synthetic images and 0 of 1,310 BUS-BRA test images; without it 56 of 60 lung CT
# slices received a breast finding. Other pathways are not gated until their in-area images are measured the same way.
GATED_MODALITIES = frozenset({'breast_ultrasound'})
WRONG_KIND_MESSAGE = 'The image-type check recognised a different kind of image than this model expects. Choose a matching image or a different area.'
UNCHECKED_KIND_MESSAGE = 'The image-type check is not installed, so this image cannot be confirmed as the kind this model expects. The result stays inconclusive.'


def image_kind_finding(directory: Path | None, image_bgr: np.ndarray, modality: str) -> tuple[str, str, str] | None:
    """Return (check code, severity, message) when the image kind rules this classifier out, else None.

    Only a decisive suggestion of another kind rejects; ambiguous images pass to the model's own checks.
    A gated pathway without the encoder fails closed: its result can only be inconclusive."""
    if modality not in GATED_MODALITIES:
        return None
    try:
        if directory is None:
            raise FileNotFoundError('No image-kind encoder directory.')
        _, session, text_features = load_image_type_model(directory)
    except Exception:
        return 'image-kind-unchecked', 'limiting', UNCHECKED_KIND_MESSAGE
    if cv2.cvtColor(image_bgr, cv2.COLOR_BGR2GRAY).std() < 6:
        return None  # nearly uniform: the quality checks already reject it
    outcome, _, candidates = rank_image_types(kind_similarities(session, text_features, image_bgr))
    if outcome != 'uncertain' and candidates[0].kind != modality:
        return 'wrong-image-kind', 'reject', WRONG_KIND_MESSAGE
    return None
