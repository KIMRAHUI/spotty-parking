"""서울시 주차장 안내 및 실시간 데이터 정제 모듈.

- 원본 행 검증 및 PKLT_CD + 정규화 주소 기준 병합
- 버스 전용 및 거주자 우선/전용 주차장 제외 (resident_only, bus_only)
- 전국주차장정보표준데이터 민영 주차장 추가 (구로·금천) 및 50m 공영 중복 제거
- 유료/무료 판정 및 시간당 요금 환산 (추가단위 0 + 60분 미만 반복 적용 규칙)
- 운영시간 overnight(자정 넘김) 판별, 0000~0000 정보 없음(None) 처리, is_open_at 함수
- 0.0 좌표 카카오 주소/키워드 2단계 검색 보완 (data/cache/geocode.json)
- 실시간 API 매칭 (코드 우선, 이름+주소 보조)
- data/processed/parking_lots.json 및 .csv 저장
"""

from __future__ import annotations

import csv
import json
import math
import re
from collections import defaultdict
from dataclasses import asdict, dataclass
from datetime import datetime, time
from difflib import SequenceMatcher
from pathlib import Path
from typing import Any, NamedTuple

import httpx
import xlrd

from parking_assistant.config import DataConfig
from parking_assistant.data.collect import RawParkInfoRow, RawParkingInfoRow
from parking_assistant.logger import get_logger

log = get_logger("data.clean")


class FeeParse(NamedTuple):
    """시간당 요금 환산 결과."""

    per_hour: int
    rule_text: str
    repeated_rule_applied: bool = False
    fee_known: bool = True  # False 면 원본에 요금 값이 비어 있음 (무료가 아님)
    free_base_minutes: int = 0  # 기본시간만 무료이고 이후 유료인 경우 그 분 수


@dataclass(slots=True)
class ParkingLotRecord:
    """정제된 단일 주차장 레코드."""

    id: str
    name: str
    address: str
    lat: float
    lng: float
    operator: str  # "공영" / "민영"
    kind: str  # "노외" / "노상" / "부설"
    fee_per_hour: int  # 원, 무료=0
    open_24h: bool
    overnight: bool  # 자정을 넘기는 운영 여부
    weekday_open: str | None
    weekday_close: str | None
    weekend_open: str | None
    weekend_close: str | None
    holiday_open: str | None
    holiday_close: str | None
    total_spaces: int
    realtime_supported: bool
    source: str
    fee_known: bool = True  # False: 요금 정보 없음 (fee_per_hour=0 이어도 무료 아님)
    fee_estimated: bool = False  # True: 기본요금 반복 규칙으로 환산한 추정값
    free_base_minutes: int = 0  # 0 이 아니면 '첫 N분 무료' (이후 유료)


def haversine_distance_m(lat1: float, lon1: float, lat2: float, lon2: float) -> float:
    """두 위경도 좌표 간 구면 거리(미터)를 계산한다."""
    r = 6371000.0
    phi1, phi2 = math.radians(lat1), math.radians(lat2)
    dphi = math.radians(lat2 - lat1)
    dlambda = math.radians(lon2 - lon1)
    a = math.sin(dphi / 2.0) ** 2 + math.cos(phi1) * math.cos(phi2) * math.sin(dlambda / 2.0) ** 2
    return 2.0 * r * math.atan2(math.sqrt(a), math.sqrt(1.0 - a))


def normalize_address(addr: str | None) -> str:
    """주소의 공백, '서울특별시'/'서울', 번지 표기를 정규화한다."""
    if not addr:
        return ""
    s = addr.strip().replace("서울특별시", "서울")
    tokens = s.split()
    if tokens and tokens[0].endswith("구"):
        tokens.insert(0, "서울")
    normalized: list[str] = []
    for t in tokens:
        if "-" in t:
            parts = t.split("-")
            if len(parts) == 2 and parts[1] == "0":
                normalized.append(parts[0])
            else:
                normalized.append(t)
        else:
            normalized.append(t)
    return " ".join(normalized)


