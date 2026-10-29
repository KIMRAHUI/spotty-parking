"""지명 보정, 요금 환산, 설정(Config) 핵심 단위 테스트."""

from __future__ import annotations

import json
from dataclasses import FrozenInstanceError, replace
from pathlib import Path

import pytest

from parking_assistant.config import Config
from parking_assistant.extractors import RuleExtractor, parse_fee_per_hour
from parking_assistant.place_normalizer import PlaceMatch, normalize_place


def test_normalize_place_corrects_stt_typo() -> None:
    """STT 오인식 지명('간남역')을 표준 지명('강남역')으로 보정한다."""
    result = normalize_place("간남역")
    assert isinstance(result, PlaceMatch)
    assert result.place == "강남역"
    assert result.score >= 0.75


def test_normalize_place_keeps_unknown_place() -> None:
    """사전에 없는 지명('부산역')은 억지로 바꾸지 않고 원문 그대로 유지한다."""
    result = normalize_place("부산역")
    assert isinstance(result, PlaceMatch)
    assert result.place == "부산역"
    assert result.score < 0.75


def test_fee_conversion_30min_to_1hour() -> None:
    """'30분에 천원' 표현을 1시간 기준 요금 2000원으로 환산한다."""
    assert parse_fee_per_hour("30분에 천원") == 2000
    extractor = RuleExtractor()
    query = extractor("30분에 천원 주차장 찾아줘")
    assert query.max_fee_per_hour == 2000


def test_config_typo_key_raises_type_error(tmp_path: Path) -> None:
    """설정 JSON에 오타 키가 있으면 TypeError가 발생한다."""
    bad_json = tmp_path / "bad_config.json"
    bad_json.write_text(
        json.dumps({"run_name": "exp-typo", "unknown_typo_key": 123}),
        encoding="utf-8",
    )
    with pytest.raises(TypeError):
        Config.from_json(bad_json)


def test_config_frozen_mutation_raises_error() -> None:
    """frozen dataclass 설정 객체의 필드를 변경하려 하면 에러가 발생한다."""
    cfg = Config()
    with pytest.raises(FrozenInstanceError):
        cfg.run_name = "mutated"  # type: ignore[misc]
    with pytest.raises(FrozenInstanceError):
        cfg.eval.mode = "gemini"  # type: ignore[misc]


def test_config_save_and_from_json_roundtrip(tmp_path: Path) -> None:
    """cfg.save() 후 Config.from_json()으로 다시 읽었을 때 원본 설정과 일치한다."""
    original = replace(
        Config(),
        run_name="exp-roundtrip",
        seed=99,
    )
    saved_path = original.save(tmp_path / "config.json")
    loaded = Config.from_json(saved_path)
    assert loaded == original
