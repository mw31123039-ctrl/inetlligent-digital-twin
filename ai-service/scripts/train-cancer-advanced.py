"""Advanced GPU fine-tuning for the cancer research image models (a candidate, never the active model).

Trains one modality on its licensed public training data and writes a staged candidate under
models/cancer-experiments/<run>/<modality>/ (model.onnx + manifest.json + report.json). The active
model is never touched: compare with scripts/evaluate-cancer-models.py --models-root <run dir> and
promote only through scripts/review-cancer-upgrade.py or an explicit operator decision.

Method (all choices are fixed before looking at any external test set):
  * Backbone: EfficientNetV2-S (torchvision ImageNet weights, BSD-3) or DINOv2-base (Meta, Apache-2.0),
    full fine-tuning with AdamW, linear warm-up + cosine decay, layer-wise learning-rate decay for
    DINOv2, bf16 autocast, label smoothing and an exponential moving average (EMA) of the weights.
  * Imbalance: square-root inverse-frequency sampling combined with square-root inverse-frequency
    class weights (together roughly class-balanced), selected on validation balanced accuracy.
  * Splits: grouped so that one lesion (HAM10000 lesion_id) or one near-duplicate image group never
    spans train and validation. The external test sets used by evaluate-cancer-models.py
    (ISIC 2018 Task 3 validation/test, BUS-BRA, the oral test split) are never read here.
  * Preprocessing at test time is exactly the service adapter's: PIL bilinear stretch to the input
    size, scale 1/255, ImageNet mean/std, RGB. Training augmentations only happen before that.
  * The exported head is GlobalAveragePool -> Flatten -> Gemm (Grad-CAM) for EfficientNet, or a ViT
    with a CLS token (attention rollout) for DINOv2, so the app's heatmaps keep working.

Datasets (downloaded separately, never bundled):
  dermoscopy        HAM10000 = ISIC 2018 Task 3 training set (CC BY-NC 4.0; Tschandl et al. 2018)
  breast_ultrasound BUSI (Al-Dhabyani et al. 2020, CC0 per the Kaggle release)
  oral_photo        Mendeley Oral Images Dataset v2 (CC BY 4.0), the fixed train/validation split

No user uploads, account data or app images are ever used. Results are research evidence only.
"""
from __future__ import annotations

import argparse
import csv
import hashlib
import importlib.util
import io
import json
import math
import random
import sys
import time
import zipfile
from collections import Counter, defaultdict
from datetime import datetime, timezone
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT))

import numpy as np
from PIL import Image, ImageFilter, ImageOps

MEAN = [0.485, 0.456, 0.406]
STD = [0.229, 0.224, 0.225]
DOWNLOADS = ROOT / 'training-data/cancer-eval/downloads'

DERM_LABELS = ['benign_keratosis-like_lesions', 'basal_cell_carcinoma', 'actinic_keratoses', 'vascular_lesions',
               'melanocytic_Nevi', 'melanoma', 'dermatofibroma']
DERM_CODES = {'BKL': 0, 'BCC': 1, 'AKIEC': 2, 'VASC': 3, 'NV': 4, 'MEL': 5, 'DF': 6}
BREAST_LABELS = ['benign', 'malignant', 'normal']
ORAL_LABELS = ['benign_lesion', 'malignant_lesion']

EFFNET_URL = 'https://download.pytorch.org/models/efficientnet_v2_s-dd5fe13b.pth'
DINO_REPO, DINO_REVISION = 'facebook/dinov2-base', 'f9e44c814b77203eaa57a6bdbbd535f21ede1415'

TRACK = {'dermoscopy': 'skin', 'breast_ultrasound': 'breast', 'oral_photo': 'oral'}
SOURCE_URL = {'dermoscopy': 'https://challenge.isic-archive.com/data/#2018',
              'breast_ultrasound': 'https://doi.org/10.1016/j.dib.2019.104863',
              'oral_photo': 'https://data.mendeley.com/datasets/mhjyrn35p4/2'}


def digest(path: Path) -> str:
    h = hashlib.sha256()
    with open(path, 'rb') as handle:
        while block := handle.read(1 << 20):
            h.update(block)
    return h.hexdigest()


def write_json(path: Path, value):
    path.parent.mkdir(parents=True, exist_ok=True)
    temporary = path.with_suffix(path.suffix + '.part')
    temporary.write_text(json.dumps(value, indent=2, allow_nan=False) + '\n', encoding='utf-8')
    temporary.replace(path)


def rgb(path: Path) -> Image.Image:
    with Image.open(path) as image:
        return ImageOps.exif_transpose(image).convert('RGB')


def dhash(image: Image.Image) -> int:
    pixels = np.asarray(image.convert('L').resize((9, 8), Image.Resampling.BILINEAR), dtype=np.int16)
    bits = (pixels[:, 1:] > pixels[:, :-1]).reshape(-1)
    return int(sum(1 << index for index, bit in enumerate(bits) if bit))


