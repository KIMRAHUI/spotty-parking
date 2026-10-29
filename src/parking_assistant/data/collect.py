"""서울시 공공데이터포털 주차장 API 수집기.

- GetParkInfo: 공영주차장 안내 (정적 정보: 요금, 운영시간, 좌표 등)
- GetParkingInfo: 시영주차장 실시간 (실시간 빈자리 정보)
"""

from __future__ import annotations

import json
from pathlib import Path
from typing import Any

import httpx
from pydantic import BaseModel, ConfigDict, Field, ValidationError

from parking_assistant.config import DataConfig, require_env
from parking_assistant.logger import get_logger

log = get_logger("data.collect")


class RawParkInfoRow(BaseModel):
    """GetParkInfo API 단일 주차장 행 검증 모델."""

    model_config = ConfigDict(extra="allow")

    PKLT_CD: str = Field(..., min_length=1)
    PKLT_NM: str = Field(..., min_length=1)
    ADDR: str | None = ""
    PKLT_KND: str | None = None
    PKLT_KND_NM: str | None = None
    OPER_SE: str | None = None
    OPER_SE_NM: str | None = None
    TELNO: str | None = None
    TPKCT: float | int | None = 0.0
    CHGD_FREE_SE: str | None = None
    CHGD_FREE_NM: str | None = None
    WD_OPER_BGNG_TM: str | None = "0000"
    WD_OPER_END_TM: str | None = "0000"
    WE_OPER_BGNG_TM: str | None = "0000"
    WE_OPER_END_TM: str | None = "0000"
    LHLDY_BGNG: str | None = "0000"
    LHLDY: str | None = "0000"
    PRK_CRG: float | int | None = 0.0
    PRK_HM: float | int | None = 0.0
    ADD_CRG: float | int | None = 0.0
    ADD_UNIT_TM_MNT: float | int | None = 0.0
    LAT: float | int | None = 0.0
    LOT: float | int | None = 0.0


class RawParkingInfoRow(BaseModel):
    """GetParkingInfo API 실시간 주차장 행 검증 모델."""

    model_config = ConfigDict(extra="allow")

    PKLT_CD: str = Field(..., min_length=1)
    PKLT_NM: str = Field(..., min_length=1)
    ADDR: str | None = ""
    TPKCT: float | int | None = 0.0
    NOW_PRK_VHCL_CNT: float | int | None = 0.0
    NOW_PRK_VHCL_UPDT_TM: str | None = None
    PRK_STTS_YN: str | None = None


def fetch_seoul_api(api_name: str, key: str, chunk_size: int = 1000) -> list[dict[str, Any]]:
    """서울 열린데이터광장 API를 1,000건 단위로 끝까지 조회한다."""
    base_url = f"http://openapi.seoul.go.kr:8088/{key}/json/{api_name}"
    all_rows: list[dict[str, Any]] = []
    start = 1

    with httpx.Client(timeout=30.0) as client:
        while True:
            end = start + chunk_size - 1
            url = f"{base_url}/{start}/{end}/"
            resp = client.get(url)
            resp.raise_for_status()
            data = resp.json()

            if api_name not in data:
                # 오류 응답 확인
                code = data.get("RESULT", {}).get("CODE", "UNKNOWN")
                msg = data.get("RESULT", {}).get("MESSAGE", "API 응답에 해당 키가 없음")
                log.warning("api_response_abnormal", api=api_name, code=code, message=msg)
                break

            section = data[api_name]
            total_count = section.get("list_total_count", 0)
            rows = section.get("row", [])
            if not rows:
                break

            all_rows.extend(rows)
            log.info(
                "api_chunk_fetched",
                api=api_name,
                start=start,
                end=end,
                fetched=len(rows),
                total=total_count,
            )

            if len(all_rows) >= total_count or len(rows) < chunk_size:
                break
            start += chunk_size

    return all_rows


def collect_park_info(
    raw_dir: Path, key: str | None = None
) -> tuple[list[RawParkInfoRow], int, int]:
    """GetParkInfo 안내 데이터를 수집하여 원본 저장하고 검증된 행을 반환한다."""
    api_key = key or require_env("SEOUL_API_KEY")
    raw_dir.mkdir(parents=True, exist_ok=True)
    out_file = raw_dir / "seoul_park_info.json"

    raw_rows = fetch_seoul_api("GetParkInfo", api_key)
    out_file.write_text(
        json.dumps(raw_rows, indent=2, ensure_ascii=False),
        encoding="utf-8",
    )

    validated_rows: list[RawParkInfoRow] = []
    invalid_count = 0
    for row in raw_rows:
        try:
            validated = RawParkInfoRow.model_validate(row)
            validated_rows.append(validated)
        except ValidationError as err:
            invalid_count += 1
            log.warning(
                "row_invalid", api="GetParkInfo", reason=str(err), pklt_cd=row.get("PKLT_CD")
            )

    log.info(
        "park_info_collected",
        raw_count=len(raw_rows),
        valid_count=len(validated_rows),
        invalid_count=invalid_count,
        saved_to=str(out_file),
    )
    return validated_rows, len(raw_rows), invalid_count


