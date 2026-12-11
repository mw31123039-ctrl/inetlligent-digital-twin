"""LoRA fine-tune of Qwen3-1.7B for closed-vocabulary symptom extraction (research/clinical-lm).

  python scripts/train-extraction-lora.py [--epochs 3] [--base ~/.cache/humantwin-training/Qwen3-1.7B]

Reads ai-service/training-data/clinical-extraction/{train,val}.jsonl (built by scripts/extraction-data.py build),
trains LoRA adapters on every linear layer in bf16 on the GPU, keeps the adapter with the lowest validation loss,
then writes the merged model (safetensors) and a validation report to ai-service/models/clinical-extract/.
Stop Ollama's loaded models first so the GPU memory is free (`ollama stop <model>`).

The prompt is rendered exactly as the Ollama Modelfile written by scripts/export-extraction-model.py renders it, and
the loss is computed on the answer tokens only.
"""
import argparse
import json
import math
import random
import time
from pathlib import Path

import torch
import torch.nn.functional as F
from peft import LoraConfig, get_peft_model
from transformers import AutoModelForCausalLM, AutoTokenizer

ROOT = Path(__file__).resolve().parents[2]
DATA = ROOT / 'ai-service/training-data/clinical-extraction'
OUT = ROOT / 'ai-service/models/clinical-extract'
BASE = Path.home() / '.cache/humantwin-training/Qwen3-1.7B'
PROMPT = '<|im_start|>system\n{system}<|im_end|>\n<|im_start|>user\n{user}<|im_end|>\n<|im_start|>assistant\n<think>\n\n</think>\n\n'
END = '<|im_end|>'


def render(row):
    system, user, answer = (m['content'] for m in row['messages'])
    return PROMPT.format(system=system, user=user), answer


def encode(tokenizer, rows, max_len):
    out, skipped = [], 0
    for row in rows:
        prompt, answer = render(row)
        p = tokenizer(prompt, add_special_tokens=False)['input_ids']
        a = tokenizer(answer + END, add_special_tokens=False)['input_ids']
        if len(p) + len(a) > max_len:
            skipped += 1
            continue
        out.append((p + a, [-100] * len(p) + a))
    return out, skipped


def batches(examples, token_budget, rng, shuffle=True):
    """Groups examples of similar length so padding stays small; each batch holds at most `token_budget` tokens."""
    order = sorted(range(len(examples)), key=lambda i: len(examples[i][0]))
    groups, current, longest = [], [], 0
    for i in order:
        longest_next = max(longest, len(examples[i][0]))
        if current and longest_next * (len(current) + 1) > token_budget:
            groups.append(current)
            current, longest_next = [], len(examples[i][0])
        current.append(i)
        longest = longest_next
    if current:
        groups.append(current)
    if shuffle:
        rng.shuffle(groups)
    return groups


def collate(examples, group, pad_id, device):
    width = max(len(examples[i][0]) for i in group)
    ids = torch.full((len(group), width), pad_id, dtype=torch.long)
    labels = torch.full((len(group), width), -100, dtype=torch.long)
    mask = torch.zeros((len(group), width), dtype=torch.long)
    for row, i in enumerate(group):
        x, y = examples[i]
        ids[row, :len(x)] = torch.tensor(x)
        labels[row, :len(y)] = torch.tensor(y)
        mask[row, :len(x)] = 1
    return ids.to(device), labels.to(device), mask.to(device)


def answer_loss(model, ids, labels, mask):
    """Cross-entropy on answer tokens only, projecting just those positions through the vocabulary head (saves memory)."""
    inner = model.base_model.model
    hidden = inner.model(input_ids=ids, attention_mask=mask).last_hidden_state
    target = labels[:, 1:]
    keep = target != -100
    logits = inner.lm_head(hidden[:, :-1][keep]).float()
    return F.cross_entropy(logits, target[keep])


@torch.no_grad()
def validation_loss(model, examples, pad_id, device, token_budget):
    model.eval()
    total, count = 0.0, 0
    for group in batches(examples, token_budget, random.Random(0), shuffle=False):
        ids, labels, mask = collate(examples, group, pad_id, device)
        n = int((labels[:, 1:] != -100).sum())
        total += float(answer_loss(model, ids, labels, mask)) * n
        count += n
    model.train()
    return total / max(count, 1)