def near_duplicate_groups(paths: list[Path], max_bits: int = 3) -> list[str]:
    """Union exact and perceptual (dHash <= max_bits) duplicates; returns a group id per path."""
    hashes = [dhash(rgb(path)) for path in paths]
    raw = [digest(path) for path in paths]
    parent = list(range(len(paths)))

    def find(index):
        while parent[index] != index:
            parent[index] = parent[parent[index]]
            index = parent[index]
        return index

    for left in range(len(paths)):
        for right in range(left + 1, len(paths)):
            if raw[left] == raw[right] or bin(hashes[left] ^ hashes[right]).count('1') <= max_bits:
                parent[find(left)] = find(right)
    return [raw[find(index)] for index in range(len(paths))]


def grouped_split(records: list[dict], fraction: float, seed: int) -> None:
    """Stratified-by-majority-label grouped split: assigns 'validation' to ~fraction of each label's groups."""
    groups = defaultdict(list)
    for record in records:
        groups[record['group']].append(record)
    by_label = defaultdict(list)
    for group, members in groups.items():
        label = Counter(item['label'] for item in members).most_common(1)[0][0]
        by_label[label].append(group)
    rng = random.Random(seed)
    validation = set()
    for label in sorted(by_label):
        names = sorted(by_label[label])
        rng.shuffle(names)
        validation.update(names[:max(1, round(len(names) * fraction))])
    for record in records:
        record['split'] = 'validation' if record['group'] in validation else 'train'


# ---------------------------------------------------------------- datasets

def prepare_dermoscopy(data: Path, seed: int):
    archive = DOWNLOADS / 'ISIC2018_Task3_Training_Input.zip'
    truth = DOWNLOADS / 'ISIC2018_Task3_Training_GroundTruth.zip'
    groupings = DOWNLOADS / 'ISIC2018_Task3_Training_LesionGroupings.csv'
    for path in (archive, truth, groupings):
        if not path.exists():
            raise SystemExit(f'Missing {path.name}: download it from https://isic-archive.s3.amazonaws.com/challenges/2018/')
    images = data / 'images'
    images.mkdir(parents=True, exist_ok=True)
    with zipfile.ZipFile(archive) as source:
        for member in source.namelist():
            name = Path(member).name
            if name.lower().endswith('.jpg') and not (images / name).exists():
                (images / name).write_bytes(source.read(member))
    with zipfile.ZipFile(truth) as source:
        member = next(name for name in source.namelist() if name.endswith('.csv'))
        rows = list(csv.DictReader(io.StringIO(source.read(member).decode('utf-8'))))
    lesions = {row['image']: row['lesion_id'] for row in csv.DictReader(open(groupings, newline='', encoding='utf-8'))}
    records = []
    for row in rows:
        code = max(DERM_CODES, key=lambda key: float(row[key]))
        path = images / f"{row['image']}.jpg"
        records.append({'path': str(path), 'label': DERM_CODES[code], 'group': lesions[row['image']], 'source_member': path.name})
    grouped_split(records, .15, seed)
    source = {'name': 'HAM10000 (ISIC 2018 Task 3 training set)', 'license': 'CC BY-NC 4.0 (non-commercial)',
              'url': 'https://isic-archive.s3.amazonaws.com/challenges/2018/ISIC2018_Task3_Training_Input.zip',
              'archive_sha256': digest(archive), 'grouping': 'HAM10000 lesion_id (one lesion never spans train/validation)',
              'attribution': 'Tschandl P, Rosendahl C, Kittler H. The HAM10000 dataset. Sci Data 2018; Codella N et al. 2019 (ISIC 2018).'}
    if USE_ISIC2019[0]:
        added = isic2019_records()
        records += added
        source = {**source, 'additional_source': 'ISIC 2019 training images not in HAM10000 (BCN20000, MSK, other ISIC; CC BY-NC 4.0); '
                  'split of scripts/prepare-isic2019-dermoscopy.py, its test split never read',
                  'additional_images': dict(Counter(r['split'] for r in added))}
    return records, DERM_LABELS, source


USE_ISIC2019 = [False]  # set from --isic2019
ISIC2019 = ROOT / 'training-data/skin-isic2019'


def isic2019_records() -> list[dict]:
    """Train and validation images of training-data/skin-isic2019/split.json (prepare-isic2019-dermoscopy.py)."""
    split = json.loads((ISIC2019 / 'split.json').read_text(encoding='utf-8'))
    if split.get('schema_version') != 'humantwin-isic2019-split-v1':
        raise SystemExit('Run scripts/prepare-isic2019-dermoscopy.py first.')
    return [{'path': str(ISIC2019 / item['path']), 'label': DERM_CODES[item['label']], 'group': item['group'], 'split': item['split'],
             'source_member': f"ISIC_2019_Training_Input/{item['image']}.jpg"} for item in split['records'] if item['split'] in ('train', 'validation')]


