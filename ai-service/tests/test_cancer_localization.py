"""Synthetic software checks; these fixtures have no cancer-detection meaning."""
import base64
import hashlib
import json

import cv2
import numpy as np
import pytest
from pydantic import ValidationError

from app.cancer_localization import (INPUTS, BinaryMask, LocalizationManifest, LocalizationRequest, LocalizationStatus,
                                     LocalizationResult, encode_mask, infer_localization, letterbox,
                                     load_localizer, localization_status)


def install(root, modality='skin_photo'):
    onnx = pytest.importorskip('onnx')
    from onnx import TensorProto, helper, numpy_helper
    directory = root / modality
    directory.mkdir()
    graph = helper.make_graph([
        helper.make_node('Conv', ['image', 'weights', 'bias'], ['mask_logits'], kernel_shape=[1, 1]),
    ], 'untrained-red-mask-software-fixture',
       [helper.make_tensor_value_info('image', TensorProto.FLOAT, [1, 3, 64, 64])],
       [helper.make_tensor_value_info('mask_logits', TensorProto.FLOAT, [1, 1, 64, 64])],
       [numpy_helper.from_array(np.array([12, 0, 0], np.float32).reshape(1, 3, 1, 1), 'weights'),
        numpy_helper.from_array(np.array([-9], np.float32), 'bias')])
    model = helper.make_model(graph, opset_imports=[helper.make_opsetid('', 17)], ir_version=9)
    weights = model.SerializeToString()
    (directory / 'model.onnx').write_bytes(weights)
    metadata = dict(schema_version='humantwin-localizer-model-v1', modality=modality,
        model_version='untrained-software-fixture', target=INPUTS[modality][1],
        source_label='Synthetic red square, not biological tissue', source_url='https://example.invalid/software-test',
        license='CC0 synthetic software fixture', input_description='Synthetic test pixels only',
        weights_sha256=hashlib.sha256(weights).hexdigest(), input_size=64,
        preprocessing='rgb-unit-letterbox-v1', output='binary-logits', threshold=.5,
        evaluation=dict(reference='Synthetic software test, not medical evaluation', validation_images=10,
                        test_images=10, validation_dice=.7, test_dice=.6, test_iou=.5, patient_disjoint=None), research_only=True)
    (directory / 'manifest.json').write_text(json.dumps(metadata))
    return directory, metadata


def request(red=True):
    rng = np.random.default_rng(16)
    image = np.clip(rng.normal(0, 12, (160, 320, 1)) + np.array([60, 160, 110]), 0, 255).astype(np.uint8)
    if red:
        image[40:120, 80:240] = np.clip(rng.normal(0, 8, (80, 160, 1)) + np.array([45, 75, 240]), 0, 255)
    raw = cv2.imencode('.jpg', image, [cv2.IMWRITE_JPEG_QUALITY, 95])[1].tobytes()
    return LocalizationRequest(modality='skin_photo', image_data_url='data:image/jpeg;base64,' + base64.b64encode(raw).decode(),
                               consent_local=True, modality_confirmed=True, research_only_acknowledged=True)


def decode(mask):
    values = np.concatenate([np.full(count, index % 2, np.uint8) for index, count in enumerate(mask.counts)])
    return values.reshape(mask.height, mask.width)


def test_empty_registry_covers_all_modalities_without_guessed_regions(tmp_path):
    status = localization_status(tmp_path)
    assert {item['modality'] for item in status['models']} == set(INPUTS)
    assert not any(item['configured'] for item in status['models'])
    assert all(item['state'] == 'not-trained' for item in status['models'])
    with pytest.raises(FileNotFoundError):
        infer_localization(tmp_path, request())


def test_non_square_geometry_matches_training_and_removes_padding(tmp_path):
    install(tmp_path)
    result = infer_localization(tmp_path, request())
    assert result.outcome == 'regions-proposed'
    assert (result.mask.width, result.mask.height) == (64, 32)
    pixels = decode(result.mask)
    assert pixels[16, 32] == 1
    assert pixels[0, 32] == pixels[16, 0] == pixels[31, 63] == 0
    assert .23 < result.area_fraction < .28
    assert not result.cancer_confirmed and not result.individual_cell_diagnosis
    rgb = np.zeros((160, 320, 3), np.uint8)
    tensor, geometry = letterbox(rgb, 64)
    train_tensor, _, train_geometry = letterbox(rgb, 64, np.zeros((160, 320), bool))
    assert geometry == train_geometry == (0, 16, 64, 32)
    np.testing.assert_array_equal(tensor[0], train_tensor)


def test_no_region_does_not_create_a_diagnosis(tmp_path):
    install(tmp_path)
    result = infer_localization(tmp_path, request(red=False))
    assert result.outcome == 'no-region' and result.mask is None and result.area_fraction == 0
    assert result.cancer_confirmed is False


@pytest.mark.parametrize('counts', [[1], [0, 0, 4], [-1, 5], [2, 3], [1.2, 2.8], [True, 3]])
def test_malformed_binary_masks_are_rejected(counts):
    with pytest.raises(ValidationError):
        BinaryMask(width=2, height=2, counts=counts)


def test_binary_masks_preserve_holes_edges_and_all_foreground():
    for mask in [np.zeros((3, 5), bool), np.ones((3, 5), bool), np.array([[1, 1, 1], [1, 0, 1], [1, 1, 1]], bool)]:
        np.testing.assert_array_equal(decode(encode_mask(mask)), mask)


