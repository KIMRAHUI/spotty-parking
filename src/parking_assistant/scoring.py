"""모델 출력 채점 및 평가 공용 모듈.

출력 문자열에서 JSON 추출, ParkingQuery(Pydantic) 스키마 검증,
정답(Gold) 기본값 정규화, 태그별 집계, 공통 평가 지표 계산을 수행한다.
"""

from __future__ import annotations

import json
import re
from collections import defaultdict
from typing import Any

from pydantic import ValidationError

from parking_assistant.schema import FIELDS, ParkingQuery


def parse_llm_json(raw_text: str) -> tuple[ParkingQuery | None, bool]:
    """LLM 출력 문자열에서 코드블록을 제거하고 첫 { ... } 블록을 ParkingQuery로 검증한다."""
    if not raw_text or not raw_text.strip():
        return None, False

    # 1. 마크다운 코드블록 제거 (```json 또는 ```)
    cleaned = re.sub(r"```(?:json)?", "", raw_text).strip()

    # 2. 첫 번째 { ... } 블록 추출
    match = re.search(r"\{.*?\}", cleaned, re.DOTALL)
    if not match:
        return None, False

    candidate = match.group(0)
    try:
        data = json.loads(candidate)
        if not isinstance(data, dict):
            return None, False
        validated = ParkingQuery.model_validate(data)
        return validated, True
    except (json.JSONDecodeError, ValidationError, ValueError, TypeError):
        return None, False


def normalize_gold(raw_gold: dict[str, Any] | ParkingQuery) -> dict[str, Any]:
    """정답(gold) 딕셔너리에 누락된 필드를 ParkingQuery 기본값으로 정규화한다."""
    if isinstance(raw_gold, ParkingQuery):
        return raw_gold.model_dump()
    return ParkingQuery.model_validate(raw_gold).model_dump()


def score_single(
    pred: ParkingQuery | dict[str, Any] | None,
    gold: dict[str, Any] | ParkingQuery,
    is_valid_json: bool = True,
) -> tuple[bool, dict[str, Any], dict[str, int]]:
    """단일 예측과 정답을 비교하여 완전일치 여부, 오답 필드, 필드별 적중 여부를 반환한다.

    - place_name 은 비교 시 공백을 무시한다.
    - 정답(gold)과 예측(pred) 모두 누락 필드는 ParkingQuery 기본값으로 정규화된다.
    """
    norm_gold = normalize_gold(gold)
    pred_dict: dict[str, Any]
    if isinstance(pred, ParkingQuery):
        pred_dict = pred.model_dump()
    elif isinstance(pred, dict):
        try:
            pred_dict = ParkingQuery.model_validate(pred).model_dump()
        except ValidationError:
            pred_dict = pred
    else:
        pred_dict = {}

    target_fields = (
        ["intent"] if norm_gold["intent"] in ("out_of_scope", "parking_rule") else FIELDS
    )

    wrong: dict[str, Any] = {}
    if not is_valid_json:
        # JSON 문법/검증 실패 시 모든 대상 필드 오답 처리
        wrong = {f: (norm_gold[f], None) for f in target_fields}
    else:
        for f in target_fields:
            p_val = pred_dict.get(f)
            g_val = norm_gold[f]
            if f == "place_name" and isinstance(p_val, str) and isinstance(g_val, str):
                is_match = p_val.replace(" ", "") == g_val.replace(" ", "")
            else:
                is_match = p_val == g_val

            if not is_match:
                wrong[f] = (g_val, p_val)

    field_hits: dict[str, int] = {}
    for f in FIELDS:
        if (f in target_fields and f not in wrong) or (f not in target_fields):
            field_hits[f] = 1
        else:
            field_hits[f] = 0

    is_exact = is_valid_json and len(wrong) == 0
    return is_exact, wrong, field_hits


def evaluate_dataset(
    test_samples: list[dict[str, Any]],
    raw_predictions: list[str | ParkingQuery | dict[str, Any] | None],
    extractor_name: str = "model",
    latencies: list[float] | None = None,
    postprocess_fn: Any | None = None,
) -> dict[str, Any]:
    """테스트셋과 예측 목록을 채점하여 일원화된 평가 결과(dict)를 생성한다."""
    n = len(test_samples)
    if n == 0:
        msg = "평가 데이터셋이 비어 있습니다."
        raise ValueError(msg)

    valid_json_count = 0
    exact_count = 0
    field_hits_total: dict[str, int] = defaultdict(int)
    tag_total: dict[str, int] = defaultdict(int)
    tag_exact: dict[str, int] = defaultdict(int)
    failures: list[dict[str, Any]] = []

    for i, item in enumerate(test_samples):
        raw_pred = raw_predictions[i] if i < len(raw_predictions) else None
        parsed_query: ParkingQuery | None = None
        is_valid: bool = False

        if isinstance(raw_pred, ParkingQuery):
            parsed_query, is_valid = raw_pred, True
        elif isinstance(raw_pred, dict):
            try:
                parsed_query = ParkingQuery.model_validate(raw_pred)
                is_valid = True
            except ValidationError:
                parsed_query, is_valid = None, False
        elif isinstance(raw_pred, str):
            parsed_query, is_valid = parse_llm_json(raw_pred)
        else:
            parsed_query, is_valid = None, False

        if is_valid and parsed_query is not None and postprocess_fn is not None:
            parsed_query = postprocess_fn(parsed_query)

        if is_valid:
            valid_json_count += 1

        is_exact, wrong, item_field_hits = score_single(
            pred=parsed_query,
            gold=item["gold"],
            is_valid_json=is_valid,
        )

        if is_exact:
            exact_count += 1

        for f, hit in item_field_hits.items():
            field_hits_total[f] += hit

        # 태그는 testset의 tags(리스트) 기준으로 집계
        sample_tags = item.get("tags")
        if isinstance(sample_tags, list):
            tags_to_process = sample_tags
        elif isinstance(item.get("tag"), str):
            tags_to_process = [item["tag"]]
        else:
            tags_to_process = ["untagged"]

        for tag in tags_to_process:
            tag_total[tag] += 1
            if is_exact:
                tag_exact[tag] += 1

        if not is_exact:
            failures.append(
                {
                    "id": item.get("id", f"sample_{i}"),
                    "query": item.get("query", ""),
                    "wrong(gold, pred)": wrong,
                    "raw_output": raw_pred if isinstance(raw_pred, str) else None,
                }
            )

    lats = latencies or [0.0] * n
    json_valid_rate = round(valid_json_count / n, 3)
    exact_match = round(exact_count / n, 3)
    field_acc = round(sum(field_hits_total.values()) / (n * len(FIELDS)), 3)
    area_acc = round(field_hits_total["area"] / n, 3)

    by_tag = {t: f"{tag_exact[t]}/{tag_total[t]}" for t in sorted(tag_total)}
    by_tag_rate = {
        t: round(tag_exact[t] / tag_total[t], 3) if tag_total[t] else 0.0 for t in sorted(tag_total)
    }

    return {
        "extractor": extractor_name,
        "n": n,
        "json_valid_rate": json_valid_rate,
        "exact_match": exact_match,
        "field_acc": field_acc,
        "area_acc": area_acc,
        "by_tag": by_tag,
        "by_tag_rate": by_tag_rate,
        "latency_avg_s": round(sum(lats) / n, 3),
        "latency_max_s": round(max(lats), 3),
        "failures": failures,
    }
