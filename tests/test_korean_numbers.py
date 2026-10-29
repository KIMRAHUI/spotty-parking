"""한국어 숫자 및 주차 요금 전처리 단위 테스트."""

from __future__ import annotations

import json
from pathlib import Path

from parking_assistant.korean_numbers import preprocess_transcript


def test_number_cases_from_jsonl() -> None:
    """eval/number_cases.jsonl 의 모든 공통 테스트 케이스가 Python에서도 100% 통과하는지 검증한다."""
    path = Path("eval/number_cases.jsonl")
    assert path.exists(), "eval/number_cases.jsonl 파일이 존재해야 합니다."

    cases = [
        json.loads(line) for line in path.read_text(encoding="utf-8").splitlines() if line.strip()
    ]
    assert len(cases) >= 20

    for item in cases:
        inp = item["input"]
        exp = item["expected"]
        got = preprocess_transcript(inp)
        assert got == exp, f"전처리 실패: 입력 {inp!r} -> 결과 {got!r}, 기대값 {exp!r}"
