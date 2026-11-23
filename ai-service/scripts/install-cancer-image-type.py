"""Install a local CLIP encoder for image-kind suggestions only, never diagnosis."""
import hashlib
import json
import shutil
import sys
import urllib.request
from pathlib import Path

import numpy as np
import torch
from PIL import Image
from torch import nn

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT))
from app.cancer_image_type import PROMPTS, prepare_image_type, prompt_fingerprint

REPOSITORY = 'openai/clip-vit-base-patch32'
REVISION = '3d74acf9a28c67741b2f4f2ea7635f0aaf6f0268'
FILES = {'config.json', 'preprocessor_config.json', 'tokenizer.json', 'tokenizer_config.json',
         'special_tokens_map.json', 'vocab.json', 'merges.txt', 'README.md', 'pytorch_model.bin'}


def digest(path):
    return hashlib.sha256(path.read_bytes()).hexdigest()


def obtain_source(directory):
    directory.mkdir(parents=True, exist_ok=True)
    with urllib.request.urlopen(f'https://huggingface.co/api/models/{REPOSITORY}/tree/{REVISION}', timeout=60) as response:
        inventory = [item for item in json.load(response) if item['path'] in FILES]
    if len(inventory) != len(FILES):
        raise ValueError('The pinned model inventory is incomplete.')
    fingerprints = []
    for item in inventory:
        target = directory / item['path']
        if not target.is_file():
            print('Downloading', item['path'], flush=True)
            temporary = target.with_suffix(target.suffix + '.part')
            urllib.request.urlretrieve(f'https://huggingface.co/{REPOSITORY}/resolve/{REVISION}/{item["path"]}', temporary)
            temporary.replace(target)
        raw = target.read_bytes()
        sha = hashlib.sha256(raw).hexdigest()
        expected = item.get('lfs', {}).get('oid')
        if expected and sha != expected:
            raise ValueError('Source weights fingerprint mismatch.')
        if not expected and hashlib.sha1(b'blob ' + str(len(raw)).encode() + b'\0' + raw).hexdigest() != item['oid']:
            raise ValueError('Source configuration fingerprint mismatch.')
        fingerprints.append({'file': item['path'], 'sha256': sha, 'git_oid': item['oid']})
    (directory / 'source-fingerprints.json').write_text(json.dumps({'repository': REPOSITORY, 'revision': REVISION, 'files': fingerprints}, indent=2))


def main():
    from transformers import CLIPConfig, CLIPImageProcessor, CLIPModel, CLIPTokenizerFast
    import onnxruntime as ort
    torch.set_num_threads(4)
    directory = ROOT / 'models/cancer-image-type'
    source = directory / 'source'
    obtain_source(source)
    config = CLIPConfig.from_json_file(str(source / 'config.json'))
    config._attn_implementation = 'eager'
    config.vision_config._attn_implementation = 'eager'
    config.text_config._attn_implementation = 'eager'
    model = CLIPModel(config).eval()
    state = torch.load(source / 'pytorch_model.bin', map_location='cpu', weights_only=True)
    incompatible = model.load_state_dict(state, strict=False)
    if any(not name.endswith('.position_ids') for name in [*incompatible.missing_keys, *incompatible.unexpected_keys]):
        raise ValueError('Source CLIP weights do not match the locally defined architecture.')
    del state
    tokenizer = CLIPTokenizerFast.from_pretrained(source, local_files_only=True)
    processor = CLIPImageProcessor.from_pretrained(source, local_files_only=True)
    vectors = []
    with torch.no_grad():
        for _, _, prompts in PROMPTS.values():
            tokens = tokenizer(prompts, padding=True, truncation=True, max_length=77, return_tensors='pt')
            value = model.get_text_features(**tokens)
            value = value / value.norm(dim=-1, keepdim=True)
            value = value.mean(dim=0)
            vectors.append((value / value.norm()).numpy().tolist())
    text_path = directory / 'text-features.json'
    text_path.write_text(json.dumps(vectors, separators=(',', ':')))

    class VisionEncoder(nn.Module):
        def __init__(self, clip):
            super().__init__(); self.clip = clip

        def forward(self, pixel_values):
            return self.clip.get_image_features(pixel_values=pixel_values)

    encoder = VisionEncoder(model).eval()
    float_path = directory / 'model-float.onnx'
    weights = directory / 'model.onnx'
    print('Exporting the learned image encoder; cancer classifiers remain separate.', flush=True)
    torch.onnx.export(encoder, torch.zeros(1, 3, 224, 224), str(float_path), input_names=['pixel_values'],
                      output_names=['image_features'], opset_version=17, dynamo=False)
    # Dynamic quantization changed the reference embeddings on public probes.
    # Preserve the float encoder instead of loosening the parity requirement.
    shutil.copyfile(float_path, weights)
    options = ort.SessionOptions(); options.intra_op_num_threads = 2
    session = ort.InferenceSession(str(weights), sess_options=options, providers=['CPUExecutionProvider'])
    probes = []
    for data in ('cancer-localization-public', 'cancer-localization-isic2016'):
        cohort_path = ROOT / 'training-data' / data / 'cohort.json'
        if not cohort_path.is_file():
            continue
        cohort = json.loads(cohort_path.read_text())
        record = next(item for item in cohort['records'] if item['split'] == 'validation')
        path = cohort_path.parent / record['image']
        probes.append((Image.open(path).convert('RGB'), {'source_image_sha256': digest(path), 'kind': 'public-validation-image'}))
    if not probes:
        rng = np.random.default_rng(17)
        for shape in ((160, 320, 3), (320, 160, 3)):
            pixels = rng.integers(0, 256, shape, dtype=np.uint8)
            probes.append((Image.fromarray(pixels), {'source_image_sha256': hashlib.sha256(pixels.tobytes()).hexdigest(), 'kind': 'synthetic-export-parity-only'}))
    parity = []
    for image, provenance in probes:
        own = prepare_image_type(np.asarray(image))
        reference_input = processor(images=image, return_tensors='np')['pixel_values']
        if not np.allclose(own, reference_input, atol=1e-6):
            raise ValueError('CLIP preprocessing differs from its official reference processor.')
        with torch.no_grad():
            expected = encoder(torch.from_numpy(own)).numpy()[0]
        actual = session.run(None, {'pixel_values': own})[0][0]
        cosine = float(np.dot(expected, actual) / (np.linalg.norm(expected) * np.linalg.norm(actual)))
        if cosine < .99999 or not np.allclose(expected, actual, rtol=1e-3, atol=1e-4):
            raise ValueError('The export does not preserve the learned image features.')
        parity.append({**provenance, 'feature_cosine': cosine})
    manifest = {'schema_version': 'humantwin-image-type-model-v1', 'model_version': 'clip-image-kind-f32-' + REVISION[:8],
                'weights_sha256': digest(weights), 'text_sha256': digest(text_path), 'prompt_sha256': prompt_fingerprint(),
                'source_url': f'https://huggingface.co/{REPOSITORY}/tree/{REVISION}', 'license': 'MIT',
                'input': 'CLIP RGB shortest-edge-224 bicubic center-crop reference preprocessing',
                'purpose': 'Image-kind suggestion requiring user confirmation; no cancer prediction, staging or grading.',
                'clinical_validation': False, 'routing_accuracy_established': False,
                'export_parity': parity}
    (directory / 'manifest.json').write_text(json.dumps(manifest, indent=2) + '\n')
    print('Installed local image-kind encoder:', manifest['model_version'], flush=True)
    print('General CLIP research model. No diagnostic or universal image-recognition accuracy is claimed.', flush=True)


if __name__ == '__main__':
    main()