_OWNER_SUFFIX = re.compile(r"\s*\((?:시|구)\)\s*$")
_ZERO_SUBNO = re.compile(r"(\d+)-0")


def clean_display_name(name: str | None) -> str:
    """안내용 이름: 공백을 정리하고 끝의 소유 구분 꼬리표 (시)/(구)를 뗀다."""
    s = " ".join((name or "").split())
    return _OWNER_SUFFIX.sub("", s).strip()


def clean_display_address(addr: str | None) -> str:
    """안내용 주소: 번지 끝의 '-0'(부번 없음)을 제거하고 공백을 정리한다."""
    tokens = (addr or "").split()
    return " ".join(m.group(1) if (m := _ZERO_SUBNO.fullmatch(tok)) else tok for tok in tokens)


def speakable_name(name: str, address: str) -> str:
    """이름에 한글이 없으면(예: '21-37') 동 이름을 붙여 말로 부를 수 있게 한다."""
    if re.search(r"[가-힣]", name):
        return name
    dong = next(
        (t for t in address.split() if t.endswith(("동", "가", "로")) and not t.endswith("구")),
        "",
    )
    return f"{dong} {name} 주차장".strip()


def summarize_realtime_match(
    parking_rows: list[RawParkingInfoRow],
    park_rows: list[RawParkInfoRow],
    public_records: list[ParkingLotRecord],
    bus_codes: set[str],
    resident_codes: set[str],
) -> dict[str, int]:
    """실시간 API 행이 정제 결과와 어떻게 대응되는지 사유별로 센다 (합계 = 실시간 행 수)."""
    info_codes = {r.PKLT_CD for r in park_rows}
    final_by_code: dict[str, list[ParkingLotRecord]] = defaultdict(list)
    for rec in public_records:
        final_by_code[rec.id.split("-")[0]].append(rec)
    counts = {
        "matched": 0,
        "not_provided": 0,
        "bus_excluded": 0,
        "resident_excluded": 0,
        "coord_excluded": 0,
        "no_info": 0,
    }
    for row in parking_rows:
        cd = row.PKLT_CD
        if cd not in info_codes:
            counts["no_info"] += 1
        elif cd in bus_codes:
            counts["bus_excluded"] += 1
        elif cd in resident_codes:
            counts["resident_excluded"] += 1
        elif cd not in final_by_code:
            counts["coord_excluded"] += 1
        elif any(r.realtime_supported for r in final_by_code[cd]):
            counts["matched"] += 1
        else:
            counts["not_provided"] += 1
    return counts


def format_hours(r: ParkingLotRecord) -> str:
    """리포트용 평일 운영시간 문구 (정보 없음과 24시간을 구분)."""
    if r.open_24h:
        return "24시간"
    if r.weekday_open is None or r.weekday_close is None:
        return "정보 없음"
    return f"평일 {r.weekday_open}~{r.weekday_close}"


def lot_summary(r: ParkingLotRecord) -> dict[str, Any]:
    """리포트 표에 쓰는 주차장 요약."""
    return {
        "id": r.id,
        "name": r.name,
        "address": r.address,
        "operator": r.operator,
        "total_spaces": r.total_spaces,
        "operating_hours": format_hours(r),
    }


