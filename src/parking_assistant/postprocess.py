"""조건 추출 모델 출력 후처리 모듈.

(a) area 필드를 place_normalizer.normalize_place로 표준화 (STT 오인식 보정)
(b) place_name 공백 정리
"""

from __future__ import annotations

from typing import Any

from parking_assistant.place_normalizer import normalize_place
from parking_assistant.schema import ParkingQuery


def postprocess_query(
    query: ParkingQuery,
    place_threshold: float = 0.75,
) -> ParkingQuery:
    """추출된 ParkingQuery에 대해 지명 보정 및 후처리를 수행한다."""
    data: dict[str, Any] = query.model_dump()

    # 1. area 지명 표준화
    area = data.get("area")
    if area and isinstance(area, str):
        match = normalize_place(area, threshold=place_threshold)
        if match.place and match.score >= place_threshold:
            data["area"] = match.place

    # 2. place_name 공백 정리
    place_name = data.get("place_name")
    if place_name and isinstance(place_name, str):
        data["place_name"] = place_name.strip()

    return ParkingQuery(**data)
