"""Imaging tools: image kind -> user confirmation -> research classifier -> supervised outline.

Rules these wrappers enforce on top of the wrapped modules:
- a suggested image kind is never applied: only `request.image.confirmed_modality` (set by the user) routes;
- an image the kind check found unrelated is not sent to a cancer model, whatever was confirmed;
- outputs are scalars and text only: no heatmap, no mask runs, no pixels, no image fingerprint;
- every result is an unconfirmed research output; cancer stage and tumour grade are never determined;
- the image stays in memory for the call and is never stored, logged or placed in an exception message.
"""
from __future__ import annotations

import asyncio
from pathlib import Path

from pydantic import BaseModel, ConfigDict

from ..config import AgentSettings
from ..core import Availability, ToolContext, ToolOutput
from .common import GRADE_NOT_DETERMINED, PRESENCE_NOT_DETERMINED, STAGE_NOT_DETERMINED, coerce, finding, limitation, question, question_text

IMAGE_TYPE = 'image_type'
IMAGE_CLASSIFY = 'image_classify'
IMAGE_LOCALIZE = 'image_localize'
IMAGE_CONSENTS = ('processing', 'image_processing', 'research_use')
CONFIRM_QUESTION_ID = 'image_type:confirm'
# Documented failure modes of the local image models: artifacts missing or unreadable (OSError), a manifest,
# fingerprint, tensor or JPEG contract violation (ValueError, which includes pydantic validation and base64
# errors), or an optional runtime that is not installed (ImportError).
MODEL_ERRORS = (OSError, ValueError, ImportError)
NOT_DETERMINED = [STAGE_NOT_DETERMINED, GRADE_NOT_DETERMINED, PRESENCE_NOT_DETERMINED]
REVIEW_STEP = 'Ask a qualified clinician to review the image and any research output. A diagnosis needs an examination and, where indicated, tests such as a biopsy.'
KIND_CAVEATS = ('This suggestion describes the kind of picture only. It carries no information about disease.',
                'It is never applied automatically: a research classifier runs only on the image kind you confirm.',
                'Not clinically validated.')
RESULT_CAVEATS = ('Unconfirmed research-model output. Not a diagnosis and not clinically validated.',
                  'Model confidence describes the model, not a personal probability of cancer.',
                  'One 2D image cannot establish cancer stage or tumour grade.')
OUTLINE_CAVEATS = ('An outline marks where a supervised research model sees a pattern like its training masks. It does not establish that cancer is present.',
                   'No stage, grade or cell-level diagnosis can be read from an outline.',
                   'Not clinically validated; mask overlap was measured only on the model\'s own reference images.')
INCONCLUSIVE = {'input-quality': 'the image quality limits the analysis', 'low-confidence': 'the model did not prefer any category strongly enough',
                'unfamiliar-image': 'the image differs from the images the model was evaluated on',
                'lesion-outlined': 'the classifier preferred "normal", but the separate outline model marked a possible lesion, so the image is not cleared'}


class ImageTypeInput(BaseModel):
    """No arguments: the image and the confirmed image kind come from the run."""
    model_config = ConfigDict(extra='forbid')


class ImageClassifyInput(BaseModel):
    """No arguments: the image and the confirmed image kind come from the run."""
    model_config = ConfigDict(extra='forbid')


class ImageLocalizeInput(BaseModel):
    """No arguments: the image and the confirmed image kind come from the run."""
    model_config = ConfigDict(extra='forbid')


# ------------------------------------------------------------------------------------------- availability
def image_type_available(settings: AgentSettings):
    """Cheap artifact checks for the catalog. Fingerprints and tensors are verified when a tool runs."""
    def check() -> Availability:
        try:
            root = Path(settings.cancer_image_type_model_dir)
            if all((root / name).is_file() for name in ('manifest.json', 'model.onnx', 'text-features.json')):
                return Availability(True)
        except Exception:
            pass
        return Availability(False, 'The local image-kind encoder is not installed.')
    return check


def _bundle_installed(root: Path) -> bool:
    return root.is_dir() and any((child / 'manifest.json').is_file() and (child / 'model.onnx').is_file() for child in root.iterdir() if child.is_dir())


def classifier_available(settings: AgentSettings):
    def check() -> Availability:
        try:
            if _bundle_installed(Path(settings.cancer_model_dir)):
                return Availability(True)
        except Exception:
            pass
        return Availability(False, 'No research image classifier is installed.')
    return check