@torch.no_grad()
def generation_check(model, tokenizer, rows, device, limit):
    """Greedy answers on validation messages: exact match of the (symptom, status) set and quote validity."""
    model.eval()
    exact = valid_json = 0
    results = []
    for row in rows[:limit]:
        prompt, answer = render(row)
        ids = tokenizer(prompt, add_special_tokens=False, return_tensors='pt')['input_ids'].to(device)
        out = model.generate(input_ids=ids, max_new_tokens=400, do_sample=False, eos_token_id=tokenizer.convert_tokens_to_ids(END), pad_token_id=tokenizer.pad_token_id)
        text = tokenizer.decode(out[0, ids.shape[1]:], skip_special_tokens=True).strip()
        want = {(i['symptom_id'], i['status']) for i in json.loads(answer)['items']}
        try:
            got = {(i['symptom_id'], i['status']) for i in json.loads(text)['items']}
            valid_json += 1
        except (json.JSONDecodeError, KeyError, TypeError):
            got = None
        exact += got == want
        results.append({'user': row['messages'][1]['content'], 'want': sorted(want), 'got': sorted(got) if got is not None else text})
    model.train()
    n = min(limit, len(rows))
    return {'checked': n, 'exact_set_match': round(exact / n, 3) if n else None, 'valid_json': valid_json}, results


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument('--base', default=str(BASE))
    parser.add_argument('--epochs', type=int, default=3)
    parser.add_argument('--lr', type=float, default=2e-4)
    parser.add_argument('--rank', type=int, default=16)
    parser.add_argument('--token-budget', type=int, default=6144)
    parser.add_argument('--max-len', type=int, default=1024)
    parser.add_argument('--check', type=int, default=80, help='validation messages to answer greedily at the end')
    parser.add_argument('--seed', type=int, default=7)
    parser.add_argument('--data', default=str(DATA))
    parser.add_argument('--out', default=str(OUT))
    parser.add_argument('--no-merge', action='store_true', help='skip writing the merged model (smoke tests)')
    args = parser.parse_args()
    data, out = Path(args.data), Path(args.out)
    torch.manual_seed(args.seed)
    rng = random.Random(args.seed)
    device = 'cuda'

    tokenizer = AutoTokenizer.from_pretrained(args.base)
    train_rows = [json.loads(line) for line in (data / 'train.jsonl').read_text(encoding='utf-8').splitlines() if line.strip()]
    val_rows = [json.loads(line) for line in (data / 'val.jsonl').read_text(encoding='utf-8').splitlines() if line.strip()]
    train, skipped = encode(tokenizer, train_rows, args.max_len)
    val, _ = encode(tokenizer, val_rows, args.max_len)
    print(f'train {len(train)} (skipped {skipped} too long), val {len(val)}; mean tokens {sum(len(x) for x, _ in train) / len(train):.0f}')

    model = AutoModelForCausalLM.from_pretrained(args.base, dtype=torch.bfloat16, attn_implementation='sdpa').to(device)
    model.config.use_cache = False
    model.gradient_checkpointing_enable(gradient_checkpointing_kwargs={'use_reentrant': False})
    model.enable_input_require_grads()
    model = get_peft_model(model, LoraConfig(r=args.rank, lora_alpha=2 * args.rank, lora_dropout=0.05, task_type='CAUSAL_LM',
                                             target_modules=['q_proj', 'k_proj', 'v_proj', 'o_proj', 'gate_proj', 'up_proj', 'down_proj']))
    model.print_trainable_parameters()
    params = [p for p in model.parameters() if p.requires_grad]
    optimizer = torch.optim.AdamW(params, lr=args.lr, weight_decay=0.0, betas=(0.9, 0.99))
    steps_per_epoch = len(batches(train, args.token_budget, rng))
    total = steps_per_epoch * args.epochs
    warmup = max(10, total // 30)
    schedule = torch.optim.lr_scheduler.LambdaLR(optimizer, lambda s: min(1.0, (s + 1) / warmup) * 0.5 * (1 + math.cos(math.pi * min(1.0, s / total))))

    out.mkdir(parents=True, exist_ok=True)
    log = {'base': Path(args.base).name, 'args': vars(args), 'train_examples': len(train), 'val_examples': len(val), 'epochs': []}
    best = validation_loss(model, val, tokenizer.pad_token_id, device, args.token_budget)
    print(f'start: val loss {best:.4f}')
    log['val_loss_before'] = round(best, 4)
    best = float('inf')
    step, started = 0, time.time()
    model.train()
    for epoch in range(args.epochs):
        running = []
        for group in batches(train, args.token_budget, rng):
            ids, labels, mask = collate(train, group, tokenizer.pad_token_id, device)
            loss = answer_loss(model, ids, labels, mask)
            loss.backward()
            torch.nn.utils.clip_grad_norm_(params, 1.0)
            optimizer.step()
            schedule.step()
            optimizer.zero_grad(set_to_none=True)
            running.append(float(loss))
            step += 1
            if step % 25 == 0:
                print(f'epoch {epoch + 1} step {step}/{total} loss {sum(running[-25:]) / len(running[-25:]):.4f} '
                      f'lr {schedule.get_last_lr()[0]:.2e} {time.time() - started:.0f}s mem {torch.cuda.max_memory_allocated() / 2**30:.1f} GiB', flush=True)
        val_loss = validation_loss(model, val, tokenizer.pad_token_id, device, args.token_budget)
        print(f'epoch {epoch + 1}: train loss {sum(running) / len(running):.4f} val loss {val_loss:.4f}', flush=True)
        log['epochs'].append({'epoch': epoch + 1, 'train_loss': round(sum(running) / len(running), 4), 'val_loss': round(val_loss, 4)})
        if val_loss < best:
            best = val_loss
            model.save_pretrained(out / 'adapter')
            log['best_epoch'] = epoch + 1

    log['minutes'] = round((time.time() - started) / 60, 1)
    log['peak_gpu_gib'] = round(torch.cuda.max_memory_allocated() / 2**30, 2)
    if log.get('best_epoch') != args.epochs:  # reload the best adapter weights
        from peft import set_peft_model_state_dict
        from safetensors.torch import load_file
        set_peft_model_state_dict(model, load_file(str(out / 'adapter' / 'adapter_model.safetensors')))
    model.config.use_cache = True
    summary, answers = generation_check(model, tokenizer, val_rows, device, args.check)
    log['generation_check'] = summary
    print('generation check', summary)
    (out / 'training-log.json').write_text(json.dumps(log, indent=1), encoding='utf-8')
    (out / 'validation-answers.json').write_text(json.dumps(answers, ensure_ascii=False, indent=1), encoding='utf-8')
    if args.no_merge:
        return
    merged = model.merge_and_unload()
    merged.save_pretrained(out / 'merged', safe_serialization=True)
    tokenizer.save_pretrained(out / 'merged')
    print('saved', out / 'merged')


if __name__ == '__main__':
    main()