def collect_parking_info(
    raw_dir: Path, key: str | None = None
) -> tuple[list[RawParkingInfoRow], int, int]:
    """GetParkingInfo 실시간 데이터를 수집하여 원본 저장하고 검증된 행을 반환한다."""
    api_key = key or require_env("SEOUL_API_KEY")
    raw_dir.mkdir(parents=True, exist_ok=True)
    out_file = raw_dir / "seoul_parking_info.json"

    raw_rows = fetch_seoul_api("GetParkingInfo", api_key)
    out_file.write_text(
        json.dumps(raw_rows, indent=2, ensure_ascii=False),
        encoding="utf-8",
    )

    validated_rows: list[RawParkingInfoRow] = []
    invalid_count = 0
    for row in raw_rows:
        try:
            validated = RawParkingInfoRow.model_validate(row)
            validated_rows.append(validated)
        except ValidationError as err:
            invalid_count += 1
            log.warning(
                "row_invalid", api="GetParkingInfo", reason=str(err), pklt_cd=row.get("PKLT_CD")
            )

    log.info(
        "parking_info_collected",
        raw_count=len(raw_rows),
        valid_count=len(validated_rows),
        invalid_count=invalid_count,
        saved_to=str(out_file),
    )
    return validated_rows, len(raw_rows), invalid_count


def _validate_rows[T: BaseModel](
    rows: list[dict[str, Any]], model: type[T], api: str
) -> tuple[list[T], int]:
    """저장된 원본 행을 Pydantic 모델로 검증하고 (유효 행, 무효 건수)를 반환한다."""
    valid: list[T] = []
    invalid = 0
    for row in rows:
        try:
            valid.append(model.model_validate(row))
        except ValidationError as err:
            invalid += 1
            log.warning("row_invalid", api=api, reason=str(err), pklt_cd=row.get("PKLT_CD"))
    return valid, invalid


def load_cached_raw(
    raw_dir: Path,
) -> tuple[list[RawParkInfoRow], list[RawParkingInfoRow], dict[str, int]]:
    """API 를 부르지 않고 data/raw 에 저장된 원본으로 수집 결과를 복원한다."""
    park_raw: list[dict[str, Any]] = json.loads(
        (raw_dir / "seoul_park_info.json").read_text(encoding="utf-8")
    )
    parking_raw: list[dict[str, Any]] = json.loads(
        (raw_dir / "seoul_parking_info.json").read_text(encoding="utf-8")
    )
    park_rows, park_invalid = _validate_rows(park_raw, RawParkInfoRow, "GetParkInfo")
    parking_rows, parking_invalid = _validate_rows(parking_raw, RawParkingInfoRow, "GetParkingInfo")
    log.info("raw_loaded_from_cache", park=len(park_rows), parking=len(parking_rows))
    stats = {
        "park_raw_count": len(park_raw),
        "park_valid_count": len(park_rows),
        "park_invalid_count": park_invalid,
        "parking_raw_count": len(parking_raw),
        "parking_valid_count": len(parking_rows),
        "parking_invalid_count": parking_invalid,
    }
    return park_rows, parking_rows, stats


def collect_all(
    cfg: DataConfig,
) -> tuple[list[RawParkInfoRow], list[RawParkingInfoRow], dict[str, int]]:
    """두 API 모두 수집하고 집계 통계를 반환한다 (use_cached_raw 면 저장본을 읽는다)."""
    raw_dir = Path(cfg.raw_dir)
    if cfg.use_cached_raw:
        return load_cached_raw(raw_dir)
    park_rows, park_raw, park_invalid = collect_park_info(raw_dir)
    parking_rows, parking_raw, parking_invalid = collect_parking_info(raw_dir)

    stats = {
        "park_raw_count": park_raw,
        "park_valid_count": len(park_rows),
        "park_invalid_count": park_invalid,
        "parking_raw_count": parking_raw,
        "parking_valid_count": len(parking_rows),
        "parking_invalid_count": parking_invalid,
    }
    return park_rows, parking_rows, stats
