"""Combine ISIC 2016 Task 1 and HAM10000 dermoscopy lesion outlines into one localizer cohort.

ISIC 2016 keeps the splits of training-data/cancer-localization-isic2016, so its official 379-image test
set stays comparable with the earlier model. HAM10000 (Tschandl et al. 2018; 10,015 dermoscopy images)
uses the lesion outlines published with it on Harvard Dataverse (doi:10.7910/DVN/DBW86T,
HAM10000_segmentations_lesion_tschandl.zip, CC BY-NC 4.0). Its images are the ISIC 2018 Task 3 training
set already downloaded for evaluation. HAM10000 is split by group: all photos of one lesion_id, joined with
any near-identical photo (perceptual hash within 4 bits) filed under another lesion_id: 80% train, 10%
validation, 10% test. A HAM10000 image within 4 bits of an ISIC 2016 test image is left out, and so is a
photo published twice with two different outlines.

These are lesion outlines (benign or malignant), not cancer labels. Non-commercial licence (HAM10000).
Run from ai-service: python scripts/prepare-skin-localization.py
"""
import csv
import hashlib
import io
import json
import random
import shutil
import zipfile
from collections import Counter, defaultdict
from pathlib import Path, PurePosixPath

import cv2
import numpy as np
from PIL import Image

ROOT = Path('training-data/cancer-localization-skin')
ISIC2016 = Path('training-data/cancer-localization-isic2016')
IMAGES = Path('training-data/cancer-eval/downloads/ISIC2018_Task3_Training_Input.zip')
GROUPS = Path('training-data/cancer-eval/downloads/ISIC2018_Task3_Training_LesionGroupings.csv')
MASKS = Path('training-data/skin-localization-ham10000/HAM10000_segmentations_lesion_tschandl.zip')
MASKS_MD5 = '6e8d252e09cfdb0189199f15985a5b84'  # Harvard Dataverse file 3838943


def phashes(rgb):
    """64-bit DCT hashes of the image and its flips, as in prepare-isic-localization.py."""
    values = []
    for array in (rgb, rgb[:, ::-1], rgb[::-1], rgb[::-1, ::-1]):
        gray = cv2.cvtColor(np.ascontiguousarray(array), cv2.COLOR_RGB2GRAY)
        dct = cv2.dct(cv2.resize(gray, (32, 32)).astype(np.float32))[:8, :8].reshape(-1)
        bits = dct > np.median(dct[1:]); bits[0] = False
        values.append(sum(int(bit) << index for index, bit in enumerate(bits)))
    return values