def prepare_breast(data: Path, seed: int):
    archive = ROOT / 'training-data/cancer-localization-public/BUSI.zip'
    if not archive.exists():
        raise SystemExit('Missing training-data/cancer-localization-public/BUSI.zip')
    images = data / 'images'
    images.mkdir(parents=True, exist_ok=True)
    paths, labels, members = [], [], []
    with zipfile.ZipFile(archive) as source:
        for member in sorted(source.namelist()):
            if not member.lower().endswith('.png') or '_mask' in member:
                continue
            label = Path(member).parent.name
            if label not in BREAST_LABELS:
                continue
            raw = source.read(member)
            path = images / f'{hashlib.sha256(raw).hexdigest()}.png'
            if not path.exists():
                path.write_bytes(raw)
            paths.append(path); labels.append(BREAST_LABELS.index(label)); members.append(member)
    groups = near_duplicate_groups(paths)
    records = [{'path': str(path), 'label': label, 'group': group, 'source_member': member}
               for path, label, group, member in zip(paths, labels, groups, members)]
    conflicts = sum(1 for group in set(groups) if len({r['label'] for r in records if r['group'] == group}) > 1)
    grouped_split(records, .2, seed)
    if BUSBRA_FRACTIONS[0] > 0:
        records += busbra_development_records(data, seed)
    if BUS_UCLM_VALIDATION[0] > 0:
        records += bus_uclm_records(seed)
    source = {'name': 'BUSI breast ultrasound (Al-Dhabyani et al., Data in Brief 2020)', 'license': 'CC0 1.0 (Kaggle release); cite the paper',
              'archive_sha256': digest(archive), 'grouping': 'exact + perceptual (dHash <= 3 bits) near-duplicate groups',
              'near_duplicate_groups': len(set(groups)), 'images': len(paths), 'groups_with_conflicting_labels': conflicts,
              'attribution': 'Al-Dhabyani W, Gomaa M, Khaled H, Fahmy A. Dataset of breast ultrasound images. Data Brief 2020;28:104863.'}
    return records, BREAST_LABELS, source


BUSBRA_FRACTIONS = [0.0, 0.0]  # (train, validation) shares of BUS-BRA *calibration-split* patients; set from --busbra
BUS_UCLM_VALIDATION = [0.0]  # share of BUS-UCLM patients for validation (the rest train); 0 = not used; set from --bus-uclm
BUS_UCLM = ROOT / 'training-data/breast-bus-uclm'


def bus_uclm_label(mask: np.ndarray) -> str:
    """BUS-UCLM masks are RGB: green = benign lesion, red = malignant lesion, black = background or normal tissue."""
    red = int(((mask[..., 0] > 127) & (mask[..., 1] < 128)).sum())
    green = int(((mask[..., 1] > 127) & (mask[..., 0] < 128)).sum())
    if red and green:
        raise ValueError('A BUS-UCLM mask marks both a benign and a malignant lesion.')
    return 'malignant' if red else 'benign' if green else 'normal'


def bus_uclm_records(seed: int) -> list[dict]:
    """Third training source: BUS-UCLM (Vallez et al., Mendeley Data 10.17632/7fvgj4jsp7.3, CC BY 4.0), 683 images of
    38 patients from a Siemens ACUSON S2000, including 419 normal images, so 'normal' is not learned from one device.
    The patient is the file-name prefix (e.g. ALWI_000.png); whole patients go to validation (BUS_UCLM_VALIDATION) or train."""
    records = []
    for path in sorted((BUS_UCLM / 'images').glob('*.png')):
        label = bus_uclm_label(np.asarray(Image.open(BUS_UCLM / 'masks' / path.name).convert('RGB')))
        records.append({'path': str(path), 'label': BREAST_LABELS.index(label), 'group': 'bus-uclm-' + path.stem.split('_')[0],
                        'source_member': f'BUS-UCLM/images/{path.name}'})
    if len(records) != 683:
        raise SystemExit('BUS-UCLM is incomplete: expected 683 images.')
    grouped_split(records, BUS_UCLM_VALIDATION[0], seed + 2)
    return records


def busbra_development_records(data: Path, seed: int) -> list[dict]:
    """Multi-source training: add some BUS-BRA patients from the evaluation's calibration split only.

    The patient-level calibration/test split is recomputed with evaluate-cancer-models.py's own code and seed, so the
    1,310-image BUS-BRA test split is never read. Of the calibration-split patients, BUSBRA_FRACTIONS go to train and
    validation; the rest stay untouched for temperature/threshold fitting. The used image IDs are written to
    training-exclusions.json, which evaluate-cancer-models.py --exclude-from-calibration removes from calibration."""
    spec = importlib.util.spec_from_file_location('evaluate_cancer_models', Path(__file__).with_name('evaluate-cancer-models.py'))
    evaluation = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(evaluation)
    items, _ = evaluation.cohort('breast_ultrasound')
    calibration = [item for item in items if item.split == 'calibration']
    patients = defaultdict(list)
    for item in calibration:
        patients[item.group].append(item)
    by_label = defaultdict(list)
    for group, members in patients.items():
        by_label[Counter(m.label for m in members).most_common(1)[0][0]].append(group)
    rng = random.Random(seed + 1)
    assignment = {}
    for label in sorted(by_label):
        groups = sorted(by_label[label])
        rng.shuffle(groups)
        n_train = round(len(groups) * BUSBRA_FRACTIONS[0])
        n_validation = round(len(groups) * BUSBRA_FRACTIONS[1])
        for index, group in enumerate(groups):
            assignment[group] = 'train' if index < n_train else 'validation' if index < n_train + n_validation else None
    folder = data / 'busbra'
    folder.mkdir(parents=True, exist_ok=True)
    records = []
    for item in calibration:
        split = assignment[item.group]
        if split is None:
            continue
        path = folder / f'{item.key}.png'
        if not path.exists():
            path.write_bytes(item.load())
        records.append({'path': str(path), 'label': BREAST_LABELS.index(item.label), 'group': f'busbra-{item.group}', 'split': split,
                        'source_member': f'BUSBRA/Images/{item.key}.png', 'busbra_id': item.key})
    if {item.group for item in items if item.split == 'test'} & {r['group'][7:] for r in records}:
        raise SystemExit('A BUS-BRA test patient reached training.')
    return records


