"""웹 프론트엔드 공용 데이터 내보내기 모듈 (web/public/data/).

- web/public/data/parking_lots.json (앱에 필요한 필드만, 좌표 소수점 6자리)
- web/public/data/ordinance_chunks.json
- web/public/data/place_dictionary.json
- 내보낸 파일의 크기를 로그로 기록
"""

from __future__ import annotations

import json
import shutil
from pathlib import Path
from typing import Any

from parking_assistant.logger import get_logger

log = get_logger("data.export")


def export_web_data(
    processed_dir: Path | str = "data/processed",
    web_data_dir: Path | str = "web/public/data",
) -> dict[str, int]:
    """정제된 주차장 데이터 및 조례/지명 사전 자원을 웹 앱 공용 디렉토리로 내보낸다."""
    p_dir = Path(processed_dir)
    out_dir = Path(web_data_dir)
    out_dir.mkdir(parents=True, exist_ok=True)

    file_sizes: dict[str, int] = {}

    # 1. parking_lots.json (앱 필수 필드 선별, 좌표 소수점 6자리)
    src_lots_path = p_dir / "parking_lots.json"
    if src_lots_path.exists():
        raw_lots: list[dict[str, Any]] = json.loads(src_lots_path.read_text(encoding="utf-8"))
        app_lots: list[dict[str, Any]] = []

        for r in raw_lots:
            app_lots.append(
                {
                    "id": str(r["id"]),
                    "name": str(r["name"]),
                    "address": str(r["address"]),
                    "lat": round(float(r["lat"]), 6),
                    "lng": round(float(r["lng"]), 6),
                    "operator": str(r["operator"]),
                    "kind": str(r["kind"]),
                    "fee_per_hour": int(r.get("fee_per_hour", 0)),
                    "feePerHour": int(r.get("fee_per_hour", 0)),
                    "fee_known": bool(r.get("fee_known", True)),
                    "fee_estimated": bool(r.get("fee_estimated", False)),
                    "free_base_minutes": int(r.get("free_base_minutes", 0)),
                    "open_24h": bool(r.get("open_24h", False)),
                    "open24h": bool(r.get("open_24h", False)),
                    "weekday_open": r.get("weekday_open"),
                    "weekday_close": r.get("weekday_close"),
                    "weekend_open": r.get("weekend_open"),
                    "weekend_close": r.get("weekend_close"),
                    "holiday_open": r.get("holiday_open"),
                    "holiday_close": r.get("holiday_close"),
                    "total_spaces": int(r.get("total_spaces", 0)),
                    "realtime_supported": bool(r.get("realtime_supported", False)),
                }
            )

        dest_lots_path = out_dir / "parking_lots.json"
        dest_lots_path.write_text(
            json.dumps(app_lots, ensure_ascii=False, indent=2),
            encoding="utf-8",
        )
        size = dest_lots_path.stat().st_size
        file_sizes["parking_lots.json"] = size
        log.info(
            "data_exported",
            file="parking_lots.json",
            records=len(app_lots),
            size_bytes=size,
            size_kb=round(size / 1024, 1),
        )
    else:
        log.warning("export_source_missing", path=str(src_lots_path))

    # 2. ordinance_chunks.json
    src_ordinance = p_dir / "ordinance_chunks.json"
    if src_ordinance.exists():
        dest_ordinance = out_dir / "ordinance_chunks.json"
        shutil.copy2(src_ordinance, dest_ordinance)
        size = dest_ordinance.stat().st_size
        file_sizes["ordinance_chunks.json"] = size
        log.info(
            "data_exported",
            file="ordinance_chunks.json",
            size_bytes=size,
            size_kb=round(size / 1024, 1),
        )
    else:
        log.warning("export_source_missing", path=str(src_ordinance))

    # 3. place_dictionary.json
    src_place = p_dir / "place_dictionary.json"
    if src_place.exists():
        dest_place = out_dir / "place_dictionary.json"
        shutil.copy2(src_place, dest_place)
        size = dest_place.stat().st_size
        file_sizes["place_dictionary.json"] = size
        log.info(
            "data_exported",
            file="place_dictionary.json",
            size_bytes=size,
            size_kb=round(size / 1024, 1),
        )
    else:
        log.warning("export_source_missing", path=str(src_place))

    return file_sizes
