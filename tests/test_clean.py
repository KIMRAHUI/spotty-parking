"""주차장 중복 병합, 버스 제외, 운영시간 판별 단위 테스트."""

from __future__ import annotations

from datetime import datetime
from pathlib import Path

from parking_assistant.config import DataConfig
from parking_assistant.data.clean import (
    ParkingLotRecord,
    clean_parking_data,
    is_open_at,
)
from parking_assistant.data.collect import RawParkInfoRow


def test_merge_same_code_different_address(tmp_path: Path) -> None:
    """같은 PKLT_CD라도 주소가 다르면 별개 주차장(2건)으로 분리된다."""
    row1 = RawParkInfoRow(
        PKLT_CD="10001",
        PKLT_NM="테스트 공영 1",
        ADDR="서울 강남구 역삼동 100",
        LAT=37.5000,
        LOT=127.0300,
        TPKCT=10,
        CHGD_FREE_NM="유료",
        PRK_HM=5,
        PRK_CRG=400,
    )
    row2 = RawParkInfoRow(
        PKLT_CD="10001",
        PKLT_NM="테스트 공영 2",
        ADDR="서울 종로구 청진동 200",
        LAT=37.5700,
        LOT=126.9800,
        TPKCT=15,
        CHGD_FREE_NM="유료",
        PRK_HM=5,
        PRK_CRG=400,
    )

    cfg = DataConfig(processed_dir=str(tmp_path / "processed"), coord_match_max_m=150)
    records, _stats = clean_parking_data(
        cfg=cfg,
        park_rows=[row1, row2],
        parking_rows=[],
        cache_dir=tmp_path / "cache",
        include_standard_private=False,
    )

    assert len(records) == 2
    ids = {r.id for r in records}
    assert ids == {"10001-1", "10001-2"}


def test_merge_same_code_same_address_euljiro_style(tmp_path: Path) -> None:
    """같은 PKLT_CD + 같은 주소(공백/번지 정규화 후)는 거리와 상관없이 1건으로 합쳐지고 주차면수 합산."""
    row1 = RawParkInfoRow(
        PKLT_CD="1367804",
        PKLT_NM="을지로 공영주차장",
        ADDR="서울 중구 을지로3가 282-8",
        LAT=37.5660,
        LOT=126.9910,
        TPKCT=1,
    )
    row2 = RawParkInfoRow(
        PKLT_CD="1367804",
        PKLT_NM="을지로 공영주차장",
        ADDR="중구 을지로3가 282-8",  # '서울' 생략 표기라도 정규화 일치
        LAT=37.5675,
        LOT=126.9925,  # 150m 초과 거리라도 같은 주소면 하나로 병합
        TPKCT=1,
    )

    cfg = DataConfig(processed_dir=str(tmp_path / "processed"), coord_match_max_m=150)
    records, stats = clean_parking_data(
        cfg=cfg,
        park_rows=[row1, row2],
        parking_rows=[],
        cache_dir=tmp_path / "cache",
        include_standard_private=False,
    )

    assert len(records) == 1
    assert records[0].id == "1367804"
    assert records[0].total_spaces == 2
    assert stats["merged_rows"] == 1


def test_exclude_bus_only_parking(tmp_path: Path) -> None:
    """이름에 '관광버스'가 들어가거나 버스 전용 주차장은 결과에서 제외된다."""
    row_bus = RawParkInfoRow(
        PKLT_CD="99901",
        PKLT_NM="남산공원 관광버스전용 주차장",
        ADDR="서울 중구 남산동 1-1",
        OPER_SE_NM="버스전용 주차장",
        LAT=37.5500,
        LOT=126.9800,
        TPKCT=20,
    )
    row_normal = RawParkInfoRow(
        PKLT_CD="99902",
        PKLT_NM="남산 일반 공영주차장",
        ADDR="서울 중구 회현동 2-2",
        LAT=37.5550,
        LOT=126.9850,
        TPKCT=30,
    )

    cfg = DataConfig(processed_dir=str(tmp_path / "processed"))
    records, stats = clean_parking_data(
        cfg=cfg,
        park_rows=[row_bus, row_normal],
        parking_rows=[],
        cache_dir=tmp_path / "cache",
        include_standard_private=False,
    )

    assert len(records) == 1
    assert records[0].id == "99902"
    assert stats["excluded_bus_lots_count"] == 1