def prepare_oral(data: Path, seed: int):
    manifest = json.loads((ROOT / 'training-data/cancer-oral/split-manifest.json').read_text(encoding='utf-8'))
    records = [{'path': item['path'], 'label': item['label'], 'group': item['group_id'], 'split': item['split'],
                'source_member': item['source_member']} for item in manifest if item['split'] in ('train', 'validation')]
    source = {'name': 'Mendeley Oral Images Dataset v2', 'license': 'CC BY 4.0', 'url': 'https://data.mendeley.com/datasets/mhjyrn35p4/2',
              'grouping': 'the fixed image-group split used by the installed model; the test split is not read here'}
    return records, ORAL_LABELS, source


PREPARE = {'dermoscopy': prepare_dermoscopy, 'breast_ultrasound': prepare_breast, 'oral_photo': prepare_oral}


# ---------------------------------------------------------------- augmentation

class Speckle:
    """Multiplicative speckle-like noise for ultrasound (applied to the PIL image)."""

    def __init__(self, probability=.4, strength=.12):
        self.probability, self.strength = probability, strength

    def __call__(self, image):
        if random.random() > self.probability:
            return image
        pixels = np.asarray(image, np.float32)
        noise = np.random.normal(1.0, self.strength, pixels.shape[:2])[..., None]
        return Image.fromarray(np.clip(pixels * noise, 0, 255).astype(np.uint8))


class StretchResize:
    """Exactly the service adapter's resize: PIL bilinear (antialiased) stretch to size x size."""

    def __init__(self, size):
        self.size = size

    def __call__(self, image):
        return image.resize((self.size, self.size), Image.Resampling.BILINEAR)


class RandomRotate90:
    def __call__(self, image):
        return image.rotate(90 * random.randrange(4), expand=True)


class RandomBlur:
    def __init__(self, probability=.2):
        self.probability = probability

    def __call__(self, image):
        if random.random() > self.probability:
            return image
        return image.filter(ImageFilter.GaussianBlur(radius=random.uniform(.3, 1.2)))


def transforms_for(modality: str, size: int, train: bool):
    from torchvision import transforms as T
    tail = [T.ToTensor(), T.Normalize(MEAN, STD)]
    if not train:
        return T.Compose([StretchResize(size), *tail])
    crop_scale = {'dermoscopy': (.45, 1.0), 'breast_ultrasound': (.65, 1.0), 'oral_photo': (.55, 1.0)}[modality]
    crop = T.RandomResizedCrop(size, scale=crop_scale, ratio=(.8, 1.25), interpolation=T.InterpolationMode.BILINEAR, antialias=True)
    geometry = T.RandomChoice([StretchResize(size), crop], p=[.25, .75])
    if modality == 'dermoscopy':
        ops = [RandomRotate90(), T.RandomHorizontalFlip(), T.RandomVerticalFlip(), T.RandomRotation(20), geometry,
               T.ColorJitter(.2, .2, .15, .02), RandomBlur(.15)]
    elif modality == 'breast_ultrasound':
        ops = [T.RandomHorizontalFlip(), T.RandomAffine(10, translate=(.04, .04), scale=(.92, 1.08)), geometry,
               T.ColorJitter(brightness=.25, contrast=.25), RandomBlur(.25), Speckle()]
    else:
        ops = [T.RandomHorizontalFlip(), T.RandomRotation(15), geometry, T.ColorJitter(.2, .2, .2, .02), RandomBlur(.15)]
    return T.Compose([*ops, *tail])


class ImageSet:
    def __init__(self, records, transform):
        self.records, self.transform = records, transform

    def __len__(self):
        return len(self.records)

    def __getitem__(self, index):
        record = self.records[index]
        return self.transform(rgb(Path(record['path']))), record['label']


# ---------------------------------------------------------------- models

