"""Synthetic checks of how pixel-identical OralTriD photos with two outlines are handled; no medical meaning."""
import importlib.util
from pathlib import Path

import numpy as np
import pytest
from PIL import Image


@pytest.fixture(scope='module')
def prep():
    spec = importlib.util.spec_from_file_location('oral_prep_test', Path(__file__).parents[1] / 'scripts/prepare-oral-localization.py')
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    return module


def write(pairs, identifier, condition, photo, box):
    mask = np.zeros((40, 40), np.uint8)
    top, left, bottom, right = box
    mask[top:bottom, left:right] = 255
    Image.fromarray(photo).save(pairs / f'{identifier}.jpg')
    Image.fromarray(mask).save(pairs / f'{identifier}.mask.png')
    return {'id': identifier, 'class': condition, 'pixels': photo.tobytes().hex()[:64] + str(photo.sum()), 'lesions': 1}


def mask_of(pairs, identifier):
    return np.asarray(Image.open(pairs / f'{identifier}.mask.png')) > 0


def photo(value):
    return np.full((40, 40, 3), value, np.uint8)


def test_agreeing_outlines_of_one_photo_become_one_record_with_both_outlines(prep, tmp_path):
    items = [write(tmp_path, 'OLP-a', 'OLP', photo(10), (5, 5, 25, 25)), write(tmp_path, 'OLP-b', 'OLP', photo(10), (8, 8, 28, 28)),
             write(tmp_path, 'OLP-c', 'OLP', photo(90), (0, 0, 10, 10))]
    kept, merged, excluded = prep.merge_duplicate_photos(items, tmp_path)
    assert [item['id'] for item in kept] == ['OLP-a', 'OLP-c'] and kept[0]['merged_ids'] == ['OLP-b'] and not excluded
    assert merged[0]['kept'] == 'OLP-a' and .5 <= merged[0]['outline_dice'] < 1
    union = mask_of(tmp_path, 'OLP-a')
    assert union[5:28, 5:28].sum() == 20 * 20 + 20 * 20 - 17 * 17 and union.sum() == 20 * 20 + 20 * 20 - 17 * 17
    assert not (tmp_path / 'OLP-b.jpg').exists() and not (tmp_path / 'OLP-b.mask.png').exists()
    assert mask_of(tmp_path, 'OLP-c').sum() == 100  # a photo without a copy is untouched


@pytest.mark.parametrize('second', [('OLK', (5, 5, 25, 25)), ('OLP', (28, 28, 38, 38))], ids=['other diagnosis', 'other area'])
def test_conflicting_outlines_of_one_photo_are_dropped(prep, tmp_path, second):
    condition, box = second
    items = [write(tmp_path, 'OLP-a', 'OLP', photo(10), (5, 5, 25, 25)), write(tmp_path, 'X-b', condition, photo(10), box)]
    kept, merged, excluded = prep.merge_duplicate_photos(items, tmp_path)
    assert kept == [] and merged == [] and excluded[0]['ids'] == ['OLP-a', 'X-b']
    assert not any(tmp_path.iterdir())
