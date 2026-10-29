"""주차장 요금 환산 단위 테스트."""

from __future__ import annotations

from parking_assistant.data.clean import FeeParse, parse_fee_per_hour


def test_fee_5min_430won() -> None:
    """5분 430원 + 5분마다 430원 -> 60분 요금 5,160원."""
    result = parse_fee_per_hour(
        is_free=False,
        base_time=5,
        base_fee=430,
        add_unit=5,
        add_fee=430,
    )
    assert isinstance(result, FeeParse)
    assert result.per_hour == 5160
    assert "430" in result.rule_text
    assert not result.repeated_rule_applied


def test_fee_base_60min_1000won() -> None:
    """기본 60분 1000원 -> 60분 요금 1,000원."""
    result = parse_fee_per_hour(
        is_free=False,
        base_time=60,
        base_fee=1000,
        add_unit=10,
        add_fee=500,
    )
    assert result.per_hour == 1000
    assert "1000원" in result.rule_text
    assert not result.repeated_rule_applied


def test_fee_free_parking() -> None:
    """무료 주차장 -> 0원."""
    result = parse_fee_per_hour(
        is_free=True,
        base_time=30,
        base_fee=2000,
        add_unit=10,
        add_fee=1000,
    )
    assert result.per_hour == 0
    assert result.rule_text == "무료"
    assert not result.repeated_rule_applied


def test_fee_add_unit_zero_repeated() -> None:
    """추가단위가 0 이고 기본시간이 60분 미만이면 기본요금을 반복 적용 (5분 50원 -> 600원)."""
    result = parse_fee_per_hour(
        is_free=False,
        base_time=5,
        base_fee=50,
        add_unit=0,
        add_fee=0,
    )
    assert result.per_hour == 600
    assert result.repeated_rule_applied
    assert "반복 적용 12회" in result.rule_text


def test_fee_add_unit_zero_base_60min() -> None:
    """추가단위가 0 이고 기본시간이 60분 이상이면 기본요금만 반환."""
    result = parse_fee_per_hour(
        is_free=False,
        base_time=60,
        base_fee=1500,
        add_unit=0,
        add_fee=0,
    )
    assert result.per_hour == 1500
    assert not result.repeated_rule_applied
