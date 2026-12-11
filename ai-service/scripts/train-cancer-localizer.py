"""Train a separate supervised binary localizer for any supported image modality.

Use --busi for the pinned public ultrasound dataset, or --dataset cohort.json for
reviewed local image/mask pairs. Account images are never discovered or read.
Run from ai-service with the optional cancer-models training dependencies.
"""
import argparse
import hashlib
import io
import json
import random
import sys
import time
import urllib.request
import zipfile
from collections import Counter, defaultdict
from datetime import datetime, timezone
from pathlib import Path, PurePosixPath

import cv2
import numpy as np
import torch
from PIL import Image, ImageOps
from torch import nn
from torch.utils.data import DataLoader, Dataset

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
from app.cancer_localization import INPUTS, LocalizationManifest, letterbox

BUSI_URL = 'https://www.kaggle.com/api/v1/datasets/download/aryashah2k/breast-ultrasound-images-dataset?datasetVersionNumber=1'
BUSI_SHA256 = '7fffc86a517934da55021f66641d81383058d26a30adb0ffab3780ca7e52d57d'
BUSI_SOURCE = 'https://pmc.ncbi.nlm.nih.gov/articles/PMC6906728/'


def digest(path):
    return hashlib.sha256(Path(path).read_bytes()).hexdigest()


def write_json(path, value):
    Path(path).write_text(json.dumps(value, indent=2, allow_nan=False) + '\n', encoding='utf-8')


