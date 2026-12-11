"""Turn OralTriD lesion outlines into an oral-photo localizer cohort.

Source: OralTriD, "A Clinical Image Dataset for AI-Based Segmentation of Three Oral Diseases" (Zenodo
10.5281/zenodo.15702341, v2, CC BY 4.0): 808 clinical photographs of oral lichen planus, oral leukoplakia
and benign oral ulcers, each lesion outlined (LabelMe polygons) by board-certified dental specialists.
There is NO oral cancer in this set: the model outlines visible mucosal lesions, it does not find cancer.

The release ships a train/val split and no patient identifiers (about 350 patients, 1-6 photos each).
Photos whose perceptual hashes are within 6 bits (also across flips) are grouped as one patient/lesion.
The official 'val' photos become our test set; a group that touches it is kept whole in test. The
official 'train' photos are split by group into train (85%) and validation (15%), seed 73.
Photos are scaled to at most 1024 px on the longest side; outlines are filled at that size.
The release holds 42 pairs of pixel-identical photos outlined twice. When both outlines carry the same
diagnosis and overlap (Dice >= .5; 41 pairs, median .91) they are one lesion drawn twice: one record keeps
the photo with both outlines combined. A pair with different diagnoses or outlines of different areas
(OLK-n286 / OLP-n17) is dropped, since its reference cannot be trusted.

Run from ai-service: python scripts/prepare-oral-localization.py
"""
import csv
import hashlib
import io
import json
import random
import zipfile
from collections import Counter, defaultdict
from pathlib import Path, PurePosixPath

import cv2
import numpy as np
from PIL import Image, ImageOps

ROOT = Path('training-data/cancer-localization-oral')
ARCHIVE = Path('training-data/oral-localization-oraltrid/OralTriD.zip')
ARCHIVE_MD5 = '9a8f9953a6056a071db8f9caa0ae2536'  # Zenodo record 15702341
MAX_SIDE, HASH_BITS = 1024, 6


def phashes(rgb):
    values = []
    for array in (rgb, rgb[:, ::-1], rgb[::-1], rgb[::-1, ::-1]):
        gray = cv2.cvtColor(np.ascontiguousarray(array), cv2.COLOR_RGB2GRAY)
        dct = cv2.dct(cv2.resize(gray, (32, 32)).astype(np.float32))[:8, :8].reshape(-1)
        bits = dct > np.median(dct[1:]); bits[0] = False
        values.append(sum(int(bit) << index for index, bit in enumerate(bits)))
    return values


def outline_mask(annotation, size):
    """Fill every closed polygon of a LabelMe annotation at the given (width, height)."""
    width, height = size
    scale_x, scale_y = width / annotation['imageWidth'], height / annotation['imageHeight']
    mask = np.zeros((height, width), np.uint8)
    for shape in annotation['shapes']:
        if shape.get('shape_type', 'polygon') != 'polygon' or len(shape['points']) < 3:
            continue  # one open line in the release is not a closed outline
        points = np.round(np.array(shape['points'], np.float64) * [scale_x, scale_y]).astype(np.int32)
        cv2.fillPoly(mask, [points], 255)
    return mask


def merge_duplicate_photos(items, pairs):
    """Keep one record per pixel-identical photo: combine agreeing outlines, drop conflicting ones."""
    same = defaultdict(list)
    for item in items:
        same[item['pixels']].append(item)
    keep, merged, excluded = [], [], []
    for copies in same.values():
        if len(copies) == 1:
            keep.extend(copies)
            continue
        masks = [cv2.imread(str(pairs / f"{item['id']}.mask.png"), cv2.IMREAD_GRAYSCALE) > 0 for item in copies]
        dice = min(2 * (a & b).sum() / (a.sum() + b.sum()) for index, a in enumerate(masks) for b in masks[:index])
        first, rest = copies[0], copies[1:]
        if len({item['class'] for item in copies}) == 1 and dice >= .5:
            Image.fromarray((np.logical_or.reduce(masks) * 255).astype(np.uint8)).save(pairs / f"{first['id']}.mask.png", compress_level=1)
            first['merged_ids'] = [item['id'] for item in rest]
            first['lesions'] = max(item['lesions'] for item in copies)
            keep.append(first)
            merged.append({'kept': first['id'], 'merged': first['merged_ids'], 'outline_dice': round(float(dice), 3)})
        else:
            rest = copies
            excluded.append({'ids': [item['id'] for item in copies], 'classes': [item['class'] for item in copies], 'outline_dice': round(float(dice), 3)})
        for item in rest:
            (pairs / f"{item['id']}.jpg").unlink()
            (pairs / f"{item['id']}.mask.png").unlink()
    print('identical photos merged', len(merged), 'conflicting photos dropped', sum(len(entry['ids']) for entry in excluded))
    return keep, merged, excluded


