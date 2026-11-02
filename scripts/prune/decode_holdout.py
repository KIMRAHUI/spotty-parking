"""줄인 모델로 평가 문제 답을 끝까지 생성 (start~end), 결과를 preds.jsonl 에 이어 쓴다."""
import json, sys, time
import numpy as np
import onnxruntime as ort
from tokenizers import Tokenizer

P, start, end = sys.argv[1], int(sys.argv[2]), int(sys.argv[3])
sp = json.loads(open('sp.json', encoding='utf-8').read())
cfg = json.load(open('small/config.json'))
eos = set(json.load(open('small/generation_config.json'))['eos_token_id'])
tk = Tokenizer.from_file('small/tokenizer.json')
so = ort.SessionOptions(); so.intra_op_num_threads = 2
sess = ort.InferenceSession('small/onnx/model_fp16.onnx', so, providers=['CPUExecutionProvider'])
sys.path.insert(0, '.')
from korean_numbers import preprocess_transcript  # 파이썬 3.10 에서도 되는 순수 모듈 복사본

tests = [json.loads(l) for l in open(f'{P}/eval/testset_holdout.jsonl', encoding='utf-8')][start:end]
with open('preds_holdout.jsonl', 'w', encoding='utf-8') as out:
    for s in tests:
        q = preprocess_transcript(s['query'])
        ids = tk.encode(f"<bos><start_of_turn>user\n{sp}\n\n질문: {q}<end_of_turn>\n<start_of_turn>model\n", add_special_tokens=False).ids
        feeds = dict(input_ids=np.array([ids], dtype=np.int64), attention_mask=np.ones((1, len(ids)), dtype=np.int64),
                     position_ids=np.arange(len(ids), dtype=np.int64)[None])
        past = {f'past_key_values.{l}.{kv}': np.zeros((1, cfg['num_key_value_heads'], 0, cfg['head_dim']), dtype=np.float16)
                for l in range(cfg['num_hidden_layers']) for kv in ('key', 'value')}
        gen = []; t = time.perf_counter()
        for _ in range(64):
            logits, *present = sess.run(None, {**feeds, **past})
            nid = int(logits[0, -1].argmax())
            if nid in eos: break
            gen.append(nid)
            feeds = dict(input_ids=np.array([[nid]], dtype=np.int64),
                         attention_mask=np.concatenate([feeds['attention_mask'], np.ones((1, 1), dtype=np.int64)], 1),
                         position_ids=feeds['position_ids'][:, -1:] + 1)
            past = dict(zip(past.keys(), present))
        out.write(json.dumps({'id': s['id'], 'raw': tk.decode(gen), 'sec': round(time.perf_counter() - t, 3)}, ensure_ascii=False) + '\n')
print('done', start, end)