def prepare_busi(directory, seed):
    directory.mkdir(parents=True, exist_ok=True)
    archive = directory / 'BUSI.zip'
    if not archive.exists():
        print('Downloading the pinned public BUSI dataset (no account images).', flush=True)
        temporary = archive.with_suffix('.part')
        urllib.request.urlretrieve(BUSI_URL, temporary)
        temporary.replace(archive)
    if digest(archive) != BUSI_SHA256:
        raise ValueError('The public archive fingerprint changed; refusing it.')
    records = []
    with zipfile.ZipFile(archive) as bundle:
        names = set(bundle.namelist())
        for member in sorted(names):
            path = PurePosixPath(member)
            if path.suffix.lower() != '.png' or '_mask' in path.stem:
                continue
            if path.is_absolute() or '..' in path.parts or bundle.getinfo(member).file_size > 20_000_000:
                raise ValueError('Unsafe public dataset member.')
            category = path.parent.name
            if category not in ('normal', 'benign', 'malignant'):
                continue
            raw = bundle.read(member)
            image = np.asarray(Image.open(io.BytesIO(raw)).convert('RGB'))
            mask_names = sorted(name for name in names if name.startswith(str(path.with_suffix('')) + '_mask') and name.endswith('.png'))
            if not mask_names:
                raise ValueError('An ultrasound image has no reference mask.')
            mask = np.zeros(image.shape[:2], bool)
            for name in mask_names:
                part = np.asarray(Image.open(io.BytesIO(bundle.read(name))).convert('L')) > 0
                if part.shape != mask.shape:
                    raise ValueError('Image and reference-mask dimensions disagree.')
                mask |= part
            if (category == 'normal') == mask.any():
                raise ValueError('The source category and its mask disagree.')
            fingerprint = hashlib.sha256(str(image.shape).encode() + image.tobytes()).hexdigest()
            target = directory / 'pairs' / hashlib.sha256(member.encode() + raw).hexdigest()
            target.parent.mkdir(parents=True, exist_ok=True)
            Image.fromarray(image).save(target.with_suffix('.png'))
            Image.fromarray(mask.astype(np.uint8) * 255).save(target.with_suffix('.mask.png'))
            records.append({'image': str(target.with_suffix('.png').relative_to(directory)),
                            'mask': str(target.with_suffix('.mask.png').relative_to(directory)),
                            'source_member': member, 'category': category, 'patient_id': None,
                            'group_id': fingerprint, 'pixel_identity': fingerprint,
                            'mask_identity': hashlib.sha256(mask.tobytes()).hexdigest()})
    # Exact and near-duplicate images, including mirrored copies, stay together.
    # BUSI supplies no reliable per-image patient identifiers; patient separation remains unknown.
    phashes = []
    for record in records:
        rgb = np.asarray(Image.open(directory / record['image']).convert('RGB'))
        variants = [rgb, rgb[:, ::-1], rgb[::-1], rgb[::-1, ::-1]]
        values = []
        for variant in variants:
            gray = cv2.cvtColor(variant, cv2.COLOR_RGB2GRAY)
            low = cv2.dct(cv2.resize(gray, (32, 32)).astype(np.float32))[:8, :8].reshape(-1)
            bits = low > np.median(low[1:]); bits[0] = False
            values.append(sum(int(bit) << index for index, bit in enumerate(bits)))
        phashes.append(values)
    parents = list(range(len(records)))
    def find(index):
        while parents[index] != index:
            parents[index] = parents[parents[index]]; index = parents[index]
        return index
    for first in range(len(records)):
        for second in range(first):
            if records[first]['group_id'] == records[second]['group_id'] or min((a ^ b).bit_count() for a in phashes[first] for b in phashes[second]) <= 4:
                parents[find(first)] = find(second)
    groups = defaultdict(list)
    for index, record in enumerate(records):
        groups[find(index)].append(record)
    rng = random.Random(seed)
    by_category = defaultdict(list)
    for group in groups.values():
        by_category[group[0]['category']].append(group)
    for category_groups in by_category.values():
        rng.shuffle(category_groups)
        for index, group in enumerate(category_groups):
            split = 'train' if index < int(len(category_groups) * .7) else 'validation' if index < int(len(category_groups) * .85) else 'test'
            group_id = hashlib.sha256('|'.join(sorted(item['source_member'] for item in group)).encode()).hexdigest()
            for item in group:
                item.update(split=split, group_id=group_id)
    # Do not silently resolve contradictory reference labels or masks. Exclude
    # the whole known duplicate group when an exact image has a conflict.
    by_pixels = defaultdict(list)
    for record in records:
        by_pixels[record['pixel_identity']].append(record)
    conflicting_groups = {record['group_id'] for duplicates in by_pixels.values()
                          if len({(item['category'], item['mask_identity']) for item in duplicates}) > 1
                          for record in duplicates}
    excluded = [record['source_member'] for record in records if record['group_id'] in conflicting_groups]
    unique = {record['pixel_identity']: record for record in records if record['group_id'] not in conflicting_groups}
    cohort = {'schema_version': 'humantwin-localizer-cohort-v1', 'modality': 'breast_ultrasound',
              'source_label': 'BUSI benign or malignant lesion region; not a malignancy label',
              'source_url': BUSI_SOURCE, 'license': 'CC BY 4.0',
              'attribution': 'Al-Dhabyani, Gomaa, Khaled and Fahmy. Dataset of breast ultrasound images. Data in Brief 28 (2020), 104863. doi:10.1016/j.dib.2019.104863.',
              'input_description': 'A single grayscale B-mode breast ultrasound image matching BUSI; not CT, mammography, colour Doppler or a microscope image.',
              'archive_url': BUSI_URL, 'archive_sha256': BUSI_SHA256,
              'excluded_conflicting_source_members': excluded,
              'patient_separation': 'Unknown: no per-image patient codes in the public archive.',
              'records': list(unique.values())}
    destination = directory / 'cohort.json'
    write_json(destination, cohort)
    print('Prepared public reference masks:', dict(Counter(item['split'] for item in cohort['records'])), flush=True)
    print('Excluded conflicting duplicate-group images:', len(excluded), flush=True)
    return destination


