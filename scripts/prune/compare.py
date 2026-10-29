"""원래 모델 vs 줄인 모델: 같은 문장을 넣었을 때 첫 단어 점수(logits)가 같은지 비교."""
import json, sys, time
import numpy as np
import onnxruntime as ort
from tokenizers import Tokenizer

P = sys.argv[1]; N = int(sys.argv[2])
sys.path.insert(0, f'{P}/src')
SYSTEM_PROMPT = open(f'{P}/web/src/lib/prompt.ts', encoding='utf-8').read()
import re
SYSTEM_PROMPT = re.search(r"SYSTEM_PROMPT\s*=\s*\n?\s*'([^']*)'|SYSTEM_PROMPT\s*=\s*`([^`]*)`|SYSTEM_PROMPT\s*=\s*\"([^\"]*)\"", SYSTEM_PROMPT, re.S)
kept = np.array(json.load(open('small/kept_ids.json')))
cfg = json.load(open('orig/config.json'))

def prompt(q, sp):
    return f"<bos><start_of_turn>user\n{sp}\n\n질문: {q}<end_of_turn>\n<start_of_turn>model\n"

def first_logits(sess, ids):
    kv_t = np.float16
    feeds = dict(input_ids=np.array([ids], dtype=np.int64), attention_mask=np.ones((1, len(ids)), dtype=np.int64),
                 position_ids=np.arange(len(ids), dtype=np.int64)[None])
    for l in range(cfg['num_hidden_layers']):
        for kv in ('key', 'value'):
            feeds[f'past_key_values.{l}.{kv}'] = np.zeros((1, cfg['num_key_value_heads'], 0, cfg['head_dim']), dtype=kv_t)
    return sess.run(['logits'], feeds)[0][0, -1]

so = ort.SessionOptions(); so.intra_op_num_threads = 2
so.enable_cpu_mem_arena = False
o_tk = Tokenizer.from_file('orig/tokenizer.json'); s_tk = Tokenizer.from_file('small/tokenizer.json')
sp = json.loads(open(sys.argv[3], encoding='utf-8').read())
tests = [json.loads(l)['query'] for l in open(f'{P}/eval/testset.jsonl', encoding='utf-8')][:N]
import gc
o_logits, s_logits = [], []
t0 = time.time()
sess = ort.InferenceSession('orig/onnx/model_fp16.onnx', so, providers=['CPUExecutionProvider'])
for q in tests:
    o_logits.append(first_logits(sess, o_tk.encode(prompt(q, sp), add_special_tokens=False).ids)[kept].astype(np.float32))
del sess; gc.collect()
sess = ort.InferenceSession('small/onnx/model_fp16.onnx', so, providers=['CPUExecutionProvider'])
for q in tests:
    o_ids = o_tk.encode(prompt(q, sp), add_special_tokens=False).ids
    s_ids = s_tk.encode(prompt(q, sp), add_special_tokens=False).ids
    pos = {int(v): i for i, v in enumerate(kept)}
    assert [pos[i] for i in o_ids] == s_ids
    s_logits.append(first_logits(sess, s_ids).astype(np.float32))
same = sum(int(a.argmax() == b.argmax()) for a, b in zip(o_logits, s_logits))
maxdiff = max(float(np.abs(a - b).max()) for a, b in zip(o_logits, s_logits))
print(f'{len(tests)}문항: 첫 단어 같음 {same}개, 점수 최대 차이 {maxdiff:.6f}, {time.time()-t0:.0f}초')
