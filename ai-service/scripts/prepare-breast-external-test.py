"""Turn the BrEaST-Lesions_USG collection into an external breast ultrasound test set (never used for training).

Source: The Cancer Imaging Archive, BrEaST-Lesions_USG (Pawłowska et al., Sci Data 11, 2024; CC BY 4.0):
256 B-mode breast ultrasound images of 256 patients from Poland, each lesion outlined by an expert, with
BI-RADS, histology or follow-up verification and a benign / malignant / normal class.
https://www.cancerimagingarchive.net/collection/breast-lesions-usg/

Only the tumour outline (caseNNN_tumor.png) is used as the reference; outlines of other findings
(caseNNN_otherN.png) are not lesions to locate and are left out. Normal images get an empty mask.
Every record has split 'test'. Run from ai-service: python scripts/prepare-breast-external-test.py
"""
import hashlib
import io
import json
import re
import zipfile
from collections import Counter
from pathlib import Path
from xml.etree import ElementTree

import numpy as np
from PIL import Image

ROOT = Path('training-data/cancer-localization-breast-external')
DOWNLOAD = Path('training-data/breast-breast-tcia')
IMAGES = DOWNLOAD / 'BrEaST-Lesions_USG-images_and_masks-Dec-15-2023.zip'
CLINICAL = DOWNLOAD / 'BrEaST-Lesions-USG-clinical-data-Dec-15-2023.xlsx'
IMAGES_SIZE = 69862076
SHEET = '{http://schemas.openxmlformats.org/spreadsheetml/2006/main}'


def clinical_rows(path):
    """Rows of the first worksheet as dicts keyed by the header, read straight from the .xlsx XML."""
    with zipfile.ZipFile(path) as book:
        shared = [''.join(text.text or '' for text in item.iter(SHEET + 't'))
                  for item in ElementTree.fromstring(book.read('xl/sharedStrings.xml')).findall(SHEET + 'si')]
        sheet = ElementTree.fromstring(book.read('xl/worksheets/sheet1.xml'))
    table = []
    for row in sheet.iter(SHEET + 'row'):
        cells = {}
        for cell in row.findall(SHEET + 'c'):
            value = cell.find(SHEET + 'v')
            column = re.match(r'[A-Z]+', cell.get('r')).group()
            cells[column] = None if value is None else shared[int(value.text)] if cell.get('t') == 's' else value.text
        table.append(cells)
    columns = sorted({column for cells in table for column in cells}, key=lambda name: (len(name), name))
    header = [table[0].get(column) for column in columns]
    return [{name: cells.get(column) for name, column in zip(header, columns)} for cells in table[1:]]


def main():
    if IMAGES.stat().st_size != IMAGES_SIZE:
        raise ValueError('The BrEaST image archive is incomplete.')
    pairs = ROOT / 'pairs'
    pairs.mkdir(parents=True, exist_ok=True)
    records = []
    with zipfile.ZipFile(IMAGES) as bundle:
        folder = 'BrEaST-Lesions_USG-images_and_masks/'
        for row in clinical_rows(CLINICAL):
            image = Image.open(io.BytesIO(bundle.read(folder + row['Image_filename']))).convert('RGB')
            mask = np.zeros((image.height, image.width), bool)
            if row['Mask_tumor_filename']:
                outline = np.asarray(Image.open(io.BytesIO(bundle.read(folder + row['Mask_tumor_filename']))).convert('L'))
                if outline.shape != mask.shape:
                    raise ValueError(f"{row['CaseID']}: the outline does not match the image size.")
                mask = outline > 127
            if (row['Classification'] == 'normal') != (not mask.any()):
                raise ValueError(f"{row['CaseID']}: class and outline disagree.")
            name = 'breast-' + Path(row['Image_filename']).stem
            image.save(pairs / f'{name}.png', compress_level=1)
            Image.fromarray(mask.astype(np.uint8) * 255).save(pairs / f'{name}.mask.png', compress_level=1)
            patient = 'breast-case-' + row['CaseID']
            records.append({'image': f'pairs/{name}.png', 'mask': f'pairs/{name}.mask.png', 'source': 'BrEaST',
                            'patient_id': patient, 'group_id': hashlib.sha256(patient.encode()).hexdigest(),
                            'classification': row['Classification'], 'diagnosis': row['Diagnosis'], 'birads': row['BIRADS'],
                            'verification': row['Verification'], 'split': 'test'})
    cohort = {
        'schema_version': 'humantwin-localizer-cohort-v1', 'modality': 'breast_ultrasound',
        'source_label': 'BrEaST-Lesions_USG expert lesion outlines (external test only)',
        'source_url': 'https://www.cancerimagingarchive.net/collection/breast-lesions-usg/',
        'license': 'CC BY 4.0 (The Cancer Imaging Archive)',
        'attribution': 'Pawłowska A, et al. Curated benchmark dataset for ultrasound based breast lesion analysis. Sci Data 11, 148 (2024).',
        'input_description': 'A single grayscale B-mode breast ultrasound image.',
        'split_rule': 'External test only: every image is in test; none is used for training or threshold choice.',
        'records': records,
    }
    (ROOT / 'cohort.json').write_text(json.dumps(cohort, indent=1) + '\n', encoding='utf-8')
    print('records', len(records), dict(Counter(item['classification'] for item in records)))


if __name__ == '__main__':
    main()
