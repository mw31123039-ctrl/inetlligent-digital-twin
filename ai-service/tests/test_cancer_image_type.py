"""Image-kind routing software checks, not medical recognition benchmarks."""
import json
from pathlib import Path

import numpy as np
import pytest
from pydantic import ValidationError

from app.cancer_image_type import (PROMPTS, ImageTypeRequest, ImageTypeResult, image_type_status,
                                   prepare_image_type, rank_image_types)


def scored(first, first_score=.5, second='dermoscopy', second_score=.3):
    values = np.full(len(PROMPTS), .1)
    kinds = list(PROMPTS)
    values[kinds.index(first)] = first_score
    values[kinds.index(second)] = second_score
    return values


def result_for(scores):
    outcome, modality, candidates = rank_image_types(scores)
    return ImageTypeResult(model_version='synthetic-software-fixture', weights_sha256='a' * 64, input_sha256='b' * 64,
                           outcome=outcome, suggested_modality=modality, candidates=candidates)


def test_a_supported_image_kind_is_only_a_suggestion_requiring_confirmation():
    result = result_for(scored('breast_ultrasound'))
    assert result.outcome == 'suggestion' and result.suggested_modality == 'breast_ultrasound'
    assert result.user_confirmation_required
    assert result.cancer_diagnosis is result.stage is result.grade is None


def test_ambiguous_and_unfamiliar_images_do_not_default_to_a_cancer_model():
    for scores in [scored('breast_ultrasound', .31, second_score=.30), scored('breast_ultrasound', .20, second_score=.1)]:
        result = result_for(scores)
        assert result.outcome == 'uncertain' and result.suggested_modality is None


def test_unrelated_and_unsupported_images_are_not_routed_to_a_cancer_category():
    for kind in ('portrait', 'animal', 'document', 'landscape', 'dental_xray', 'other_ct'):
        result = result_for(scored(kind))
        assert result.outcome == 'unsupported' and result.suggested_modality is None


def test_forged_staging_diagnosis_and_forced_routing_are_rejected():
    baseline = result_for(scored('breast_ultrasound')).model_dump()
    for changed in [{'stage': 'IV'}, {'grade': 3}, {'cancer_diagnosis': 'breast cancer'},
                    {'user_confirmation_required': False}, {'clinical_validation': True}, {'suggested_modality': 'oral_photo'}]:
        with pytest.raises(ValidationError):
            ImageTypeResult.model_validate(baseline | changed)
    uncertain = result_for(scored('breast_ultrasound', .31, second_score=.30)).model_dump()
    with pytest.raises(ValidationError):
        ImageTypeResult.model_validate(uncertain | {'outcome': 'suggestion', 'suggested_modality': 'breast_ultrasound'})


def test_type_suggestions_cannot_rename_themselves_as_a_cancer_finding():
    baseline = result_for(scored('breast_ultrasound')).model_dump()
    baseline['candidates'][0]['label'] = 'Confirmed stage IV breast cancer'
    with pytest.raises(ValidationError):
        ImageTypeResult.model_validate(baseline)


def test_missing_encoder_is_unavailable_without_any_fabricated_suggestion(tmp_path):
    assert image_type_status(tmp_path)['configured'] is False


def test_encoder_preprocessing_is_bounded_and_preserves_the_reference_shape():
    for shape in ((160, 320, 3), (320, 160, 3), (224, 224, 3)):
        tensor = prepare_image_type(np.full(shape, 127, np.uint8))
        assert tensor.shape == (1, 3, 224, 224) and tensor.dtype == np.float32
        assert np.isfinite(tensor).all()


def test_both_acknowledgements_are_required_before_local_image_processing():
    for key in ('consent_local', 'research_only_acknowledged'):
        data = dict(image_data_url='data:image/jpeg;base64,AAAA', consent_local=True, research_only_acknowledged=True)
        data[key] = False
        with pytest.raises(ValidationError):
            ImageTypeRequest(**data)


def test_exported_suggestion_contract_and_kind_labels_match_the_runtime():
    contracts = Path(__file__).parents[2] / 'contracts'
    schema = ImageTypeResult.model_json_schema()
    schema['$schema'] = 'https://json-schema.org/draft/2020-12/schema'
    assert schema == json.loads((contracts / 'cancer-image-type-result.schema.json').read_text())
    assert {kind: {'modality': value[0], 'label': value[1]} for kind, value in PROMPTS.items()} == json.loads((contracts / 'cancer-image-type-labels.v1.json').read_text())
