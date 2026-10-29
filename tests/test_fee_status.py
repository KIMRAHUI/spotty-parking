"""요금 상태(무료 vs 요금 정보 없음)·표시용 이름/주소 정리·리포트 대조 테스트."""

from __future__ import annotations

import json
from dataclasses import asdict
from pathlib import Path
from typing import Any

from parking_assistant.config import DataConfig
from parking_assistant.data.clean import (
    ParkingLotRecord,
    clean_display_address,
    clean_display_name,
    clean_parking_data,
    parse_fee_per_hour,
    parse_operating_hours,
    speakable_name,
)
from parking_assistant.data.collect import RawParkInfoRow, RawParkingInfoRow
from parking_assistant.data.export import export_web_data
from parking_assistant.data.report import generate_quality_report


def _row(
    cd: str,
    name: str,
    addr: str = "서울 강남구 역삼동 100-0",
    *,
    free: str = "유료",
    base_time: float = 5,
    base_fee: float = 400,
    add_unit: float = 5,
    add_fee: float = 400,
    lat: float = 37.5,
    lng: float = 127.03,
    oper: str | None = None,
) -> RawParkInfoRow:
    """테스트용 GetParkInfo 한 행을 만든다."""
    return RawParkInfoRow(
        PKLT_CD=cd,
        PKLT_NM=name,
        ADDR=addr,
        LAT=lat,
        LOT=lng,
        TPKCT=10,
        CHGD_FREE_NM=free,
        PRK_HM=base_time,
        PRK_CRG=base_fee,
        ADD_UNIT_TM_MNT=add_unit,
        ADD_CRG=add_fee,
        OPER_SE_NM=oper,
    )


def _clean(
    tmp_path: Path,
    rows: list[RawParkInfoRow],
    parking_rows: list[RawParkingInfoRow] | None = None,
) -> tuple[list[ParkingLotRecord], dict[str, Any]]:
    """테스트용 정제 실행 (민영 표준데이터·카카오 없이)."""
    cfg = DataConfig(processed_dir=str(tmp_path / "processed"))
    return clean_parking_data(
        cfg=cfg,
        park_rows=rows,
        parking_rows=parking_rows or [],
        cache_dir=tmp_path / "cache",
        include_standard_private=False,
    )


def test_blank_fee_is_not_free() -> None:
    """유료 표기인데 요금 값이 모두 비어 있으면 무료가 아니라 '요금 정보 없음'."""
    result = parse_fee_per_hour(is_free=False, base_time=0, base_fee=0, add_unit=0, add_fee=0)
    assert result.per_hour == 0
    assert not result.fee_known


def test_explicit_free_is_known() -> None:
    """원본에 무료로 표기된 곳은 요금이 확인된 무료."""
    result = parse_fee_per_hour(is_free=True, base_time=0, base_fee=0, add_unit=0, add_fee=0)
    assert result.per_hour == 0
    assert result.fee_known


def test_clean_separates_free_and_unknown(tmp_path: Path) -> None:
    """무료(명시)와 요금 정보 없음이 서로 다른 목록·통계로 분리된다."""
    rows = [
        _row("1", "명시 무료 공영주차장(구)", free="무료", base_fee=0, add_fee=0),
        _row("2", "요금 비어 있음 주차장(구)", addr="서울 강남구 삼성동 1", base_fee=0, add_fee=0),
        _row("3", "정상 유료 주차장(시)", addr="서울 강남구 대치동 2"),
    ]
    records, stats = _clean(tmp_path, rows)
    by_id = {r.id: r for r in records}
    assert by_id["1"].fee_known and by_id["1"].fee_per_hour == 0
    assert not by_id["2"].fee_known
    assert by_id["3"].fee_known and by_id["3"].fee_per_hour == 4800
    assert stats["free_count"] == 1
    assert stats["fee_unknown_count"] == 1
    assert [x["id"] for x in stats["free_parking_lots"]] == ["1"]
    assert [x["id"] for x in stats["fee_unknown_lots"]] == ["2"]


def test_repeated_rule_marks_estimated(tmp_path: Path) -> None:
    """기본요금 반복 환산(추가단위 0)은 추정값 표시가 붙는다."""
    rows = [_row("1", "반복 규칙 주차장", base_time=5, base_fee=50, add_unit=0, add_fee=0)]
    records, stats = _clean(tmp_path, rows)
    assert records[0].fee_per_hour == 600
    assert records[0].fee_estimated
    assert stats["fee_estimated_count"] == 1


def test_display_name_and_address() -> None:
    """(시)/(구) 꼬리표·이중 공백·번지 끝 '-0' 을 정리한다."""
    assert clean_display_name("청계8(남) 공영주차장(시)") == "청계8(남) 공영주차장"
    assert clean_display_name("도봉2동  6공영주차장(구)") == "도봉2동 6공영주차장"
    assert clean_display_name("21-37(구)") == "21-37"
    assert clean_display_address("서울특별시 강남구 신사동 668-0") == "서울특별시 강남구 신사동 668"
    assert clean_display_address("중구 을지로3가 282-8") == "중구 을지로3가 282-8"


def test_record_uses_display_name_and_address(tmp_path: Path) -> None:
    """레코드의 이름·주소는 정리된 값이고 병합 기준(원본 주소)은 그대로 유지된다."""
    records, _ = _clean(tmp_path, [_row("1", "을지로 공영주차장(시)", "서울 중구 을지로3가 282-0")])
    assert records[0].name == "을지로 공영주차장"
    assert records[0].address == "서울 중구 을지로3가 282"