def localizer_available(settings: AgentSettings):
    def check() -> Availability:
        try:
            if _bundle_installed(Path(settings.cancer_localization_model_dir)):
                return Availability(True)
        except Exception:
            pass
        return Availability(False, 'No supervised outline model is installed.')
    return check


# ------------------------------------------------------------------------------------------- shared gates
def _stop(tool: str, key: str, title: str, detail: str, *, reason: str, extra: dict | None = None, imaging_result: bool = True) -> ToolOutput:
    """The tool did not produce a model output. Said plainly; nothing is routed and nothing is implied."""
    return ToolOutput(label=title, findings=[limitation(tool, 'imaging', key, title, detail)], next_steps=[REVIEW_STEP] if imaging_result else [],
                      not_determined=list(NOT_DETERMINED) if imaging_result else [], data={'ran': False, 'reason': reason, **(extra or {})})


def _precheck(tool: str, ctx: ToolContext, *, imaging_result: bool = True) -> ToolOutput | None:
    request = ctx.request
    if request.image is None:
        return _stop(tool, 'no-image', 'No image attached', 'This step needs one JPEG image attached to the request. No image analysis was run.',
                     reason='no_image', imaging_result=imaging_result)
    if not (request.consents.image_processing and request.consents.research_use):
        return _stop(tool, 'no-consent', 'Image consent not given', 'Image analysis needs consent to local image processing and acknowledgement that the models are research-only. No image analysis was run.',
                     reason='consent', imaging_result=imaging_result)
    return None


def _routing_block(tool: str, ctx: ToolContext) -> ToolOutput | None:
    """Only a user-confirmed kind routes, and never an image the kind check found unrelated."""
    if ctx.request.image.confirmed_modality is None:
        return _stop(tool, 'not-confirmed', 'Image kind not confirmed', 'A research model runs only on an image kind the user has confirmed. Nothing was analysed.', reason='not_confirmed')
    if (ctx.blackboard.get(IMAGE_TYPE) or {}).get('unrelated'):
        return _stop(tool, 'unrelated', 'Image not routed to a research model',
                     'The image-kind check did not recognise this picture as a supported medical image kind, so no cancer research model was run on it.', reason='unrelated_image')
    return None


def _check_notes(checks, severities) -> list[str]:
    return [item.message for item in checks.findings if item.severity in severities]


# ------------------------------------------------------------------------------------------- image kind
def _manual_kinds() -> list[tuple[str, str]]:
    try:
        from ...cancer_localization import INPUTS
        return [(modality, label) for modality, (label, _target) in INPUTS.items()]
    except ImportError:
        return []


def _confirm_question(locale: str, options) -> list:
    return [question('imaging', 'confirm_image_type', CONFIRM_QUESTION_ID, question_text('confirm_image_type', 'text', locale),
                     question_text('confirm_image_type', 'purpose', locale), options, free_text=False)]


