"""남길 단어 고르기 + 새 단어장(tokenizer.json 등) 만들기 + 쪼개기 동일성 검사."""
import json, re, sys
from tokenizers import Tokenizer

P = sys.argv[1]
ASCII_CAP = int(sys.argv[2]) if len(sys.argv) > 2 else 20000

t = json.load(open('orig/tokenizer.json'))
tk = Tokenizer.from_file('orig/tokenizer.json')
vocab = t['model']['vocab']
id2tok = {v: k for k, v in vocab.items()}

def corpus_texts():
    out = []
    for f in [f'{P}/data/sft-v2/train.jsonl', f'{P}/data/sft-v2/val.jsonl', f'{P}/data/sft/train.jsonl']:
        for l in open(f, encoding='utf-8'):
            r = json.loads(l); out += [r['prompt'], r['completion']]
    def walk(x):
        if isinstance(x, str): out.append(x)
        elif isinstance(x, dict):
            for k, v in x.items(): walk(k); walk(v)
        elif isinstance(x, list):
            for v in x: walk(v)
    walk(json.load(open(f'{P}/data/processed/place_dictionary.json', encoding='utf-8')))
    return out

texts = corpus_texts()
used = set()
for s in texts: used.update(tk.encode(s, add_special_tokens=False).ids)

KO = r'가-힣ㄱ-ㆎ'
KO_ASCII = re.compile(rf'^[{KO}\x20-\x7E▁\n\t]+$')
HAS_KO = re.compile(f'[{KO}]')
keep = set(used) | {0, 1, 2, 3, 105, 106}          # pad eos bos unk start/end_of_turn
keep |= {i for i, s in id2tok.items() if re.match(r'^<0x[0-9A-F]{2}>$', s)}   # 바이트 (모든 글자 표현 가능)
ascii_ids = sorted(i for i, s in id2tok.items() if KO_ASCII.match(s) and not HAS_KO.search(s))
keep |= set(ascii_ids[:ASCII_CAP])                  # 자주 쓰는 영어·숫자·기호 (id 가 작을수록 자주 쓰임)
keep |= {i for i, s in id2tok.items() if KO_ASCII.match(s) and HAS_KO.search(s)}  # 한국어(+숫자·기호 섞인) 토큰

# 병합 규칙 닫힘: 남긴 토큰을 만드는 중간 조각도 남긴다
merges = t['model']['merges']
parts = {}
for a, b in merges:
    parts.setdefault(a + b, (a, b))
changed = True
while changed:
    changed = False
    for i in list(keep):
        s = id2tok.get(i)
        if s in parts:
            for p in parts[s]:
                j = vocab.get(p)
                if j is not None and j not in keep:
                    keep.add(j); changed = True

kept = sorted(keep)
old2new = {o: n for n, o in enumerate(kept)}
print('남긴 토큰', len(kept), '/ 262144')

# 새 tokenizer.json
nt = dict(t)
nt['model'] = dict(t['model'])
nt['model']['vocab'] = {id2tok[o]: n for o, n in old2new.items()}
nt['model']['merges'] = [[a, b] for a, b in merges if a in nt['model']['vocab'] and b in nt['model']['vocab'] and (a + b) in nt['model']['vocab']]
nt['added_tokens'] = [dict(a, id=old2new[a['id']]) for a in t['added_tokens'] if a['id'] in old2new]
pp = json.dumps(t['post_processor'])
nt['post_processor'] = json.loads(pp)  # bos id 바꾸기
def fix_ids(x):
    if isinstance(x, dict):
        if 'ids' in x and isinstance(x['ids'], list): x['ids'] = [old2new[i] for i in x['ids']]
        for v in x.values(): fix_ids(v)
    elif isinstance(x, list):
        for v in x: fix_ids(v)
fix_ids(nt['post_processor'])
import os; os.makedirs('small/onnx', exist_ok=True)
json.dump(nt, open('small/tokenizer.json', 'w'), ensure_ascii=False)

tc = json.load(open('orig/tokenizer_config.json'))
tc['added_tokens_decoder'] = {str(old2new[int(k)]): v for k, v in tc['added_tokens_decoder'].items() if int(k) in old2new}
json.dump(tc, open('small/tokenizer_config.json', 'w'), ensure_ascii=False, indent=1)
cfg = json.load(open('orig/config.json'))
cfg['vocab_size'] = len(kept)
for k in ['bos_token_id', 'eos_token_id', 'pad_token_id']:
    if isinstance(cfg.get(k), int): cfg[k] = old2new[cfg[k]]
json.dump(cfg, open('small/config.json', 'w'), indent=2)
gc = json.load(open('orig/generation_config.json'))
gc['eos_token_id'] = [old2new[i] for i in gc['eos_token_id']]
for k in ['bos_token_id', 'pad_token_id']:
    if isinstance(gc.get(k), int): gc[k] = old2new[gc[k]]
json.dump(gc, open('small/generation_config.json', 'w'), indent=2)
json.dump(kept, open('small/kept_ids.json', 'w'))

# 쪼개기 동일성 검사: 새 단어장으로 쪼갠 결과 == 원래 결과를 새 번호로 바꾼 것
ntk = Tokenizer.from_file('small/tokenizer.json')
test = [json.loads(l)['query'] for l in open(f'{P}/eval/testset.jsonl', encoding='utf-8')]
chat = '<bos><start_of_turn>user\n안녕<end_of_turn>\n<start_of_turn>model\n'
extra = ['CGV 용산 주차', 'GS25 앞 주차', 'IFC몰 주차장', 'KTX 서울역 주차', 'SK V1 타워', '스타필드 코엑스몰', 'DDP 동대문', 'NC백화점']
for name, group in [('학습 데이터', texts), ('평가 문제(131)', test), ('대화 형식', [chat]), ('영어 섞인 예', extra)]:
    bad = 0; ex = None
    for s in group:
        o = tk.encode(s, add_special_tokens=False).ids
        mapped = [old2new.get(i, -1) for i in o]
        n = ntk.encode(s, add_special_tokens=False).ids
        if mapped != n:
            bad += 1; ex = ex or (s, [id2tok[i] for i in o], [nt_ for nt_ in ntk.encode(s, add_special_tokens=False).tokens])
    print(f'{name}: {len(group)}개 중 다르게 쪼개짐 {bad}개', ('예: ' + str(ex)[:300]) if ex else '')
# 특수 토큰 확인
print('bos/eos/turn', ntk.encode(chat, add_special_tokens=False).tokens[:6])
print('디코드 확인:', ntk.decode(ntk.encode('{"intent":"search_parking","area":"강남역"}', add_special_tokens=False).ids))