def test_artifact_tampering_invalidates_an_already_loaded_model(tmp_path):
    directory, _ = install(tmp_path)
    load_localizer(tmp_path, 'skin_photo')
    weights = directory / 'model.onnx'
    weights.write_bytes(weights.read_bytes() + b'changed')
    status = localization_status(tmp_path)
    model = next(item for item in status['models'] if item['modality'] == 'skin_photo')
    assert not model['configured'] and model['state'] == 'invalid-artifacts'


def test_status_preserves_unknown_patient_separation_in_model_evidence(tmp_path):
    install(tmp_path)
    status = localization_status(tmp_path)
    LocalizationStatus.model_validate(status)
    ready = next(item for item in status['models'] if item['configured'])
    assert 'patient_disjoint' in ready['evaluation']
    assert ready['evaluation']['patient_disjoint'] is None


def test_result_rejects_invented_cancer_claims_wrong_area_and_modality(tmp_path):
    _, metadata = install(tmp_path)
    result = infer_localization(tmp_path, request()).model_dump()
    for changes in [{'cancer_confirmed': True}, {'individual_cell_diagnosis': True}, {'area_fraction': .9},
                    {'outcome': 'inconclusive'}, {'modality': 'histology_he'}, {'diagnosis': 'cancer'}]:
        with pytest.raises(ValidationError):
            LocalizationResult.model_validate(result | changes)
    with pytest.raises(ValidationError):
        LocalizationManifest.model_validate(metadata | {'modality': 'histology_he'})


def test_rejected_image_has_no_overlay(tmp_path):
    install(tmp_path)
    raw = cv2.imencode('.jpg', np.full((160, 320, 3), 255, np.uint8))[1].tobytes()
    payload = request().model_dump() | {'image_data_url': 'data:image/jpeg;base64,' + base64.b64encode(raw).decode()}
    result = infer_localization(tmp_path, LocalizationRequest(**payload))
    assert result.outcome == 'input-rejected' and result.mask is None


def test_exported_result_contract_matches_model():
    from pathlib import Path
    schema = LocalizationResult.model_json_schema()
    schema['$schema'] = 'https://json-schema.org/draft/2020-12/schema'
    assert schema == json.loads((Path(__file__).parents[2] / 'contracts/cancer-localization-result.schema.json').read_text())


@pytest.fixture
def trainer():
    import importlib.util
    from pathlib import Path
    pytest.importorskip('torch')  # the training script needs the optional cancer-models group
    spec = importlib.util.spec_from_file_location('localizer_training_test', Path(__file__).parents[1] / 'scripts/train-cancer-localizer.py')
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    return module


def cohort(tmp_path):
    from PIL import Image
    records = []
    rng = np.random.default_rng(19)
    for split in ('train', 'validation', 'test'):
        for index in range(10):
            name = f'{split}-{index}'
            rgb = rng.integers(0, 256, (64, 96, 3), dtype=np.uint8)
            mask = np.zeros((64, 96), np.uint8); mask[16:48, 24:72] = 255
            Image.fromarray(rgb).save(tmp_path / (name + '.png'))
            Image.fromarray(mask).save(tmp_path / (name + '.mask.png'))
            records.append({'image': name + '.png', 'mask': name + '.mask.png', 'split': split,
                            'group_id': name, 'patient_id': name})
    value = dict(schema_version='humantwin-localizer-cohort-v1', modality='skin_photo',
                 source_label='Synthetic test rectangles', source_url='https://example.invalid/software-test',
                 license='CC0 synthetic fixture', input_description='Software test pixels only', records=records)
    destination = tmp_path / 'cohort.json'
    destination.write_text(json.dumps(value))
    return destination, value


def test_training_checks_real_pixel_identity_and_patient_separation_before_fitting(tmp_path, trainer):
    path, metadata = cohort(tmp_path)
    _, prepared, separated = trainer.read_cohort(path, 64)
    assert separated is True and len(prepared) == 30
    metadata['records'][10]['patient_id'] = metadata['records'][0]['patient_id']
    path.write_text(json.dumps(metadata))
    with pytest.raises(ValueError, match='patient crosses'):
        trainer.read_cohort(path, 64)
    metadata['records'][10]['patient_id'] = None
    metadata['records'][10]['image'] = metadata['records'][0]['image']
    path.write_text(json.dumps(metadata))
    with pytest.raises(ValueError, match='duplicate image/group crosses'):
        trainer.read_cohort(path, 64)


def test_training_does_not_invent_patient_separation_when_identifiers_are_missing(tmp_path, trainer):
    path, metadata = cohort(tmp_path)
    for item in metadata['records']:
        item['patient_id'] = None
    path.write_text(json.dumps(metadata))
    assert trainer.read_cohort(path, 64)[2] is None


def test_training_rejects_masks_with_wrong_geometry_or_paths_outside_the_cohort(tmp_path, trainer):
    path, metadata = cohort(tmp_path)
    metadata['records'][0]['image'] = '../outside.png'
    path.write_text(json.dumps(metadata))
    with pytest.raises(ValueError, match='stay inside'):
        trainer.read_cohort(path, 64)
    path, metadata = cohort(tmp_path)
    from PIL import Image
    Image.new('L', (32, 32)).save(tmp_path / metadata['records'][0]['mask'])
    with pytest.raises(ValueError, match='exact source-image geometry'):
        trainer.read_cohort(path, 64)
