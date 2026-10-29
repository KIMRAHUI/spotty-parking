"""Colab Gemma-3-270m LoRA 학습 노트북(.ipynb) 생성 스크립트.

v1 (02_lora_gemma270m.ipynb) 및 v2 (03_lora_gemma270m_v2.ipynb) 노트북을 생성한다.
"""

from __future__ import annotations

import argparse
import json
from pathlib import Path
from typing import Any


def _md_cell(source: str) -> dict[str, Any]:
    return {
        "cell_type": "markdown",
        "metadata": {},
        "source": [line + "\n" for line in source.strip().splitlines()],
    }


def _code_cell(source: str) -> dict[str, Any]:
    return {
        "cell_type": "code",
        "execution_count": None,
        "metadata": {},
        "outputs": [],
        "source": [line + "\n" for line in source.strip().splitlines()],
    }


def build_notebook_v1() -> dict[str, Any]:
    """v1 LoRA 학습 노트북 생성 (전체 13개 필드 고정 출력)."""
    cells: list[dict[str, Any]] = []

    cells.append(
        _md_cell(
            """# 🚗 주차 음성 비서: Gemma-3-270m-it LoRA 파인튜닝 (Google Colab T4)

이 노트북은 운전자의 구어체 주차 질문을 13개 필드의 구조화된 JSON 조건으로 변환하는 **Gemma-3-270m-it** 경량 모델의 파인튜닝(LoRA) 파이프라인입니다.

### 실행 환경 및 원칙
- **GPU**: Colab 무료 티어 **T4 GPU** (런타임 > 런타임 유형 변경 > T4 GPU 선택)
- **안정적 정밀도**: Gemma-3-270m 초소형 모델의 T4 GPU 연산 시 fp16 값 넘침(overflow/NaN)을 방지하기 위해 **float32**로 로드하여 학습합니다.
- **채점 일원화**: 로컬 평가기(`evaluate.py`)와 동일한 `src/parking_assistant/scoring.py` 모듈을 import하여 동일한 정규화(Gold 기본값 채움) 및 단위(0~1 비율)로 채점합니다.
- **BOS 중복 방지**: 문자열 디코딩 후 재토큰화하지 않고 `apply_chat_template(..., return_dict=True, return_tensors="pt")`로 바로 텐서를 생성하여 BOS(`<bos>`) 중복 삽입을 원천 차단합니다."""
        )
    )

    cells.append(
        _md_cell(
            """### 1. 환경 준비 및 패키지 설치
* Colab에 기본 제공되는 PyTorch(`torch`)는 재설치하지 않고 최적화된 기본 버전을 사용합니다.
* `transformers`, `peft`, `trl`, `datasets`, `accelerate`, `pydantic` 패키지만 설치한 뒤 설치된 버전을 확인합니다."""
        )
    )
    cells.append(
        _code_cell(
            """# 필수 패키지 설치 (Colab 기본 torch 유지)
!pip install -q -U transformers peft trl datasets accelerate pydantic structlog
# Colab 기본 torchao(0.10)가 최신 peft 와 충돌해 LoRA 생성이 멈춘다 → 쓰지 않으므로 제거
!pip uninstall -y -q torchao

import accelerate
import datasets
import peft
import pydantic
import torch
import transformers
import trl

print("=== 설치된 패키지 버전 확인 ===")
print(f"PyTorch     : {torch.__version__} (CUDA Available: {torch.cuda.is_available()})")
print(f"Transformers: {transformers.__version__}")
print(f"PEFT        : {peft.__version__}")
print(f"TRL         : {trl.__version__}")
print(f"Datasets    : {datasets.__version__}")
print(f"Accelerate  : {accelerate.__version__}")
print(f"Pydantic    : {pydantic.__version__}")
if torch.cuda.is_available():
    print(f"GPU Device  : {torch.cuda.get_device_name(0)}")"""
        )
    )

    cells.append(
        _md_cell(
            """### 2. 프로젝트 데이터 번들 업로드 (`colab_bundle.zip`)
* 로컬에서 `python scripts/make_colab_bundle.py --version v1`로 생성한 `colab_bundle.zip` 파일을 업로드합니다."""
        )
    )
    cells.append(
        _code_cell(
            """import os
import zipfile

from google.colab import files

print("로컬에서 생성한 colab_bundle.zip 파일을 선택하여 업로드해주세요:")
uploaded = files.upload()

bundle_name = next(iter(uploaded.keys())) if uploaded else "colab_bundle.zip"
print(f"업로드 완료: {bundle_name}, 압축 해제를 진행합니다...")

with zipfile.ZipFile(bundle_name, "r") as zip_ref:
    zip_ref.extractall(".")

print("압축 해제 완료! 확인된 번들 파일 목록:")
for root, _, file_list in os.walk("."):
    for f in file_list:
        if f.endswith((".jsonl", ".json", ".py")) and not f.startswith("."):
            path_str = os.path.join(root, f)
            print(f"  - {path_str} ({os.path.getsize(path_str):,} bytes)")"""
        )
    )

    cells.append(
        _md_cell(
            """### 3. 공용 모듈(`prompt.py`, `schema.py`, `scoring.py`) 및 베이스라인 로드
* 지시문이나 Pydantic 스키마를 노트북에 복사해 정의하지 않고, 번들에서 압축 해제된 `src/parking_assistant` 모듈에서 직접 import하여 사용합니다."""
        )
    )
    cells.append(
        _code_cell(
            """import json
import sys
from pathlib import Path

sys.path.insert(0, "src")

from parking_assistant.prompt import SYSTEM_PROMPT
from parking_assistant.schema import ParkingQuery
from parking_assistant.scoring import evaluate_dataset, parse_llm_json

print("=== [모듈 로드 완료] ===")
print(f"ParkingQuery 필드 수: {len(ParkingQuery.model_fields)}개")
print("공용 시스템 프롬프트:\\n", SYSTEM_PROMPT)
print("-" * 50)

baseline_path = Path("eval/results/rule_baseline.json")
if baseline_path.exists():
    rule_baseline = json.loads(baseline_path.read_text(encoding="utf-8"))
    print("=== [정규식 베이스라인 성능 (rule_baseline.json)] ===")
    print(f"  - exact_match    : {rule_baseline.get('exact_match', 0):.3f}")
    print(f"  - field_acc      : {rule_baseline.get('field_acc', 0):.3f}")
    print(f"  - area_acc       : {rule_baseline.get('area_acc', 0):.3f}")
    print(f"  - json_valid_rate: {rule_baseline.get('json_valid_rate', 1.0):.3f}")
else:
    rule_baseline = {}
    print("경고: rule_baseline.json 파일을 찾을 수 없습니다.")"""
        )
    )

    cells.append(
        _md_cell(
            """### 4. Hugging Face 인증
* Gemma 3 가중치는 Hugging Face 이용 동의가 필요합니다."""
        )
    )
    cells.append(
        _code_cell(
            """from google.colab import userdata
from huggingface_hub import login

try:
    hf_token = userdata.get("HF_TOKEN")
    login(token=hf_token)
    print("Hugging Face 보안 비밀(HF_TOKEN) 로그인 성공!")
except (AttributeError, KeyError, RuntimeError, ValueError):
    print("보안 비밀에서 HF_TOKEN을 읽지 못했습니다. 직접 입력해주세요:")
    login()"""
        )
    )

    cells.append(_md_cell("""### 5. 베이스 모델 및 토크나이저 로드 (float32)"""))
    cells.append(
        _code_cell(
            """import torch
from transformers import AutoModelForCausalLM, AutoTokenizer

MODEL_ID = "google/gemma-3-270m-it"
print(f"모델 및 토크나이저 로드 시작: {MODEL_ID}")

tokenizer = AutoTokenizer.from_pretrained(MODEL_ID)
if tokenizer.pad_token is None:
    tokenizer.pad_token = tokenizer.eos_token

model = AutoModelForCausalLM.from_pretrained(
    MODEL_ID,
    torch_dtype=torch.float32,
    device_map="auto",
)
model.eval()

print("Gemma-3-270m-it 모델 로드 완료 (float32 정밀도)!")"""
        )
    )

    cells.append(_md_cell("""### 6. 학습 데이터 토큰 길이 검증 및 잘림 방지"""))
    cells.append(
        _code_cell(
            """import json

import numpy as np

MAX_LENGTH = 512

with open("data/sft/train.jsonl", encoding="utf-8") as f:
    train_lines = [json.loads(line) for line in f if line.strip()]

total_lengths = []
completion_lengths = []

for row in train_lines:
    full_chat = [
        {"role": "user", "content": row["prompt"]},
        {"role": "assistant", "content": row["completion"]},
    ]
    full_tokens = tokenizer.apply_chat_template(full_chat, tokenize=True)
    comp_tokens = tokenizer.encode(row["completion"], add_special_tokens=False)

    total_lengths.append(len(full_tokens))
    completion_lengths.append(len(comp_tokens))

max_len = int(np.max(total_lengths))
avg_len = float(np.mean(total_lengths))
p99_len = float(np.percentile(total_lengths, 99))
comp_max = int(np.max(completion_lengths))

EVAL_MAX_NEW_TOKENS = max(160, comp_max + 32)

print("=== [학습 데이터 토큰 길이 통계] ===")
print(f"  - 총 샘플 수       : {len(total_lengths):,}개")
print(f"  - 전체 토큰 최대   : {max_len} 토큰 (설정 한도: {MAX_LENGTH})")
print(f"  - 전체 토큰 평균   : {avg_len:.1f} 토큰")
print(f"  - 전체 토큰 99% (P99): {p99_len:.1f} 토큰")
print(f"  - Completion 최대  : {comp_max} 토큰")
print(f"  - 평가 max_new_tokens: {EVAL_MAX_NEW_TOKENS} (completion_max + 32)")

over_count = sum(1 for length in total_lengths if length > MAX_LENGTH)
if over_count > 0:
    msg = f"경고: {over_count}개 샘플이 max_length({MAX_LENGTH})를 초과합니다!"
    raise ValueError(msg)
print(f"검증 통과: max_length({MAX_LENGTH})를 초과하는 샘플이 0개입니다.")"""
        )
    )

    cells.append(_md_cell("""### 7. [빠른 확인] 파인튜닝 전 베이스 모델 생성 출력 (3문항)"""))
    cells.append(
        _code_cell(
            """QUICK_CHECK_QUERIES = [
    "강남역 근처 시간당 3천원 이하 공영주차장 찾아줘",
    "3번으로 안내해줘",
    "경차 할인 돼?",
]

print("=== [튜닝 전 베이스 모델 빠른 확인 (3문항)] ===")
for i, q in enumerate(QUICK_CHECK_QUERIES, 1):
    prompt_content = f"{SYSTEM_PROMPT}\\n\\n질문: {q}"
    inputs = tokenizer.apply_chat_template(
        [{"role": "user", "content": prompt_content}],
        add_generation_prompt=True,
        return_dict=True,
        return_tensors="pt",
    ).to(model.device)

    with torch.no_grad():
        outputs = model.generate(
            **inputs,
            max_new_tokens=EVAL_MAX_NEW_TOKENS,
            do_sample=False,
            pad_token_id=tokenizer.pad_token_id,
        )

    gen_tokens = outputs[0][inputs["input_ids"].shape[1] :]
    raw_pred = tokenizer.decode(gen_tokens, skip_special_tokens=True)
    parsed_query, is_valid = parse_llm_json(raw_pred)

    print(f"\\n[질문 {i}]: {q}")
    print(f"  - 모델 출력: {raw_pred.strip()}")
    print(f"  - JSON 파싱: {'성공' if is_valid else '실패'}")
    if is_valid and parsed_query:
        print(f"  - 추출 객체: {parsed_query.model_dump(exclude_defaults=True)}")"""
        )
    )

    cells.append(_md_cell("""### 8. 파인튜닝 전 베이스 모델 전체 평가 (Zero-shot)"""))
    cells.append(
        _code_cell(
            """import time

Path("outputs/eval").mkdir(parents=True, exist_ok=True)

with open("eval/testset.jsonl", encoding="utf-8") as f:
    test_samples = [json.loads(line) for line in f if line.strip()]

print(f"베이스 모델 전체 평가 시작 (총 {len(test_samples)}문항)...")
t0 = time.time()
base_preds = []
base_latencies = []

for sample in test_samples:
    prompt_content = f"{SYSTEM_PROMPT}\\n\\n질문: {sample['query']}"
    inputs = tokenizer.apply_chat_template(
        [{"role": "user", "content": prompt_content}],
        add_generation_prompt=True,
        return_dict=True,
        return_tensors="pt",
    ).to(model.device)

    item_t0 = time.perf_counter()
    with torch.no_grad():
        outputs = model.generate(
            **inputs,
            max_new_tokens=EVAL_MAX_NEW_TOKENS,
            do_sample=False,
            pad_token_id=tokenizer.pad_token_id,
        )
    base_latencies.append(time.perf_counter() - item_t0)

    gen_tokens = outputs[0][inputs["input_ids"].shape[1] :]
    raw_pred = tokenizer.decode(gen_tokens, skip_special_tokens=True)
    base_preds.append(raw_pred)

base_eval_result = evaluate_dataset(
    test_samples=test_samples,
    raw_predictions=base_preds,
    extractor_name="gemma3-270m-base",
    latencies=base_latencies,
)
base_elapsed = round(time.time() - t0, 2)
base_eval_result["elapsed_seconds"] = base_elapsed
base_eval_result["timing_note"] = "Colab GPU 기준, 폰 속도 아님"

with open("outputs/eval/gemma270m_base.json", "w", encoding="utf-8") as f:
    json.dump(base_eval_result, f, ensure_ascii=False, indent=2)

print(f"베이스 모델 평가 완료 (소요 시간: {base_elapsed}초 — Colab GPU 기준, 폰 속도 아님)")
print(f"  - json_valid_rate: {base_eval_result['json_valid_rate']:.3f}")
print(f"  - exact_match    : {base_eval_result['exact_match']:.3f}")
print(f"  - field_acc      : {base_eval_result['field_acc']:.3f}")
print(f"  - area_acc       : {base_eval_result['area_acc']:.3f}")"""
        )
    )

    cells.append(_md_cell("""### 9. 학습 데이터셋 로드 및 대화형 포맷 변환"""))
    cells.append(
        _code_cell(
            """from datasets import load_dataset

train_dataset = load_dataset("json", data_files="data/sft/train.jsonl", split="train")
val_dataset = load_dataset("json", data_files="data/sft/val.jsonl", split="train")

def to_conversational(example):
    return {
        "prompt": [{"role": "user", "content": example["prompt"]}],
        "completion": [{"role": "assistant", "content": example["completion"]}],
    }

train_formatted = train_dataset.map(to_conversational, remove_columns=["messages"])
val_formatted = val_dataset.map(to_conversational, remove_columns=["messages"])

print(f"학습셋 샘플 수: {len(train_formatted):,}건")
print(f"검증셋 샘플 수: {len(val_formatted):,}건")"""
        )
    )

    cells.append(_md_cell("""### 10. LoRA 어댑터 설정 및 최신 TRL SFTTrainer 실행"""))
    cells.append(
        _code_cell(
            """from peft import LoraConfig
from trl import SFTConfig, SFTTrainer

peft_config = LoraConfig(
    r=16,
    lora_alpha=32,
    lora_dropout=0.05,
    target_modules=["q_proj", "k_proj", "v_proj", "o_proj"],
    bias="none",
    task_type="CAUSAL_LM",
)

sft_config = SFTConfig(
    output_dir="outputs/checkpoints",
    learning_rate=2e-4,
    num_train_epochs=3,
    per_device_train_batch_size=16,
    gradient_accumulation_steps=1,
    fp16=False,
    bf16=False,
    max_length=MAX_LENGTH,
    logging_steps=20,
    save_strategy="epoch",
    eval_strategy="epoch",
    report_to="none",
)

trainer = SFTTrainer(
    model=model,
    args=sft_config,
    train_dataset=train_formatted,
    eval_dataset=val_formatted,
    processing_class=tokenizer,
    peft_config=peft_config,
)

print("LoRA 파인튜닝 학습을 시작합니다...")
train_result = trainer.train()
print("LoRA 학습 완료!")"""
        )
    )

    cells.append(_md_cell("""### 11. 학습된 LoRA 어댑터 및 손실 로그 저장"""))
    cells.append(
        _code_cell(
            """import json

adapter_dir = "outputs/gemma3-270m-lora"
trainer.model.save_pretrained(adapter_dir)
tokenizer.save_pretrained(adapter_dir)
print(f"LoRA 어댑터 가중치 저장 완료: {adapter_dir}")

train_loss_history = [
    log_entry for log_entry in trainer.state.log_history if "loss" in log_entry
]
with open("outputs/train_loss.json", "w", encoding="utf-8") as f:
    json.dump(train_loss_history, f, ensure_ascii=False, indent=2)
print("학습 손실 로그 저장 완료: outputs/train_loss.json")"""
        )
    )

    cells.append(_md_cell("""### 12. [빠른 확인] 파인튜닝 후 LoRA 모델 생성 출력 (3문항 비교)"""))
    cells.append(
        _code_cell(
            """print("=== [튜닝 후 LoRA 모델 빠른 확인 (3문항)] ===")
for i, q in enumerate(QUICK_CHECK_QUERIES, 1):
    prompt_content = f"{SYSTEM_PROMPT}\\n\\n질문: {q}"
    inputs = tokenizer.apply_chat_template(
        [{"role": "user", "content": prompt_content}],
        add_generation_prompt=True,
        return_dict=True,
        return_tensors="pt",
    ).to(trainer.model.device)

    with torch.no_grad():
        outputs = trainer.model.generate(
            **inputs,
            max_new_tokens=EVAL_MAX_NEW_TOKENS,
            do_sample=False,
            pad_token_id=tokenizer.pad_token_id,
        )

    gen_tokens = outputs[0][inputs["input_ids"].shape[1] :]
    raw_pred = tokenizer.decode(gen_tokens, skip_special_tokens=True)
    parsed_query, is_valid = parse_llm_json(raw_pred)

    print(f"\\n[질문 {i}]: {q}")
    print(f"  - 모델 출력: {raw_pred.strip()}")
    print(f"  - JSON 파싱: {'성공' if is_valid else '실패'}")
    if is_valid and parsed_query:
        print(f"  - 추출 객체: {parsed_query.model_dump(exclude_defaults=True)}")"""
        )
    )

    cells.append(_md_cell("""### 13. 파인튜닝 후 LoRA 모델 전체 평가 (131문항)"""))
    cells.append(
        _code_cell(
            """print(f"LoRA 모델 전체 평가 시작 (총 {len(test_samples)}문항)...")
t0 = time.time()
lora_preds = []
lora_latencies = []

for sample in test_samples:
    prompt_content = f"{SYSTEM_PROMPT}\\n\\n질문: {sample['query']}"
    inputs = tokenizer.apply_chat_template(
        [{"role": "user", "content": prompt_content}],
        add_generation_prompt=True,
        return_dict=True,
        return_tensors="pt",
    ).to(trainer.model.device)

    item_t0 = time.perf_counter()
    with torch.no_grad():
        outputs = trainer.model.generate(
            **inputs,
            max_new_tokens=EVAL_MAX_NEW_TOKENS,
            do_sample=False,
            pad_token_id=tokenizer.pad_token_id,
        )
    lora_latencies.append(time.perf_counter() - item_t0)

    gen_tokens = outputs[0][inputs["input_ids"].shape[1] :]
    raw_pred = tokenizer.decode(gen_tokens, skip_special_tokens=True)
    lora_preds.append(raw_pred)

lora_eval_result = evaluate_dataset(
    test_samples=test_samples,
    raw_predictions=lora_preds,
    extractor_name="gemma3-270m-lora",
    latencies=lora_latencies,
)
lora_elapsed = round(time.time() - t0, 2)
lora_eval_result["elapsed_seconds"] = lora_elapsed
lora_eval_result["timing_note"] = "Colab GPU 기준, 폰 속도 아님"

with open("outputs/eval/gemma270m_lora.json", "w", encoding="utf-8") as f:
    json.dump(lora_eval_result, f, ensure_ascii=False, indent=2)

print(f"LoRA 모델 평가 완료 (소요 시간: {lora_elapsed}초 — Colab GPU 기준, 폰 속도 아님)")
print(f"  - json_valid_rate: {lora_eval_result['json_valid_rate']:.3f}")
print(f"  - exact_match    : {lora_eval_result['exact_match']:.3f}")
print(f"  - field_acc      : {lora_eval_result['field_acc']:.3f}")
print(f"  - area_acc       : {lora_eval_result['area_acc']:.3f}")"""
        )
    )

    cells.append(_md_cell("""### 14. 3자 성능 비교표 (정규식 vs Gemma 베이스 vs Gemma LoRA)"""))
    cells.append(
        _code_cell(
            """rule_jv = rule_baseline.get("json_valid_rate", 1.0)
rule_em = rule_baseline.get("exact_match", 0.0)
rule_fa = rule_baseline.get("field_acc", 0.0)
rule_aa = rule_baseline.get("area_acc", 0.0)

print("=" * 70)
print(f"{'모델 / 추출기':<22} | {'json_valid':<10} | {'exact_match':<12} | {'field_acc':<10} | {'area_acc':<10}")
print("-" * 70)
print(f"{'정규식 베이스라인':<22} | {rule_jv:>10.3f} | {rule_em:>12.3f} | {rule_fa:>10.3f} | {rule_aa:>10.3f}")
print(f"{'Gemma-3-270m (Base)':<20} | {base_eval_result['json_valid_rate']:>10.3f} | {base_eval_result['exact_match']:>12.3f} | {base_eval_result['field_acc']:>10.3f} | {base_eval_result['area_acc']:>10.3f}")
print(f"{'Gemma-3-270m (LoRA)':<20} | {lora_eval_result['json_valid_rate']:>10.3f} | {lora_eval_result['exact_match']:>12.3f} | {lora_eval_result['field_acc']:>10.3f} | {lora_eval_result['area_acc']:>10.3f}")
print("=" * 70)
print(f"* 소요 시간: Base {base_eval_result['elapsed_seconds']}초, LoRA {lora_eval_result['elapsed_seconds']}초 ({lora_eval_result['timing_note']})\\n")

all_tags = sorted(set(rule_baseline.get("by_tag", {}).keys()) | set(lora_eval_result.get("by_tag", {}).keys()))

print("=" * 65)
print(f"{'태그 (Tag)':<16} | {'정규식 (Rule)':<14} | {'Gemma Base':<14} | {'Gemma LoRA':<14}")
print("-" * 65)
for t in all_tags:
    r_val = rule_baseline.get("by_tag", {}).get(t, "-")
    b_val = base_eval_result.get("by_tag", {}).get(t, "-")
    l_val = lora_eval_result.get("by_tag", {}).get(t, "-")
    print(f"{t:<16} | {r_val:>14} | {b_val:>14} | {l_val:>14}")
print("=" * 65)"""
        )
    )

    cells.append(_md_cell("""### 15. 결과 번들 다운로드 (`lora_results.zip`)"""))
    cells.append(
        _code_cell(
            """import zipfile
from pathlib import Path

from google.colab import files

output_zip = "lora_results.zip"
print(f"결과 번들 압축 생성 시작: {output_zip}")

with zipfile.ZipFile(output_zip, "w", zipfile.ZIP_DEFLATED) as zipf:
    for eval_file in ["outputs/eval/gemma270m_base.json", "outputs/eval/gemma270m_lora.json"]:
        if Path(eval_file).exists():
            zipf.write(eval_file, arcname=Path(eval_file).name)
            print(f"  + {eval_file}")

    if Path("outputs/train_loss.json").exists():
        zipf.write("outputs/train_loss.json", arcname="train_loss.json")
        print("  + outputs/train_loss.json")

    adapter_path = Path("outputs/gemma3-270m-lora")
    if adapter_path.exists():
        for file in adapter_path.rglob("*"):
            if file.is_file():
                arc_name = f"gemma3-270m-lora/{file.relative_to(adapter_path)}"
                zipf.write(file, arcname=arc_name)
        print("  + outputs/gemma3-270m-lora/ (어댑터 가중치 전체)")

print("압축 완료! 브라우저 다운로드를 실행합니다...")
files.download(output_zip)"""
        )
    )

    return {
        "cells": cells,
        "metadata": {
            "accelerator": "GPU",
            "colab": {"gpuType": "T4", "provenance": []},
            "language_info": {"name": "python"},
        },
        "nbformat": 4,
        "nbformat_minor": 0,
    }