def read_cohort(path, size):
    cohort = json.loads(path.read_text(encoding='utf-8'))
    if cohort.get('schema_version') != 'humantwin-localizer-cohort-v1' or cohort.get('modality') not in INPUTS:
        raise ValueError('Use a supported modality and the localizer cohort format.')
    # Validate the declared task and source before spending time on training.
    LocalizationManifest(schema_version='humantwin-localizer-model-v1', modality=cohort['modality'],
        model_version='preflight', target=INPUTS[cohort['modality']][1], source_label=cohort['source_label'],
        source_url=cohort['source_url'], license=cohort['license'], input_description=cohort['input_description'],
        weights_sha256='0' * 64, input_size=size, preprocessing='rgb-unit-letterbox-v1', output='binary-logits',
        threshold=.5, evaluation={'reference': 'Preflight only; no model trained', 'validation_images': 1,
            'test_images': 1, 'validation_dice': 0, 'test_dice': 0, 'test_iou': 0, 'patient_disjoint': None}, research_only=True)
    records = cohort['records']
    owners, patient_owners, seen = {}, {}, {}
    prepared = []
    for record in records:
        if record['split'] not in ('train', 'validation', 'test') or not str(record.get('group_id', '')).strip():
            raise ValueError('Every example needs a split and a known duplicate-group identifier.')
        paths = [(path.parent / record[key]).resolve() for key in ('image', 'mask')]
        if any(not target.is_relative_to(path.parent.resolve()) for target in paths):
            raise ValueError('Paired images and masks must stay inside the cohort directory.')
        with Image.open(paths[0]) as original:
            if max(original.size) > 12000 or original.width * original.height > 40_000_000:
                raise ValueError('A training image exceeds the resource limit.')
            if original.getexif().get(274, 1) != 1:
                raise ValueError('Normalize EXIF orientation in both the image and mask before training.')
            rgb = np.asarray(original.convert('RGB'))
        with Image.open(paths[1]) as original_mask:
            if original_mask.size != (rgb.shape[1], rgb.shape[0]):
                raise ValueError('Reference masks must have the exact source-image geometry.')
            mask = np.asarray(original_mask.convert('L'))
        if not set(np.unique(mask)).issubset({0, 1, 255}):
            raise ValueError('Supply reviewed binary masks: background 0, target 1 or 255.')
        pixel_hash = hashlib.sha256(str(rgb.shape).encode() + rgb.tobytes()).hexdigest()
        mask_hash = hashlib.sha256((mask > 0).tobytes()).hexdigest()
        for identifier in ('pixels:' + pixel_hash, 'group:' + record['group_id']):
            if identifier in owners and owners[identifier] != record['split']:
                raise ValueError('A duplicate image/group crosses training and evaluation partitions.')
            owners[identifier] = record['split']
        if pixel_hash in seen:
            if seen[pixel_hash] != mask_hash:
                raise ValueError('Identical images have conflicting reference masks.')
            continue
        seen[pixel_hash] = mask_hash
        patient = record.get('patient_id')
        if patient is not None:
            if not isinstance(patient, str) or not patient.strip():
                raise ValueError('Use a nonempty pseudonymous patient code or null.')
            if patient in patient_owners and patient_owners[patient] != record['split']:
                raise ValueError('A patient crosses training and evaluation partitions.')
            patient_owners[patient] = record['split']
        tensor, target, geometry = letterbox(rgb, size, mask > 0)
        # Kept as 8-bit (exact: the pixels came from 8-bit images); Pairs converts each example back to float.
        prepared.append(((tensor * 255).round().astype(np.uint8), target.astype(np.uint8), geometry, record['split']))
        record.update(image_sha256=digest(paths[0]), mask_sha256=digest(paths[1]), pixel_sha256=pixel_hash)
    for split in ('train', 'validation', 'test'):
        examples = [item for item in prepared if item[3] == split]
        if len(examples) < 10 or not any(item[1].any() for item in examples):
            raise ValueError('Each partition needs at least ten distinct images and positive reference masks.')
    patient_disjoint = True if all(item.get('patient_id') for item in records) else None
    return cohort, prepared, patient_disjoint


