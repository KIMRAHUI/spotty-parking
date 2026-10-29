"""Colab 노트북 생성: LoRA v2 병합 → ONNX 변환(fp32·q4·q4f16) → ONNX 로 131문항 재채점 → HF 업로드.

변환 방법은 Google 공식 노트북(gemma-cookbook, Convert_Gemma_3_270M_to_ONNX)과 같은
Xenova 의 build_gemma.py 와 고정 버전을 쓴다. 노트북은 직접 고치지 말고 이 스크립트를 고친다.

실행: python scripts/generate_onnx_notebook.py
"""

from __future__ import annotations

import json
from pathlib import Path

OUT_PATH = Path("notebooks/04_onnx_export.ipynb")


def md(source: str) -> dict:
    """마크다운 셀을 만든다."""
    return {"cell_type": "markdown", "metadata": {}, "source": source.strip("\n").splitlines(True)}


def code(source: str) -> dict:
    """코드 셀을 만든다."""
    return {
        "cell_type": "code",
        "metadata": {},
        "execution_count": None,
        "outputs": [],
        "source": source.strip("\n").splitlines(True),
    }


CELLS: list[dict] = [
    md(
        """
# 04. LoRA v2 → ONNX 변환 (폰 브라우저용)

순서
1. 설치 (끝나면 런타임이 **자동으로 다시 시작**됩니다 → 2번 셀부터 다시 실행)
2. 허깅페이스 로그인 (보안 비밀 `HF_TOKEN`)
3. 파일 2개 올리기: `lora_v2_results.zip`, `colab_bundle_v2.zip`
4. 원래 모델 + LoRA v2 어댑터 병합 → 내 허깅페이스 **비공개** 저장소에 올림
5. ONNX 변환 (Google 공식 노트북과 같은 방법: Xenova `build_gemma.py`)
6. ONNX 모델로 평가 문제 131개 다시 채점 (변환·4bit 압축 후 정확도가 유지되는지)
7. 결과 내려받기
8. ONNX 모델을 허깅페이스 **공개** 저장소에 올림 (폰 브라우저가 내려받는 곳)

GPU 는 필요 없습니다 (CPU 런타임도 됨). 전체 약 20~30분.
"""
    ),
    md("## 1. 설치 (Google 공식 노트북과 같은 버전 고정)"),
    code(
        """
# Google 공식 ONNX 변환 노트북과 같은 버전 + 병합용 peft + 채점 모듈용 pydantic·structlog
%pip install -q transformers==4.56.1 onnx==1.19.0 onnx_ir==0.1.7 onnxruntime==1.22.1 numpy==2.3.2 huggingface_hub peft==0.17.1 pydantic structlog
# Colab 기본 torchao 가 peft 와 충돌하므로 제거 (우리는 쓰지 않음)
%pip uninstall -y -q torchao

# 새 버전을 쓰려면 런타임 재시작이 필요하다 → 자동 재시작.
# "세션이 다운되었습니다" 같은 안내가 떠도 정상. 다음 셀부터 다시 실행하면 된다.
import os

os.kill(os.getpid(), 9)
"""
    ),
    md("## 2. 버전 확인 + 허깅페이스 로그인"),
    code(
        """
import onnxruntime
import peft
import transformers
from google.colab import userdata
from huggingface_hub import login, whoami

print("transformers", transformers.__version__, "| peft", peft.__version__, "| onnxruntime", onnxruntime.__version__)
assert transformers.__version__ == "4.56.1", "설치 셀 실행 후 재시작이 안 된 것 같아요. 1번 셀을 다시 실행하세요."

login(token=userdata.get("HF_TOKEN"))
HF_USER = whoami()["name"]
print("허깅페이스 로그인:", HF_USER)
"""
    ),
    md(
        """
## 3. 파일 올리기
`파일 선택` 에서 **두 파일을 함께** 고르세요 (Ctrl 누르고 클릭).
- `D:\\parking\\parking-voice-assistant\\outputs\\colab\\lora_v2_results.zip` (2차 학습 결과, 어댑터 포함)
- `D:\\parking\\parking-voice-assistant\\colab_bundle_v2.zip` (평가 문제, 프롬프트, 채점·전처리 코드)
"""
    ),
    code(
        """
import sys
import zipfile
from pathlib import Path

from google.colab import files

uploaded = files.upload()
for name in uploaded:
    target = "lora_v2" if "lora_v2" in name else "."
    with zipfile.ZipFile(name) as z:
        z.extractall(target)
    print("압축 해제:", name, "→", target)

ADAPTER_DIR = Path("lora_v2/gemma3-270m-lora-v2")
assert (ADAPTER_DIR / "adapter_model.safetensors").exists(), "lora_v2_results.zip 을 올렸는지 확인하세요."
assert Path("src/parking_assistant/prompt.py").exists(), "colab_bundle_v2.zip 을 올렸는지 확인하세요."

sys.path.insert(0, "src")
from parking_assistant.korean_numbers import preprocess_transcript
from parking_assistant.postprocess import postprocess_query
from parking_assistant.prompt import SYSTEM_PROMPT
from parking_assistant.scoring import evaluate_dataset

print("어댑터·채점 모듈 준비 완료")
"""
    ),
    md(
        """
## 4. 원래 모델 + LoRA v2 병합 → 비공개 저장소에 올리기
변환 스크립트가 허깅페이스 저장소 이름으로 모델을 받기 때문에, 병합본을 먼저 **비공개**로 올립니다.
"""
    ),
    code(
        """
import torch
from huggingface_hub import create_repo
from peft import PeftModel
from transformers import AutoModelForCausalLM, AutoTokenizer, GenerationConfig

BASE_MODEL = "google/gemma-3-270m-it"
MERGED_REPO = f"{HF_USER}/parking-gemma-270m-v2"  # 비공개
MERGED_DIR = Path("merged")

base = AutoModelForCausalLM.from_pretrained(BASE_MODEL, torch_dtype=torch.float32)
merged = PeftModel.from_pretrained(base, str(ADAPTER_DIR)).merge_and_unload()
tokenizer = AutoTokenizer.from_pretrained(BASE_MODEL)
generation_config = GenerationConfig.from_pretrained(BASE_MODEL)

merged.save_pretrained(MERGED_DIR)
tokenizer.save_pretrained(MERGED_DIR)
generation_config.save_pretrained(MERGED_DIR)

create_repo(MERGED_REPO, private=True, exist_ok=True)
merged.push_to_hub(MERGED_REPO, private=True)
tokenizer.push_to_hub(MERGED_REPO, private=True)
generation_config.push_to_hub(MERGED_REPO)
print("병합본 업로드 (비공개):", MERGED_REPO)
"""
    ),
    md("### 4-1. 병합본 빠른 확인 (PyTorch, 3문항) — 이 출력이 아래 ONNX 출력과 같아야 정상"),
    code(
        """
QUICK = ["강남역 근처 시간당 3천원 이하 공영주차장 찾아줘", "3번으로 안내해줘", "경차 할인 돼?"]


def build_messages(query: str) -> list[dict]:
    \"\"\"학습 때와 같은 형식: 지시문 + 빈 줄 + '질문: ' + 숫자 전처리한 질문.\"\"\"
    return [{"role": "user", "content": f"{SYSTEM_PROMPT}\\n\\n질문: {preprocess_transcript(query)}"}]


merged.eval()
torch_quick = {}
for q in QUICK:
    enc = tokenizer.apply_chat_template(build_messages(q), add_generation_prompt=True, return_dict=True, return_tensors="pt")
    with torch.no_grad():
        out = merged.generate(**enc, max_new_tokens=64, do_sample=False)
    torch_quick[q] = tokenizer.decode(out[0][enc["input_ids"].shape[1]:], skip_special_tokens=True).strip()
    print(q, "→", torch_quick[q])
"""
    ),
    md(
        """
## 5. ONNX 변환 (Google 공식 노트북과 같은 방법)
fp32(원본 정밀도), q4(4bit, 폰 CPU용), q4f16(4bit+16bit, WebGPU용) 세 가지를 만듭니다. 약 5~10분.
"""
    ),
    code(
        """
!wget -q https://gist.githubusercontent.com/xenova/a219dbf3c7da7edd5dbb05f92410d7bd/raw/45f4c5a5227c1123efebe1e36d060672ee685a8e/build_gemma.py

ONNX_DIR = Path("/content/parking-gemma-270m-v2-onnx")
!python build_gemma.py --model_name {MERGED_REPO} --output {ONNX_DIR} -p fp32 q4 q4f16

# transformers.js 가 같이 읽는 파일이 빠졌으면 병합본에서 복사
import shutil

for name in ["config.json", "generation_config.json", "tokenizer.json", "tokenizer_config.json",
             "special_tokens_map.json", "chat_template.jinja", "tokenizer.model"]:
    if (MERGED_DIR / name).exists() and not (ONNX_DIR / name).exists():
        shutil.copy(MERGED_DIR / name, ONNX_DIR / name)

print("만들어진 파일 (MB):")
for p in sorted(ONNX_DIR.rglob("*")):
    if p.is_file():
        print(f"  {p.relative_to(ONNX_DIR)}  {p.stat().st_size / 1e6:.1f}")
"""
    ),
    md(
        """
## 6. ONNX 모델로 다시 채점
Google 공식 노트북의 생성 루프를 함수로 만든 것입니다. ONNX Runtime **CPU** 에서 돌립니다.
- 시간은 Colab CPU 기준입니다 (폰 브라우저 속도는 내일 따로 잽니다).
- fp32 는 PyTorch 결과와 거의 같아야 정상이고, q4 는 압축 때문에 조금 떨어질 수 있습니다.
"""
    ),
    code(
        """
import json
import time

import numpy as np
from transformers import AutoConfig

config = AutoConfig.from_pretrained(ONNX_DIR)
onnx_tokenizer = AutoTokenizer.from_pretrained(ONNX_DIR)
gen_cfg = GenerationConfig.from_pretrained(ONNX_DIR)
EOS_IDS = gen_cfg.eos_token_id if isinstance(gen_cfg.eos_token_id, list) else [gen_cfg.eos_token_id]
print("종료 토큰:", EOS_IDS)


def onnx_generate(session, query: str, max_new_tokens: int = 64) -> str:
    \"\"\"ONNX 디코더로 탐욕적 생성 (KV 캐시 사용). Google 공식 노트북 루프와 같은 방식.\"\"\"
    enc = onnx_tokenizer.apply_chat_template(
        build_messages(query), add_generation_prompt=True, tokenize=True, return_dict=True, return_tensors="np"
    )
    input_ids = enc["input_ids"].astype(np.int64)
    attention_mask = enc["attention_mask"].astype(np.int64)
    past = {
        f"past_key_values.{layer}.{kv}": np.zeros(
            [1, config.num_key_value_heads, 0, config.head_dim], dtype=np.float32
        )
        for layer in range(config.num_hidden_layers)
        for kv in ("key", "value")
    }
    position_ids = np.arange(input_ids.shape[-1], dtype=np.int64)[None, :]
    generated: list[int] = []
    for _ in range(max_new_tokens):
        logits, *present = session.run(
            None, dict(input_ids=input_ids, attention_mask=attention_mask, position_ids=position_ids, **past)
        )
        next_id = int(logits[0, -1].argmax())
        if next_id in EOS_IDS:
            break
        generated.append(next_id)
        input_ids = np.array([[next_id]], dtype=np.int64)
        attention_mask = np.concatenate([attention_mask, np.ones((1, 1), dtype=np.int64)], axis=-1)
        position_ids = position_ids[:, -1:] + 1
        for key, value in zip(past, present):
            past[key] = value
    return onnx_tokenizer.decode(generated, skip_special_tokens=True).strip()


with open("eval/testset.jsonl", encoding="utf-8") as f:
    test_samples = [json.loads(line) for line in f if line.strip()]

onnx_results = {}
for variant in ["model.onnx", "model_q4.onnx"]:
    session = onnxruntime.InferenceSession(str(ONNX_DIR / "onnx" / variant), providers=["CPUExecutionProvider"])
    print(f"\\n=== {variant} 빠른 확인 (PyTorch 와 비교) ===")
    for q in QUICK:
        out = onnx_generate(session, q)
        same = "같음" if out == torch_quick[q] else "다름"
        print(f"[{same}] {q} → {out}")

    preds, latencies = [], []
    t0 = time.time()
    for s in test_samples:
        t = time.perf_counter()
        preds.append(onnx_generate(session, s["query"]))
        latencies.append(time.perf_counter() - t)
    name = "gemma270m_v2_onnx_" + ("fp32" if variant == "model.onnx" else "q4")
    result = evaluate_dataset(test_samples, preds, extractor_name=name, latencies=latencies,
                              postprocess_fn=postprocess_query)
    result["elapsed_seconds"] = round(time.time() - t0, 1)
    result["timing_note"] = "Colab CPU · ONNX Runtime 기준, 폰 속도 아님"
    onnx_results[name] = result
    print(f"{name}: 완전 일치 {result['exact_match']:.3f}, JSON {result['json_valid_rate']:.3f}, "
          f"지역 {result['area_acc']:.3f}, 평균 {result['latency_avg_s']:.2f}초/문항")

print("\\n비교: PyTorch(GPU) 2차 = 완전 일치 0.672")
"""
    ),
    md("## 7. 결과 내려받기 (채점 결과 + 파일 크기 기록)"),
    code(
        """
Path("onnx_eval").mkdir(exist_ok=True)
for name, result in onnx_results.items():
    Path(f"onnx_eval/{name}.json").write_text(json.dumps(result, ensure_ascii=False, indent=2), encoding="utf-8")
sizes = {str(p.relative_to(ONNX_DIR)): round(p.stat().st_size / 1e6, 1) for p in ONNX_DIR.rglob("*") if p.is_file()}
Path("onnx_eval/file_sizes_mb.json").write_text(json.dumps(sizes, ensure_ascii=False, indent=2), encoding="utf-8")
Path("onnx_eval/quick_check.json").write_text(json.dumps(torch_quick, ensure_ascii=False, indent=2), encoding="utf-8")

with zipfile.ZipFile("onnx_results.zip", "w", zipfile.ZIP_DEFLATED) as z:
    for p in Path("onnx_eval").iterdir():
        z.write(p, arcname=p.name)
files.download("onnx_results.zip")
"""
    ),
    md(
        """
## 8. ONNX 모델을 공개 저장소에 올리기
폰 브라우저가 로그인 없이 내려받아야 해서 **공개**로 올립니다. (나중에 허깅페이스 설정에서 비공개로 바꿀 수 있음)
Gemma 라이선스에 따라 파생 모델에는 Gemma 이용 약관이 그대로 적용됩니다.
"""
    ),
    code(
        """
from huggingface_hub import upload_folder

ONNX_REPO = f"{HF_USER}/parking-gemma-270m-v2-onnx"
create_repo(ONNX_REPO, private=False, exist_ok=True)
(ONNX_DIR / "README.md").write_text(
    "---\\nlicense: gemma\\nbase_model: google/gemma-3-270m-it\\nlibrary_name: transformers.js\\n---\\n"
    "# parking-gemma-270m-v2-onnx\\n\\n운전자 음성 질문 → 주차장 검색 조건 JSON 추출용 LoRA 튜닝 모델 (ONNX, transformers.js).\\n"
    "Gemma 이용 약관(https://ai.google.dev/gemma/terms)이 적용됩니다.\\n",
    encoding="utf-8",
)
upload_folder(folder_path=str(ONNX_DIR), repo_id=ONNX_REPO, repo_type="model",
              commit_message="LoRA v2 ONNX (fp32, q4, q4f16)")
print("공개 업로드 완료: https://huggingface.co/" + ONNX_REPO)
print("앱에서 쓸 이름:", ONNX_REPO)
"""
    ),
]


def build() -> None:
    """노트북 파일을 쓴다."""
    nb = {
        "cells": CELLS,
        "metadata": {
            "colab": {"provenance": []},
            "kernelspec": {"display_name": "Python 3", "name": "python3"},
            "language_info": {"name": "python"},
        },
        "nbformat": 4,
        "nbformat_minor": 0,
    }
    OUT_PATH.parent.mkdir(parents=True, exist_ok=True)
    OUT_PATH.write_text(json.dumps(nb, ensure_ascii=False, indent=1), encoding="utf-8")
    print(f"노트북 생성: {OUT_PATH}")


if __name__ == "__main__":
    build()