def build_notebook_v2() -> dict[str, Any]:
    """v2 LoRA 학습 노트북 생성 (컴팩트 JSON + 전/후처리 + 지명별칭 + 지연시간 단축)."""
    cells: list[dict[str, Any]] = []

    # Header
    cells.append(
        _md_cell(
            """# 🚗 주차 음성 비서: Gemma-3-270m-it LoRA v2 (Google Colab T4)

이 노트북은 운전자의 구어체 주차 질문을 컴팩트 JSON 조건으로 변환하는 **Gemma-3-270m-it** 경량 모델의 **v2 파인튜닝 파이프라인**입니다.

### v2 핵심 개선점 및 변경 사항
1. **컴팩트 JSON 출력**: 기본값(null, false) 필드를 생략하여 생성 토큰 수를 1/3(약 70자)로 축소 $\\rightarrow$ **GPU 토큰 생성 시간 3~4배 대폭 단축**.
2. **지명 별칭 및 구어체 다양화**: '홍대', '코엑스', '가로수길' 등 지명 별칭 매핑 및 '30분에 1000원', '밤새', '빈자리 남아있어' 등 운전자 실질 구어체 집중 강화.
3. **전처리 / 후처리 일체형 평가**: 모델 입력 전 한글 숫자/시간당 요금 환산(`preprocess_transcript`)과 모델 출력 후 지명 자모 보정(`postprocess_query`) 자동 결합.
4. **검증 손실 추적 및 안정적 저장**: 매 에폭(`eval_strategy="epoch"`)마다 `eval_loss`를 측정하여 `train_loss.json`에 함께 기록.
5. **결과 자동 다운로드 및 다자 비교**: 학습 직후 어댑터와 손실, v2 평가 결과를 즉시 `lora_v2_results.zip`으로 다운로드하며, v1 결과와 생성 속도를 나란히 비교."""
        )
    )

    # Cell 1: Environment & Package Install (NO torch install, uninstall torchao)
    cells.append(
        _md_cell(
            """### 1. 환경 준비 및 패키지 설치
* Colab에 기본 제공되는 PyTorch(`torch`)는 재설치하지 않고 최적화된 기본 버전을 사용합니다.
* `transformers`, `peft`, `trl`, `datasets`, `accelerate`, `pydantic` 패키지만 설치합니다."""
        )
    )
    cells.append(
        _code_cell(
            """# 필수 패키지 설치 (Colab 기본 torch 유지)
!pip install -q -U transformers peft trl datasets accelerate pydantic structlog
# Colab 기본 torchao(0.10) 충돌 방지용 제거
!pip uninstall -y -q torchao

import accelerate
import datasets
import peft
import pydantic
import torch
import transformers
import trl

print("=== 설치된 패키지 버전 확인 ===")
print(f"PyTorch     : {torch.__version__} (CUDA Available: {torch.cuda.is_available()})")
print(f"Transformers: {transformers.__version__}")
print(f"PEFT        : {peft.__version__}")
print(f"TRL         : {trl.__version__}")
print(f"Datasets    : {datasets.__version__}")
print(f"Accelerate  : {accelerate.__version__}")
print(f"Pydantic    : {pydantic.__version__}")
if torch.cuda.is_available():
    print(f"GPU Device  : {torch.cuda.get_device_name(0)}")"""
        )
    )

    # Cell 2: File Upload (colab_bundle_v2.zip)
    cells.append(
        _md_cell(
            """### 2. 프로젝트 v2 데이터 번들 업로드 (`colab_bundle_v2.zip`)
* 로컬에서 `python scripts/make_colab_bundle.py --version v2`로 생성한 `colab_bundle_v2.zip` 파일을 업로드합니다."""
        )
    )
    cells.append(
        _code_cell(
            """import os
import zipfile

from google.colab import files

print("로컬에서 생성한 colab_bundle_v2.zip 파일을 선택하여 업로드해주세요:")
uploaded = files.upload()

bundle_name = next(iter(uploaded.keys())) if uploaded else "colab_bundle_v2.zip"
print(f"업로드 완료: {bundle_name}, 압축 해제를 진행합니다...")

with zipfile.ZipFile(bundle_name, "r") as zip_ref:
    zip_ref.extractall(".")

print("압축 해제 완료! 확인된 번들 파일 목록:")
for root, _, file_list in os.walk("."):
    for f in file_list:
        if f.endswith((".jsonl", ".json", ".py")) and not f.startswith("."):
            path_str = os.path.join(root, f)
            print(f"  - {path_str} ({os.path.getsize(path_str):,} bytes)")"""
        )
    )

    # Cell 3: Modules and Previous Results Loading
    cells.append(
        _md_cell(
            """### 3. 공용 모듈 로드 및 베이스라인 / v1 결과 확인
* `src/parking_assistant`의 공용 프롬프트, 채점 모듈, 한글 숫자 전처리기(`preprocess_transcript`), 지명 보정 후처리기(`postprocess_query`)를 로드합니다.
* 정규식 베이스라인(`rule_baseline.json`) 및 v1 LoRA 결과(`gemma270m_lora.json`, `gemma270m_lora_post.json`)를 함께 로드하여 비교 기반을 준비합니다."""
        )
    )
    cells.append(
        _code_cell(
            """import json
import sys
from pathlib import Path

# src 경로를 sys.path 최상단에 추가
sys.path.insert(0, "src")

from parking_assistant.korean_numbers import preprocess_transcript
from parking_assistant.postprocess import postprocess_query
from parking_assistant.prompt import SYSTEM_PROMPT
from parking_assistant.scoring import evaluate_dataset, parse_llm_json

print("=== [v2 공용 모듈 로드 완료] ===")
print("v2 컴팩트 시스템 프롬프트:\\n", SYSTEM_PROMPT)
print("-" * 50)

# 이전 결과 로드 (비교용)
rule_baseline = {}
if Path("eval/results/rule_baseline.json").exists():
    rule_baseline = json.loads(Path("eval/results/rule_baseline.json").read_text(encoding="utf-8"))
    print(f"정규식 베이스라인 (v2 전/후처리 반영): exact_match = {rule_baseline.get('exact_match'):.3f}")

lora_v1_raw = {}
if Path("outputs/colab/gemma270m_lora.json").exists():
    lora_v1_raw = json.loads(Path("outputs/colab/gemma270m_lora.json").read_text(encoding="utf-8"))
    print(f"1차 Colab LoRA (v1 원본 실측): exact_match = {lora_v1_raw.get('exact_match'):.3f}")

lora_v1_post = {}
if Path("eval/results/gemma270m_lora_post.json").exists():
    lora_v1_post = json.loads(Path("eval/results/gemma270m_lora_post.json").read_text(encoding="utf-8"))
    print(f"1차 Colab LoRA (v1 + 후처리 적용): exact_match = {lora_v1_post.get('exact_match'):.3f}")"""
        )
    )

    # Cell 4: Hugging Face Authentication
    cells.append(_md_cell("""### 4. Hugging Face 인증"""))
    cells.append(
        _code_cell(
            """from google.colab import userdata
from huggingface_hub import login

try:
    hf_token = userdata.get("HF_TOKEN")
    login(token=hf_token)
    print("Hugging Face 보안 비밀(HF_TOKEN) 로그인 성공!")
except (AttributeError, KeyError, RuntimeError, ValueError):
    print("보안 비밀에서 HF_TOKEN을 읽지 못했습니다. 직접 입력해주세요:")
    login()"""
        )
    )

    # Cell 5: Load Base Model & Tokenizer (float32)
    cells.append(
        _md_cell(
            """### 5. 베이스 모델 및 토크나이저 로드 (float32)
* 초소형 Gemma-3-270m 모델의 T4 GPU 연산 안정성을 위해 `torch.float32`로 로드합니다."""
        )
    )
    cells.append(
        _code_cell(
            """import torch
from transformers import AutoModelForCausalLM, AutoTokenizer

MODEL_ID = "google/gemma-3-270m-it"
print(f"모델 및 토크나이저 로드 시작: {MODEL_ID}")

tokenizer = AutoTokenizer.from_pretrained(MODEL_ID)
if tokenizer.pad_token is None:
    tokenizer.pad_token = tokenizer.eos_token

model = AutoModelForCausalLM.from_pretrained(
    MODEL_ID,
    torch_dtype=torch.float32,
    device_map="auto",
)
model.eval()

print("Gemma-3-270m-it 베이스 모델 로드 완료!")"""
        )
    )

    # Cell 6: Token Length Verification Cell (v2 Compact JSON)
    cells.append(
        _md_cell(
            """### 6. v2 학습 데이터 토큰 통계 확인 및 잘림 검증
* 컴팩트 JSON이 적용된 `data/sft-v2/train.jsonl`의 토큰 통계를 측정합니다.
* v2의 `completion` 최대 토큰 수에 맞춰 **`EVAL_MAX_NEW_TOKENS = max(64, comp_max + 32)`**로 최적화하여 불필요한 null/false 생성 지연을 제거합니다."""
        )
    )
    cells.append(
        _code_cell(
            """import json

import numpy as np

MAX_LENGTH = 512

with open("data/sft-v2/train.jsonl", encoding="utf-8") as f:
    train_lines = [json.loads(line) for line in f if line.strip()]

total_lengths = []
completion_lengths = []

for row in train_lines:
    full_chat = [
        {"role": "user", "content": row["prompt"]},
        {"role": "assistant", "content": row["completion"]},
    ]
    full_tokens = tokenizer.apply_chat_template(full_chat, tokenize=True)
    comp_tokens = tokenizer.encode(row["completion"], add_special_tokens=False)

    total_lengths.append(len(full_tokens))
    completion_lengths.append(len(comp_tokens))

max_len = int(np.max(total_lengths))
avg_len = float(np.mean(total_lengths))
p99_len = float(np.percentile(total_lengths, 99))
comp_max = int(np.max(completion_lengths))
comp_avg = float(np.mean(completion_lengths))

# v2 최적화: completion 최대 토큰 + 32 (최소 64)
EVAL_MAX_NEW_TOKENS = max(64, comp_max + 32)

print("=== [v2 학습 데이터 토큰 길이 통계] ===")
print(f"  - 총 샘플 수          : {len(total_lengths):,}개")
print(f"  - 전체 토큰 최대      : {max_len} 토큰 (설정 한도: {MAX_LENGTH})")
print(f"  - 전체 토큰 평균      : {avg_len:.1f} 토큰")
print(f"  - 전체 토큰 99% (P99) : {p99_len:.1f} 토큰")
print(f"  - Completion 평균     : {comp_avg:.1f} 토큰")
print(f"  - Completion 최대     : {comp_max} 토큰")
print(f"  - 평가 max_new_tokens : {EVAL_MAX_NEW_TOKENS} (최소 64 기준, v1의 160 대비 대폭 축소!)")

over_count = sum(1 for length in total_lengths if length > MAX_LENGTH)
if over_count > 0:
    msg = f"경고: {over_count}개 샘플이 max_length({MAX_LENGTH})를 초과합니다!"
    raise ValueError(msg)
print(f"검증 통과: max_length({MAX_LENGTH}) 초과 샘플 0개.")"""
        )
    )

    # Cell 7: Fast Check (Before Tuning - 3 Queries with Preprocessing & Postprocessing)
    cells.append(
        _md_cell(
            """### 7. [빠른 확인] 튜닝 전 베이스 모델 생성 출력 (3문항)
* 전처리(`preprocess_transcript`) $\\rightarrow$ 모델 추론 $\\rightarrow$ 후처리(`postprocess_query`) 파이프라인으로 테스트합니다."""
        )
    )
    cells.append(
        _code_cell(
            """QUICK_CHECK_QUERIES = [
    "홍대 앞 30분에 천원 이하 공영 주차장 찾아줘",
    "3번으로 안내해줘",
    "경차 할인 돼?",
]

print("=== [튜닝 전 베이스 모델 빠른 확인 (3문항)] ===")
for i, raw_q in enumerate(QUICK_CHECK_QUERIES, 1):
    cleaned_q = preprocess_transcript(raw_q)
    prompt_content = f"{SYSTEM_PROMPT}\\n\\n질문: {cleaned_q}"
    inputs = tokenizer.apply_chat_template(
        [{"role": "user", "content": prompt_content}],
        add_generation_prompt=True,
        return_dict=True,
        return_tensors="pt",
    ).to(model.device)

    with torch.no_grad():
        outputs = model.generate(
            **inputs,
            max_new_tokens=EVAL_MAX_NEW_TOKENS,
            do_sample=False,
            pad_token_id=tokenizer.pad_token_id,
        )

    gen_tokens = outputs[0][inputs["input_ids"].shape[1] :]
    raw_pred = tokenizer.decode(gen_tokens, skip_special_tokens=True)
    parsed_query, is_valid = parse_llm_json(raw_pred)
    if is_valid and parsed_query:
        parsed_query = postprocess_query(parsed_query)

    print(f"\\n[질문 {i}]: {raw_q}")
    if cleaned_q != raw_q:
        print(f"  - 전처리 질문: {cleaned_q}")
    print(f"  - 모델 출력  : {raw_pred.strip()}")
    print(f"  - JSON 파싱  : {'성공' if is_valid else '실패'}")
    if is_valid and parsed_query:
        print(f"  - 후처리 결과: {parsed_query.model_dump(exclude_defaults=True)}")"""
        )
    )

    # Cell 8: Dataset Preparation for TRL (v2 Conversational Format)
    cells.append(
        _md_cell(
            """### 8. v2 학습/검증 데이터셋 로드 및 대화형 포맷 변환
* `prompt`와 `completion`을 대화형 구조로 전달하여 TRL이 completion에만 손실을 걸도록 구성합니다."""
        )
    )
    cells.append(
        _code_cell(
            """from datasets import load_dataset

train_dataset = load_dataset("json", data_files="data/sft-v2/train.jsonl", split="train")
val_dataset = load_dataset("json", data_files="data/sft-v2/val.jsonl", split="train")

def to_conversational(example):
    # 실제 사용(평가·앱)과 똑같이 질문에 숫자 전처리를 적용해 학습·추론 입력 형식을 맞춘다
    head, sep, question = example["prompt"].rpartition("질문: ")
    prompt = head + sep + preprocess_transcript(question) if sep else example["prompt"]
    return {
        "prompt": [{"role": "user", "content": prompt}],
        "completion": [{"role": "assistant", "content": example["completion"]}],
    }

train_formatted = train_dataset.map(to_conversational, remove_columns=["messages"])
val_formatted = val_dataset.map(to_conversational, remove_columns=["messages"])

print(f"학습셋 샘플 수: {len(train_formatted):,}건")
print(f"검증셋 샘플 수: {len(val_formatted):,}건")"""
        )
    )

    # Cell 9: LoRA Setup & Modern TRL SFTTrainer with eval_loss tracking
    cells.append(
        _md_cell(
            """### 9. LoRA 어댑터 설정 및 SFTTrainer 학습 (1 Epoch마다 eval_loss 기록)
* **LoRA 하이퍼파라미터**: $r=16, \\alpha=32$, Dropout $0.05$, `q_proj, k_proj, v_proj, o_proj` 타깃.
* **검증 손실 추적**: `eval_strategy="epoch"`를 지정하여 1 에폭마다 `val_dataset` 손실을 계산하고 과적합 여부를 감시합니다."""
        )
    )
    cells.append(
        _code_cell(
            """from peft import LoraConfig
from trl import SFTConfig, SFTTrainer

peft_config = LoraConfig(
    r=16,
    lora_alpha=32,
    lora_dropout=0.05,
    target_modules=["q_proj", "k_proj", "v_proj", "o_proj"],
    bias="none",
    task_type="CAUSAL_LM",
)

sft_config = SFTConfig(
    output_dir="outputs/checkpoints_v2",
    learning_rate=2e-4,
    num_train_epochs=3,
    per_device_train_batch_size=16,
    gradient_accumulation_steps=1,
    fp16=False,
    bf16=False,
    max_length=MAX_LENGTH,
    logging_steps=20,
    save_strategy="epoch",
    eval_strategy="epoch",  # 1 에폭마다 검증 손실(eval_loss) 기록
    report_to="none",
)

trainer = SFTTrainer(
    model=model,
    args=sft_config,
    train_dataset=train_formatted,
    eval_dataset=val_formatted,
    processing_class=tokenizer,
    peft_config=peft_config,
)

print("LoRA v2 파인튜닝 학습을 시작합니다...")
train_result = trainer.train()
print("LoRA v2 학습 완료!")"""
        )
    )

    # Cell 10: Save Adapter & Loss History (including eval_loss)
    cells.append(
        _md_cell(
            """### 10. 학습된 LoRA 어댑터 가중치 및 학습/검증 손실 로그 저장
* `trainer.state.log_history`에서 `loss`뿐 아니라 매 에폭 기록된 `eval_loss`도 함께 추출하여 `train_loss.json`에 저장합니다."""
        )
    )
    cells.append(
        _code_cell(
            """import json
from pathlib import Path

adapter_dir = "outputs/gemma3-270m-lora-v2"
trainer.model.save_pretrained(adapter_dir)
tokenizer.save_pretrained(adapter_dir)
print(f"LoRA v2 어댑터 저장 완료: {adapter_dir}")

# loss 및 eval_loss 모두 포함하여 저장
loss_history = [
    entry for entry in trainer.state.log_history
    if "loss" in entry or "eval_loss" in entry
]
Path("outputs").mkdir(exist_ok=True)
with open("outputs/train_loss.json", "w", encoding="utf-8") as f:
    json.dump(loss_history, f, ensure_ascii=False, indent=2)

print("학습 및 검증 손실 로그 저장 완료 (outputs/train_loss.json):")
for entry in loss_history:
    epoch_str = f"Epoch {entry.get('epoch', 0):.2f}"
    if "loss" in entry:
        print(f"  - [{epoch_str}] Train Loss: {entry['loss']:.4f} (Step {entry.get('step')})")
    if "eval_loss" in entry:
        print(f"  * [{epoch_str}] >>> Eval Loss: {entry['eval_loss']:.4f} <<<")"""
        )
    )

    # Cell 11: Fast Check (After Tuning - 3 Queries)
    cells.append(
        _md_cell(
            """### 11. [빠른 확인] 파인튜닝 후 LoRA v2 모델 생성 출력 (3문항 비교)
* 컴팩트 JSON 형식으로 필요한 필드만 깔끔하게 출력되는지 확인합니다."""
        )
    )
    cells.append(
        _code_cell(
            """print("=== [튜닝 후 LoRA v2 모델 빠른 확인 (3문항)] ===")
for i, raw_q in enumerate(QUICK_CHECK_QUERIES, 1):
    cleaned_q = preprocess_transcript(raw_q)
    prompt_content = f"{SYSTEM_PROMPT}\\n\\n질문: {cleaned_q}"
    inputs = tokenizer.apply_chat_template(
        [{"role": "user", "content": prompt_content}],
        add_generation_prompt=True,
        return_dict=True,
        return_tensors="pt",
    ).to(trainer.model.device)

    with torch.no_grad():
        outputs = trainer.model.generate(
            **inputs,
            max_new_tokens=EVAL_MAX_NEW_TOKENS,
            do_sample=False,
            pad_token_id=tokenizer.pad_token_id,
        )

    gen_tokens = outputs[0][inputs["input_ids"].shape[1] :]
    raw_pred = tokenizer.decode(gen_tokens, skip_special_tokens=True)
    parsed_query, is_valid = parse_llm_json(raw_pred)
    if is_valid and parsed_query:
        parsed_query = postprocess_query(parsed_query)

    print(f"\\n[질문 {i}]: {raw_q}")
    if cleaned_q != raw_q:
        print(f"  - 전처리 질문: {cleaned_q}")
    print(f"  - 모델 출력  : {raw_pred.strip()}")
    print(f"  - JSON 파싱  : {'성공' if is_valid else '실패'}")
    if is_valid and parsed_query:
        print(f"  - 후처리 결과: {parsed_query.model_dump(exclude_defaults=True)}")"""
        )
    )

    # Cell 12: Evaluate LoRA v2 Model (Unseen Testset 131 samples with Pre & Postprocessing)
    cells.append(
        _md_cell(
            """### 12. 파인튜닝 후 LoRA v2 모델 전체 평가 (131문항)
* **전처리**: 각 평가 질의에 `preprocess_transcript` 적용 ("30분에 1000원" $\\rightarrow$ "1시간 2000원").
* **생성 시간 측정**: 컴팩트 JSON 토큰 축소로 인한 실제 latency 개선 확인.
* **후처리**: `scoring.py`의 `evaluate_dataset(..., postprocess_fn=postprocess_query)`를 통해 지명 보정 및 공백 정규화 적용."""
        )
    )
    cells.append(
        _code_cell(
            """import time
from pathlib import Path

Path("outputs/eval").mkdir(parents=True, exist_ok=True)

with open("eval/testset.jsonl", encoding="utf-8") as f:
    test_samples = [json.loads(line) for line in f if line.strip()]

print(f"LoRA v2 모델 전체 평가 시작 (총 {len(test_samples)}문항)...")
t0 = time.time()
v2_preds = []
v2_latencies = []

for sample in test_samples:
    cleaned_query = preprocess_transcript(sample["query"])
    prompt_content = f"{SYSTEM_PROMPT}\\n\\n질문: {cleaned_query}"

    inputs = tokenizer.apply_chat_template(
        [{"role": "user", "content": prompt_content}],
        add_generation_prompt=True,
        return_dict=True,
        return_tensors="pt",
    ).to(trainer.model.device)

    item_t0 = time.perf_counter()
    with torch.no_grad():
        outputs = trainer.model.generate(
            **inputs,
            max_new_tokens=EVAL_MAX_NEW_TOKENS,
            do_sample=False,
            pad_token_id=tokenizer.pad_token_id,
        )
    v2_latencies.append(time.perf_counter() - item_t0)

    gen_tokens = outputs[0][inputs["input_ids"].shape[1] :]
    raw_pred = tokenizer.decode(gen_tokens, skip_special_tokens=True)
    v2_preds.append(raw_pred)

lora_v2_eval_result = evaluate_dataset(
    test_samples=test_samples,
    raw_predictions=v2_preds,
    extractor_name="gemma3-270m-lora-v2",
    latencies=v2_latencies,
    postprocess_fn=postprocess_query,
)
v2_elapsed = round(time.time() - t0, 2)
lora_v2_eval_result["elapsed_seconds"] = v2_elapsed
lora_v2_eval_result["timing_note"] = "Colab GPU 기준, 폰 속도 아님"

with open("outputs/eval/gemma270m_lora_v2.json", "w", encoding="utf-8") as f:
    json.dump(lora_v2_eval_result, f, ensure_ascii=False, indent=2)

print(f"LoRA v2 평가 완료! (총 소요 시간: {v2_elapsed}초, 평균: {lora_v2_eval_result['latency_avg_s']:.2f}초/문항)")
print(f"  - json_valid_rate : {lora_v2_eval_result['json_valid_rate']:.3f}")
print(f"  - exact_match     : {lora_v2_eval_result['exact_match']:.3f}")
print(f"  - field_acc       : {lora_v2_eval_result['field_acc']:.3f}")
print(f"  - area_acc        : {lora_v2_eval_result['area_acc']:.3f}")"""
        )
    )

    # Cell 13: Download Results Bundle (zip & download immediately after eval)
    cells.append(
        _md_cell(
            """### 13. 결과 번들 즉시 다운로드 (`lora_v2_results.zip`)
* 평가 결과 JSON(`gemma270m_lora_v2.json`), 학습/검증 손실 기록(`train_loss.json`), 그리고 **학습된 LoRA v2 어댑터 가중치 폴더**를 압축하여 로컬 PC로 다운로드합니다."""
        )
    )
    cells.append(
        _code_cell(
            """import zipfile
from pathlib import Path

from google.colab import files

output_zip = "lora_v2_results.zip"
print(f"결과 번들 압축 생성 시작: {output_zip}")

with zipfile.ZipFile(output_zip, "w", zipfile.ZIP_DEFLATED) as zipf:
    v2_eval_path = Path("outputs/eval/gemma270m_lora_v2.json")
    if v2_eval_path.exists():
        zipf.write(v2_eval_path, arcname="gemma270m_lora_v2.json")
        print(f"  + {v2_eval_path}")

    loss_path = Path("outputs/train_loss.json")
    if loss_path.exists():
        zipf.write(loss_path, arcname="train_loss.json")
        print("  + outputs/train_loss.json")

    adapter_path = Path("outputs/gemma3-270m-lora-v2")
    if adapter_path.exists():
        for file in adapter_path.rglob("*"):
            if file.is_file():
                arc_name = f"gemma3-270m-lora-v2/{file.relative_to(adapter_path)}"
                zipf.write(file, arcname=arc_name)
        print("  + outputs/gemma3-270m-lora-v2/ (어댑터 가중치 전체)")

print("압축 완료! 브라우저 다운로드를 실행합니다...")
files.download(output_zip)"""
        )
    )

    # Cell 14: Side-by-side Comprehensive Comparison Table (Rule vs LoRA v1 vs LoRA v1+Post vs LoRA v2)
    cells.append(
        _md_cell(
            """### 14. 모델 성능 및 지연시간 종합 비교표 (정규식 vs LoRA v1 vs LoRA v2)
* 정규식 베이스라인, 1차 Colab LoRA(v1 원본), 1차 LoRA+후처리, 그리고 이번 **LoRA v2**의 완전일치율과 평균 추론 시간을 나란히 비교합니다.
* 10개 세부 태그(`by_tag`)별 완전일치율도 나란히 출력합니다."""
        )
    )
    cells.append(
        _code_cell(
            """# 1. 종합 지표 및 지연시간 비교표
print("=" * 85)
print(f"{'모델 / 추출기':<24} | {'exact_match':<12} | {'field_acc':<10} | {'area_acc':<10} | {'평균시간(초/건)':<14}")
print("-" * 85)

rule_em = rule_baseline.get("exact_match", 0.0)
rule_fa = rule_baseline.get("field_acc", 0.0)
rule_aa = rule_baseline.get("area_acc", 0.0)
print(f"{'정규식 (전/후처리 적용)':<22} | {rule_em:>12.3f} | {rule_fa:>10.3f} | {rule_aa:>10.3f} | {'< 0.001초':>14}")

v1_lat = 3.8
if lora_v1_raw:
    v1_em = lora_v1_raw.get("exact_match", 0.0)
    v1_fa = lora_v1_raw.get("field_acc", 0.0)
    v1_aa = lora_v1_raw.get("area_acc", 0.0)
    v1_lat = lora_v1_raw.get("latency_avg_s", 3.8)
    print(f"{'Gemma LoRA v1 (원형)':<22} | {v1_em:>12.3f} | {v1_fa:>10.3f} | {v1_aa:>10.3f} | {f'{v1_lat:.2f}초':>14}")

if lora_v1_post:
    v1p_em = lora_v1_post.get("exact_match", 0.0)
    v1p_fa = lora_v1_post.get("field_acc", 0.0)
    v1p_aa = lora_v1_post.get("area_acc", 0.0)
    print(f"{'Gemma LoRA v1 (+후처리)':<20} | {v1p_em:>12.3f} | {v1p_fa:>10.3f} | {v1p_aa:>10.3f} | {f'{v1_lat:.2f}초':>14}")

v2_em = lora_v2_eval_result.get("exact_match", 0.0)
v2_fa = lora_v2_eval_result.get("field_acc", 0.0)
v2_aa = lora_v2_eval_result.get("area_acc", 0.0)
v2_lat = lora_v2_eval_result.get("latency_avg_s", 0.0)
print(f"{'Gemma LoRA v2 (컴팩트)':<20} | {v2_em:>12.3f} | {v2_fa:>10.3f} | {v2_aa:>10.3f} | {f'{v2_lat:.2f}초':>14}")
print("=" * 85)
print(f"* 전체 평가 소요 시간: {lora_v2_eval_result['elapsed_seconds']}초 ({lora_v2_eval_result['timing_note']})\\n")

all_tags = sorted(
    set(rule_baseline.get("by_tag", {}).keys())
    | set(lora_v1_raw.get("by_tag", {}).keys())
    | set(lora_v2_eval_result.get("by_tag", {}).keys())
)

print("=" * 75)
print(f"{'태그 (Tag)':<16} | {'정규식':<12} | {'LoRA v1':<12} | {'v1+후처리':<12} | {'LoRA v2':<12}")
print("-" * 75)
for t in all_tags:
    r_val = rule_baseline.get("by_tag", {}).get(t, "-")
    v1_val = lora_v1_raw.get("by_tag", {}).get(t, "-")
    v1p_val = lora_v1_post.get("by_tag", {}).get(t, "-")
    v2_val = lora_v2_eval_result.get("by_tag", {}).get(t, "-")
    print(f"{t:<16} | {r_val:>12} | {v1_val:>12} | {v1p_val:>12} | {v2_val:>12}")
print("=" * 75)"""
        )
    )

    return {
        "cells": cells,
        "metadata": {
            "accelerator": "GPU",
            "colab": {"gpuType": "T4", "provenance": []},
            "language_info": {"name": "python"},
        },
        "nbformat": 4,
        "nbformat_minor": 0,
    }


def main() -> None:
    parser = argparse.ArgumentParser(description="Generate Colab notebooks.")
    parser.add_argument(
        "--version",
        choices=["v1", "v2", "all"],
        default="all",
        help="Notebook version to generate (v1, v2, or all). Default: all",
    )
    args = parser.parse_args()

    Path("notebooks").mkdir(parents=True, exist_ok=True)

    if args.version in ("v1", "all"):
        nb1 = build_notebook_v1()
        out1 = Path("notebooks/02_lora_gemma270m.ipynb")
        out1.write_text(json.dumps(nb1, ensure_ascii=False, indent=2), encoding="utf-8")
        print(f"Colab v1 notebook created successfully: {out1}")

    if args.version in ("v2", "all"):
        nb2 = build_notebook_v2()
        out2 = Path("notebooks/03_lora_gemma270m_v2.ipynb")
        out2.write_text(json.dumps(nb2, ensure_ascii=False, indent=2), encoding="utf-8")
        print(f"Colab v2 notebook created successfully: {out2}")


if __name__ == "__main__":
    main()
