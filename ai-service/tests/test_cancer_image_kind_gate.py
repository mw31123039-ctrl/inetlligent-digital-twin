"""The image-kind gate stops a gated classifier from analysing a decisively different kind of image.

Software checks with a stub encoder; they say nothing about the real encoder's accuracy, which is measured in
research/cancer-evaluation/breast_ultrasound/image-kind-gate.md.
"""
import numpy as np
import pytest

from app import cancer_image_type
from app.cancer import CancerRequest, infer_cancer
from app.cancer_image_type import GATED_MODALITIES, PROMPTS, image_kind_finding
from test_cancer import install, payload, textured  # tests/ is on sys.path (rootdir-less prepend import)

KINDS = list(PROMPTS)


def similarities(top, second=None, top_value=.30, gap=.05):
    scores = np.full(len(KINDS), .10)
    scores[KINDS.index(top)] = top_value
    if second:
        scores[KINDS.index(second)] = top_value - gap
    return scores


@pytest.fixture
def encoder(monkeypatch, tmp_path):
    """Install a stub encoder whose similarities the test chooses."""
    state = {'scores': similarities('breast_ultrasound')}
    monkeypatch.setattr(cancer_image_type, 'load_image_type_model', lambda directory: ({}, object(), None))
    monkeypatch.setattr(cancer_image_type, 'kind_similarities', lambda session, text, image: state['scores'])
    return state


def breast_image():
    return textured(None, size=(128, 128))


def test_only_measured_pathways_are_gated():
    assert GATED_MODALITIES == {'breast_ultrasound'}
    assert image_kind_finding(None, breast_image(), 'dermoscopy') is None


def test_a_gated_pathway_without_the_encoder_fails_closed(tmp_path):
    code, severity, _ = image_kind_finding(tmp_path / 'missing', breast_image(), 'breast_ultrasound')
    assert (code, severity) == ('image-kind-unchecked', 'limiting')
    install(tmp_path, 'breast', 'breast_ultrasound')
    result = infer_cancer(tmp_path, CancerRequest(**payload('breast', 'breast_ultrasound', image=breast_image())), None, tmp_path / 'missing')
    assert result.outcome == 'inconclusive' and 'input-quality' in result.outcome_reasons and result.finding_label is None
    assert any(item.code == 'image-kind-unchecked' for item in result.image_checks.findings)


def test_a_decisively_different_kind_is_rejected_before_the_model_runs(tmp_path, encoder):
    encoder['scores'] = similarities('lung_ct_slice', 'breast_ultrasound')
    install(tmp_path, 'breast', 'breast_ultrasound')
    result = infer_cancer(tmp_path, CancerRequest(**payload('breast', 'breast_ultrasound', image=breast_image())), None, tmp_path)
    assert result.outcome == 'input-rejected' and result.outcome_reasons == ['input-rejected']
    assert result.scores == [] and result.confidence is None and result.image_checks.decision == 'rejected'
    assert [item.code for item in result.image_checks.findings if item.severity == 'reject'] == ['wrong-image-kind']


@pytest.mark.parametrize('scores', [similarities('breast_ultrasound', 'lung_ct_slice'),  # the expected kind
                                    similarities('lung_ct_slice', 'breast_ultrasound', gap=.005),  # ambiguous: not decisive
                                    similarities('lung_ct_slice', top_value=.20)])  # too weak to be decisive
def test_the_expected_or_an_ambiguous_kind_reaches_the_model(tmp_path, encoder, scores):
    encoder['scores'] = scores
    install(tmp_path, 'breast', 'breast_ultrasound')
    result = infer_cancer(tmp_path, CancerRequest(**payload('breast', 'breast_ultrasound', image=breast_image())), None, tmp_path)
    assert result.outcome != 'input-rejected' and len(result.scores) == 2
    assert not any(item.code in ('wrong-image-kind', 'image-kind-unchecked') for item in result.image_checks.findings)


def test_existing_quality_rejections_are_kept_and_skip_the_encoder(tmp_path, monkeypatch):
    monkeypatch.setattr(cancer_image_type, 'load_image_type_model', lambda directory: pytest.fail('encoder must not run'))
    install(tmp_path, 'breast', 'breast_ultrasound')
    result = infer_cancer(tmp_path, CancerRequest(**payload('breast', 'breast_ultrasound', image=textured((40, 90, 210)))), None, tmp_path)
    assert result.outcome == 'input-rejected'
    assert [item.code for item in result.image_checks.findings if item.severity == 'reject'] == ['unexpected-color']