class Pairs(Dataset):
    def __init__(self, prepared, split, strong=False):
        self.items = [item for item in prepared if item[3] == split]
        self.augment = split == 'train'
        self.strong = strong

    def __len__(self):
        return len(self.items)

    def __getitem__(self, index):
        image, target, geometry, _ = self.items[index]
        image, target = image.astype(np.float32) / 255, target.astype(np.float32)
        if self.augment:
            if random.random() < .5:
                image, target = image[:, :, ::-1].copy(), target[:, :, ::-1].copy()
            if random.random() < .5:
                image = np.clip(image * random.uniform(.8, 1.2), 0, 1)
            if self.strong:
                image, target = strong_augment(image, target)
        return torch.from_numpy(image), torch.from_numpy(target), torch.tensor(geometry)


def strong_augment(image, target):
    """Joint image/mask geometry (scale, shift, small rotation) plus contrast, gamma, blur and speckle on the image."""
    size = image.shape[1]
    if random.random() < .7:
        angle, scale = random.uniform(-12, 12), random.uniform(.85, 1.15)
        shift = np.random.uniform(-.06, .06, 2) * size
        matrix = cv2.getRotationMatrix2D((size / 2, size / 2), angle, scale)
        matrix[:, 2] += shift
        pixels = cv2.warpAffine(image.transpose(1, 2, 0), matrix, (size, size), flags=cv2.INTER_LINEAR, borderValue=0)
        image = pixels.transpose(2, 0, 1) if pixels.ndim == 3 else np.repeat(pixels[None], 3, 0)
        target = cv2.warpAffine(target[0], matrix, (size, size), flags=cv2.INTER_NEAREST, borderValue=0)[None]
    if random.random() < .5:
        mean = image.mean()
        image = (image - mean) * random.uniform(.75, 1.3) + mean
    if random.random() < .4:
        image = np.clip(image, 0, 1) ** random.uniform(.7, 1.5)
    if random.random() < .25:
        sigma = random.uniform(.4, 1.2)
        image = np.stack([cv2.GaussianBlur(channel, (0, 0), sigma) for channel in image])
    if random.random() < .3:
        image = image * np.random.normal(1, .08, image.shape[1:])[None]
    return np.ascontiguousarray(np.clip(image, 0, 1), dtype=np.float32), np.ascontiguousarray(target, dtype=np.float32)


class Block(nn.Sequential):
    def __init__(self, inputs, outputs):
        super().__init__(nn.Conv2d(inputs, outputs, 3, padding=1), nn.BatchNorm2d(outputs), nn.ReLU(),
                         nn.Conv2d(outputs, outputs, 3, padding=1), nn.BatchNorm2d(outputs), nn.ReLU())


class Localizer(nn.Module):
    def __init__(self):
        super().__init__()
        self.enc1, self.enc2, self.enc3, self.center = Block(3, 16), Block(16, 32), Block(32, 64), Block(64, 128)
        self.dec3, self.dec2, self.dec1 = Block(192, 64), Block(96, 32), Block(48, 16)
        self.head = nn.Conv2d(16, 1, 1)

    def forward(self, image):
        first = self.enc1(image)
        second = self.enc2(nn.functional.max_pool2d(first, 2))
        third = self.enc3(nn.functional.max_pool2d(second, 2))
        value = self.center(nn.functional.max_pool2d(third, 2))
        for skip, decoder in ((third, self.dec3), (second, self.dec2), (first, self.dec1)):
            value = decoder(torch.cat([nn.functional.interpolate(value, size=skip.shape[2:], mode='bilinear', align_corners=False), skip], 1))
        return self.head(value)


RESNET34_URL = 'https://download.pytorch.org/models/resnet34-b627a593.pth'


