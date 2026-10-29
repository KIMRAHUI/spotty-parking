"""조례 음성 안내 시 숫자/비율 변환 규칙 테스트."""

from __future__ import annotations

import re


def format_spoken_ordinance(text: str) -> str:
    """web/src/lib/ordinanceSearch.ts 의 formatSpokenOrdinance 와 동일한 규칙."""
    # 1. 100분의 N -> N%
    spoken = re.sub(r"100분의\s*(\d+)", r"\1%", text)
    spoken = re.sub(r"(\d+%)을", r"\1를", spoken)
    spoken = re.sub(r"(\d+%)은", r"\1는", spoken)
    spoken = re.sub(r"100분의\s*오십", "50%", spoken)
    spoken = re.sub(r"100분의\s*팔십", "80%", spoken)
    spoken = re.sub(r"100분의\s*이십", "20%", spoken)
    spoken = re.sub(r"100분의\s*삼십", "30%", spoken)
    spoken = re.sub(r"100분의\s*백", "100%", spoken)

    # 2. 조례 번호 괄호 제목 읽기 간소화
    spoken = re.sub(
        r"(서울시 주차장 조례 제\d+조(?:\s*의\s*\d+)?)\([^)]+\)에 따르면",
        r"\1에 따르면",
        spoken,
    )

    # 3. 첫 핵심 1문장 추출
    sentences = re.split(r"(?<=[.!?])\s+", spoken)
    if sentences:
        spoken = sentences[0]

    return spoken.strip()


def test_format_spoken_ordinance_percentages() -> None:
    """100분의 50, 100분의 80 등의 비율 표현이 50%, 80% 로 정확히 변환되는지 검증."""
    sample1 = "서울시 주차장 조례 제7조(주차요금의 감면 등)에 따르면 경형자동차는 주차요금의 100분의 50을 감면한다."
    res1 = format_spoken_ordinance(sample1)
    assert "50%" in res1
    assert "100분의 50" not in res1
    assert "제7조에 따르면" in res1

    sample2 = "주차요금의 100분의 80을 할인하며, 둘째 문장은 읽지 않는다. 셋째 문장입니다."
    res2 = format_spoken_ordinance(sample2)
    assert res2 == "주차요금의 80%를 할인하며, 둘째 문장은 읽지 않는다."
    assert "셋째" not in res2

    sample3 = "전기자동차는 100분의 100 범위에서 면제한다."
    res3 = format_spoken_ordinance(sample3)
    assert res3 == "전기자동차는 100% 범위에서 면제한다."
