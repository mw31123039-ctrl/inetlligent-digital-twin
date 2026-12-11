"""Synthetic checks of how 3D CT volumes become 2D training slices; no medical meaning."""
import importlib.util
from pathlib import Path

import numpy as np
import pytest

nibabel = pytest.importorskip('nibabel')  # only in the cancer-models training group


@pytest.fixture(scope='module')
def prep():
    spec = importlib.util.spec_from_file_location('lung_prep_test', Path(__file__).parents[1] / 'scripts/prepare-lung-localization.py')
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    return module


def volume(affine):
    """A 40 x 30 x 5 volume: air everywhere, one bright cube near the patient's right-anterior corner."""
    data = np.full((40, 30, 5), -1000, np.int16)
    labels = np.zeros(data.shape, np.uint8)
    data[30:38, 22:28, 2] = 40  # RAS: high x = patient right, high y = anterior
    labels[30:38, 22:28, 2] = 1
    return nibabel.Nifti1Image(data, affine), nibabel.Nifti1Image(labels, affine)


def test_axial_slices_use_the_radiological_view_whatever_the_stored_orientation(prep):
    ras_image, ras_labels = volume(np.eye(4))
    # The same anatomy stored the other way round in x and y (as LPS scanners do): voxel (i, j) sits at (39 - i, 29 - j).
    flipped = np.array([[-1., 0, 0, 39], [0, -1., 0, 29], [0, 0, 1, 0], [0, 0, 0, 1]])
    lps_image = nibabel.Nifti1Image(np.asarray(ras_image.dataobj)[::-1, ::-1].copy(), flipped)
    lps_labels = nibabel.Nifti1Image(np.asarray(ras_labels.dataobj)[::-1, ::-1].copy(), flipped)
    for image, labels in ((ras_image, ras_labels), (lps_image, lps_labels)):
        ct, mask = prep.axial_slices(image, labels)
        assert ct.shape == (5, 30, 40) and mask.shape == (5, 30, 40)  # rows anterior->posterior, columns right->left
        rows, columns = np.nonzero(mask[2])
        assert rows.max() < 10 and columns.max() < 10  # patient right-anterior shows at the top left
        assert ct[2][mask[2]].min() == 40 and ct[2][~mask[2]].max() == -1000


def test_windows_map_hounsfield_units_to_8_bit_grey(prep):
    hu = np.array([-2000, -1350, -600, 150, 3000], np.float32)
    np.testing.assert_array_equal(prep.window(hu, level=-600, width=1500), [0, 0, 128, 255, 255])
    assert prep.window(np.array([40.]), level=40, width=400)[0] == 128