def build_model(arch: str, classes: int, data: Path):
    import torch
    from torch import nn
    if arch == 'effnetv2s':
        from torchvision import models
        if models.EfficientNet_V2_S_Weights.IMAGENET1K_V1.url != EFFNET_URL:
            raise SystemExit('Unexpected torchvision EfficientNetV2-S checkpoint URL.')
        path = data.parent / 'weights' / Path(EFFNET_URL).name
        if not path.exists():
            path.parent.mkdir(parents=True, exist_ok=True)
            torch.hub.download_url_to_file(EFFNET_URL, str(path), hash_prefix='dd5fe13b', progress=False)
        if not digest(path).startswith('dd5fe13b'):
            raise SystemExit('EfficientNetV2-S checkpoint hash prefix mismatch.')
        model = models.efficientnet_v2_s(weights=None)
        model.load_state_dict(torch.load(path, map_location='cpu', weights_only=True))
        features = model.classifier[1].in_features
        model.classifier = nn.Sequential(nn.Dropout(.3), nn.Linear(features, classes))
        return model, {'arch': 'efficientnet_v2_s', 'initial_weights': EFFNET_URL, 'initial_sha256': digest(path), 'license': 'BSD-3-Clause (torchvision)'}
    if arch == 'dinov2b':
        from transformers import Dinov2ForImageClassification

        class Dino(nn.Module):
            def __init__(self):
                super().__init__()
                self.net = Dinov2ForImageClassification.from_pretrained(
                    DINO_REPO, revision=DINO_REVISION, num_labels=classes, attn_implementation='eager', use_safetensors=True)

            def forward(self, pixel_values):
                return self.net(pixel_values=pixel_values).logits

        return Dino(), {'arch': 'dinov2-base', 'initial_weights': f'https://huggingface.co/{DINO_REPO}/tree/{DINO_REVISION}', 'license': 'Apache-2.0'}
    raise SystemExit(f'Unknown architecture {arch}')


def parameter_groups(model, arch: str, lr: float, head_lr: float, weight_decay: float, layer_decay: float):
    groups = []
    if arch == 'effnetv2s':
        head = list(model.classifier.parameters())
        head_ids = {id(p) for p in head}
        body = [p for p in model.parameters() if id(p) not in head_ids]
        return [{'params': body, 'lr': lr, 'weight_decay': weight_decay}, {'params': head, 'lr': head_lr, 'weight_decay': weight_decay}]
    layers = model.net.config.num_hidden_layers
    for name, parameter in model.named_parameters():
        if name.startswith('net.classifier'):
            rate = head_lr
        elif '.encoder.layer.' in name:
            depth = int(name.split('.encoder.layer.')[1].split('.')[0]) + 1
            rate = lr * layer_decay ** (layers - depth)
        elif '.embeddings.' in name:
            rate = lr * layer_decay ** (layers + 1)
        else:
            rate = lr
        decay = 0.0 if parameter.ndim == 1 or 'position_embeddings' in name or 'cls_token' in name else weight_decay
        groups.append({'params': [parameter], 'lr': rate, 'weight_decay': decay})
    return groups


# ---------------------------------------------------------------- metrics

def evaluate(model, loader, device, classes):
    import torch
    model.eval()
    probabilities, targets = [], []
    with torch.inference_mode(), torch.autocast(device.type, dtype=torch.bfloat16, enabled=device.type == 'cuda'):
        for pixels, labels in loader:
            logits = model(pixels.to(device, non_blocking=True).contiguous(memory_format=torch.channels_last)).float()
            probabilities.append(torch.softmax(logits, 1).cpu().numpy()); targets.append(labels.numpy())
    p, y = np.concatenate(probabilities), np.concatenate(targets)
    predicted = p.argmax(1)
    confusion = np.zeros((classes, classes), int)
    for truth, guess in zip(y, predicted):
        confusion[truth, guess] += 1
    recall = [float(confusion[i, i] / confusion[i].sum()) if confusion[i].sum() else None for i in range(classes)]
    present = [value for value in recall if value is not None]
    nll = float(-np.mean(np.log(np.clip(p[np.arange(len(y)), y], 1e-12, 1))))
    return {'images': int(len(y)), 'accuracy': float((predicted == y).mean()), 'balanced_accuracy': float(np.mean(present)),
            'nll': nll, 'recall': recall, 'confusion': confusion.tolist()}


# ---------------------------------------------------------------- training

