"""Synthetic checks of the ISIC 2019 grouping and split helpers; no medical meaning."""
import importlib.util
from collections import Counter
from pathlib import Path

import cv2
import numpy as np
import pytest


@pytest.fixture(scope='module')
def prep():
    spec = importlib.util.spec_from_file_location('isic2019_prep_test', Path(__file__).parents[1] / 'scripts/prepare-isic2019-dermoscopy.py')
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    return module


def test_groups_stay_whole_and_each_label_is_split_70_15_15(prep):
    groups = {f'g{index}': [f'g{index}-a', f'g{index}-b'] for index in range(200)}
    label_of = {item: ('MEL' if index < 40 else 'NV') for index in range(200) for item in groups[f'g{index}']}
    split = prep.split_groups(groups, label_of, seed=1)
    assert set(split) == set(groups)
    for label, count in (('MEL', 40), ('NV', 160)):
        counts = Counter(split[f'g{index}'] for index in range(200) if label_of[f'g{index}-a'] == label)
        assert counts['test'] == round(.15 * count) and counts['validation'] == round(.15 * count)
    assert split == prep.split_groups(groups, label_of, seed=1)  # fixed seed, same split


def test_a_flipped_copy_has_a_matching_hash(prep):
    rng = np.random.default_rng(3)
    image = cv2.GaussianBlur(rng.integers(0, 255, (256, 256, 3), dtype=np.uint8), (0, 0), 6)
    original = prep.phashes(cv2.imencode('.jpg', image)[1].tobytes())
    flipped = prep.phashes(cv2.imencode('.jpg', image[:, ::-1])[1].tobytes())
    other = prep.phashes(cv2.imencode('.jpg', cv2.GaussianBlur(rng.integers(0, 255, (256, 256, 3), dtype=np.uint8), (0, 0), 6))[1].tobytes())
    assert min((flipped[0] ^ value).bit_count() for value in original) <= prep.HASH_BITS
    assert min((other[0] ^ value).bit_count() for value in original) > prep.HASH_BITS
