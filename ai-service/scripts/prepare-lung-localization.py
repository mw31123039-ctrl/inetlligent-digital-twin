"""Turn the Medical Segmentation Decathlon lung tumour CT volumes into a 2D-slice localizer cohort.

Source: Medical Segmentation Decathlon, Task06_Lung (Antonelli et al., Nat Commun 13, 4128 (2022);
CT scans of non-small-cell lung cancer patients from The Cancer Imaging Archive, tumours outlined by experts;
CC BY-SA 4.0). Official MONAI mirror: https://msd-for-monai.s3-us-west-2.amazonaws.com/Task06_Lung.tar.
Only the 63 labelled training cases are used.

Each axial slice is shown the radiological way (patient's front at the top, patient's right on the left of
the image), like the CT slice exports the app accepts. Grey levels use a CT window: the training set mixes
lung, wide and soft-tissue windows so the outline does not depend on how a slice was exported. Tumour slices
with at least 20 tumour pixels are kept; slices with fewer are left out as ambiguous; tumour-free slices
showing lung, at least 5 slices from any tumour, are added as examples where nothing should be outlined.
Patients are split 45 train / 9 validation / 9 test (seed 73); every slice of one patient stays together.
Test slices are rendered once in each window so the result can be reported per window.

These are tumour outlines, not a cancer subtype. Run from ai-service: python scripts/prepare-lung-localization.py
"""
import hashlib
import json
import random
import tarfile
from collections import Counter
from pathlib import Path, PurePosixPath

import nibabel
import numpy as np
from PIL import Image

ROOT = Path('training-data/cancer-localization-lung')
ARCHIVE = Path('training-data/lung-localization-msd/Task06_Lung.tar')
EXTRACTED = Path('training-data/lung-localization-msd/extracted')
ARCHIVE_SIZE = 9163696640
WINDOWS = {'lung': (-600, 1500), 'wide': (100, 2800), 'soft-tissue': (40, 400)}  # (level, width) in HU
MIN_TUMOUR_PIXELS, NEGATIVE_GAP = 20, 5


def window(hu: np.ndarray, level: float, width: float) -> np.ndarray:
    """Hounsfield units to 8-bit grey: level - width/2 is black, level + width/2 is white."""
    return np.round(np.clip((hu - (level - width / 2)) / width, 0, 1) * 255).astype(np.uint8)


def axial_slices(image, labels):
    """(slices, rows, columns) arrays in the radiological view: rows run front to back, columns patient right to left."""
    image, labels = nibabel.as_closest_canonical(image), nibabel.as_closest_canonical(labels)
    if image.shape != labels.shape or not np.allclose(image.affine, labels.affine, atol=1e-3):
        raise ValueError('The tumour labels do not share the CT geometry.')
    ras = image.get_fdata(dtype=np.float32)
    mask = np.asarray(labels.dataobj) > 0
    # Canonical (RAS+) index x grows to the patient's right and y to the front, so both are reversed for display.
    return np.transpose(ras[::-1, ::-1], (2, 1, 0)), np.transpose(mask[::-1, ::-1], (2, 1, 0))


def extract():
    if ARCHIVE.stat().st_size != ARCHIVE_SIZE:
        raise ValueError('The MSD Task06_Lung archive is incomplete.')
    if (EXTRACTED / 'Task06_Lung/dataset.json').exists():
        return
    with tarfile.open(ARCHIVE) as bundle:
        members = [member for member in bundle.getmembers() if member.isfile()
                   and not PurePosixPath(member.name).name.startswith('._')
                   and PurePosixPath(member.name).parts[1:2] in (('imagesTr',), ('labelsTr',), ('dataset.json',))]
        bundle.extractall(EXTRACTED, members=members, filter='data')


def save(directory, name, grey, mask):
    Image.fromarray(grey).save(directory / f'{name}.png', compress_level=1)
    Image.fromarray(mask.astype(np.uint8) * 255).save(directory / f'{name}.mask.png', compress_level=1)
    return {'image': f'pairs/{name}.png', 'mask': f'pairs/{name}.mask.png'}


def main():
    extract()
    task = EXTRACTED / 'Task06_Lung'
    dataset = json.loads((task / 'dataset.json').read_text(encoding='utf-8'))
    cases = sorted(PurePosixPath(item['image']).name.removesuffix('.nii.gz') for item in dataset['training'])
    order = cases[:]
    random.Random(73).shuffle(order)
    split_of = {case: 'train' if index < 45 else 'validation' if index < 54 else 'test' for index, case in enumerate(order)}
    pairs = ROOT / 'pairs'
    pairs.mkdir(parents=True, exist_ok=True)
    rng = random.Random(73)
    records = []
    for case in cases:
        ct, mask = axial_slices(nibabel.load(task / 'imagesTr' / f'{case}.nii.gz'), nibabel.load(task / 'labelsTr' / f'{case}.nii.gz'))
        area = mask.reshape(len(mask), -1).sum(1)
        tumour = np.flatnonzero(area > 0)
        positives = [int(z) for z in np.flatnonzero(area >= MIN_TUMOUR_PIXELS)]
        lung = ((ct > -950) & (ct < -500)).reshape(len(ct), -1).mean(1)
        candidates = [z for z in range(len(ct)) if area[z] == 0 and lung[z] > .08 and np.abs(tumour - z).min() >= NEGATIVE_GAP]
        count = min(len(candidates), max(3, len(positives) // 3))
        negatives = [candidates[int(i)] for i in np.linspace(0, len(candidates) - 1, count)] if count else []
        split = split_of[case]
        patient = 'msd-' + case
        for z in positives + negatives:
            names = list(WINDOWS) if split == 'test' else [rng.choice(list(WINDOWS))]
            for name in names:
                grey = window(ct[z], *WINDOWS[name])
                record = save(pairs, f'{case}-z{z:03d}-{name}', grey, mask[z])
                records.append({**record, 'source': f'MSD {name} window', 'patient_id': patient, 'slice': z,
                                'tumour_pixels': int(area[z]), 'group_id': hashlib.sha256(patient.encode()).hexdigest(),
                                'split': split})
        print(case, split, 'tumour slices', len(positives), 'tumour-free slices', len(negatives), flush=True)
    cohort = {
        'schema_version': 'humantwin-localizer-cohort-v1', 'modality': 'lung_ct_slice',
        'source_label': 'MSD Task06 lung tumour outlines on axial CT slices; not a cancer subtype',
        'source_url': 'https://doi.org/10.1038/s41467-022-30695-9',
        'license': 'CC BY-SA 4.0 (Medical Segmentation Decathlon)',
        'attribution': 'Antonelli M, et al. The Medical Segmentation Decathlon. Nat Commun 13, 4128 (2022). Data from The Cancer Imaging Archive.',
        'input_description': 'One axial chest CT slice exported as an image (lung, wide or soft-tissue window); not a chest X-ray, PET or a microscope image.',
        'split_rule': 'By patient: 45 train / 9 validation / 9 test (seed 73). Test slices rendered once per window.',
        'windows': WINDOWS,
        'records': records,
    }
    (ROOT / 'cohort.json').write_text(json.dumps(cohort, indent=1) + '\n', encoding='utf-8')
    print('records', len(records), dict(Counter((item['split'], item['tumour_pixels'] > 0) for item in records)))


if __name__ == '__main__':
    main()