def train(args):
    import torch
    from torch import nn
    from torch.optim.swa_utils import AveragedModel, get_ema_multi_avg_fn
    from torch.utils.data import DataLoader, WeightedRandomSampler

    started = time.time()
    random.seed(args.seed); np.random.seed(args.seed); torch.manual_seed(args.seed); torch.cuda.manual_seed_all(args.seed)
    device = torch.device('cuda' if torch.cuda.is_available() and args.device != 'cpu' else 'cpu')
    torch.backends.cudnn.benchmark = True
    data = ROOT / 'training-data' / f'cancer-advanced-{args.modality}'
    run = args.run or datetime.now(timezone.utc).strftime('%Y%m%dT%H%M%SZ') + f'-{args.modality}-{args.arch}'
    output = ROOT / 'models/cancer-experiments' / run / args.modality
    output.mkdir(parents=True, exist_ok=True)
    print(f'Preparing {args.modality} data in {data}', flush=True)
    records, labels, source = PREPARE[args.modality](data, args.seed)
    exclusions = sorted(r['busbra_id'] for r in records if 'busbra_id' in r)
    if exclusions:
        write_json(output / 'training-exclusions.json', {'dataset': 'BUS-BRA', 'evaluation_split': 'calibration', 'ids': exclusions,
                                                          'note': 'Used for training/validation; pass to evaluate-cancer-models.py --exclude-from-calibration.'})
        source = {**source, 'additional_source': 'BUS-BRA (Gomez-Flores et al. 2024, CC BY 4.0) patients from the evaluation calibration split only',
                  'additional_images': len(exclusions), 'additional_fractions_of_calibration_patients': {'train': BUSBRA_FRACTIONS[0], 'validation': BUSBRA_FRACTIONS[1]}}
    uclm = [r for r in records if r['group'].startswith('bus-uclm-')]
    if uclm:
        source = {**source, 'third_source': 'BUS-UCLM (Vallez et al., Mendeley Data 10.17632/7fvgj4jsp7.3, CC BY 4.0), Siemens ACUSON S2000',
                  'third_source_images': {name: sum(r['split'] == name for r in uclm) for name in ('train', 'validation')},
                  'third_source_patients': len({r['group'] for r in uclm}), 'third_source_validation_share_of_patients': BUS_UCLM_VALIDATION[0]}
    classes = len(labels)
    split = {name: [r for r in records if r['split'] == name] for name in ('train', 'validation')}
    leaks = {r['group'] for r in split['train']} & {r['group'] for r in split['validation']}
    if leaks:
        raise SystemExit('A group spans train and validation.')
    counts = Counter(r['label'] for r in split['train'])
    print('Train per class:', {labels[k]: counts[k] for k in sorted(counts)}, 'validation:', len(split['validation']), flush=True)
    frequency = np.array([counts[index] for index in range(classes)], np.float64)
    sample_weights = [frequency[r['label']] ** -.5 for r in split['train']]
    # Sampling makes class c appear with probability ~sqrt(f_c); these weights are normalised to mean 1 under it.
    class_weights = torch.tensor(frequency ** -.5 * np.sqrt(frequency).sum() / classes, dtype=torch.float32)
    generator = torch.Generator().manual_seed(args.seed)
    sampler = WeightedRandomSampler(sample_weights, num_samples=len(split['train']), replacement=True, generator=generator)
    size = args.size or (384 if args.arch == 'effnetv2s' else 224)
    loaders = {
        'train': DataLoader(ImageSet(split['train'], transforms_for(args.modality, size, True)), batch_size=args.batch_size,
                            sampler=sampler, num_workers=args.workers, pin_memory=True, drop_last=True, persistent_workers=args.workers > 0),
        'validation': DataLoader(ImageSet(split['validation'], transforms_for(args.modality, size, False)), batch_size=args.batch_size * 2,
                                 num_workers=args.workers, pin_memory=True, persistent_workers=args.workers > 0),
    }
    model, model_info = build_model(args.arch, classes, data)
    model.to(device).to(memory_format=torch.channels_last)
    lr = args.lr or (3e-4 if args.arch == 'effnetv2s' else 4e-5)
    head_lr = lr * (5 if args.arch == 'effnetv2s' else 25)
    optimizer = torch.optim.AdamW(parameter_groups(model, args.arch, lr, head_lr, args.weight_decay, args.layer_decay), lr=lr)
    for group in optimizer.param_groups:
        group['initial_lr'] = group['lr']
    steps_per_epoch = len(loaders['train'])
    total = steps_per_epoch * args.epochs
    warmup = max(1, int(steps_per_epoch * args.warmup_epochs))
    decay = float(np.clip(1 - 1 / (1.5 * steps_per_epoch), .99, .9995))
    ema = AveragedModel(model, multi_avg_fn=get_ema_multi_avg_fn(decay), use_buffers=True)
    criterion = nn.CrossEntropyLoss(weight=class_weights.to(device), label_smoothing=args.label_smoothing)
    best, best_state, trace, step = None, None, [], 0
    print(f'Device {device} {torch.cuda.get_device_name(0) if device.type == "cuda" else ""}; {args.arch} at {size}px; '
          f'{steps_per_epoch} steps/epoch; EMA decay {decay:.4f}', flush=True)
    for epoch in range(1, args.epochs + 1):
        model.train()
        running, seen, tick = 0.0, 0, time.time()
        for pixels, targets in loaders['train']:
            factor = step / warmup if step < warmup else .01 + .99 * .5 * (1 + math.cos(math.pi * (step - warmup) / max(1, total - warmup)))
            for group in optimizer.param_groups:
                group['lr'] = group['initial_lr'] * factor
            pixels = pixels.to(device, non_blocking=True).contiguous(memory_format=torch.channels_last)
            targets = targets.to(device, non_blocking=True)
            with torch.autocast(device.type, dtype=torch.bfloat16, enabled=device.type == 'cuda'):
                loss = criterion(model(pixels).float(), targets)
            optimizer.zero_grad(set_to_none=True)
            loss.backward()
            torch.nn.utils.clip_grad_norm_(model.parameters(), 1.0)
            optimizer.step()
            ema.update_parameters(model)
            running += float(loss.detach()) * len(targets); seen += len(targets); step += 1
        results = {'raw': evaluate(model, loaders['validation'], device, classes)}
        if epoch >= 2:
            results['ema'] = evaluate(ema.module, loaders['validation'], device, classes)
        for kind, metrics in results.items():
            key = (round(metrics['balanced_accuracy'], 4), -metrics['nll'])
            if best is None or key > best[0]:
                source_model = model if kind == 'raw' else ema.module
                best = (key, epoch, kind, metrics)
                best_state = {name: value.detach().cpu().clone() for name, value in source_model.state_dict().items()}
        entry = {'epoch': epoch, 'train_loss': running / seen, 'seconds': round(time.time() - tick, 1),
                 **{f'{kind}_validation': metrics for kind, metrics in results.items()}}
        trace.append(entry)
        write_json(output / 'training-trace.json', trace)
        summary = '; '.join(f"{kind} bal.acc {m['balanced_accuracy']:.4f} nll {m['nll']:.3f}" for kind, m in results.items())
        print(f'Epoch {epoch}/{args.epochs} loss {running / seen:.4f} ({entry["seconds"]}s): {summary}; best epoch {best[1]} {best[2]} {best[0][0]:.4f}', flush=True)

    model.load_state_dict(best_state)
    model.eval().to(device)
    validation = evaluate(model, loaders['validation'], device, classes)
    torch.save(best_state, output / 'best-state.pt')
    export(model, args, output, size, labels, split['validation'][:4], validation, source, model_info, best, trace, started, class_weights)