def parse_fee_per_hour(
    is_free: bool,
    base_time: float | None,
    base_fee: float | None,
    add_unit: float | None,
    add_fee: float | None,
) -> FeeParse:
    """기본시간(분), 기본요금, 추가단위(분), 추가요금으로 60분 요금을 계산한다."""
    if is_free:
        return FeeParse(per_hour=0, rule_text="무료", repeated_rule_applied=False)

    b_time = int(base_time or 0)
    b_fee = int(base_fee or 0)
    a_unit = int(add_unit or 0)
    a_fee = int(add_fee or 0)
    # 기본요금 0 + 추가요금 있음 = 무료가 아니라 '첫 N분만 무료'
    free_base = b_time if (b_fee == 0 and a_fee > 0 and b_time > 0) else 0

    if b_fee == 0 and a_fee == 0:
        # 유료로 표기됐는데 요금 값이 비어 있음 → 무료로 단정하지 않는다
        return FeeParse(
            per_hour=0, rule_text="요금 정보 없음", repeated_rule_applied=False, fee_known=False
        )

    # 추가단위가 0 이거나 추가요금이 0 인 경우
    if a_unit <= 0 or a_fee <= 0:
        if 0 < b_time < 60 and b_fee > 0:
            units = math.ceil(60 / b_time)
            total = units * b_fee
            rule_desc = f"기본 {b_time}분 {b_fee}원 (반복 적용 {units}회)"
            return FeeParse(per_hour=total, rule_text=rule_desc, repeated_rule_applied=True)
        rule_desc = f"기본 {b_time}분 {b_fee}원" if b_time > 0 else f"{b_fee}원"
        return FeeParse(
            per_hour=b_fee,
            rule_text=rule_desc,
            repeated_rule_applied=False,
            free_base_minutes=free_base,
        )

    # 기본시간이 60분 이상이면 기본요금만으로 60분 충족
    if b_time >= 60:
        return FeeParse(
            per_hour=b_fee,
            rule_text=f"기본 {b_time}분 {b_fee}원",
            repeated_rule_applied=False,
            free_base_minutes=free_base,
        )

    # 60분 중 잔여 시간에 대한 추가 요금 계산
    remaining = max(0, 60 - b_time)
    units = math.ceil(remaining / a_unit)
    total = b_fee + units * a_fee
    rule_desc = f"기본 {b_time}분 {b_fee}원 + 추가 {a_unit}분당 {a_fee}원"
    return FeeParse(
        per_hour=total,
        rule_text=rule_desc,
        repeated_rule_applied=False,
        free_base_minutes=free_base,
    )


def parse_operating_hours(
    bgng_tm: str | None, end_tm: str | None
) -> tuple[str | None, str | None, bool, bool]:
    """운영시간을 정제하여 (open_tm, close_tm, open_24h, overnight)을 반환한다."""
    bgng = bgng_tm.replace(":", "") if bgng_tm else "0000"
    end = end_tm.replace(":", "") if end_tm else "0000"

    # 0000~0000 은 24시간이 아니라 "정보 없음"
    if bgng == "0000" and end == "0000":
        return None, None, False, False

    # 0000~2400 (또는 0000~2359) 일 때만 24시간
    if bgng == "0000" and end in ("2400", "2359"):
        return "0000", "2400", True, False

    try:
        b_val = int(bgng)
        e_val = int(end)
        overnight = e_val < b_val
    except ValueError:
        overnight = False

    return bgng, end, False, overnight


def is_open_at(record: ParkingLotRecord, dt: datetime) -> bool | None:
    """주어진 일시(dt)에 주차장이 운영 중인지 판단한다."""
    if record.open_24h:
        return True

    weekday = dt.weekday()
    if weekday < 5:
        open_tm = record.weekday_open
        close_tm = record.weekday_close
    else:
        open_tm = record.weekend_open or record.holiday_open
        close_tm = record.weekend_close or record.holiday_close

    if not open_tm or not close_tm or (open_tm == "0000" and close_tm == "0000"):
        return None

    if open_tm == "0000" and close_tm in ("2400", "2359"):
        return True

    try:
        start_hour, start_min = int(open_tm[:2]), int(open_tm[2:])
        end_hour, end_min = int(close_tm[:2]), int(close_tm[2:])
    except (ValueError, IndexError):
        return None

    curr_time = dt.time()
    start_time = time(start_hour, start_min)

    if (end_hour == 24 and end_min == 0) or (end_hour == 23 and end_min == 59):
        end_time = time(23, 59, 59)
    else:
        end_time = time(end_hour, end_min)

    if start_time > end_time:
        return curr_time >= start_time or curr_time <= end_time
    else:
        return start_time <= curr_time <= end_time


