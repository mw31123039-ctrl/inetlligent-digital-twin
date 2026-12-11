"""Add the ISIC 2019 images that are not HAM10000 to the dermoscopy classifier's training, with a held-out test.

Source: ISIC 2019 Challenge training set (CC BY-NC 4.0; HAM10000, Tschandl et al. Sci Data 2018; BCN20000,
Combalia et al. arXiv:1908.02288; MSK, Codella et al. ISBI 2018), https://isic-archive.s3.amazonaws.com/challenges/2019/.
Its 25,331 images are HAM10000 (10,015, already the model's training set), BCN20000 (12,413, Hospital Clinic
Barcelona), 2,074 downsampled MSK images (Memorial Sloan Kettering, New York) and 829 other ISIC archive images.

Labels map to the app's seven HAM10000 categories: MEL, NV, BCC, BKL, DF and VASC as they are, and AK to AKIEC
(HAM10000's actinic keratosis / intraepithelial carcinoma). The 628 SCC images (invasive squamous cell carcinoma)
have no matching category and are left out rather than filed under a precancerous one.

Groups: one lesion_id (an image without one is its own lesion), joined with any near-identical image (<= 4-bit
perceptual hash, also flipped), HAM10000 and the ISIC 2018 Task 3 validation and test images included. A group that
touches the ISIC 2018 validation or test images is dropped, so those stay untouched evaluation sets; a group that
touches HAM10000 may only go to training. The other groups are split 70% train, 15% validation, 15% test, stratified
by majority label, seed 2019. The trainer never reads the test images.

Writes training-data/skin-isic2019/split.json and the used images to training-data/skin-isic2019/images/.
Run from ai-service: python scripts/prepare-isic2019-dermoscopy.py
"""
import csv
import io
import json
import random
import zipfile
from collections import Counter, defaultdict
from pathlib import Path, PurePosixPath

import cv2
import numpy as np
from PIL import Image

ROOT = Path('training-data/skin-isic2019')
ARCHIVE = ROOT / 'ISIC_2019_Training_Input.zip'
ARCHIVE_SIZE = 9771618190
TRUTH, METADATA = ROOT / 'ISIC_2019_Training_GroundTruth.csv', ROOT / 'ISIC_2019_Training_Metadata.csv'
DOWNLOADS = Path('training-data/cancer-eval/downloads')
HAM = DOWNLOADS / 'ISIC2018_Task3_Training_Input.zip'
EVALUATION = [DOWNLOADS / 'ISIC2018_Task3_Validation_Input.zip', DOWNLOADS / 'ISIC2018_Task3_Test_Input.zip']
CATEGORY = {'MEL': 'MEL', 'NV': 'NV', 'BCC': 'BCC', 'AK': 'AKIEC', 'BKL': 'BKL', 'DF': 'DF', 'VASC': 'VASC'}
HASH_BITS, SEED = 4, 2019


def phashes(raw):
    """64-bit DCT hashes of the image and its flips (as in prepare-skin-localization.py), from a small decode."""
    gray = cv2.imdecode(np.frombuffer(raw, np.uint8), cv2.IMREAD_REDUCED_GRAYSCALE_4)
    values = []
    for array in (gray, gray[:, ::-1], gray[::-1], gray[::-1, ::-1]):
        dct = cv2.dct(cv2.resize(np.ascontiguousarray(array), (32, 32)).astype(np.float32))[:8, :8].reshape(-1)
        bits = dct > np.median(dct[1:]); bits[0] = False
        values.append(sum(int(bit) << index for index, bit in enumerate(bits)))
    return values


def jpegs(archive):
    with zipfile.ZipFile(archive) as bundle:
        for member in sorted(name for name in bundle.namelist() if name.lower().endswith('.jpg')):
            yield PurePosixPath(member).stem, bundle.read(member)


def split_groups(groups, label_of, seed):
    """70/15/15 train/validation/test by group, stratified by each group's majority label."""
    by_label = defaultdict(list)
    for key, members in groups.items():
        by_label[Counter(label_of[item] for item in members).most_common(1)[0][0]].append(key)
    split = {}
    rng = random.Random(seed)
    for label in sorted(by_label):
        keys = sorted(by_label[label])
        rng.shuffle(keys)
        for index, key in enumerate(keys):
            split[key] = 'test' if index < .15 * len(keys) else 'validation' if index < .3 * len(keys) else 'train'
    return split


