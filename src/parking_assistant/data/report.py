"""데이터 품질 리포트 생성 모듈 (reports/data_quality.md).

- 고치기 전 vs 고친 후 나란히 비교 표
- 80% 미만 시 최상단 경고 표시
- 원본 (코드, 정규화 주소) 고유 쌍 대비 최종 비율
- 25개 구별 주차장 수 및 노외/노상 비율
- 버스 전용 제외 건수 및 요금 반복 규칙 적용 건수
- 유료 주차장 중 300원 미만 이상치 표
- 가장 큰 병합 그룹 상위 5개 표 및 이상치 분석 표
"""

from __future__ import annotations

import statistics
from collections import Counter
from pathlib import Path
from typing import Any

from parking_assistant.data.clean import ParkingLotRecord
from parking_assistant.data.place import ALL_25_GUS, extract_gu_dong
from parking_assistant.logger import get_logger

log = get_logger("data.report")


def _hm(open_tm: str | None, close_tm: str | None) -> str:
    """운영시간 한 칸 표기 (값이 없으면 '정보 없음')."""
    return f"{open_tm}~{close_tm}" if open_tm and close_tm else "정보 없음"


def find_operating_hour_outliers(
    records: list[ParkingLotRecord], limit: int = 5
) -> list[dict[str, Any]]:
    """운영시간이 특이하거나 심야 마감인 주차장 이상치를 추출한다."""
    outliers: list[dict[str, Any]] = []

    for r in records:
        reasons: list[str] = []
        if r.overnight:
            reasons.append(f"익일 심야 마감 ({r.weekday_open}~{r.weekday_close})")
        elif r.weekday_open is None and r.weekday_close is None:
            reasons.append("운영시간 정보 없음 (원본 0000~0000, 24시간으로 보지 않음)")

        if reasons:
            outliers.append(
                {
                    "id": r.id,
                    "name": r.name,
                    "address": r.address,
                    "hours": (
                        f"평일 {_hm(r.weekday_open, r.weekday_close)} / "
                        f"주말 {_hm(r.weekend_open, r.weekend_close)}"
                    ),
                    "reason": ", ".join(reasons),
                }
            )
        if len(outliers) >= limit:
            break

    return outliers[:limit]