class KakaoGeocoder:
    """카카오 로컬 주소/키워드 검색 클라이언트 (결과 파일 캐시)."""

    def __init__(self, cache_file: Path, rest_key: str | None = None) -> None:
        self.cache_file = cache_file
        self.cache_file.parent.mkdir(parents=True, exist_ok=True)
        self.cache: dict[str, list[float] | None] = {}
        if self.cache_file.exists():
            try:
                raw_cache = json.loads(self.cache_file.read_text(encoding="utf-8"))
                self.cache = {k: v for k, v in raw_cache.items() if v is not None}
            except (json.JSONDecodeError, OSError):
                self.cache = {}
        self.rest_key = rest_key
        self._client: httpx.Client | None = None

    def get_client(self) -> httpx.Client:
        """HTTP 클라이언트를 초기화하고 사전 403 검증을 수행한다."""
        if self._client is None:
            headers = {"Authorization": f"KakaoAK {self.rest_key}"} if self.rest_key else {}
            self._client = httpx.Client(headers=headers, timeout=5.0)
            if self.rest_key:
                resp = self._client.get(
                    "https://dapi.kakao.com/v2/local/search/address.json",
                    params={"query": "서울시청"},
                )
                if resp.status_code == 403:
                    msg = f"카카오 로컬 API 403 권한 오류: {resp.text}"
                    log.error("kakao_403_forbidden", response=resp.text)
                    raise RuntimeError(msg)
        return self._client

    def save_cache(self) -> None:
        """캐시를 파일로 저장한다."""
        self.cache_file.write_text(
            json.dumps(self.cache, indent=2, ensure_ascii=False),
            encoding="utf-8",
        )

    def geocode(self, address: str) -> tuple[float, float] | None:
        """주소로 좌표 (lat, lng)를 검색한다. 주소 검색 실패 시 키워드 검색 시도."""
        clean_addr = address.strip()
        if not clean_addr:
            return None

        if clean_addr in self.cache:
            coords = self.cache[clean_addr]
            return (coords[0], coords[1]) if coords else None

        if not self.rest_key:
            return None

        client = self.get_client()
        try:
            resp = client.get(
                "https://dapi.kakao.com/v2/local/search/address.json",
                params={"query": clean_addr},
            )
            if resp.status_code == 403:
                msg = f"카카오 로컬 API 403 권한 오류: {resp.text}"
                log.error("kakao_403_forbidden", response=resp.text)
                raise RuntimeError(msg)

            docs = resp.json().get("documents", [])
            if not docs:
                resp_kw = client.get(
                    "https://dapi.kakao.com/v2/local/search/keyword.json",
                    params={"query": clean_addr},
                )
                if resp_kw.status_code == 403:
                    msg = f"카카오 로컬 API 403 권한 오류: {resp_kw.text}"
                    log.error("kakao_403_forbidden", response=resp_kw.text)
                    raise RuntimeError(msg)
                docs = resp_kw.json().get("documents", [])

            if docs:
                lat = float(docs[0]["y"])
                lng = float(docs[0]["x"])
                self.cache[clean_addr] = [lat, lng]
                return (lat, lng)

            self.cache[clean_addr] = None
            return None
        except httpx.HTTPError as exc:
            log.warning("kakao_geocode_error", address=clean_addr, error=str(exc))
            return None

    def close(self) -> None:
        if self._client is not None:
            self._client.close()
            self._client = None


