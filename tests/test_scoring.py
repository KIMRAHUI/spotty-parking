"""채점 및 평가 모듈(scoring.py) 단위 테스트."""

from __future__ import annotations

from parking_assistant.schema import ParkingQuery
from parking_assistant.scoring import (
    evaluate_dataset,
    normalize_gold,
    parse_llm_json,
    score_single,
)


def test_parse_llm_json_codeblock() -> None:
    """```json 감싸기와 앞뒤 텍스트가 있어도 첫 { ... } 블록을 정상 추출해 ParkingQuery로 검증한다."""
    raw = """
여기 주차 검색 조건입니다:
```json
{
  "intent": "search_parking",
  "area": "강남역",
  "near_me": true,
  "max_fee_per_hour": 3000
}
```
도움이 되셨길 바랍니다.
"""
    query, is_valid = parse_llm_json(raw)
    assert is_valid is True
    assert isinstance(query, ParkingQuery)
    assert query.intent == "search_parking"
    assert query.area == "강남역"
    assert query.near_me is True
    assert query.max_fee_per_hour == 3000
    assert query.free_only is False  # 기본값 채움


def test_parse_llm_json_broken_syntax() -> None:
    """문법이 깨진 JSON이나 비정상 출력은 (None, False)를 반환한다."""
    broken_raw = '{"intent": "search_parking", "area": "강남역", ...문법오류'
    query, is_valid = parse_llm_json(broken_raw)
    assert is_valid is False
    assert query is None

    empty_raw = "죄송합니다, 답변할 수 없습니다."
    query, is_valid = parse_llm_json(empty_raw)
    assert is_valid is False
    assert query is None


def test_normalize_gold_and_score_single_partial_fields() -> None:
    """gold에 일부 필드(예: intent, area)만 있어도 기본값(bool -> False, 기타 -> None)으로 채워져 완전 일치 처리된다."""
    raw_gold = {"intent": "search_parking", "area": "강남역"}
    norm_gold = normalize_gold(raw_gold)

    # 누락된 필드가 ParkingQuery 기본값으로 정규화되었는지 확인
    assert norm_gold["free_only"] is False
    assert norm_gold["open_now"] is False
    assert norm_gold["max_fee_per_hour"] is None

    # 모델이 기본값을 명시한 ParkingQuery를 출력했을 때
    pred_query = ParkingQuery(intent="search_parking", area="강남역")
    is_exact, wrong, hits = score_single(pred=pred_query, gold=raw_gold, is_valid_json=True)

    assert is_exact is True
    assert len(wrong) == 0
    assert all(hit == 1 for hit in hits.values())


def test_evaluate_dataset_tags_and_broken_json() -> None:
    """testset의 tags(리스트) 기준 집계와 깨진 JSON이 포함되었을 때 json_valid_rate 집계를 검증한다."""
    test_samples = [
        {
            "id": "q1",
            "query": "강남역 주차장",
            "tags": ["basic", "place_name"],
            "gold": {"intent": "search_parking", "area": "강남역"},
        },
        {
            "id": "q2",
            "query": "시간당 3천원 이하",
            "tags": ["fee"],
            "gold": {"intent": "search_parking", "max_fee_per_hour": 3000},
        },
        {
            "id": "q3",
            "query": "오늘 날씨 어때",
            "tags": ["out_of_scope"],
            "gold": {"intent": "out_of_scope"},
        },
    ]

    raw_preds = [
        # q1: 완전 일치 (```json 감쌈)
        '```json\n{"intent": "search_parking", "area": "강남역"}\n```',
        # q2: 깨진 JSON
        '{"intent": "search_parking", "max_fee_per_hour": ',
        # q3: intent 오답 (문자열 JSON)
        '{"intent": "search_parking", "area": "서울"}',
    ]

    result = evaluate_dataset(test_samples, raw_preds, extractor_name="test_model")

    assert result["n"] == 3
    # 3개 중 q1, q3 2개만 유효한 JSON
    assert result["json_valid_rate"] == round(2 / 3, 3)
    # 3개 중 q1만 완전 일치
    assert result["exact_match"] == round(1 / 3, 3)

    # tags 리스트 집계 검증: basic(1/1), place_name(1/1), fee(0/1), out_of_scope(0/1)
    by_tag = result["by_tag"]
    assert by_tag["basic"] == "1/1"
    assert by_tag["place_name"] == "1/1"
    assert by_tag["fee"] == "0/1"
    assert by_tag["out_of_scope"] == "0/1"
