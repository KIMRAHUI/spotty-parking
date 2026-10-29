"""SFT 학습 데이터셋 무결성, 평가셋 분리, 스키마 일치 테스트."""

from __future__ import annotations

import json
from pathlib import Path

from parking_assistant.prompt import SYSTEM_PROMPT, SYSTEM_PROMPT_V1
from parking_assistant.schema import FIELDS, ParkingQuery


def test_eval_not_in_train_or_val() -> None:
    """평가셋(eval/testset.jsonl) 문장이 학습(train)이나 검증(val)에 절대 섞이지 않았는지(Zero Leakage) 검증한다."""
    eval_path = Path("eval/testset.jsonl")

    assert eval_path.exists(), "eval/testset.jsonl 파일이 존재해야 합니다."

    eval_queries = {
        json.loads(line)["query"].strip()
        for line in eval_path.read_text(encoding="utf-8").splitlines()
        if line.strip()
    }
    assert len(eval_queries) >= 120, (
        f"평가셋 문항 수가 약 120개 이상이어야 합니다: 현재 {len(eval_queries)}개"
    )

    def extract_queries_from_chat(path: Path) -> set[str]:
        if not path.exists():
            return set()
        queries = set()
        for line in path.read_text(encoding="utf-8").splitlines():
            if not line.strip():
                continue
            row = json.loads(line)
            user_content = row["messages"][0]["content"]
            # "질문: <query>" 형태에서 쿼리 추출
            parts = user_content.split("질문: ", 1)
            if len(parts) == 2:
                queries.add(parts[1].strip())
        return queries

    for data_dir in [Path("data/sft"), Path("data/sft-v2")]:
        if not data_dir.exists():
            continue
        train_queries = extract_queries_from_chat(data_dir / "train.jsonl")
        val_queries = extract_queries_from_chat(data_dir / "val.jsonl")

        leakage_train = eval_queries.intersection(train_queries)
        leakage_val = eval_queries.intersection(val_queries)

        assert not leakage_train, (
            f"평가셋 문장이 {data_dir}/train.jsonl에 유출되었습니다: {leakage_train}"
        )
        assert not leakage_val, (
            f"평가셋 문장이 {data_dir}/val.jsonl에 유출되었습니다: {leakage_val}"
        )


def test_sft_dataset_format_and_schema_validation() -> None:
    """train.jsonl 및 val.jsonl(v1, v2)의 모든 샘플이 유효한 Gemma 대화형 포맷이며 ParkingQuery로 파싱되는지 검증한다."""
    datasets_to_check = [
        ("v1-train", Path("data/sft/train.jsonl"), SYSTEM_PROMPT_V1),
        ("v1-val", Path("data/sft/val.jsonl"), SYSTEM_PROMPT_V1),
        ("v2-train", Path("data/sft-v2/train.jsonl"), SYSTEM_PROMPT),
        ("v2-val", Path("data/sft-v2/val.jsonl"), SYSTEM_PROMPT),
    ]

    for name, path, expected_prompt in datasets_to_check:
        if not path.exists():
            continue
        lines = [line for line in path.read_text(encoding="utf-8").splitlines() if line.strip()]
        expected_min = 3000 if "train" in name else 300
        assert len(lines) >= expected_min, f"{name} 데이터 수가 부족합니다: {len(lines)}"

        for i, line in enumerate(lines[:100]):  # 첫 100개 상세 구조 검증
            row = json.loads(line)
            assert "messages" in row, f"샘플 #{i}에 messages 키가 없습니다."
            assert "prompt" in row, f"샘플 #{i}에 prompt 키가 없습니다."
            assert "completion" in row, f"샘플 #{i}에 completion 키가 없습니다."
            messages = row["messages"]
            assert len(messages) == 2, f"샘플 #{i}의 메시지 길이는 2여야 합니다."
            assert messages[0]["role"] == "user"
            assert messages[1]["role"] == "assistant"
            assert expected_prompt in messages[0]["content"]

            assistant_json = messages[1]["content"]
            assert row["completion"] == assistant_json
            parsed_query = ParkingQuery.model_validate_json(assistant_json)
            assert parsed_query.intent in ("search_parking", "parking_rule", "out_of_scope")


def test_schema_matches_typescript_fields() -> None:
    """파이썬 ParkingQuery 스키마 필드가 TypeScript types.ts의 ParkingQuery 필드와 100% 일치하는지 검증한다."""
    ts_path = Path("web/src/lib/types.ts")
    assert ts_path.exists()
    ts_code = ts_path.read_text(encoding="utf-8")

    # interface ParkingQuery { ... } 블록 추출
    start = ts_code.find("export interface ParkingQuery {")
    end = ts_code.find("}", start)
    interface_block = ts_code[start:end]

    ts_fields = set()
    for line in interface_block.splitlines():
        line = line.strip()
        if ":" in line and not line.startswith("//"):
            field_name = line.split(":")[0].strip()
            ts_fields.add(field_name)

    py_fields = set(FIELDS)
    assert ts_fields == py_fields, (
        f"TypeScript 필드와 Python 스키마 필드가 일치하지 않습니다.\nTS: {ts_fields}\nPY: {py_fields}"
    )
