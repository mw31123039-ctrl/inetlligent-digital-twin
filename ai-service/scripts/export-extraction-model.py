"""Load the fine-tuned extraction model into Ollama (research/clinical-lm).

  ollama pull qwen3:1.7b-q8_0                      (once: the reference file, same architecture and tokenizer)
  python scripts/export-extraction-model.py [--name humantwin-extract:1.7b-v1]
  python scripts/export-extraction-model.py --verify   (converts the untrained base and compares it with the reference)

Ollama on Windows cannot import safetensors (that path needs the MLX runtime), so this writes a GGUF file itself with
the `gguf` library: every metadata entry (tokenizer, chat settings, architecture) is copied from the reference GGUF
of the same base model, and every tensor is replaced by the fine-tuned weight with the same name, shape and type
(Q8_0 weights, F32 norms). `--verify` proves the name mapping: the untrained base converted this way must match the
reference tensors.

The Modelfile template renders the prompt exactly as scripts/train-extraction-lora.py trained it.
"""
import argparse
import json
import subprocess
from pathlib import Path

import gguf
import numpy as np
import torch
from safetensors import safe_open

ROOT = Path(__file__).resolve().parents[2]
MODELS = ROOT / 'ai-service/models/clinical-extract'
BASE = Path.home() / '.cache/humantwin-training/Qwen3-1.7B'
TEMPLATE = '''{{- range .Messages }}<|im_start|>{{ .Role }}
{{ .Content }}<|im_end|>
{{ end }}<|im_start|>assistant
<think>

</think>

'''


def reference_blob(name):
    text = subprocess.run(['ollama', 'show', '--modelfile', name], capture_output=True, text=True, encoding='utf-8', check=True).stdout
    for line in text.splitlines():
        if line.startswith('FROM ') and 'sha256' in line:
            return Path(line[5:].strip())
    raise SystemExit(f'could not find the GGUF file of {name}; run `ollama pull {name}` first')


def hf_tensors(folder):
    """name -> float32 numpy array, for every tensor in the model's safetensors files."""
    tensors = {}
    for path in sorted(Path(folder).glob('*.safetensors')):
        with safe_open(str(path), framework='pt') as fh:
            for key in fh.keys():
                tensors[key] = fh.get_tensor(key)
    return tensors


def gguf_names(hf_keys, block_count):
    mapping = gguf.get_tensor_name_map(gguf.MODEL_ARCH.QWEN3, block_count)
    out = {}
    for key in hf_keys:
        name = mapping.get_name(key, try_suffixes=('.weight', '.bias'))
        if name is None:
            raise SystemExit(f'no GGUF name for {key}')
        out[name] = key
    return out


def convert(source, reference, target, model_name):
    reader = gguf.GGUFReader(reference)
    arch = reader.fields['general.architecture'].contents()
    block_count = int(reader.fields[f'{arch}.block_count'].contents())
    weights = hf_tensors(source)
    names = gguf_names(weights, block_count)
    if 'output.weight' not in names and 'token_embd.weight' in names:  # tied embeddings
        names['output.weight'] = names['token_embd.weight']

    writer = gguf.GGUFWriter(target, arch)
    for key, field in reader.fields.items():
        if key.startswith('GGUF.') or key == 'general.architecture':
            continue
        value = model_name if key == 'general.name' else field.contents()
        sub_type = field.types[-1] if field.types[0] == gguf.GGUFValueType.ARRAY else None
        writer.add_key_value(key, value, field.types[0], sub_type=sub_type)
    for tensor in reader.tensors:
        if tensor.name not in names:
            raise SystemExit(f'reference tensor {tensor.name} has no fine-tuned counterpart')
        data = weights[names[tensor.name]].to(torch.float32).numpy()
        if list(reversed(data.shape)) != [int(n) for n in tensor.shape]:
            raise SystemExit(f'shape mismatch for {tensor.name}: {data.shape} vs {list(tensor.shape)}')
        qtype = gguf.GGMLQuantizationType(tensor.tensor_type)
        if qtype == gguf.GGMLQuantizationType.F32:
            writer.add_tensor(tensor.name, data.astype(np.float32))
        elif qtype == gguf.GGMLQuantizationType.F16:
            writer.add_tensor(tensor.name, data.astype(np.float16))
        else:
            writer.add_tensor(tensor.name, gguf.quants.quantize(data, qtype), raw_dtype=qtype)
    writer.write_header_to_file()
    writer.write_kv_data_to_file()
    writer.write_tensors_to_file()
    writer.close()
    return reader


def verify(reference):
    """Convert the untrained base model and compare every tensor with the reference GGUF of the same model."""
    target = MODELS / 'verify-base.gguf'
    target.parent.mkdir(parents=True, exist_ok=True)
    reference_reader = convert(BASE, reference, target, 'verify')
    ours_reader = gguf.GGUFReader(target)
    ours = {t.name: t for t in ours_reader.tensors}
    identical = close = 0
    worst = 0.0
    for tensor in reference_reader.tensors:
        mine = ours[tensor.name]
        if bytes(mine.data) == bytes(tensor.data):
            identical += 1
            continue
        a = gguf.quants.dequantize(np.asarray(mine.data), gguf.GGMLQuantizationType(mine.tensor_type)).astype(np.float32).ravel()
        b = gguf.quants.dequantize(np.asarray(tensor.data), gguf.GGMLQuantizationType(tensor.tensor_type)).astype(np.float32).ravel()
        error = float(np.abs(a - b).max() / (np.abs(b).max() + 1e-12))
        worst = max(worst, error)
        close += error < 0.02
    result = {'tensors': len(reference_reader.tensors), 'byte_identical': identical, 'close': close, 'worst_relative_error': round(worst, 5)}
    print(json.dumps(result))
    del ours, ours_reader, mine
    import gc
    gc.collect()
    try:
        target.unlink()
    except PermissionError:
        print('note: could not delete', target)
    if identical + close != len(reference_reader.tensors):
        raise SystemExit('the converted base does not match the reference: do not use this exporter')


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument('--name', default='humantwin-extract:1.7b-v1')
    parser.add_argument('--reference', default='qwen3:1.7b-q8_0')
    parser.add_argument('--source', default=str(MODELS / 'merged'))
    parser.add_argument('--verify', action='store_true')
    args = parser.parse_args()
    reference = reference_blob(args.reference)
    if args.verify:
        verify(reference)
        return
    target = MODELS / 'humantwin-extract.gguf'
    convert(Path(args.source), reference, target, args.name)
    modelfile = MODELS / 'Modelfile'
    modelfile.write_text(
        f'FROM {target.as_posix()}\n'
        f'TEMPLATE """{TEMPLATE}"""\n'
        'PARAMETER stop "<|im_end|>"\n'
        'PARAMETER stop "<|im_start|>"\n'
        'PARAMETER temperature 0\n'
        'PARAMETER num_ctx 4096\n'
        'LICENSE """Fine-tuned from Qwen/Qwen3-1.7B (Apache-2.0) on synthetic, developer-authored data; see research/clinical-lm/README.md."""\n',
        encoding='utf-8')
    subprocess.run(['ollama', 'create', args.name, '-f', str(modelfile)], check=True)
    print('created', args.name, 'from', target)


if __name__ == '__main__':
    main()
