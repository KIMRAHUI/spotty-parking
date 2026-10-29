"""지명 사전 구축 모듈 (구·동 + GAZETTEER 역/주요지역 좌표 사전).

- 정제된 주소에서 구·동 이름을 추출하고 해당 주차장들의 평균 좌표를 계산
- 기존 GAZETTEER(역/주요 거점)와 통합하여 {이름: [lat, lng]} 형태로 저장
"""

from __future__ import annotations

import json
from collections import defaultdict
from pathlib import Path

from parking_assistant.data.clean import ParkingLotRecord
from parking_assistant.logger import get_logger
from parking_assistant.place_normalizer import GAZETTEER

log = get_logger("data.place")

# GAZETTEER 주요 역/장소의 표준 좌표 (주차장 매칭 실패 시 fallback 용도)
KNOWN_STATION_COORDS: dict[str, list[float]] = {
    "강남역": [37.497952, 127.027619],
    "역삼역": [37.500622, 127.036456],
    "선릉역": [37.504856, 127.048807],
    "삼성역": [37.508844, 127.063160],
    "교대역": [37.493415, 127.014080],
    "서초역": [37.491897, 127.007917],
    "양재역": [37.484288, 127.034420],
    "신논현역": [37.504598, 127.025060],
    "홍대입구역": [37.557192, 126.925381],
    "합정역": [37.549463, 126.913739],
    "신촌역": [37.555134, 126.936893],
    "이대역": [37.556733, 126.946013],
    "망원역": [37.556094, 126.910052],
    "상수역": [37.547777, 126.922849],
    "여의도": [37.521569, 126.924178],
    "여의도역": [37.521569, 126.924178],
    "영등포역": [37.515556, 126.907778],
    "당산역": [37.534380, 126.902283],
    "잠실역": [37.513261, 127.100133],
    "석촌역": [37.505431, 127.106997],
    "송파역": [37.499607, 127.112316],
    "건대입구역": [37.540705, 127.069231],
    "성수역": [37.544583, 127.055961],
    "왕십리역": [37.561533, 127.037732],
    "종로3가역": [37.571688, 126.991857],
    "광화문": [37.575937, 126.976829],
    "시청역": [37.565438, 126.977218],
    "을지로입구역": [37.566014, 126.982618],
    "명동역": [37.560989, 126.986325],
    "동대문역": [37.571420, 127.009745],
    "서울역": [37.554648, 126.972559],
    "용산역": [37.529882, 126.964801],
    "이태원역": [37.534488, 126.994017],
    "한남동": [37.534086, 127.002150],
    "압구정역": [37.527072, 127.028461],
    "청담역": [37.519365, 127.053775],
    "가로수길": [37.520300, 127.023000],
    "코엑스": [37.511846, 127.059156],
    "롯데월드": [37.511115, 127.098167],
}


ALL_25_GUS: tuple[str, ...] = (
    "강남구",
    "강동구",
    "강북구",
    "강서구",
    "관악구",
    "광진구",
    "구로구",
    "금천구",
    "노원구",
    "도봉구",
    "동대문구",
    "동작구",
    "마포구",
    "서대문구",
    "서초구",
    "성동구",
    "성북구",
    "송파구",
    "양천구",
    "영등포구",
    "용산구",
    "은평구",
    "종로구",
    "중구",
    "중랑구",
)


def extract_gu_dong(address: str) -> tuple[str | None, str | None]:
    """주소에서 구, 동/로/가 이름을 추출한다."""
    parts = address.split()
    gu: str | None = None
    dong: str | None = None

    for p in parts:
        token = p.strip()
        if not gu:
            for g in ALL_25_GUS:
                if g in token:
                    gu = g
                    break
        if (
            not dong
            and any(token.endswith(suffix) for suffix in ("동", "로", "가"))
            and not token.endswith("구")
        ):
            dong = token

    return gu, dong


def build_place_dictionary(
    records: list[ParkingLotRecord],
    out_path: Path,
) -> dict[str, list[float]]:
    """정제된 주차장 레코드에서 지명 사전을 생성하여 JSON으로 저장한다."""
    gu_coords: dict[str, list[tuple[float, float]]] = defaultdict(list)
    dong_coords: dict[str, list[tuple[float, float]]] = defaultdict(list)

    for r in records:
        if r.lat <= 0.0 or r.lng <= 0.0:
            continue
        gu, dong = extract_gu_dong(r.address)
        if gu:
            gu_coords[gu].append((r.lat, r.lng))
        if dong:
            dong_coords[dong].append((r.lat, r.lng))

    place_dict: dict[str, list[float]] = {}

    # 1. 구 평균 좌표
    for gu, coords in gu_coords.items():
        avg_lat = sum(c[0] for c in coords) / len(coords)
        avg_lng = sum(c[1] for c in coords) / len(coords)
        place_dict[gu] = [round(avg_lat, 7), round(avg_lng, 7)]

    # 2. 동 평균 좌표
    for dong, coords in dong_coords.items():
        avg_lat = sum(c[0] for c in coords) / len(coords)
        avg_lng = sum(c[1] for c in coords) / len(coords)
        place_dict[dong] = [round(avg_lat, 7), round(avg_lng, 7)]

    # 3. GAZETTEER 역/장소 통합
    # 표준 좌표가 있으면 무조건 그 값을 쓴다.
    # (예전 버그: "강남역" 에서 "역" 을 뗀 "강남" 이 강남구 모든 주소에 들어가 강남구 평균 좌표가 되고,
    #  "서울역" 은 "서울특별시" 때문에 서울 전체 평균이 되어 최대 8.7km 틀렸다.)
    for cand in GAZETTEER:
        if cand in KNOWN_STATION_COORDS:
            place_dict[cand] = KNOWN_STATION_COORDS[cand]
            continue
        # 표준 좌표가 없을 때만: 주차장 "이름"에 지명 전체가 들어간 경우의 평균 (주소·접두어 매칭 금지)
        matching_lots = [r for r in records if cand in r.name and r.lat > 0.0 and r.lng > 0.0]
        if matching_lots:
            avg_lat = sum(r.lat for r in matching_lots) / len(matching_lots)
            avg_lng = sum(r.lng for r in matching_lots) / len(matching_lots)
            place_dict[cand] = [round(avg_lat, 7), round(avg_lng, 7)]
            log.warning("place_estimated_from_lots", place=cand, lots=len(matching_lots))

    out_path.parent.mkdir(parents=True, exist_ok=True)
    out_path.write_text(
        json.dumps(place_dict, indent=2, ensure_ascii=False),
        encoding="utf-8",
    )

    log.info(
        "place_dictionary_built",
        total_places=len(place_dict),
        gu_count=len(gu_coords),
        dong_count=len(dong_coords),
        gazetteer_count=len(GAZETTEER),
        out_path=str(out_path),
    )
    return place_dict