class PretrainedUNet(nn.Module):
    """U-Net with an ImageNet-pretrained ResNet-34 encoder (torchvision, BSD-3). The ImageNet normalisation is inside
    the graph, so the external preprocessing contract stays rgb-unit-letterbox-v1 (RGB in [0, 1])."""

    def __init__(self, weights_path):
        super().__init__()
        from torchvision import models
        backbone = models.resnet34(weights=None)
        backbone.load_state_dict(torch.load(weights_path, map_location='cpu', weights_only=True))
        self.register_buffer('mean', torch.tensor([.485, .456, .406]).view(1, 3, 1, 1))
        self.register_buffer('std', torch.tensor([.229, .224, .225]).view(1, 3, 1, 1))
        self.stem = nn.Sequential(backbone.conv1, backbone.bn1, backbone.relu)
        self.pool = backbone.maxpool
        self.layer1, self.layer2, self.layer3, self.layer4 = backbone.layer1, backbone.layer2, backbone.layer3, backbone.layer4
        self.dec4, self.dec3, self.dec2, self.dec1 = Block(512 + 256, 256), Block(256 + 128, 128), Block(128 + 64, 64), Block(64 + 64, 32)
        self.dec0 = Block(32, 16)
        self.head = nn.Conv2d(16, 1, 1)

    def encoder_parameters(self):
        return [p for module in (self.stem, self.layer1, self.layer2, self.layer3, self.layer4) for p in module.parameters()]

    def forward(self, image):
        size = image.shape[2:]
        x0 = self.stem((image - self.mean) / self.std)
        x1 = self.layer1(self.pool(x0))
        x2 = self.layer2(x1)
        x3 = self.layer3(x2)
        value = self.layer4(x3)
        for skip, decoder in ((x3, self.dec4), (x2, self.dec3), (x1, self.dec2), (x0, self.dec1)):
            value = decoder(torch.cat([nn.functional.interpolate(value, size=skip.shape[2:], mode='bilinear', align_corners=False), skip], 1))
        value = self.dec0(nn.functional.interpolate(value, size=size, mode='bilinear', align_corners=False))
        return self.head(value)


def loss_function(logits, target):
    probability = logits.sigmoid()
    intersection = (probability * target).sum((1, 2, 3))
    dice = (2 * intersection + 1) / (probability.sum((1, 2, 3)) + target.sum((1, 2, 3)) + 1)
    return nn.functional.binary_cross_entropy_with_logits(logits, target) + (1 - dice).mean()


def collect(model, loader, device):
    model.eval()
    examples = []
    with torch.no_grad():
        for images, targets, geometries in loader:
            predictions = model(images.to(device)).sigmoid().cpu().numpy()[:, 0]
            for prediction, target, geometry in zip(predictions, targets.numpy()[:, 0], geometries.numpy()):
                left, top, width, height = geometry
                examples.append((prediction[top:top + height, left:left + width], target[top:top + height, left:left + width] > .5))
    return examples


