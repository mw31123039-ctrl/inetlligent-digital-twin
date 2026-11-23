"""Prepare pinned, public ISIC 2016 lesion outlines; preserve its official test set.

Source: https://challenge.isic-archive.com/data/ (2016 Task 1, CC0).
These are dermoscopy lesion masks, not cancer-cell or ordinary-photo labels.
"""
import hashlib
import io
import json
import random
import urllib.request
import zipfile
from collections import Counter, defaultdict
from pathlib import Path, PurePosixPath

import cv2
import numpy as np
from PIL import Image

ROOT = Path('training-data/cancer-localization-isic2016')
BASE = 'https://isic-archive.s3.amazonaws.com/challenges/2016/'
ARCHIVES = {
    'ISBI2016_ISIC_Part1_Training_Data.zip': 'ad5b48fb7d9073f901d7ea353cc965360c003eabbce1c1f9cdd1c3c42bd90ba2',
    'ISBI2016_ISIC_Part1_Training_GroundTruth.zip': '81cff572b1cc0e6198ddddc1c8e14ea13dc9b10bfa316ee1877a4b183ddd876a',
    'ISBI2016_ISIC_Part1_Test_Data.zip': '5cb5766aecc0c2981b6fae544de790908c9e2465186e94965bfe88b413f63c99',
    'ISBI2016_ISIC_Part1_Test_GroundTruth.zip': '065df24f07424aea8fdfe9f392d70d1ff8fba21a66736e1d51dc8b108492020e',
}


def exclude_conflicting_masks(records):
    by_pixels = defaultdict(list)
    for record in records:
        rgb = np.asarray(Image.open(ROOT / record['image']).convert('RGB'))
        mask = np.asarray(Image.open(ROOT / record['mask']).convert('L')) > 0
        identity = hashlib.sha256(str(rgb.shape).encode() + rgb.tobytes()).hexdigest()
        record['pixel_identity'] = identity
        record['mask_identity'] = hashlib.sha256(mask.tobytes()).hexdigest()
        by_pixels[identity].append(record)
    conflicts = {item['group_id'] for duplicates in by_pixels.values()
                 if len({record['mask_identity'] for record in duplicates}) > 1 for item in duplicates}
    excluded = [item['source_member'] for item in records if item['group_id'] in conflicts]
    return [item for item in records if item['group_id'] not in conflicts], excluded