async def image_type(arguments, ctx: ToolContext) -> ToolOutput:
    coerce(ImageTypeInput, arguments)
    blocked = _precheck(IMAGE_TYPE, ctx, imaging_result=False)
    if blocked:
        return blocked
    request = ctx.request
    confirmed = request.image.confirmed_modality
    try:
        from ...cancer_image_type import ImageTypeRequest, identify_image_type
        payload = ImageTypeRequest(image_data_url=request.image.image_data_url, consent_local=request.consents.image_processing,
                                   research_only_acknowledged=request.consents.research_use)
        result = await asyncio.to_thread(identify_image_type, Path(ctx.settings.cancer_image_type_model_dir), payload)
    except MODEL_ERRORS:
        output = _stop(IMAGE_TYPE, 'unavailable', 'Image kind could not be suggested',
                       'The local image-kind model is not installed or could not read this JPEG, so no image kind was suggested. No cancer assessment was made.',
                       reason='unavailable', imaging_result=False,
                       extra={'outcome': 'unavailable', 'suggested_modality': None, 'candidates': [], 'unrelated': False, 'confirmed_modality': confirmed})
        manual = _manual_kinds() if confirmed is None else []
        output.questions = _confirm_question(request.locale, manual) if manual else []
        output.data['confirmation_required'] = bool(output.questions)
        return output
    candidates = [{'kind': item.kind, 'label': item.label, 'modality': item.modality, 'similarity': round(float(item.similarity), 4), 'supported': item.modality is not None}
                  for item in result.candidates]
    supported = [(item['modality'], item['label']) for item in candidates if item['supported']]
    unrelated = result.outcome in ('unsupported', 'unusable-image') or not supported
    top = candidates[0] if candidates else None
    matches = (result.suggested_modality == confirmed) if confirmed is not None and result.outcome == 'suggestion' else None
    findings = []
    if top is not None:
        if result.outcome == 'suggestion':
            title = f"Suggested image kind: {top['label']}"
            detail = (f"A local image-kind model compared the picture with fixed descriptions of image types and found it closest to “{top['label']}”. "
                      'This describes the kind of picture only. The image kind must be confirmed by you before any research classifier runs.')
        elif result.outcome == 'uncertain':
            title = 'Image kind is uncertain'
            detail = ('The image-kind model could not tell the image type apart reliably. Closest descriptions: ' + ', '.join(item['label'] for item in candidates)
                      + '. Nothing is routed automatically.')
        else:
            title = f"Image looks like: {top['label']}"
            detail = f"A local image-kind model found the picture closest to “{top['label']}”, which is not an image kind any research classifier here supports."
        if matches is False:
            detail += ' This differs from the image kind that was confirmed for this run.'
        findings.append(finding(IMAGE_TYPE, 'imaging', 'image_type', 'suggestion', title, detail, 'research_model_output', caveats=KIND_CAVEATS,
                                data={'outcome': result.outcome, 'suggested_modality': result.suggested_modality, 'top_kind': top['kind'], 'top_label': top['label'],
                                      'top_similarity': top['similarity'], 'model_id': result.model_version, 'confirmed_modality': confirmed, 'matches_confirmation': matches,
                                      'unrelated': unrelated}))
    if unrelated:
        detail = ('The image is almost uniform, so there is nothing to analyse.' if result.outcome == 'unusable-image'
                  else 'This picture was not recognised as an image kind that a research classifier here supports.')
        findings.append(limitation(IMAGE_TYPE, 'imaging', 'not-routed', 'Image not routed to a research model', detail + ' No cancer research model was or will be run on it.',
                                   data={'outcome': result.outcome}))
    questions = _confirm_question(request.locale, supported) if confirmed is None and not unrelated else []
    return ToolOutput(label=f'Image kind check: {result.outcome}', findings=findings, questions=questions,
                      data={'ran': True, 'outcome': result.outcome, 'suggested_modality': result.suggested_modality, 'candidates': candidates, 'unrelated': unrelated,
                            'confirmed_modality': confirmed, 'matches_confirmation': matches, 'confirmation_required': bool(questions), 'model_version': result.model_version,
                            'image_saved': False, 'external_requests': False})