def main():
    if ARCHIVE.stat().st_size != ARCHIVE_SIZE:
        raise ValueError('The ISIC 2019 image archive is incomplete.')
    truth = {row['image']: max((key for key in row if key != 'image'), key=lambda key: float(row[key]))
             for row in csv.DictReader(TRUTH.open(encoding='utf-8'))}
    lesion = {row['image']: row['lesion_id'] or row['image'] for row in csv.DictReader(METADATA.open(encoding='utf-8'))}
    entries = []  # (kind, identifier, hashes)
    for archive, kind in [(HAM, 'ham')] + [(path, 'evaluation') for path in EVALUATION]:
        entries += [(kind, identifier, phashes(raw)) for identifier, raw in jpegs(archive)]
    ham_ids = {identifier for kind, identifier, _ in entries if kind == 'ham'}
    images = ROOT / 'images'
    images.mkdir(exist_ok=True)
    scc = 0
    for identifier, raw in jpegs(ARCHIVE):
        if identifier in ham_ids:
            continue
        if truth[identifier] == 'SCC':
            scc += 1
            continue
        (images / f'{identifier}.jpg').write_bytes(raw)
        entries.append(('new', identifier, phashes(raw)))
    print('hashed', Counter(kind for kind, _, _ in entries), 'SCC left out', scc, flush=True)

    parents = list(range(len(entries)))

    def find(index):
        while parents[index] != index:
            parents[index] = parents[parents[index]]; index = parents[index]
        return index
    first = {}
    for index, (kind, identifier, _) in enumerate(entries):
        if kind != 'evaluation' and identifier in lesion:
            parents[find(index)] = find(first.setdefault(lesion[identifier], index))
    table = np.array([hashes for _, _, hashes in entries], dtype=np.uint64)
    for start in range(0, len(entries), 128):
        close = (np.bitwise_count(table[start:start + 128, 0][:, None, None] ^ table[None, :, :]) <= HASH_BITS).any(axis=2)
        for row, column in zip(*np.nonzero(close)):
            parents[find(start + int(row))] = find(int(column))
    groups = defaultdict(list)
    for index in range(len(entries)):
        groups[find(index)].append(index)

    near_evaluation, free, forced_train = [], {}, []
    for key, members in groups.items():
        kinds = {entries[index][0] for index in members}
        new = [entries[index][1] for index in members if entries[index][0] == 'new']
        if not new:
            continue
        if 'evaluation' in kinds:
            near_evaluation += new
        elif 'ham' in kinds:
            forced_train += new
        else:
            free[f'isic2019-{min(new)}'] = new
    label_of = {identifier: CATEGORY[truth[identifier]] for _, identifier, _ in entries if identifier in truth and truth[identifier] != 'SCC'}
    split = split_groups(free, label_of, SEED)
    records = []
    for key, members in free.items():
        records += [{'image': identifier, 'group': key, 'split': split[key]} for identifier in members]
    records += [{'image': identifier, 'group': f'isic2019-ham-{identifier}', 'split': 'train'} for identifier in forced_train]
    for identifier in near_evaluation:
        (images / f'{identifier}.jpg').unlink()
    for record in records:
        identifier = record['image']
        record.update(path=f'images/{identifier}.jpg', label=label_of[identifier], lesion_id=lesion.get(identifier),
                      origin='BCN20000' if (lesion.get(identifier) or '').startswith('BCN') else 'MSK' if identifier.endswith('_downsampled') else 'other ISIC')
    records.sort(key=lambda record: record['image'])
    result = {
        'schema_version': 'humantwin-isic2019-split-v1', 'seed': SEED, 'hash_bits': HASH_BITS,
        'license': 'CC BY-NC 4.0 (ISIC 2019 Challenge training data)', 'source_url': 'https://isic-archive.s3.amazonaws.com/challenges/2019/',
        'attribution': 'ISIC 2019: Tschandl et al. 2018 (HAM10000); Codella et al. 2018; Combalia et al. 2019 (BCN20000).',
        'label_map': CATEGORY, 'left_out_scc': scc, 'dropped_near_isic2018_evaluation': sorted(near_evaluation),
        'records': records,
    }
    (ROOT / 'split.json').write_text(json.dumps(result, indent=1) + '\n', encoding='utf-8')
    print('records', len(records), dict(Counter((record['split'], record['origin']) for record in records)),
          'dropped near ISIC 2018 evaluation', len(near_evaluation), 'train only (near HAM10000)', len(forced_train))
    print('labels by split', {name: dict(Counter(record['label'] for record in records if record['split'] == name)) for name in ('train', 'validation', 'test')})


if __name__ == '__main__':
    main()