def generate_quality_report(
    stats: dict[str, Any],
    records: list[ParkingLotRecord],
    out_path: Path,
) -> Path:
    """품질 분석 리포트를 마크다운 형태로 생성하여 저장한다."""
    out_path.parent.mkdir(parents=True, exist_ok=True)

    fee_known_records = [r for r in records if r.fee_known]
    fees = [r.fee_per_hour for r in fee_known_records]
    paid_fees = [r.fee_per_hour for r in fee_known_records if r.fee_per_hour > 0]

    min_fee = min(fees) if fees else 0
    max_fee = max(fees) if fees else 0
    median_fee = statistics.median(fees) if fees else 0
    paid_median_fee = statistics.median(paid_fees) if paid_fees else 0

    # 구별 분포 집계 (25개 구)
    gu_counts = Counter[str]()
    for r in records:
        gu, _ = extract_gu_dong(r.address)
        if gu:
            gu_counts[gu] += 1
        else:
            gu_counts["기타/미상"] += 1

    # 상위 5건 이상치
    sorted_by_fee = sorted(fee_known_records, key=lambda r: r.fee_per_hour, reverse=True)[:5]
    hour_outliers = find_operating_hour_outliers(records, limit=5)
    under_300_lots = stats.get("under_300_won_lots", [])

    # 80% 경고 여부 판정 (분모: 원본 (코드, 정규화 주소) 고유 쌍 수)
    denominator_pairs = int(stats.get("raw_unique_pairs_count") or 841)
    final_count = len(records)
    public_count = int(stats.get("public_count", final_count))
    private_count = int(stats.get("private_count", 0))
    ratio_val = stats.get("final_to_unique_pct")
    ratio_to_pairs: float = (
        float(ratio_val)
        if ratio_val is not None
        else round(final_count / denominator_pairs * 100, 1)
    )
    is_warning: bool = ratio_to_pairs < 80.0

    lines: list[str] = ["# 서울 주차장 데이터 품질 리포트", ""]
    lines.append("- **생성 일시**: 2026-10-26")
    lines.append(
        "- **대상 데이터**: 서울 열린데이터광장 공영주차장 안내 (`GetParkInfo`), 시영주차장 실시간 (`GetParkingInfo`)"
    )
    lines.append("")

    if is_warning:
        lines.append(
            f"> [!WARNING] **정제 건수 부족 경고**: 공영주차장 정제 건수({public_count:,}곳)가 "
            f"원본 (코드, 정규화 주소) 고유 쌍 수({denominator_pairs:,}곳)의 80%({int(denominator_pairs * 0.8):,}곳) 미만({ratio_to_pairs}%)입니다."
        )
    else:
        lines.append(
            f"> [!NOTE] **정제 목표 달성**: 공영주차장 정제 건수({public_count:,}곳)가 "
            f"원본 (코드, 정규화 주소) 고유 쌍 수({denominator_pairs:,}곳)의 {ratio_to_pairs}%로 정상 기준(80% 이상)을 충족합니다. "
            f"여기에 표준데이터 민영 {private_count:,}곳을 더해 최종 {final_count:,}곳입니다."
        )
    lines.append("")
    lines.append("---")
    lines.append("")

    # 1. 고치기 전 vs 고친 후 비교 표
    lines.append("## 1. 정제 알고리즘 개선 전·후 비교")
    lines.append("")
    lines.append("| 항목 | 고치기 전 (초기 정제) | 고친 후 (현재) | 개선 내용 및 사유 |")
    lines.append("|:---|---:|---:|:---|")
    lines.append(f"| **원본 수집 건수** | 2,180건 | {stats.get('raw_count', 2180):,}건 | 동일 |")
    lines.append(
        f"| **원본 고유 (코드, 주소) 쌍** | 841곳 | {denominator_pairs:,}곳 | 기준 분모 정밀화 |"
    )
    lines.append(
        f"| **버스 전용 제외 건수** | 0건 | {stats.get('excluded_bus_lots_count', 0):,}곳 ({stats.get('excluded_bus_rows', 0):,}행) | "
        "관광버스 및 버스 전용 주차장 제외 규칙 적용 |"
    )
    lines.append(
        f"| **거주자 전용 제외 건수** | 0건 | {stats.get('excluded_resident_lots_count', 0):,}곳 "
        f"({stats.get('excluded_resident_rows', 0):,}행) | 이름에 '거주자'가 들어간 주차장 제외 |"
    )
    lines.append(
        f"| **좌표 결측 제외 건수** | 724건 | {stats.get('coord_missing', 0):,}곳 | "
        "카카오 로컬 API(주소+키워드 2단계)로 96% 복구 후 잔여 결측 제외 |"
    )
    lines.append(
        f"| **병합된 중복 행** | 1,339건 (64곳) | {stats.get('merged_rows', 0):,}건 ({stats.get('merge_clusters_count', 0):,}곳) | "
        "동일 코드+동일 주소 기준 병합 (을지로 공영주차장 81행 단일화 등) |"
    )
    lines.append(
        f"| **요금 반복 규칙 적용** | 0건 | {stats.get('repeated_fee_rule_count', 0):,}건 | "
        "추가단위 0 + 기본시간 60분 미만 시간당 요금 반복 환산 (예: 5분 50원→600원) |"
    )
    lines.append(
        f"| **실시간 연계 주차장 수** | 105곳 | {stats.get('realtime_count', 0):,}곳 | "
        f"시영 실시간 {stats.get('parking_valid_count', 0):,}곳 중 코드 1:1 매칭 |"
    )
    lines.append(
        f"| **최종 정제 완료 건수** | **117곳** | **{final_count:,}곳** | "
        f"공영 {public_count:,} + 민영 {private_count:,}. 공영 기준 원본 고유 쌍 대비 **{ratio_to_pairs}%** |"
    )
    excl_bus = int(stats.get("excluded_bus_lots_count", 0))
    excl_res = int(stats.get("excluded_resident_lots_count", 0))
    coord_missing = int(stats.get("coord_missing", 0))
    accounted = public_count + excl_bus + excl_res + coord_missing
    check = (
        "일치"
        if accounted == denominator_pairs
        else f"불일치 (차이 {denominator_pairs - accounted:+d}곳, 확인 필요)"
    )
    lines.append("")
    lines.append(
        f"- **고유 쌍 대조**: {denominator_pairs:,}곳 = 정제 공영 {public_count:,} + 버스 전용 {excl_bus:,} "
        f"+ 거주자 전용 {excl_res:,} + 좌표 결측 {coord_missing:,} = {accounted:,}곳 → {check}"
    )
    rb: dict[str, int] = stats.get("realtime_breakdown") or {}
    if rb:
        labels = (
            ("matched", "매칭"),
            ("not_provided", "실시간 미제공(상태 0, 갱신 시각 없음)"),
            ("bus_excluded", "버스 전용 제외"),
            ("resident_excluded", "거주자 전용 제외"),
            ("coord_excluded", "좌표 결측 제외"),
            ("no_info", "안내 데이터(GetParkInfo)에 없음"),
        )
        parts = " + ".join(f"{lab} {rb[key]:,}" for key, lab in labels if rb.get(key))
        lines.append(f"- **실시간 대조**: 시영 실시간 {sum(rb.values()):,}곳 = {parts}")
    lines.append("")
    lines.append("---")
    lines.append("")

    # 2. 주차장 속성 및 운영 통계
    off_street = stats.get("off_street_count", 0)
    on_street = stats.get("on_street_count", 0)
    attached = stats.get("attached_count", 0)
    lines.append("## 2. 주차장 속성 및 운영 통계")
    lines.append("")
    lines.append("| 구분 | 항목 | 건수 (건) | 비율 (%) |")
    lines.append("|:---|:---|---:|---:|")
    lines.append(
        f"| **주차장 종류** | 노외 주차장 | {off_street:,} | {off_street / final_count * 100:.1f}% |"
    )
    lines.append(f"| | 노상 주차장 | {on_street:,} | {on_street / final_count * 100:.1f}% |")
    if attached > 0:
        lines.append(f"| | 부설 주차장 | {attached:,} | {attached / final_count * 100:.1f}% |")
    lines.append(
        f"| **요금 체계** | 유료 주차장 | {stats.get('paid_count', 0):,} | {stats.get('paid_count', 0) / final_count * 100:.1f}% |"
    )
    lines.append(
        f"| | 무료 주차장 (원본에 무료 표기) | {stats.get('free_count', 0):,} | {stats.get('free_count', 0) / final_count * 100:.1f}% |"
    )
    lines.append(
        f"| | 첫 N분만 무료 (이후 유료) | {stats.get('partial_free_count', 0):,} | {stats.get('partial_free_count', 0) / final_count * 100:.1f}% |"
    )
    lines.append(
        f"| | 요금 정보 없음 | {stats.get('fee_unknown_count', 0):,} | {stats.get('fee_unknown_count', 0) / final_count * 100:.1f}% |"
    )
    lines.append(
        f"| **운영 주체** | 공영 주차장 | {stats.get('public_count', 0):,} | {stats.get('public_count', 0) / final_count * 100:.1f}% |"
    )
    lines.append(
        f"| | 민영 주차장 | {stats.get('private_count', 0):,} | {stats.get('private_count', 0) / final_count * 100:.1f}% |"
    )
    lines.append(
        f"| **실시간 연계** | 실시간 지원 (≤122) | {stats.get('realtime_count', 0):,} | {stats.get('realtime_count', 0) / final_count * 100:.1f}% |"
    )
    lines.append(
        f"| | 실시간 미지원 | {final_count - stats.get('realtime_count', 0):,} | {(final_count - stats.get('realtime_count', 0)) / final_count * 100:.1f}% |"
    )
    lines.append("")
    lines.append(
        f"- **민영 주차장**: 표준데이터 {stats.get('private_count', 0):,}곳 (구로·금천만 제공)"
    )
    lines.append("")
    lines.append("---")
    lines.append("")

    # 3. 25개 자치구별 주차장 수
    lines.append("## 3. 서울시 25개 자치구별 주차장 분포")
    lines.append("")
    lines.append("| 자치구 | 주차장 수 (곳) | 비율 (%) | 자치구 | 주차장 수 (곳) | 비율 (%) |")
    lines.append("|:---|---:|---:|:---|---:|---:|")

    half = (len(ALL_25_GUS) + 1) // 2
    left_gus = ALL_25_GUS[:half]
    right_gus = ALL_25_GUS[half:]
    for i in range(half):
        g1 = left_gus[i]
        c1 = gu_counts.get(g1, 0)
        p1 = c1 / final_count * 100 if final_count else 0.0

        if i < len(right_gus):
            g2 = right_gus[i]
            c2 = gu_counts.get(g2, 0)
            p2 = c2 / final_count * 100 if final_count else 0.0
            lines.append(f"| **{g1}** | {c1:,} | {p1:.1f}% | **{g2}** | {c2:,} | {p2:.1f}% |")
        else:
            lines.append(f"| **{g1}** | {c1:,} | {p1:.1f}% | - | - | - |")

    missing_in_25 = [g for g in ALL_25_GUS if gu_counts.get(g, 0) == 0]
    if missing_in_25:
        lines.append(f"\n> [!CAUTION] 미검색 자치구: {', '.join(missing_in_25)}")
    else:
        ranked = sorted(ALL_25_GUS, key=lambda g: gu_counts.get(g, 0))
        most = ranked[-1]
        fewest = ", ".join(f"{g} {gu_counts.get(g, 0):,}곳" for g in ranked[:3])
        lines.append(
            f"\n> [!NOTE] 25개 자치구 모두에 주차장이 있지만 구별 편차가 큽니다 "
            f"(최다 {most} {gu_counts.get(most, 0):,}곳, 최소 {fewest}). "
            f"민영 {private_count:,}곳은 구로·금천에만 있어 두 구의 수치가 높습니다."
        )
    lines.append("")
    lines.append("---")
    lines.append("")

    # 4. 병합 그룹 중 가장 큰 5개
    lines.append("## 4. 동일 코드(PKLT_CD) 주요 병합 그룹 (Top 5)")
    lines.append("")
    lines.append("| ID | 원본 코드 | 병합 행 수 | 주차장명 | 대표 주소 |")
    lines.append("|:---|:---|---:|:---|:---|")
    top_merges = stats.get("top_merges", [])
    for m in top_merges:
        lines.append(
            f"| `{m['id']}` | `{m['pklt_cd']}` | {m['row_count']:,}행 | {m['name']} | {m['sample_address']} |"
        )
    lines.append("")
    lines.append("---")
    lines.append("")

    # 5. 시간당 요금 분포
    lines.append("## 5. 시간당 요금 분포 (원)")
    lines.append("")
    lines.append("| 분류 | 최솟값 | 중앙값 | 최댓값 |")
    lines.append("|:---|---:|---:|---:|")
    lines.append(
        f"| **전체 주차장 (무료 포함)** | {min_fee:,}원 | {int(median_fee):,}원 | {max_fee:,}원 |"
    )
    lines.append(
        f"| **유료 주차장 한정** | {min(paid_fees) if paid_fees else 0:,}원 | {int(paid_median_fee):,}원 | {max_fee:,}원 |"
    )
    lines.append("")
    lines.append("---")
    lines.append("")

    # 6. 이상치 분석
    lines.append("## 6. 이상치 분석")
    lines.append("")
    lines.append("### (1) 시간당 요금 상위 주차장 (Top 5)")
    lines.append("")
    lines.append("| ID | 주차장명 | 주소 | 시간당 요금 | 총 주차면수 |")
    lines.append("|:---|:---|:---|---:|---:|")
    for r in sorted_by_fee:
        lines.append(
            f"| {r.id} | {r.name} | {r.address} | {r.fee_per_hour:,}원 | {r.total_spaces:,}면 |"
        )
    lines.append("")

    lines.append("### (2) 유료 주차장 중 시간당 300원 미만 이상치")
    lines.append("")
    paid_under_300 = [u for u in under_300_lots if u.get("fee_per_hour", 0) > 0]
    if paid_under_300:
        lines.append("| ID | 주차장명 | 주소 | 시간당 요금 | 요금 규칙 |")
        lines.append("|:---|:---|:---|---:|:---|")
        for u in paid_under_300:
            lines.append(
                f"| {u['id']} | {u['name']} | {u['address']} | {u['fee_per_hour']:,}원 | {u['rule_text']} |"
            )
    else:
        lines.append(
            "> [!NOTE] 유료 주차장 중 시간당 300원 미만인 이상치 주차장은 존재하지 않습니다 (기본시간 반복 규칙 적용 완료)."
        )
    lines.append("")

    free_lots = stats.get("free_parking_lots", [])
    unknown_lots = stats.get("fee_unknown_lots", [])
    partial_lots = stats.get("partial_free_lots", [])
    for title, group, note in (
        ("(3) 무료 주차장 목록 (원본에 '무료'로 표기)", free_lots, "무료 주차장이 없습니다."),
        (
            "(3-2) 첫 N분만 무료인 주차장 (기본요금 0원 + 추가요금 있음, '무료'로 말하지 않음)",
            partial_lots,
            "해당하는 주차장이 없습니다.",
        ),
        (
            "(3-3) 요금 정보 없는 주차장 (유료 표기인데 요금 값이 비어 있어 무료로 보지 않음)",
            unknown_lots,
            "요금 정보가 비어 있는 주차장이 없습니다.",
        ),
    ):
        lines.append(f"### {title} - {len(group):,}곳")
        lines.append("")
        if group:
            lines.append("| ID | 주차장명 | 주소 | 구분 | 총 주차면수 | 운영시간 |")
            lines.append("|:---|:---|:---|:---|---:|:---|")
            for g_lot in group:
                lines.append(
                    f"| {g_lot['id']} | {g_lot['name']} | {g_lot['address']} | {g_lot['operator']} "
                    f"| {g_lot['total_spaces']:,}면 | {g_lot['operating_hours']} |"
                )
        else:
            lines.append(f"> [!NOTE] {note}")
        lines.append("")

    lines.append("### (4) 운영시간 심야 마감(Overnight) / 특이 주차장 예시 (5건)")
    lines.append("")
    lines.append("| ID | 주차장명 | 주소 | 운영시간 | 특이 사항 |")
    lines.append("|:---|:---|:---|:---|:---|")
    for o in hour_outliers:
        lines.append(f"| {o['id']} | {o['name']} | {o['address']} | {o['hours']} | {o['reason']} |")

    lines.append("")
    lines.append("")
    lines.append("---")
    lines.append("")
    lines.append("## 7. 필드별 완성도")
    lines.append("")
    lines.append("| 필드 | 채워진 곳 | 비율 (%) | 비고 |")
    lines.append("|:---|---:|---:|:---|")
    completeness: list[tuple[str, int, str]] = [
        ("좌표", final_count, "좌표가 없는 행은 정제 단계에서 제외"),
        (
            "요금",
            final_count - int(stats.get("fee_unknown_count", 0)),
            "빈 값은 무료가 아니라 '요금 정보 없음'으로 분리",
        ),
        (
            "평일 운영시간",
            int(stats.get("hours_known_count", 0)),
            "원본 0000~0000 은 24시간이 아니라 '정보 없음'",
        ),
        ("주차면수", int(stats.get("spaces_known_count", 0)), ""),
        ("실시간 연계", int(stats.get("realtime_count", 0)), "시영 실시간 API 와 매칭된 곳"),
    ]
    for label, filled, remark in completeness:
        pct = filled / final_count * 100 if final_count else 0.0
        lines.append(f"| {label} | {filled:,} | {pct:.1f}% | {remark} |")
    lines.append("")
    lines.append(
        f"- 요금을 기본요금 반복 규칙으로 환산한 추정값: {stats.get('fee_estimated_count', 0):,}곳 "
        "(추가단위 0 + 기본시간 60분 미만). 안내할 때는 '약'을 붙인다."
    )
    out_path.write_text("\n".join(lines), encoding="utf-8")
    log.info("quality_report_generated", path=str(out_path), is_warning=is_warning)
    return out_path
