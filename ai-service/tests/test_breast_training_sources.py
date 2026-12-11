"""Synthetic checks of how BUS-UCLM masks become breast ultrasound classes; no medical meaning."""
import importlib.util
from pathlib import Path

import numpy as np
import pytest


@pytest.fixture(scope='module')
def trainer():
    spec = importlib.util.spec_from_file_location('advanced_trainer_test', Path(__file__).parents[1] / 'scripts/train-cancer-advanced.py')
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    return module


def mask(*colours):
    """A black 20 x 20 RGB mask with one 4 x 4 patch per colour."""
    image = np.zeros((20, 20, 3), np.uint8)
    for index, colour in enumerate(colours):
        image[index * 5:index * 5 + 4, :4] = colour
    return image


def test_mask_colour_gives_the_class(trainer):
    assert trainer.bus_uclm_label(mask((0, 255, 0))) == 'benign'
    assert trainer.bus_uclm_label(mask((255, 0, 0))) == 'malignant'
    assert trainer.bus_uclm_label(mask((255, 0, 0), (255, 0, 0))) == 'malignant'
    assert trainer.bus_uclm_label(mask()) == 'normal'
    assert trainer.bus_uclm_label(mask((255, 255, 255))) == 'normal'  # neither colour: not a lesion mark


def test_a_mask_with_both_colours_is_refused(trainer):
    with pytest.raises(ValueError):
        trainer.bus_uclm_label(mask((0, 255, 0), (255, 0, 0)))