def load_standard_private_parking(
    standard_xls_path: Path,
    public_records: list[ParkingLotRecord],
) -> tuple[list[ParkingLotRecord], int]:
    """전국주차장정보표준데이터에서 서울 민영 주차장을 읽고 공영 데이터와 중복 제거 후 반환한다."""
    if not standard_xls_path.exists():
        log.warning("standard_parking_file_not_found", path=str(standard_xls_path))
        return [], 0

    wb = xlrd.open_workbook(str(standard_xls_path))
    sheet = wb.sheet_by_index(0)

    candidates: list[list[Any]] = []
    for r in range(2, sheet.nrows):
        row_vals = [sheet.cell_value(r, c) for c in range(sheet.ncols)]
        oper_type = str(row_vals[2]).strip()
        doro_addr = str(row_vals[4]).strip()
        jibun_addr = str(row_vals[5]).strip()
        # 주소에 "서울"이 있고 주차장구분이 "민영"
        if ("서울" in doro_addr or "서울" in jibun_addr) and "민영" in oper_type:
            candidates.append(row_vals)

    private_records: list[ParkingLotRecord] = []
    deduped_count = 0

    for row in candidates:
        lot_id = str(row[0]).strip()
        name = str(row[1]).strip()
        doro_addr = str(row[4]).strip()
        jibun_addr = str(row[5]).strip()
        address = doro_addr or jibun_addr
        kind_str = str(row[3]).strip()
        kind = "노상" if "노상" in kind_str else ("부설" if "부설" in kind_str else "노외")

        try:
            lat = float(row[28])
            lng = float(row[29])
        except (ValueError, TypeError):
            continue

        if lat <= 0.0 or lng <= 0.0:
            continue

        # 공영 데이터와 50m 이내 + 이름이 비슷하면 중복으로 보고 제외
        is_duplicate = False
        for pub in public_records:
            dist = haversine_distance_m(lat, lng, pub.lat, pub.lng)
            if dist <= 50.0:
                sim = SequenceMatcher(None, name, pub.name).ratio()
                if sim >= 0.5 or name in pub.name or pub.name in name:
                    is_duplicate = True
                    deduped_count += 1
                    log.info(
                        "row_deduplicated",
                        id=lot_id,
                        name=name,
                        match=pub.name,
                        dist_m=round(dist, 1),
                    )
                    break

        if is_duplicate:
            continue

        # 운영시간 파싱
        wd_open, wd_close, open_24h, overnight = parse_operating_hours(
            str(row[10]).strip(), str(row[11]).strip()
        )
        we_open, we_close, _, _ = parse_operating_hours(str(row[12]).strip(), str(row[13]).strip())
        h_open, h_close, _, _ = parse_operating_hours(str(row[14]).strip(), str(row[15]).strip())

        # 요금 파싱
        is_free = "무료" in str(row[16])
        b_time = float(row[17]) if row[17] != "" else 0.0
        b_fee = float(row[18]) if row[18] != "" else 0.0
        a_unit = float(row[19]) if row[19] != "" else 0.0
        a_fee = float(row[20]) if row[20] != "" else 0.0
        fee_parse = parse_fee_per_hour(is_free, b_time, b_fee, a_unit, a_fee)

        try:
            total_spaces = int(float(row[6] or 0))
        except (ValueError, TypeError):
            total_spaces = 0

        record = ParkingLotRecord(
            id=lot_id,
            name=speakable_name(clean_display_name(name), clean_display_address(address)),
            address=clean_display_address(address),
            lat=round(lat, 7),
            lng=round(lng, 7),
            operator="민영",
            kind=kind,
            fee_per_hour=fee_parse.per_hour,
            open_24h=open_24h,
            overnight=overnight,
            weekday_open=wd_open,
            weekday_close=wd_close,
            weekend_open=we_open,
            weekend_close=we_close,
            holiday_open=h_open,
            holiday_close=h_close,
            total_spaces=total_spaces,
            realtime_supported=False,
            source="standard",
            fee_known=fee_parse.fee_known,
            fee_estimated=fee_parse.repeated_rule_applied,
            free_base_minutes=fee_parse.free_base_minutes,
        )
        private_records.append(record)

    log.info(
        "standard_private_loaded",
        candidates=len(candidates),
        deduped=deduped_count,
        final_private=len(private_records),
    )
    return private_records, deduped_count