def metrics(examples, threshold):
    dice, iou, positive, negative_false_positives = [], [], [], []
    for probabilities, target in examples:
        predicted = probabilities >= threshold
        intersection = int((predicted & target).sum())
        total, union = int(predicted.sum() + target.sum()), int((predicted | target).sum())
        overlap = 2 * intersection / total if total else 1.
        dice.append(overlap); iou.append(intersection / union if union else 1.)
        if target.any():
            positive.append(overlap)
        else:
            negative_false_positives.append(float(predicted.mean()))
    return {'images': len(examples), 'dice': float(np.mean(dice)), 'iou': float(np.mean(iou)),
            'positive_images': len(positive), 'positive_dice': float(np.mean(positive)),
            'negative_images': len(negative_false_positives),
            'negative_mean_foreground_fraction': float(np.mean(negative_false_positives)) if negative_false_positives else None}


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--busi', action='store_true')
    parser.add_argument('--dataset', type=Path)
    parser.add_argument('--epochs', type=int, default=60)
    parser.add_argument('--size', type=int, default=192)
    parser.add_argument('--batch-size', type=int, default=16)
    parser.add_argument('--seed', type=int, default=73)
    parser.add_argument('--output', type=Path)
    parser.add_argument('--arch', choices=('small-unet', 'resnet34-unet'), default='small-unet',
                        help='resnet34-unet: ImageNet-pretrained encoder with stronger joint augmentation (size must be a multiple of 32)')
    parser.add_argument('--lr-scale', type=float, default=1.0, help='multiply every learning rate (e.g. 0.3 for small, hard targets such as CT tumours)')
    parser.add_argument('--clip', type=float, default=0.0, help='clip the gradient norm to this value (0 = off)')
    args = parser.parse_args()
    if not 0 < args.lr_scale <= 1 or args.clip < 0:
        parser.error('--lr-scale must be in (0, 1] and --clip must not be negative.')
    if args.arch == 'resnet34-unet' and args.size % 32:
        parser.error('The ResNet-34 U-Net needs a size that is a multiple of 32.')
    if args.epochs < 1 or args.epochs > 500 or args.size < 64 or args.size > 512 or args.size % 16 or not 1 <= args.batch_size <= 64:
        parser.error('Unsupported training resource settings.')
    if args.busi == bool(args.dataset):
        parser.error('Choose exactly one of --busi and --dataset.')
    torch.set_num_threads(4)
    random.seed(args.seed); np.random.seed(args.seed); torch.manual_seed(args.seed)
    torch.backends.cudnn.benchmark = True
    path = prepare_busi(Path('training-data/cancer-localization-public'), args.seed) if args.busi else args.dataset.resolve()
    cohort, prepared, patient_disjoint = read_cohort(path, args.size)
    output = args.output or Path('models/cancer-localization') / cohort['modality']
    if (output / 'manifest.json').exists() or (output / 'model.onnx').exists():
        raise ValueError('A localizer already exists; choose a separate --output for a candidate. Existing models are preserved.')
    output.mkdir(parents=True, exist_ok=True)
    strong = args.arch == 'resnet34-unet'
    loaders = {split: DataLoader(Pairs(prepared, split, strong), batch_size=args.batch_size, shuffle=split == 'train', num_workers=0)
               for split in ('train', 'validation', 'test')}
    device = torch.device('cuda' if torch.cuda.is_available() else 'cpu')
    if strong:
        base = Path('training-data/weights') / Path(RESNET34_URL).name
        if not base.exists():
            base.parent.mkdir(parents=True, exist_ok=True)
            torch.hub.download_url_to_file(RESNET34_URL, str(base), hash_prefix='b627a593', progress=False)
        if not digest(base).startswith('b627a593'):
            raise ValueError('ResNet-34 checkpoint hash prefix mismatch.')
        model = PretrainedUNet(base).to(device)
        encoder = {id(p) for p in model.encoder_parameters()}
        optimizer = torch.optim.AdamW([{'params': model.encoder_parameters(), 'lr': .0002 * args.lr_scale},
                                       {'params': [p for p in model.parameters() if id(p) not in encoder], 'lr': .001 * args.lr_scale}], weight_decay=.0001)
    else:
        model = Localizer().to(device)
        optimizer = torch.optim.AdamW(model.parameters(), lr=.001 * args.lr_scale, weight_decay=.0001)
    scheduler = torch.optim.lr_scheduler.CosineAnnealingLR(optimizer, args.epochs, eta_min=.00005 * args.lr_scale)
    history, best = [], -1.
    checkpoint = output / 'best-state.pt'
    print('Training supervised', cohort['modality'], 'masks on', device, flush=True)
    started = time.monotonic()
    for epoch in range(args.epochs):
        model.train(); total_loss = 0
        for images, targets, _ in loaders['train']:
            optimizer.zero_grad(set_to_none=True)
            loss = loss_function(model(images.to(device)), targets.to(device))
            loss.backward()
            if args.clip:
                nn.utils.clip_grad_norm_(model.parameters(), args.clip)
            optimizer.step()
            total_loss += loss.item() * images.shape[0]
        scheduler.step()
        measured = metrics(collect(model, loaders['validation'], device), .5)
        item = {'epoch': epoch + 1, 'loss': total_loss / len(loaders['train'].dataset), 'validation': measured}
        history.append(item)
        if measured['dice'] > best:
            best = measured['dice']; torch.save(model.state_dict(), checkpoint)
        write_json(output / 'progress.json', {'history': history, 'seconds': time.monotonic() - started})
        print(f"Epoch {epoch + 1}/{args.epochs}: loss={item['loss']:.4f} validation Dice={measured['dice']:.4f} positive Dice={measured['positive_dice']:.4f}", flush=True)
    model.load_state_dict(torch.load(checkpoint, map_location=device, weights_only=True))
    validation_predictions = collect(model, loaders['validation'], device)
    threshold = max([.2, .3, .4, .5, .6, .7, .8], key=lambda value: metrics(validation_predictions, value)['dice'])
    validation = metrics(validation_predictions, threshold)
    # This test split is read once after checkpoint and threshold selection, never used to tune them.
    test = metrics(collect(model, loaders['test'], device), threshold)
    report = {'schema_version': 'humantwin-localizer-training-v1', 'modality': cohort['modality'], 'architecture': args.arch,
              'initial_weights': RESNET34_URL if strong else None,
              'seed': args.seed, 'size': args.size, 'batch_size': args.batch_size, 'lr_scale': args.lr_scale, 'gradient_clip': args.clip or None,
              'threshold': threshold,
              'history': history, 'validation': validation, 'test': test, 'patient_disjoint': patient_disjoint,
              'clinical_validation': False, 'independent_patient_validation': False,
              'seconds': time.monotonic() - started, 'cohort': cohort,
              'limitations': ['Masks mark the source target, not confirmed cancer.',
                              'Public source annotations have not been independently reviewed here.',
                              'Image/group separation cannot establish patient separation without patient codes.',
                              'Cross-device, external-cohort and clinical localization accuracy are unestablished.']}
    write_json(output / 'report.json', report)
    if validation['positive_dice'] < .6:
        raise ValueError('The candidate missed the development overlap check (positive validation Dice 0.60). Report retained; model not installed. This check is not a clinical validation standard.')
    model.cpu().eval()
    example = torch.zeros(1, 3, args.size, args.size)
    weights = output / 'model.onnx'
    torch.onnx.export(model, example, str(weights), input_names=['image'], output_names=['mask_logits'], opset_version=17, dynamo=False)
    import onnxruntime as ort
    session = ort.InferenceSession(str(weights), providers=['CPUExecutionProvider'])
    probe = torch.from_numpy(prepared[0][0][None].astype(np.float32) / 255)
    with torch.no_grad():
        reference = model(probe).numpy()
    exported = session.run(None, {'image': probe.numpy()})[0]
    if not np.allclose(reference, exported, rtol=1e-3, atol=1e-4):
        raise ValueError('ONNX preprocessing/output parity failed; manifest not activated.')
    manifest = LocalizationManifest(schema_version='humantwin-localizer-model-v1', modality=cohort['modality'],
        model_version=cohort['modality'] + '-mask-' + datetime.now(timezone.utc).strftime('%Y%m%dT%H%M%SZ'),
        target=INPUTS[cohort['modality']][1], source_label=cohort['source_label'], source_url=cohort['source_url'],
        license=cohort['license'], input_description=cohort['input_description'], weights_sha256=digest(weights),
        input_size=args.size, preprocessing='rgb-unit-letterbox-v1', output='binary-logits', threshold=threshold,
        evaluation={'reference': f"Dice measured on a {args.size}-pixel model grid. Positive test Dice {test['positive_dice']:.3f} on {test['positive_images']} lesion images; {test['negative_images']} empty-mask images. No independent clinical validation.",
                    'validation_images': validation['images'], 'test_images': test['images'],
                    'validation_dice': validation['dice'], 'test_dice': test['dice'], 'test_iou': test['iou'],
                    'patient_disjoint': patient_disjoint}, research_only=True)
    write_json(output / 'manifest.json', manifest.model_dump())
    print('Research localizer installed:', output, 'validation:', validation, 'test:', test, flush=True)


if __name__ == '__main__':
    main()