def main():
    ROOT.mkdir(parents=True, exist_ok=True)
    for name, expected in ARCHIVES.items():
        archive = ROOT / name
        if not archive.exists():
            temporary = archive.with_suffix('.part')
            print('Downloading', name, flush=True)
            urllib.request.urlretrieve(BASE + name, temporary)
            temporary.replace(archive)
        if hashlib.sha256(archive.read_bytes()).hexdigest() != expected:
            raise ValueError('ISIC source archive fingerprint mismatch.')
    pairs = ROOT / 'pairs'; pairs.mkdir(exist_ok=True)
    records, hashes = [], []
    for source_split in ('Training', 'Test'):
        with zipfile.ZipFile(ROOT / f'ISBI2016_ISIC_Part1_{source_split}_Data.zip') as images, zipfile.ZipFile(ROOT / f'ISBI2016_ISIC_Part1_{source_split}_GroundTruth.zip') as masks:
            mask_names = {PurePosixPath(name).name: name for name in masks.namelist() if name.endswith('.png')}
            for member in sorted(images.namelist()):
                path = PurePosixPath(member)
                if path.suffix.lower() != '.jpg':
                    continue
                expected_mask = path.stem + '_Segmentation.png'
                if expected_mask not in mask_names:
                    raise ValueError('An ISIC image has no reference segmentation.')
                raw, raw_mask = images.read(member), masks.read(mask_names[expected_mask])
                image = Image.open(io.BytesIO(raw)).convert('RGB')
                mask = Image.open(io.BytesIO(raw_mask)).convert('L')
                if image.size != mask.size or not set(np.unique(np.asarray(mask))).issubset({0, 255}):
                    raise ValueError('The original mask is not aligned binary ground truth.')
                # Bound local preparation memory; image and reference use the same geometry.
                factor = min(1, 768 / max(image.size))
                size = (round(image.width * factor), round(image.height * factor))
                image = image.resize(size, Image.Resampling.BILINEAR)
                mask = mask.resize(size, Image.Resampling.NEAREST)
                identity = source_split + '-' + path.stem
                image.save(pairs / (identity + '.png'), compress_level=1)
                mask.save(pairs / (identity + '.mask.png'), compress_level=1)
                rgb = np.asarray(image)
                fingerprints = []
                for array in (rgb, rgb[:, ::-1], rgb[::-1], rgb[::-1, ::-1]):
                    gray = cv2.cvtColor(array, cv2.COLOR_RGB2GRAY)
                    values = cv2.dct(cv2.resize(gray, (32, 32)).astype(np.float32))[:8, :8].reshape(-1)
                    bits = values > np.median(values[1:]); bits[0] = False
                    fingerprints.append(sum(int(bit) << index for index, bit in enumerate(bits)))
                hashes.append(fingerprints)
                records.append({'image': f'pairs/{identity}.png', 'mask': f'pairs/{identity}.mask.png',
                                'source_member': member, 'source_image_sha256': hashlib.sha256(raw).hexdigest(),
                                'source_mask_sha256': hashlib.sha256(raw_mask).hexdigest(),
                                'source_split': source_split, 'patient_id': None, 'lesion_id': path.stem})
    parents = list(range(len(records)))
    def find(index):
        while parents[index] != index:
            parents[index] = parents[parents[index]]; index = parents[index]
        return index
    for first in range(len(records)):
        for second in range(first):
            if records[first]['lesion_id'] == records[second]['lesion_id'] or min((a ^ b).bit_count() for a in hashes[first] for b in hashes[second]) <= 4:
                parents[find(first)] = find(second)
    groups = defaultdict(list)
    for index, record in enumerate(records):
        groups[find(index)].append(record)
    development = [group for group in groups.values() if not any(item['source_split'] == 'Test' for item in group)]
    random.Random(73).shuffle(development)
    for index, group in enumerate(development):
        for record in group:
            record['split'] = 'train' if index < int(len(development) * .85) else 'validation'
    excluded = []
    for group in groups.values():
        group_id = hashlib.sha256('|'.join(sorted(item['source_member'] for item in group)).encode()).hexdigest()
        test_group = any(item['source_split'] == 'Test' for item in group)
        for record in group:
            record['group_id'] = group_id
            if test_group:
                if record['source_split'] == 'Test':
                    record['split'] = 'test'
                else:
                    record['split'] = 'excluded'; excluded.append(record['source_member'])
    eligible, conflicting = exclude_conflicting_masks([record for record in records if record['split'] != 'excluded'])
    cohort = {'schema_version': 'humantwin-localizer-cohort-v1', 'modality': 'dermoscopy',
              'source_label': 'ISIC 2016 dermoscopic lesion region, including benign lesions',
              'source_url': 'https://challenge.isic-archive.com/data/', 'license': 'CC0 1.0',
              'attribution': 'Gutman et al. Skin Lesion Analysis toward Melanoma Detection: ISBI 2016, hosted by ISIC. arXiv:1605.01397.',
              'input_description': 'A close-up dermoscopy image of one pigmented skin lesion matching ISIC 2016. Not an ordinary phone photograph or a microscope cell image.',
              'archive_sha256': ARCHIVES, 'patient_separation': 'Unknown: patient identifiers are not provided by this export.',
              'excluded_training_members_near_official_test': excluded,
              'excluded_conflicting_mask_members': conflicting, 'records': eligible}
    (ROOT / 'cohort.json').write_text(json.dumps(cohort, indent=2) + '\n', encoding='utf-8')
    print('ISIC reference masks:', dict(Counter(item['split'] for item in cohort['records'])), flush=True)


if __name__ == '__main__':
    main()
