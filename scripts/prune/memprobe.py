"""모델 불러오기 시간·메모리, 질문 10개 처리 중 최대 메모리 측정 (CPU 2스레드)."""
import json, resource, sys, time
import numpy as np, onnxruntime as ort
from tokenizers import Tokenizer
d = sys.argv[1]
def rss():  # 현재 메모리(MB)
    return int(open('/proc/self/status').read().split('VmRSS:')[1].split()[0]) / 1024
r0 = rss(); t = time.perf_counter()
so = ort.SessionOptions(); so.intra_op_num_threads = 2
sess = ort.InferenceSession(f'{d}/onnx/model_fp16.onnx', so, providers=['CPUExecutionProvider'])
load = time.perf_counter() - t; r1 = rss()
tk = Tokenizer.from_file(f'{d}/tokenizer.json'); cfg = json.load(open(f'{d}/config.json'))
eos = set(json.load(open(f'{d}/generation_config.json'))['eos_token_id'])
sp = json.loads(open('sp.json', encoding='utf-8').read())
qs = ['강남역 근처 주차장 알려줘', '강남역 근처 시간당 3000원 이하 주차장', '1키로 안쪽 공영주차장', '코엑스 가는데 차 어디다 세우지',
      '사설 말고 시영주차장으로 안내해줘', '맛있는고깃집 가려는데 자체 주차장 있어?', '주차 위반 과태료 얼마야', '첫 번째 주차장으로 길안내 해줘',
      '오늘 서울 날씨 어때', '홍데 입구 주차 장 어디 있어']
runs = 0; t2 = time.perf_counter()
for q in qs:
    ids = tk.encode(f"<bos><start_of_turn>user\n{sp}\n\n질문: {q}<end_of_turn>\n<start_of_turn>model\n", add_special_tokens=False).ids
    feeds = dict(input_ids=np.array([ids]), attention_mask=np.ones((1, len(ids)), np.int64), position_ids=np.arange(len(ids))[None])
    past = {f'past_key_values.{l}.{k}': np.zeros((1, 1, 0, 256), np.float16) for l in range(cfg['num_hidden_layers']) for k in ('key', 'value')}
    for _ in range(64):
        out = sess.run(None, {**feeds, **past}); runs += 1
        nid = int(out[0][0, -1].argmax())
        if nid in eos: break
        feeds = dict(input_ids=np.array([[nid]]), attention_mask=np.concatenate([feeds['attention_mask'], [[1]]], 1), position_ids=feeds['position_ids'][:, -1:] + 1)
        past = dict(zip(past, out[1:]))
el = time.perf_counter() - t2
peak = resource.getrusage(resource.RUSAGE_SELF).ru_maxrss / 1024
cpu = resource.getrusage(resource.RUSAGE_SELF)
print(json.dumps(dict(model=d, load_s=round(load, 2), rss_before_mb=round(r0), rss_after_load_mb=round(r1), peak_rss_mb=round(peak),
      queries=10, runs=runs, total_s=round(el, 2), avg_s=round(el / 10, 3), ms_per_run=round(el * 1000 / runs, 1),
      cpu_user_s=round(cpu.ru_utime, 1), cpu_sys_s=round(cpu.ru_stime, 1)), ensure_ascii=False))