def test_exclude_resident_parking(tmp_path: Path) -> None:
    """이름에 '거주자'가 들어간 주차장은 결과에서 제외된다."""
    row_resident = RawParkInfoRow(
        PKLT_CD="88801",
        PKLT_NM="마포 거주자우선주차장",
        ADDR="서울 마포구 공덕동 10-1",
        OPER_SE_NM="거주자우선",
        LAT=37.5450,
        LOT=126.9500,
        TPKCT=10,
    )
    row_normal = RawParkInfoRow(
        PKLT_CD="88802",
        PKLT_NM="공덕 공영주차장",
        ADDR="서울 마포구 공덕동 10-2",
        LAT=37.5460,
        LOT=126.9510,
        TPKCT=20,
    )

    cfg = DataConfig(processed_dir=str(tmp_path / "processed"))
    records, stats = clean_parking_data(
        cfg=cfg,
        park_rows=[row_resident, row_normal],
        parking_rows=[],
        cache_dir=tmp_path / "cache",
        include_standard_private=False,
    )

    assert len(records) == 1
    assert records[0].id == "88802"
    assert stats["excluded_resident_lots_count"] == 1


def test_standard_private_dedup_against_public(tmp_path: Path) -> None:
    """표준데이터 민영 주차장이 공영 주차장과 50m 이내이고 이름이 비슷하면 중복 제거된다."""
    from parking_assistant.data.clean import load_standard_private_parking

    standard_xls = Path("data/raw/standard_parking.xls")
    if not standard_xls.exists():
        return

    # standard_parking.xls 의 '새울주차장' (lat=37.470584, lng=126.898553)과 50m 이내 + 유사 이름 공영 주차장
    mock_public = [
        ParkingLotRecord(
            id="pub_01",
            name="새울 공영주차장",
            address="서울특별시 금천구 시흥대로 414",
            lat=37.470584,
            lng=126.898553,
            operator="공영",
            kind="노외",
            fee_per_hour=1200,
            open_24h=True,
            overnight=False,
            weekday_open="0000",
            weekday_close="2400",
            weekend_open="0000",
            weekend_close="2400",
            holiday_open="0000",
            holiday_close="2400",
            total_spaces=50,
            realtime_supported=False,
            source="seoul_open_data",
        )
    ]

    private_records, deduped_count = load_standard_private_parking(standard_xls, mock_public)
    assert deduped_count >= 1
    # '새울주차장'은 제외되어 결과에 없어야 함
    assert not any(p.name == "새울주차장" for p in private_records)


def test_is_open_at_overnight() -> None:
    """0500~0100 자정 넘김 주차장의 00:30 열림, 02:00 닫힘 판정 테스트."""
    record = ParkingLotRecord(
        id="test_overnight",
        name="심야 주차장",
        address="서울시",
        lat=37.5,
        lng=127.0,
        operator="공영",
        kind="노외",
        fee_per_hour=2000,
        open_24h=False,
        overnight=True,
        weekday_open="0500",
        weekday_close="0100",
        weekend_open="0500",
        weekend_close="0100",
        holiday_open=None,
        holiday_close=None,
        total_spaces=10,
        realtime_supported=False,
        source="test",
    )

    # 월요일(weekday=0) 00:30 -> 열림
    dt_open = datetime(2026, 10, 26, 0, 30)
    assert is_open_at(record, dt_open) is True

    # 월요일(weekday=0) 02:00 -> 닫힘
    dt_closed = datetime(2026, 10, 26, 2, 0)
    assert is_open_at(record, dt_closed) is False


def test_is_open_at_no_info() -> None:
    """운영시간 정보 없음(0000~0000 또는 None)은 None을 반환한다."""
    record = ParkingLotRecord(
        id="test_no_info",
        name="정보미등록 주차장",
        address="서울시",
        lat=37.5,
        lng=127.0,
        operator="공영",
        kind="노외",
        fee_per_hour=0,
        open_24h=False,
        overnight=False,
        weekday_open=None,
        weekday_close=None,
        weekend_open=None,
        weekend_close=None,
        holiday_open=None,
        holiday_close=None,
        total_spaces=10,
        realtime_supported=False,
        source="test",
    )

    dt = datetime(2026, 10, 26, 14, 0)
    assert is_open_at(record, dt) is None
