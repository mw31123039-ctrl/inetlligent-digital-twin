"""Combine two public breast ultrasound lesion-outline sets into one localizer cohort.

BUSI (Al-Dhabyani et al. 2020, CC BY 4.0) keeps the splits of training-data/cancer-localization-public,
so its test set stays comparable with the earlier model. BUS-BRA (Gomez-Flores et al. 2024, Medical
Physics; 1,875 images of 1,064 patients, every lesion biopsy-confirmed, outlines reviewed by a
radiologist) is split by its own patient-disjoint 5-fold column: fold 1 test, fold 2 validation,
folds 3-5 training. Both views of one patient therefore stay in one split.

These are lesion outlines (benign or malignant), not cancer labels.
Run from ai-service: python scripts/prepare-breast-localization.py
"""
import csv
import hashlib
import io
import json
import shutil
import zipfile
from collections import Counter
from pathlib import Path

import numpy as np
from PIL import Image

ROOT = Path('training-data/cancer-localization-breast')
BUSI = Path('training-data/cancer-localization-public')
BUSBRA = Path('training-data/cancer-eval/downloads/BUSBRA.zip')
FOLD_SPLIT = {'1': 'test', '2': 'validation', '3': 'train', '4': 'train', '5': 'train'}


def sha256(data: bytes) -> str:
    return hashlib.sha256(data).hexdigest()


def main():
    pairs = ROOT / 'pairs'
    pairs.mkdir(parents=True, exist_ok=True)
    busi = json.loads((BUSI / 'cohort.json').read_text(encoding='utf-8'))
    records = []
    for record in busi['records']:
        names = []
        for key in ('image', 'mask'):
            source = BUSI / record[key].replace('\\', '/')
            target = pairs / ('busi-' + source.name)
            shutil.copyfile(source, target)
            names.append('pairs/' + target.name)
        records.append({**record, 'image': names[0], 'mask': names[1], 'source': 'BUSI',
                        'group_id': 'busi-' + record['group_id']})
    raw = BUSBRA.read_bytes()
    with zipfile.ZipFile(io.BytesIO(raw)) as archive:
        rows = {row['ID']: row for row in csv.DictReader(io.StringIO(archive.read('BUSBRA/bus_data.csv').decode('utf-8')))}
        folds = {row['ID']: row['kFold'] for row in csv.DictReader(io.StringIO(archive.read('BUSBRA/5-fold-cv.csv').decode('utf-8')))}
        for identifier, row in sorted(rows.items()):
            image_member, mask_member = f'BUSBRA/Images/{identifier}.png', 'BUSBRA/Masks/mask_' + identifier.removeprefix('bus_') + '.png'
            image_bytes, mask_bytes = archive.read(image_member), archive.read(mask_member)
            image = Image.open(io.BytesIO(image_bytes)).convert('RGB')
            mask = Image.open(io.BytesIO(mask_bytes)).convert('L')
            if image.size != mask.size:
                raise ValueError(f'{identifier}: mask geometry differs from the image.')
            values = np.asarray(mask)
            if not set(np.unique(values)).issubset({0, 255}) or not values.any():
                raise ValueError(f'{identifier}: the reference is not a nonempty binary mask.')
            image.save(pairs / f'busbra-{identifier}.png', compress_level=1)
            mask.save(pairs / f'busbra-{identifier}.mask.png', compress_level=1)
            case = 'busbra-case-' + row['Case']
            records.append({'image': f'pairs/busbra-{identifier}.png', 'mask': f'pairs/busbra-{identifier}.mask.png',
                            'source': 'BUS-BRA', 'source_member': image_member, 'category': row['Pathology'],
                            'histology': row['Histology'], 'device': row['Device'], 'patient_id': case,
                            'group_id': hashlib.sha256(case.encode()).hexdigest(),
                            'source_image_sha256': sha256(image_bytes), 'source_mask_sha256': sha256(mask_bytes),
                            'split': FOLD_SPLIT[folds[identifier]]})
    cohort = {
        'schema_version': 'humantwin-localizer-cohort-v1', 'modality': 'breast_ultrasound',
        'source_label': 'BUSI and BUS-BRA breast lesion outlines (benign or malignant); not a malignancy label',
        'source_url': 'https://zenodo.org/records/8231412',
        'license': 'BUSI CC BY 4.0; BUS-BRA MIT-style dataset licence, citation of Gomez-Flores et al. required',
        'input_description': 'A single grayscale B-mode breast ultrasound image like BUSI or BUS-BRA; not CT, mammography, colour Doppler or a microscope image.',
        'sources': {'BUSI': busi.get('source_url', 'https://pmc.ncbi.nlm.nih.gov/articles/PMC6906728/'),
                    'BUS-BRA': {'url': 'https://zenodo.org/records/8231412', 'archive_sha256': sha256(raw),
                                'paper': 'Gomez-Flores W, Gregorio-Calas MJ, Coelho de Albuquerque Pereira W. BUS-BRA. Med Phys 2024'}},
        'split_rule': 'BUSI: splits of cancer-localization-public. BUS-BRA: official patient-disjoint kFold 1 test, 2 validation, 3-5 train.',
        'records': records,
    }
    (ROOT / 'cohort.json').write_text(json.dumps(cohort, indent=1) + '\n', encoding='utf-8')
    print('records', len(records), dict(Counter((item['source'], item['split']) for item in records)))


if __name__ == '__main__':
    main()
