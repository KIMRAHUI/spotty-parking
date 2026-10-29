"""지명 사전: 역·주요 장소는 표준 좌표를 써야 한다 (주소 접두어 평균 버그 회귀 방지)."""

from __future__ import annotations

import json
import math
from pathlib import Path

from parking_assistant.data.place import KNOWN_STATION_COORDS
from parking_assistant.place_normalizer import GAZETTEER

ROOT = Path(__file__).resolve().parents[1]


def _dist_m(a: list[float], b: list[float]) -> float:
    """두 좌표 사이 거리(미터)."""
    r = 6371000
    p1, p2 = math.radians(a[0]), math.radians(b[0])
    dp, dl = p2 - p1, math.radians(b[1] - a[1])
    h = math.sin(dp / 2) ** 2 + math.cos(p1) * math.cos(p2) * math.sin(dl / 2) ** 2
    return 2 * r * math.asin(math.sqrt(h))


def test_all_gazetteer_have_known_coords() -> None:
    """모든 GAZETTEER 지명에 표준 좌표가 있어야 한다."""
    assert set(GAZETTEER) <= set(KNOWN_STATION_COORDS)


def test_web_place_dictionary_uses_known_coords() -> None:
    """앱이 쓰는 지명 사전의 역 좌표가 표준 좌표와 50m 안이어야 한다 (강남역이 대치동이 되던 버그)."""
    d = json.loads((ROOT / "web/public/data/place_dictionary.json").read_text(encoding="utf-8"))
    for name, coord in KNOWN_STATION_COORDS.items():
        assert name in d, name
        assert _dist_m(d[name], coord) < 50, (name, d[name], coord)