# ------------------------------------------------------------------------------------------- research classifier
async def image_classify(arguments, ctx: ToolContext) -> ToolOutput:
    coerce(ImageClassifyInput, arguments)
    blocked = _precheck(IMAGE_CLASSIFY, ctx) or _routing_block(IMAGE_CLASSIFY, ctx)
    if blocked:
        return blocked
    request = ctx.request
    modality = request.image.confirmed_modality
    try:
        from ...cancer import MODALITIES, CancerRequest, infer_cancer
    except ImportError:
        return _stop(IMAGE_CLASSIFY, 'unavailable', 'Research classifier unavailable', 'The local research classifier runtime is not installed. No result was generated.', reason='unavailable')
    track = next((name for name, modalities in MODALITIES.items() if modality in modalities), None)
    if track is None:
        return _stop(IMAGE_CLASSIFY, 'unsupported-kind', 'No research classifier for this image kind',
                     'No research classifier pathway exists for the confirmed image kind. No result was generated.', reason='unsupported_modality', extra={'modality': modality})
    try:
        payload = CancerRequest(track=track, modality=modality, image_data_url=request.image.image_data_url, consent_local=request.consents.image_processing,
                                modality_confirmed=request.image.confirmed_modality == modality, research_only_acknowledged=request.consents.research_use, explain=False)
        result = await asyncio.to_thread(infer_cancer, Path(ctx.settings.cancer_model_dir), payload, Path(ctx.settings.cancer_calibration_path),
                                         Path(ctx.settings.cancer_image_type_model_dir), Path(ctx.settings.cancer_localization_model_dir))
    except FileNotFoundError:
        return _stop(IMAGE_CLASSIFY, 'not-installed', 'No research classifier installed for this image kind',
                     'No research classifier is installed for the confirmed image kind. No result was generated.', reason='not_installed', extra={'modality': modality, 'track': track})
    except MODEL_ERRORS:
        return _stop(IMAGE_CLASSIFY, 'failed', 'No research result was generated',
                     'The research classifier could not analyse this image. Check the model installation and that the image is a supported JPEG. No result was generated.',
                     reason='failed', extra={'modality': modality, 'track': track})
    confidence = result.confidence
    shared = {'outcome': result.outcome, 'track': result.track, 'modality': result.modality, 'model_id': result.model_version, 'target': result.target,
              'image_decision': result.image_checks.decision, 'clinical_validation': False, 'stage': 'not determined', 'grade': 'not determined',
              'model_source_url': result.model_info.source_url if result.model_info else None,
              'evaluation_reference': result.model_info.evaluation_reference if result.model_info else None}
    if result.outcome == 'input-rejected':
        notes = _check_notes(result.image_checks, ('reject',))
        findings = [limitation(IMAGE_CLASSIFY, 'imaging', 'input-rejected', 'Image not analysed',
                               ' '.join(notes or ['The image did not pass the input checks for this image kind.']) + ' No model output exists for this image.', data=shared)]
    elif result.outcome == 'finding':
        findings = [finding(
            IMAGE_CLASSIFY, 'imaging', 'image_classification', result.modality, f'Unconfirmed research output: closest category “{result.finding_label}”',
            f'An experimental research classifier ({result.target}) compared this single image with the categories it learned and preferred “{result.finding_label}”. '
            'This is an unconfirmed research output, not a diagnosis: it cannot confirm or exclude cancer. '
            f'Model confidence level: {confidence.level} (how strongly the model prefers its top category, not a personal probability of disease). '
            'Cancer stage and tumour grade are not determined.',
            'research_model_output', caveats=[*RESULT_CAVEATS, *_check_notes(result.image_checks, ('warning',))[:2]],
            data={**shared, 'label': result.finding_label, 'model_confidence': round(float(confidence.probability), 4), 'confidence_level': confidence.level,
                  'calibration': confidence.calibration, 'decision_threshold': confidence.decision_threshold, 'interpretation': confidence.interpretation,
                  'familiar': result.familiarity.familiar if result.familiarity else None})]
    else:
        reasons = ', '.join(INCONCLUSIVE.get(reason, reason) for reason in result.outcome_reasons)
        findings = [finding(
            IMAGE_CLASSIFY, 'imaging', 'image_classification', result.modality, 'Research output: inconclusive',
            f'The research classifier ({result.target}) did not produce a finding for this image: {reasons}. No category is reported. '
            'This is not a diagnosis and it cannot confirm or exclude cancer. Cancer stage and tumour grade are not determined.',
            'research_model_output', caveats=[*RESULT_CAVEATS, *_check_notes(result.image_checks, ('warning', 'limiting'))[:2]],
            data={**shared, 'label': None, 'confidence_level': confidence.level if confidence else None, 'calibration': confidence.calibration if confidence else None,
                  'decision_threshold': confidence.decision_threshold if confidence else None, 'outcome_reasons': ','.join(result.outcome_reasons),
                  'familiar': result.familiarity.familiar if result.familiarity else None})]
    return ToolOutput(label=f'Research classifier: {result.outcome}', findings=findings, next_steps=[REVIEW_STEP], not_determined=list(NOT_DETERMINED),
                      data={'ran': True, 'outcome': result.outcome, 'track': result.track, 'modality': result.modality, 'model_version': result.model_version,
                            'label': result.finding_label, 'confidence_level': confidence.level if confidence else None, 'heatmap_included': False,
                            'image_saved': False, 'external_requests': False})