def export(model, args, output, size, labels, check_records, validation, source, model_info, best, trace, started, class_weights):
    import onnx
    import onnxruntime as ort
    import torch
    from torch import nn
    from app.cancer import load_bundle
    from app.cancer_explain import discover

    model = model.to('cpu').float().eval().to(memory_format=torch.contiguous_format)
    if args.arch == 'effnetv2s':
        model.classifier = model.classifier[1]  # drop the inactive Dropout so the head is GAP -> Flatten -> Gemm
    temporary = output / 'model.part.onnx'
    sample = torch.zeros((1, 3, size, size), dtype=torch.float32)
    torch.onnx.export(model, sample, temporary, input_names=['pixel_values'], output_names=['logits'],
                      dynamic_axes={'pixel_values': {0: 'batch'}, 'logits': {0: 'batch'}}, opset_version=17,
                      do_constant_folding=True, dynamo=False)
    graph = onnx.load(temporary)
    onnx.checker.check_model(graph)
    explainer = discover(graph)
    session = ort.InferenceSession(str(temporary), providers=['CPUExecutionProvider'])
    transform = transforms_for(args.modality, size, False)
    parity = []
    for record in check_records:
        pixels = transform(rgb(Path(record['path']))).unsqueeze(0)
        with torch.inference_mode():
            expected = model(pixels).numpy()
        actual = session.run(None, {'pixel_values': pixels.numpy()})[0]
        error = float(np.max(np.abs(expected - actual)))
        if error > 2e-3:
            raise SystemExit(f'ONNX parity failed ({error}).')
        parity.append({'source_member': record['source_member'], 'max_abs_logit_difference': error})
    temporary.replace(output / 'model.onnx')
    weights_sha = digest(output / 'model.onnx')
    version = f"{args.modality.replace('_', '-')}-{model_info['arch'].replace('_', '')}-{datetime.now(timezone.utc):%Y%m%d}-{weights_sha[:8]}"
    task = {'dermoscopy': 'HAM10000 seven-category dermoscopic lesion classification',
            'breast_ultrasound': 'Breast ultrasound dataset categories: benign, malignant and normal',
            'oral_photo': 'Benign-lesion vs malignant-lesion classification on oral photographs'}[args.modality]
    manifest = {'schema_version': 'humantwin-cancer-model-v1', 'track': TRACK[args.modality], 'modality': args.modality,
                'model_version': version, 'target': task,
                'source_url': SOURCE_URL[args.modality],
                'license': f"Trained locally (see report.json); data {source['license']}"[:120],
                'weights_sha256': weights_sha, 'input_size': [size, size], 'color': 'RGB', 'resize': 'stretch',
                'interpolation': 'pil-bilinear', 'runtime': 'onnxruntime', 'scale': 1 / 255, 'mean': MEAN, 'std': STD,
                'labels': labels, 'output': 'logits',
                'evaluation': {'reference': 'Local report.json (grouped validation) and research/cancer-evaluation external test; no independent patient validation.',
                               'patient_disjoint': None, 'held_out_subjects': None, 'sensitivity': None, 'specificity': None},
                'research_only': True}
    write_json(output / 'manifest.json', manifest)
    bundle_ok, service_heatmap = True, None
    try:
        _, runner = load_bundle(output, args.modality)
        service_heatmap = runner.explainer.method if runner.explainer else 'occlusion-sensitivity'
    except Exception as error:  # the service loader must accept the staged model
        bundle_ok = False
        print('Service loader rejected the candidate:', type(error).__name__, error, flush=True)
    import torchvision
    report = {
        'schema_version': 'humantwin-cancer-advanced-training-v1', 'created_at': datetime.now(timezone.utc).isoformat(),
        'modality': args.modality, 'labels': labels, 'model_version': version, 'training_performed': True, 'clinical_validation': False,
        'data': source, 'model': model_info, 'input_size': size,
        'hyperparameters': {'epochs': args.epochs, 'batch_size': args.batch_size, 'lr': args.lr, 'weight_decay': args.weight_decay,
                            'layer_decay': args.layer_decay if args.arch == 'dinov2b' else None, 'label_smoothing': args.label_smoothing,
                            'warmup_epochs': args.warmup_epochs, 'class_weights': [round(float(v), 4) for v in class_weights],
                            'sampling': 'square-root inverse frequency', 'precision': 'bf16 autocast', 'ema': True, 'seed': args.seed},
        'selected': {'epoch': best[1], 'weights': best[2], 'rule': 'highest grouped-validation balanced accuracy, then lowest NLL'},
        'validation': validation, 'trace_epochs': len(trace),
        'onnx': {'opset': 17, 'weights_sha256': weights_sha, 'parity': parity, 'explainer': explainer.method if explainer else None,
                 'service_loader_accepts': bundle_ok, 'service_heatmap': service_heatmap},
        'runtime': {'torch': torch.__version__, 'torchvision': torchvision.__version__, 'onnxruntime': ort.__version__,
                    'gpu': torch.cuda.get_device_name(0) if torch.cuda.is_available() else None},
        'elapsed_seconds': round(time.time() - started, 1),
        'limitations': ['Validation is grouped by lesion or near-duplicate image group, not verified patients.',
                        'Public research datasets; no clinical, device, skin-tone or geographic validation.',
                        'Not a diagnosis, personal cancer probability, stage or tumour location.'],
    }
    write_json(output / 'report.json', report)
    print(json.dumps({'completed': True, 'candidate': str(output), 'model_version': version, 'validation': {
        k: validation[k] for k in ('accuracy', 'balanced_accuracy', 'nll', 'recall')}, 'heatmap': service_heatmap,
        'service_loader_accepts': bundle_ok, 'elapsed_seconds': report['elapsed_seconds']}), flush=True)


