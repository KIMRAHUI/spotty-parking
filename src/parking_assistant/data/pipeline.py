"""데이터 파이프라인 진입점 (data/pipeline.py).

실행:
    uv run python -m parking_assistant.data.pipeline --config configs/data-001-seoul.json
"""

from __future__ import annotations

import os
from pathlib import Path

from parking_assistant.config import parse_args, require_env
from parking_assistant.data.clean import clean_parking_data
from parking_assistant.data.collect import collect_all
from parking_assistant.data.export import export_web_data
from parking_assistant.data.ordinance import create_ordinance_testset, process_ordinance
from parking_assistant.data.place import build_place_dictionary
from parking_assistant.data.report import generate_quality_report
from parking_assistant.logger import setup_logging


def run_pipeline() -> None:
    """데이터 파이프라인 전체 단계를 순차적으로 실행한다."""
    log = setup_logging()
    cfg = parse_args(section="data")
    log.info("pipeline_started", run_name=cfg.run_name, config=cfg.data)

    # 1. API 키 확인 (키 값은 절대 로깅하지 않음)
    offline = cfg.data.use_cached_raw  # 저장본으로 재정제: 서울·카카오 API 를 부르지 않는다
    if not offline:
        _ = require_env("SEOUL_API_KEY")
    kakao_key = None if offline else os.environ.get("KAKAO_REST_KEY")

    # 2. [1] 수집 (GetParkInfo, GetParkingInfo)
    log.info("step_collect_started")
    park_rows, parking_rows, collect_stats = collect_all(cfg.data)

    # 3. [2] 정제 (중복 병합, 요금 계산, 좌표 보완, 실시간 매칭)
    log.info("step_clean_started")
    cleaned_records, clean_stats = clean_parking_data(
        cfg=cfg.data,
        park_rows=park_rows,
        parking_rows=parking_rows,
        kakao_key=kakao_key,
        cache_dir=Path("data/cache"),
    )

    # 4. [3] 조례 청킹 및 테스트셋 생성
    log.info("step_ordinance_started")
    raw_ordinance_path = Path(cfg.data.raw_dir) / "ordinance.txt"
    out_chunks_path = Path(cfg.data.processed_dir) / "ordinance_chunks.json"
    process_ordinance(raw_ordinance_path, out_chunks_path)

    testset_path = Path("eval/ordinance_testset.jsonl")
    create_ordinance_testset(testset_path)

    # 5. [4] 지명 사전 생성
    log.info("step_place_dict_started")
    out_place_path = Path(cfg.data.processed_dir) / "place_dictionary.json"
    build_place_dictionary(cleaned_records, out_place_path)

    # 6. [5] 품질 리포트 생성
    log.info("step_report_started")
    combined_stats = {**collect_stats, **clean_stats}
    report_path = Path("reports/data_quality.md")
    generate_quality_report(combined_stats, cleaned_records, report_path)

    # 7. [6] 웹 앱 공용 데이터 내보내기
    log.info("step_export_started")
    export_web_data(
        processed_dir=cfg.data.processed_dir,
        web_data_dir=Path("web/public/data"),
    )

    # 8. 실행 설정 저장
    saved_cfg = cfg.save()
    log.info("pipeline_finished", saved_config=str(saved_cfg), report=str(report_path))


if __name__ == "__main__":
    run_pipeline()