def clean_parking_data(
    cfg: DataConfig,
    park_rows: list[RawParkInfoRow],
    parking_rows: list[RawParkingInfoRow],
    kakao_key: str | None = None,
    cache_dir: Path | None = None,
    include_standard_private: bool = True,
) -> tuple[list[ParkingLotRecord], dict[str, Any]]:
    """공영주차장 행 정제 및 표준데이터 민영 주차장 추가 병합."""
    processed_dir = Path(cfg.processed_dir)
    processed_dir.mkdir(parents=True, exist_ok=True)
    c_dir = cache_dir or Path("data/cache")
    geocoder = KakaoGeocoder(c_dir / "geocode.json", rest_key=kakao_key)

    raw_unique_pairs: set[tuple[str, str]] = {
        (r.PKLT_CD, normalize_address(r.ADDR)) for r in park_rows
    }
    denominator = len(raw_unique_pairs)

    excluded_bus_rows = 0
    excluded_bus_lots: set[str] = set()
    excluded_resident_rows = 0
    excluded_resident_lots: set[str] = set()

    grouped: dict[str, dict[str, list[RawParkInfoRow]]] = defaultdict(lambda: defaultdict(list))

    for r in park_rows:
        nm = r.PKLT_NM or ""
        oper = r.OPER_SE_NM or ""

        # 1. 버스 전용 / 관광버스 제외
        if "관광버스" in nm or "버스전용" in oper or "버스 전용" in oper or "버스전용" in nm:
            excluded_bus_rows += 1
            excluded_bus_lots.add(r.PKLT_CD)
            log.info("row_excluded", reason="bus_only", id=r.PKLT_CD, name=nm)
            continue

        # 2. 이름에 "거주자"가 들어간 주차장 제외
        if "거주자" in nm:
            excluded_resident_rows += 1
            excluded_resident_lots.add(r.PKLT_CD)
            log.info("row_excluded", reason="resident_only", id=r.PKLT_CD, name=nm)
            continue

        norm_addr = normalize_address(r.ADDR)
        grouped[r.PKLT_CD][norm_addr].append(r)

    rt_by_cd: dict[str, RawParkingInfoRow] = {r.PKLT_CD: r for r in parking_rows}
    rt_by_name_addr: dict[tuple[str, str], RawParkingInfoRow] = {
        (r.PKLT_NM.strip(), normalize_address(r.ADDR)): r for r in parking_rows
    }

    public_records: list[ParkingLotRecord] = []
    total_coord_missing = 0
    total_merged_rows = 0
    merge_group_details: list[dict[str, Any]] = []
    repeated_fee_rule_count = 0
    under_300_won_lots: list[dict[str, Any]] = []

    for cd, addr_subgroups in grouped.items():
        multi_addr = len(addr_subgroups) > 1

        for idx, (norm_addr, rows) in enumerate(addr_subgroups.items(), 1):
            cluster_id = f"{cd}-{idx}" if multi_addr else cd
            first_r = rows[0]
            name = first_r.PKLT_NM.strip()
            raw_addr = (first_r.ADDR or "").strip()
            disp_addr = clean_display_address(raw_addr)
            disp_name = speakable_name(clean_display_name(name), disp_addr)

            first_valid = next(
                (
                    (float(r.LAT or 0.0), float(r.LOT or 0.0))
                    for r in rows
                    if float(r.LAT or 0.0) > 0.0 and float(r.LOT or 0.0) > 0.0
                ),
                None,
            )

            if first_valid:
                lat, lng = first_valid
            else:
                filled = geocoder.geocode(raw_addr) or geocoder.geocode(norm_addr)
                if filled:
                    lat, lng = filled
                else:
                    total_coord_missing += 1
                    log.warning("coord_missing", id=cluster_id, name=name, address=raw_addr)
                    continue

            if len(rows) > 1:
                total_merged_rows += len(rows) - 1
                merge_group_details.append(
                    {
                        "id": cluster_id,
                        "pklt_cd": cd,
                        "row_count": len(rows),
                        "name": disp_name,
                        "sample_address": disp_addr,
                    }
                )
                log.info("row_merged", id=cluster_id, pklt_cd=cd, count=len(rows), name=name)

            if all(float(r.TPKCT or 0) == 1.0 for r in rows):
                total_spaces = len(rows)
            elif len({r.TPKCT for r in rows}) == 1 and float(first_r.TPKCT or 0) > 1.0:
                total_spaces = int(first_r.TPKCT or 0)
            else:
                total_spaces = sum(int(r.TPKCT or 0) for r in rows)

            is_free = (first_r.CHGD_FREE_NM or "").strip() == "무료"
            fee_parse = parse_fee_per_hour(
                is_free=is_free,
                base_time=first_r.PRK_HM,
                base_fee=first_r.PRK_CRG,
                add_unit=first_r.ADD_UNIT_TM_MNT,
                add_fee=first_r.ADD_CRG,
            )
            if fee_parse.repeated_rule_applied:
                repeated_fee_rule_count += 1

            if fee_parse.fee_known and 0 < fee_parse.per_hour < 300:
                under_300_won_lots.append(
                    {
                        "id": cluster_id,
                        "name": disp_name,
                        "address": disp_addr,
                        "fee_per_hour": fee_parse.per_hour,
                        "rule_text": fee_parse.rule_text,
                    }
                )

            oper_str = (first_r.OPER_SE_NM or "") + name
            operator = "민영" if "민영" in oper_str else "공영"

            knd_nm = first_r.PKLT_KND_NM or ""
            if "노외" in knd_nm:
                kind = "노외"
            elif "노상" in knd_nm:
                kind = "노상"
            elif "부설" in knd_nm:
                kind = "부설"
            else:
                kind = "노외"

            wd_open, wd_close, open_24h, overnight = parse_operating_hours(
                first_r.WD_OPER_BGNG_TM, first_r.WD_OPER_END_TM
            )
            we_open, we_close, _, _ = parse_operating_hours(
                first_r.WE_OPER_BGNG_TM, first_r.WE_OPER_END_TM
            )
            h_open, h_close, _, _ = parse_operating_hours(first_r.LHLDY_BGNG, first_r.LHLDY)

            rt_match = rt_by_cd.get(cd) or rt_by_name_addr.get((name, norm_addr))
            realtime_supported = False
            if rt_match and (rt_match.PRK_STTS_YN == "1" or rt_match.NOW_PRK_VHCL_UPDT_TM):
                realtime_supported = True

            record = ParkingLotRecord(
                id=cluster_id,
                name=disp_name,
                address=disp_addr,
                lat=round(lat, 7),
                lng=round(lng, 7),
                operator=operator,
                kind=kind,
                fee_per_hour=fee_parse.per_hour,
                open_24h=open_24h,
                overnight=overnight,
                weekday_open=wd_open,
                weekday_close=wd_close,
                weekend_open=we_open,
                weekend_close=we_close,
                holiday_open=h_open,
                holiday_close=h_close,
                total_spaces=total_spaces,
                realtime_supported=realtime_supported,
                source="seoul_open_data",
                fee_known=fee_parse.fee_known,
                fee_estimated=fee_parse.repeated_rule_applied,
                free_base_minutes=fee_parse.free_base_minutes,
            )
            public_records.append(record)

    geocoder.save_cache()
    geocoder.close()
    realtime_breakdown = summarize_realtime_match(
        parking_rows, park_rows, public_records, excluded_bus_lots, excluded_resident_lots
    )

    # 3. 전국주차장정보표준데이터 민영 주차장 로드 및 50m 중복 제거
    if include_standard_private:
        standard_xls = Path(cfg.raw_dir) / "standard_parking.xls"
        private_records, deduped_count = load_standard_private_parking(standard_xls, public_records)
    else:
        private_records, deduped_count = [], 0

    all_cleaned = public_records + private_records

    # 결과 파일 저장
    json_path = processed_dir / "parking_lots.json"
    csv_path = processed_dir / "parking_lots.csv"

    dict_records = [asdict(r) for r in all_cleaned]
    json_path.write_text(
        json.dumps(dict_records, indent=2, ensure_ascii=False),
        encoding="utf-8",
    )

    if dict_records:
        fieldnames = list(dict_records[0].keys())
        with open(csv_path, "w", encoding="utf-8-sig", newline="") as f:
            writer = csv.DictWriter(f, fieldnames=fieldnames)
            writer.writeheader()
            writer.writerows(dict_records)

    free_parking_lots = [
        lot_summary(r)
        for r in all_cleaned
        if r.fee_known and r.fee_per_hour == 0 and r.free_base_minutes == 0
    ]
    partial_free_lots = [
        lot_summary(r)
        for r in all_cleaned
        if r.fee_known and r.fee_per_hour == 0 and r.free_base_minutes > 0
    ]
    fee_unknown_lots = [lot_summary(r) for r in all_cleaned if not r.fee_known]
    top_5_merges = sorted(merge_group_details, key=lambda m: m["row_count"], reverse=True)[:5]
    final_count = len(all_cleaned)
    public_count = len(public_records)
    private_count = len(private_records)
    ratio_to_unique_pairs = (public_count / denominator * 100) if denominator > 0 else 0.0
    is_warning = ratio_to_unique_pairs < 80.0

    stats: dict[str, Any] = {
        "raw_count": len(park_rows),
        "raw_unique_pairs_count": denominator,
        "final_count": final_count,
        "public_count": public_count,
        "private_count": private_count,
        "standard_private_loaded": private_count,
        "standard_private_deduped": deduped_count,
        "final_ratio_pct": round(final_count / len(park_rows) * 100, 1),
        "final_to_unique_pct": round(ratio_to_unique_pairs, 1),
        "is_warning": is_warning,
        "excluded_bus_rows": excluded_bus_rows,
        "excluded_bus_lots_count": len(excluded_bus_lots),
        "excluded_resident_rows": excluded_resident_rows,
        "excluded_resident_lots_count": len(excluded_resident_lots),
        "repeated_fee_rule_count": repeated_fee_rule_count,
        "under_300_won_lots": under_300_won_lots,
        "free_parking_lots": free_parking_lots,
        "fee_unknown_lots": fee_unknown_lots,
        "partial_free_lots": partial_free_lots,
        "merged_rows": total_merged_rows,
        "merge_clusters_count": len(merge_group_details),
        "coord_missing": total_coord_missing,
        "realtime_breakdown": realtime_breakdown,
        "paid_count": sum(1 for r in all_cleaned if r.fee_known and r.fee_per_hour > 0),
        "free_count": len(free_parking_lots),
        "partial_free_count": len(partial_free_lots),
        "fee_unknown_count": len(fee_unknown_lots),
        "fee_estimated_count": sum(1 for r in all_cleaned if r.fee_estimated),
        "hours_known_count": sum(
            1 for r in all_cleaned if r.open_24h or r.weekday_open is not None
        ),
        "spaces_known_count": sum(1 for r in all_cleaned if r.total_spaces > 0),
        "off_street_count": sum(1 for r in all_cleaned if r.kind == "노외"),
        "on_street_count": sum(1 for r in all_cleaned if r.kind == "노상"),
        "attached_count": sum(1 for r in all_cleaned if r.kind == "부설"),
        "realtime_count": sum(1 for r in all_cleaned if r.realtime_supported),
        "top_merges": top_5_merges,
    }

    log.info(
        "clean_completed",
        final_count=final_count,
        public_count=public_count,
        private_count=private_count,
        ratio_to_pairs=f"{ratio_to_unique_pairs:.1f}%",
        realtime_count=stats["realtime_count"],
        excluded_bus=len(excluded_bus_lots),
        excluded_resident=len(excluded_resident_lots),
        repeated_fee_rule=repeated_fee_rule_count,
        warning=is_warning,
    )

    return all_cleaned, stats
