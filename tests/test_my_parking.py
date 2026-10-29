"""내 주차장 질의 분류 및 정규식 규칙 단위 테스트."""

from __future__ import annotations

import re
from pathlib import Path


def get_ts_my_parking_regex() -> re.Pattern[str]:
    """web/src/lib/myParking.ts 에 정의된 MY_PARKING_REGEX 를 읽어 파이썬 정규식으로 컴파일한다."""
    ts_path = Path("web/src/lib/myParking.ts")
    assert ts_path.exists(), f"{ts_path} 파일이 존재해야 합니다."
    ts_content = ts_path.read_text(encoding="utf-8")

    m = re.search(r"MY_PARKING_REGEX\s*=\s*/(.*?)/", ts_content)
    assert m is not None, "MY_PARKING_REGEX 가 myParking.ts 에 정의되어 있어야 합니다."
    pattern_str = m.group(1)
    return re.compile(pattern_str)


def test_my_parking_positive_queries() -> None:
    """내 주차장 관련 다양한 발화가 정확히 my_parking 으로 매칭되는지 검증한다."""
    pattern = get_ts_my_parking_regex()

    positive_cases = [
        "내 주차장 찾아줘",
        "내 주차장 어디 있어?",
        "내 주차 어디에 했지?",
        "내 주차장 목록 보여줘",
        "내 주차장 중에 강남역 근처",
        "저장한 주차장 찾아줘",
        "저장한 곳으로 가자",
        "저장한 주차장 중에 역삼역",
        "저장해둔 주차장",
        "저장해둔 곳 안내해줘",
        "즐겨찾기 주차장 보여줘",
        "즐겨찾기 목록",
        "지난번 만족한 주차장 어디였지?",
        "지난번 만족한 곳으로 가줘",
        "지난번 간 주차장 찾아줘",
        "지난번 간 곳",
        "자주 가는 주차장 찾아줘",
        "자주 가는 곳 어디야",
    ]

    for query in positive_cases:
        assert pattern.search(query) is not None, f"'{query}'는 내 주차장으로 인식되어야 합니다."


def test_standard_search_negative_queries() -> None:
    """기존 일반 주차장 검색 및 규정 질의가 내 주차장으로 잘못 잡히지 않는지 엄격히 검증한다."""
    pattern = get_ts_my_parking_regex()

    negative_cases = [
        "강남역 근처 주차장 찾아줘",
        "역삼역 공영주차장 알려줘",
        "무료 주차장 찾아줘",
        "24시간 주차장",
        "시간당 3천원 이하 주차장",
        "경차 할인 돼?",
        "전기차 충전 가능한 곳",
        "주차 단속 과태료 얼마야?",
        "내 위치 주변 주차장",
        "내 위치 근처",
        "내 주변 공영주차장",
        "이 근처 주차장 찾아줘",
        "도곡동 주차장",
        "서초역 노상 주차장",
    ]

    for query in negative_cases:
        assert pattern.search(query) is None, (
            f"일반 질의 '{query}'가 내 주차장으로 오탐지되었습니다."
        )