def test_hours_unknown_vs_24h() -> None:
    """0000~0000 은 정보 없음, 0000~2400 만 24시간."""
    assert parse_operating_hours("0000", "0000") == (None, None, False, False)
    assert parse_operating_hours("0000", "2400") == ("0000", "2400", True, False)


def test_report_reconciles_unique_pairs(tmp_path: Path) -> None:
    """리포트가 고유 쌍 = 정제 + 버스 + 거주자 + 좌표 결측 으로 대조한다."""
    rows = [
        _row("1", "정상 A", "서울 강남구 역삼동 1"),
        _row("2", "정상 B", "서울 강남구 역삼동 2"),
        _row("3", "관광버스 전용", "서울 강남구 역삼동 3"),
        _row("4", "거주자우선 주차장", "서울 강남구 역삼동 4"),
        _row("5", "좌표 없음", "서울 강남구 역삼동 5", lat=0.0, lng=0.0),
    ]
    records, stats = _clean(tmp_path, rows)
    assert stats["public_count"] == 2
    assert stats["excluded_bus_lots_count"] == 1
    assert stats["excluded_resident_lots_count"] == 1
    assert stats["coord_missing"] == 1
    out = generate_quality_report(stats, records, tmp_path / "report.md")
    text = out.read_text(encoding="utf-8")
    assert "고유 쌍 대조" in text
    assert "→ 일치" in text


def test_first_minutes_free_is_not_plain_free() -> None:
    """기본 60분 0원 + 추가요금 = 무료가 아니라 '첫 60분만 무료'."""
    result = parse_fee_per_hour(is_free=False, base_time=60, base_fee=0, add_unit=10, add_fee=500)
    assert result.per_hour == 0
    assert result.fee_known
    assert result.free_base_minutes == 60
    paid = parse_fee_per_hour(is_free=False, base_time=5, base_fee=400, add_unit=5, add_fee=400)
    assert paid.free_base_minutes == 0


def test_clean_lists_partial_free_separately(tmp_path: Path) -> None:
    """'첫 N분 무료'는 무료 목록이 아니라 별도 목록과 통계로 간다."""
    rows = [_row("1", "시장 고객주차장(구)", base_time=60, base_fee=0, add_unit=10, add_fee=500)]
    records, stats = _clean(tmp_path, rows)
    assert records[0].free_base_minutes == 60
    assert stats["free_count"] == 0
    assert stats["partial_free_count"] == 1
    assert [x["id"] for x in stats["partial_free_lots"]] == ["1"]


def test_speakable_name() -> None:
    """한글이 없는 이름은 동 이름을 붙여 말로 부를 수 있게 한다."""
    assert speakable_name("21-37", "송파구 잠실동 348") == "잠실동 21-37 주차장"
    assert speakable_name("역말 공영주차장", "은평구 역촌동 12-42") == "역말 공영주차장"


def test_export_includes_fee_flags(tmp_path: Path) -> None:
    """웹으로 내보내는 데이터에 요금 확인 여부·첫 N분 무료 정보가 들어간다."""
    rows = [
        _row("1", "요금 비어 있음", "서울 강남구 삼성동 1", base_fee=0, add_fee=0),
        _row(
            "2",
            "시장 고객주차장",
            "서울 강남구 대치동 2",
            base_time=60,
            base_fee=0,
            add_unit=10,
            add_fee=500,
        ),
    ]
    records, _ = _clean(tmp_path, rows)
    processed = tmp_path / "processed_in"
    processed.mkdir()
    (processed / "parking_lots.json").write_text(
        json.dumps([asdict(r) for r in records], ensure_ascii=False), encoding="utf-8"
    )
    export_web_data(processed, tmp_path / "web")
    out = {
        r["id"]: r
        for r in json.loads((tmp_path / "web/parking_lots.json").read_text(encoding="utf-8"))
    }
    assert out["1"]["fee_known"] is False
    assert out["2"]["fee_known"] is True
    assert out["2"]["free_base_minutes"] == 60


def test_realtime_breakdown_sums_to_rows(tmp_path: Path) -> None:
    """실시간 행은 매칭·미제공·제외·안내 없음 중 하나로 빠짐없이 분류된다."""
    rows = [
        _row("1", "실시간 연동 주차장(시)", "서울 강남구 역삼동 1"),
        _row("2", "실시간 미제공 주차장(시)", "서울 강남구 역삼동 2"),
        _row("3", "관광버스 전용", "서울 강남구 역삼동 3"),
    ]
    rt = [
        RawParkingInfoRow(PKLT_CD="1", PKLT_NM="실시간 연동 주차장(시)", PRK_STTS_YN="1"),
        RawParkingInfoRow(PKLT_CD="2", PKLT_NM="실시간 미제공 주차장(시)", PRK_STTS_YN="0"),
        RawParkingInfoRow(PKLT_CD="3", PKLT_NM="관광버스 전용", PRK_STTS_YN="1"),
        RawParkingInfoRow(PKLT_CD="99", PKLT_NM="안내에 없는 곳", PRK_STTS_YN="1"),
    ]
    records, stats = _clean(tmp_path, rows, rt)
    rb = stats["realtime_breakdown"]
    assert rb["matched"] == 1
    assert rb["not_provided"] == 1
    assert rb["bus_excluded"] == 1
    assert rb["no_info"] == 1
    assert sum(rb.values()) == len(rt)
    text = generate_quality_report(stats, records, tmp_path / "r.md").read_text(encoding="utf-8")
    assert "실시간 대조" in text