def main():
    if hashlib.md5(MASKS.read_bytes()).hexdigest() != MASKS_MD5:
        raise ValueError('HAM10000 mask archive fingerprint mismatch.')
    pairs = ROOT / 'pairs'
    pairs.mkdir(parents=True, exist_ok=True)
    isic = json.loads((ISIC2016 / 'cohort.json').read_text(encoding='utf-8'))
    records, test_hashes = [], []
    for record in isic['records']:
        names = []
        for key in ('image', 'mask'):
            source = ISIC2016 / record[key]
            target = pairs / ('isic2016-' + source.name)
            shutil.copyfile(source, target)
            names.append('pairs/' + target.name)
        records.append({**record, 'image': names[0], 'mask': names[1], 'source': 'ISIC 2016',
                        'group_id': 'isic2016-' + record['group_id']})
        if record['split'] == 'test':
            test_hashes.append(phashes(np.asarray(Image.open(ISIC2016 / record['image']).convert('RGB'))))
    lesions = {row['image']: row['lesion_id'] for row in csv.DictReader(GROUPS.open(encoding='utf-8'))}
    excluded, ham = [], []
    with zipfile.ZipFile(IMAGES) as images, zipfile.ZipFile(MASKS) as masks:
        mask_names = {PurePosixPath(name).name: name for name in masks.namelist() if name.endswith('.png')}
        for member in sorted(name for name in images.namelist() if name.endswith('.jpg')):
            identifier = PurePosixPath(member).stem
            raw, raw_mask = images.read(member), masks.read(mask_names[identifier + '_segmentation.png'])
            rgb = np.asarray(Image.open(io.BytesIO(raw)).convert('RGB'))
            mask = np.asarray(Image.open(io.BytesIO(raw_mask)).convert('L'))
            if mask.shape != rgb.shape[:2] or not set(np.unique(mask)).issubset({0, 255}) or not mask.any():
                raise ValueError(f'{identifier}: the outline is not an aligned nonempty binary mask.')
            hashes = phashes(rgb)
            if any(min((a ^ b).bit_count() for a in hashes for b in other) <= 4 for other in test_hashes):
                excluded.append(identifier)
                continue
            (pairs / f'ham-{identifier}.jpg').write_bytes(raw)  # the original JPEG bytes, not re-encoded
            Image.fromarray(mask).save(pairs / f'ham-{identifier}.mask.png', compress_level=1)
            ham.append({'id': identifier, 'member': member, 'lesion': lesions[identifier], 'hashes': hashes,
                        'pixels': hashlib.sha256(str(rgb.shape).encode() + rgb.tobytes()).hexdigest(),
                        'outline': hashlib.sha256((mask > 0).tobytes()).hexdigest(),
                        'raw_sha256': hashlib.sha256(raw).hexdigest(), 'mask_sha256': hashlib.sha256(raw_mask).hexdigest()})
    # The same photo published twice (under two lesion ids) with two different outlines: neither outline is kept.
    by_pixels = defaultdict(list)
    for item in ham:
        by_pixels[item['pixels']].append(item)
    conflicting = sorted(item['id'] for group in by_pixels.values() if len({member['outline'] for member in group}) > 1 for item in group)
    ham = [item for item in ham if item['id'] not in conflicting]
    # One group per lesion id, joined with any near-identical photo (<= 4 bits, also flipped) of another lesion id.
    parents = list(range(len(ham)))

    def find(index):
        while parents[index] != index:
            parents[index] = parents[parents[index]]; index = parents[index]
        return index
    first_of_lesion = {}
    for index, item in enumerate(ham):
        parents[find(index)] = find(first_of_lesion.setdefault(item['lesion'], index))
    table = np.array([item['hashes'] for item in ham], dtype=np.uint64)
    for start in range(0, len(ham), 512):
        close = (np.bitwise_count(table[start:start + 512, 0][:, None, None] ^ table[None, :, :]) <= 4).any(axis=2)
        for row, column in zip(*np.nonzero(close)):
            parents[find(start + int(row))] = find(int(column))
    groups = defaultdict(list)
    for index, item in enumerate(ham):
        groups[find(index)].append(item)
    ordered = sorted(groups.values(), key=lambda group: min(item['id'] for item in group))
    random.Random(73).shuffle(ordered)
    for index, group in enumerate(ordered):
        split = 'train' if index < .8 * len(ordered) else 'validation' if index < .9 * len(ordered) else 'test'
        group_id = hashlib.sha256('|'.join(sorted(item['id'] for item in group)).encode()).hexdigest()
        for item in group:
            records.append({'image': f"pairs/ham-{item['id']}.jpg", 'mask': f"pairs/ham-{item['id']}.mask.png",
                            'source': 'HAM10000', 'source_member': item['member'], 'lesion_id': item['lesion'], 'patient_id': None,
                            'group_id': group_id, 'source_image_sha256': item['raw_sha256'],
                            'source_mask_sha256': item['mask_sha256'], 'split': split})
    lesion_groups = len(set(item['lesion'] for item in ham))
    cohort = {
        'schema_version': 'humantwin-localizer-cohort-v1', 'modality': 'dermoscopy',
        'source_label': 'ISIC 2016 and HAM10000 dermoscopic lesion outlines, including benign lesions',
        'source_url': 'https://doi.org/10.7910/DVN/DBW86T',
        'license': 'ISIC 2016 CC0 1.0; HAM10000 images and outlines CC BY-NC 4.0 (non-commercial)',
        'attribution': 'Gutman et al. ISBI 2016 (arXiv:1605.01397); Tschandl, Rosendahl, Kittler. The HAM10000 dataset. Sci Data 5, 180161 (2018).',
        'input_description': isic['input_description'],
        'split_rule': 'ISIC 2016: splits of cancer-localization-isic2016 (official test kept). HAM10000: groups of one lesion_id plus near-identical photos (<=4-bit pHash), 80/10/10 by group, seed 73.',
        'excluded_near_isic2016_test': excluded,
        'excluded_conflicting_outlines': conflicting,
        'records': records,
    }
    (ROOT / 'cohort.json').write_text(json.dumps(cohort, indent=1) + '\n', encoding='utf-8')
    print('records', len(records), dict(Counter((item['source'], item['split']) for item in records)), 'excluded', len(excluded), 'conflicting', len(conflicting), 'groups', len(ordered), 'lesion ids', lesion_groups)


if __name__ == '__main__':
    main()