def main():
    if hashlib.md5(ARCHIVE.read_bytes()).hexdigest() != ARCHIVE_MD5:
        raise ValueError('OralTriD archive fingerprint mismatch.')
    pairs = ROOT / 'pairs'
    pairs.mkdir(parents=True, exist_ok=True)
    items = []
    with zipfile.ZipFile(ARCHIVE) as bundle:
        official = {row['ID']: row['Split'] for row in csv.DictReader(io.StringIO(bundle.read('OralTriD/train_val_split.csv').decode('utf-8')))}
        for member in sorted(name for name in bundle.namelist() if '/Images/' in name and name.lower().endswith('.jpg')):
            identifier = PurePosixPath(member).stem
            folder = PurePosixPath(member).parts[1]
            annotation = json.loads(bundle.read(f'OralTriD/{folder}/Annotations/{identifier}.json'))
            raw = bundle.read(member)
            image = Image.open(io.BytesIO(raw))
            if image.size != (annotation['imageWidth'], annotation['imageHeight']):
                image = ImageOps.exif_transpose(image)  # the outline was drawn on the EXIF-rotated photo
            if image.size != (annotation['imageWidth'], annotation['imageHeight']):
                raise ValueError(f'{identifier}: the outline does not match the photo geometry.')
            image = image.convert('RGB')
            factor = min(1, MAX_SIDE / max(image.size))
            size = (round(image.width * factor), round(image.height * factor))
            image = image.resize(size, Image.Resampling.LANCZOS)
            mask = outline_mask(annotation, size)
            if not mask.any():
                print('skipped, no closed outline:', identifier)
                continue
            image.save(pairs / f'{identifier}.jpg', quality=95)
            Image.fromarray(mask).save(pairs / f'{identifier}.mask.png', compress_level=1)
            items.append({'id': identifier, 'class': folder, 'official': official[identifier],
                          'hashes': phashes(np.asarray(image)), 'raw_sha256': hashlib.sha256(raw).hexdigest(),
                          'lesions': len(annotation['shapes']), 'pixels': hashlib.sha256(np.asarray(image).tobytes()).hexdigest()})
    items, merged, excluded = merge_duplicate_photos(items, pairs)
    parents = list(range(len(items)))

    def find(index):
        while parents[index] != index:
            parents[index] = parents[parents[index]]; index = parents[index]
        return index
    for first in range(len(items)):
        for second in range(first):
            if min((a ^ b).bit_count() for a in items[first]['hashes'] for b in items[second]['hashes']) <= HASH_BITS:
                parents[find(first)] = find(second)
    groups = defaultdict(list)
    for index, item in enumerate(items):
        groups[find(index)].append(item)
    development = [group for group in groups.values() if all(item['official'] == 'train' for item in group)]
    random.Random(73).shuffle(development)
    split_of = {}
    for index, group in enumerate(development):
        for item in group:
            split_of[item['id']] = 'train' if index < .85 * len(development) else 'validation'
    records = []
    for group in groups.values():
        group_id = hashlib.sha256('|'.join(sorted(item['id'] for item in group)).encode()).hexdigest()
        for item in group:
            split = split_of.get(item['id'], 'test')  # any group touching the official val set stays whole in test
            records.append({'image': f"pairs/{item['id']}.jpg", 'mask': f"pairs/{item['id']}.mask.png", 'source': 'OralTriD ' + item['class'],
                            'condition': item['class'], 'official_split': item['official'], 'patient_id': None,
                            'group_id': group_id, 'group_size': len(group), 'source_image_sha256': item['raw_sha256'],
                            'outlined_lesions': item['lesions'], 'merged_identical_photos': item.get('merged_ids', []), 'split': split})
    cohort = {
        'schema_version': 'humantwin-localizer-cohort-v1', 'modality': 'oral_photo',
        'source_label': 'OralTriD oral mucosal lesion outlines (lichen planus, leukoplakia, ulcer); no cancer class',
        'source_url': 'https://doi.org/10.5281/zenodo.15702341',
        'license': 'CC BY 4.0 (OralTriD, Zenodo 15702341)',
        'attribution': 'OralTriD: A Clinical Image Dataset for AI-Based Segmentation of Three Oral Diseases, Zenodo 10.5281/zenodo.15702341 (2025).',
        'input_description': 'A close-up clinical photograph inside the mouth showing the area of concern; not an X-ray, a microscope image or a face photo.',
        'split_rule': 'Official val -> test (whole near-duplicate groups); official train -> 85/15 train/validation by group, seed 73.',
        'merged_identical_photos': merged,
        'excluded_conflicting_outlines': excluded,
        'records': records,
    }
    (ROOT / 'cohort.json').write_text(json.dumps(cohort, indent=1) + '\n', encoding='utf-8')
    print('records', len(records), dict(Counter(item['split'] for item in records)),
          'groups', len(groups), 'groups with >1 photo', sum(len(group) > 1 for group in groups.values()))


if __name__ == '__main__':
    main()