# ------------------------------------------------------------------------------------------- supervised outline
def _mask_box(mask) -> dict:
    """Bounding box of the proposed region as fractions of the image, read from the run lengths (no mask data kept)."""
    width, height, position = mask.width, mask.height, 0
    left, top, right, bottom = width, height, -1, -1
    for index, run in enumerate(mask.counts):
        if index % 2 and run:
            first, last = position, position + run - 1
            top, bottom = min(top, first // width), max(bottom, last // width)
            if first // width == last // width:
                left, right = min(left, first % width), max(right, last % width)
            else:
                left, right = 0, width - 1
        position += run
    if bottom < 0:
        return {}
    return {'bbox_left': round(left / width, 4), 'bbox_top': round(top / height, 4), 'bbox_right': round((right + 1) / width, 4), 'bbox_bottom': round((bottom + 1) / height, 4)}


async def image_localize(arguments, ctx: ToolContext) -> ToolOutput:
    coerce(ImageLocalizeInput, arguments)
    blocked = _precheck(IMAGE_LOCALIZE, ctx) or _routing_block(IMAGE_LOCALIZE, ctx)
    if blocked:
        return blocked
    request = ctx.request
    modality = request.image.confirmed_modality
    try:
        from ...cancer_localization import INPUTS, LocalizationRequest, infer_localization
    except ImportError:
        return _stop(IMAGE_LOCALIZE, 'unavailable', 'Outline model unavailable', 'The local outline runtime is not installed. No outline was drawn.', reason='unavailable')
    if modality not in INPUTS:
        return _stop(IMAGE_LOCALIZE, 'unsupported-kind', 'No outline model for this image kind', 'No supervised outline model exists for the confirmed image kind. No outline was drawn.',
                     reason='unsupported_modality', extra={'modality': modality})
    try:
        payload = LocalizationRequest(modality=modality, image_data_url=request.image.image_data_url, consent_local=request.consents.image_processing,
                                      modality_confirmed=request.image.confirmed_modality == modality, research_only_acknowledged=request.consents.research_use)
        result = await asyncio.to_thread(infer_localization, Path(ctx.settings.cancer_localization_model_dir), payload)
    except FileNotFoundError:
        return _stop(IMAGE_LOCALIZE, 'not-installed', 'No supervised outline model installed for this image kind',
                     'No supervised outline model is installed for the confirmed image kind, so no outline was drawn. A classifier attention map is not an outline and is not used as one.',
                     reason='not_installed', extra={'modality': modality})
    except MODEL_ERRORS:
        return _stop(IMAGE_LOCALIZE, 'failed', 'No outline was generated',
                     'The supervised outline model could not analyse this image. Check the model installation and that the image is a supported JPEG. No outline was drawn.',
                     reason='failed', extra={'modality': modality})
    evaluation = result.evaluation
    shared = {'outcome': result.outcome, 'modality': result.modality, 'target': result.target, 'model_id': result.model_version, 'source_label': result.source_label,
              'area_fraction': round(float(result.area_fraction), 4), 'test_dice': evaluation.test_dice, 'test_iou': evaluation.test_iou, 'validation_dice': evaluation.validation_dice,
              'patient_disjoint': evaluation.patient_disjoint, 'image_decision': result.image_checks.decision, 'cancer_confirmed': False, 'clinical_validation': False,
              'model_source_url': result.source_url}
    if result.outcome == 'regions-proposed':
        findings = [finding(
            IMAGE_LOCALIZE, 'imaging', 'image_outline', result.modality, 'Supervised outline proposed (research output)',
            f'A supervised research model trained on pixel-labelled reference images ({result.source_label}) proposed a region of the kind “{result.target}” on this image. '
            'The outline shows where the model sees a pattern like its training masks. It does not establish that cancer is present, and stage and grade are not determined.',
            'research_model_output', caveats=[*OUTLINE_CAVEATS, *_check_notes(result.image_checks, ('warning',))[:2]],
            data={**shared, 'mask_width': result.mask.width, 'mask_height': result.mask.height, **_mask_box(result.mask)})]
    elif result.outcome == 'no-region':
        findings = [finding(
            IMAGE_LOCALIZE, 'imaging', 'image_outline', result.modality, 'No region proposed (research output)',
            f'The supervised research model ({result.source_label}) did not propose a region on this image. The absence of an outline does not exclude disease.',
            'research_model_output', caveats=[*OUTLINE_CAVEATS, *_check_notes(result.image_checks, ('warning',))[:2]], data=shared)]
    else:
        notes = _check_notes(result.image_checks, ('reject', 'limiting'))
        findings = [limitation(IMAGE_LOCALIZE, 'imaging', result.outcome, 'No outline was drawn',
                               ' '.join(notes or ['The image did not pass the input checks for this image kind.']) + ' No outline exists for this image.', data=shared)]
    return ToolOutput(label=f'Supervised outline: {result.outcome}', findings=findings, next_steps=[REVIEW_STEP], not_determined=list(NOT_DETERMINED),
                      data={'ran': True, 'outcome': result.outcome, 'modality': result.modality, 'model_version': result.model_version, 'area_fraction': shared['area_fraction'],
                            'mask_included': False, 'image_saved': False, 'external_requests': False})