if __name__ == '__main__':
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    parser.add_argument('--modality', required=True, choices=sorted(PREPARE))
    parser.add_argument('--arch', default='effnetv2s', choices=('effnetv2s', 'dinov2b'))
    parser.add_argument('--epochs', type=int, default=20)
    parser.add_argument('--batch-size', type=int, default=24)
    parser.add_argument('--size', type=int, default=0, help='input size (default 384 EfficientNet, 224 DINOv2)')
    parser.add_argument('--lr', type=float, default=0.0)
    parser.add_argument('--weight-decay', type=float, default=.05)
    parser.add_argument('--layer-decay', type=float, default=.75)
    parser.add_argument('--label-smoothing', type=float, default=.1)
    parser.add_argument('--warmup-epochs', type=float, default=1.0)
    parser.add_argument('--workers', type=int, default=6)
    parser.add_argument('--seed', type=int, default=42)
    parser.add_argument('--device', choices=('auto', 'cpu'), default='auto')
    parser.add_argument('--run', default='', help='experiment directory name under models/cancer-experiments')
    parser.add_argument('--busbra', default='0,0', help='breast only: TRAIN,VALIDATION shares of BUS-BRA calibration-split patients (e.g. 0.6,0.15)')
    parser.add_argument('--bus-uclm', type=float, default=0.0, help='breast only: add BUS-UCLM, this share of its patients for validation (e.g. 0.25)')
    parser.add_argument('--isic2019', action='store_true', help='dermoscopy only: add the ISIC 2019 images not in HAM10000 (train/validation split)')
    arguments = parser.parse_args()
    USE_ISIC2019[0] = arguments.isic2019
    if arguments.isic2019 and arguments.modality != 'dermoscopy':
        parser.error('--isic2019 applies to dermoscopy.')
    BUS_UCLM_VALIDATION[0] = arguments.bus_uclm
    if arguments.bus_uclm and (arguments.modality != 'breast_ultrasound' or not 0 < arguments.bus_uclm < 1):
        parser.error('--bus-uclm applies to breast_ultrasound and must be between 0 and 1.')
    BUSBRA_FRACTIONS[:] = [float(value) for value in arguments.busbra.split(',')]
    if BUSBRA_FRACTIONS[0] > 0 and arguments.modality != 'breast_ultrasound' or sum(BUSBRA_FRACTIONS) >= .95:
        parser.error('--busbra applies to breast_ultrasound and must leave calibration patients untouched.')
    train(arguments)
