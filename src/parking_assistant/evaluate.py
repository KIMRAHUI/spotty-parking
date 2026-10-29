"""조건 추출기 평가 모듈.

`config.parse_args("eval")`로 설정을 받아 평가를 수행하고,
`cfg.save()`로 실행 설정을 기록하며 모든 출력은 structlog로 남긴다.
"""

from __future__ import annotations

import json
import time
from pathlib import Path
from typing import Any, NamedTuple

from parking_assistant.config import Config, parse_args
from parking_assistant.extractors import Extractor, LLMExtractor, RuleExtractor
from parking_assistant.logger import get_logger, setup_logging
from parking_assistant.scoring import evaluate_dataset, normalize_gold


class EvalResult(NamedTuple):
    """조건 추출기 평가 결과 요약."""

    extractor: str
    n: int
    field_acc: float
    exact_match: float
    area_acc: float
    by_tag: dict[str, str]
    latency_avg_s: float
    latency_max_s: float
    failures: list[dict[str, Any]]
    json_valid_rate: float = 1.0


def load_testset(path: str | Path) -> list[dict[str, Any]]:
    """JSONL 평가 데이터셋을 읽어 gold 필드를 ParkingQuery로 검증해 반환한다."""
    lines = Path(path).read_text(encoding="utf-8").splitlines()
    rows: list[dict[str, Any]] = [json.loads(line) for line in lines if line.strip()]
    for r in rows:
        r["gold"] = normalize_gold(r["gold"])
    return rows


def evaluate(
    extractor: Extractor,
    rows: list[dict[str, Any]],
    *,
    extractor_name: str | None = None,
    sleep_s: float = 0.0,
) -> EvalResult:
    """추출기를 테스트셋 문항에 대해 실행하고 EvalResult(NamedTuple)를 반환한다."""
    log = get_logger("eval")
    name = extractor_name or getattr(extractor, "name", getattr(extractor, "__name__", "extractor"))
    preds: list[Any] = []
    latencies: list[float] = []

    for r in rows:
        t0 = time.perf_counter()
        try:
            pred = extractor(r["query"])
        except Exception as e:  # noqa: BLE001
            pred = None
            log.warning("extract_failed", id=r["id"], error=repr(e))
        latencies.append(time.perf_counter() - t0)
        preds.append(pred)

        if sleep_s > 0:
            time.sleep(sleep_s)

    scored = evaluate_dataset(
        test_samples=rows,
        raw_predictions=preds,
        extractor_name=name,
        latencies=latencies,
    )

    return EvalResult(
        extractor=scored["extractor"],
        n=scored["n"],
        field_acc=scored["field_acc"],
        exact_match=scored["exact_match"],
        area_acc=scored["area_acc"],
        by_tag=scored["by_tag"],
        latency_avg_s=scored["latency_avg_s"],
        latency_max_s=scored["latency_max_s"],
        failures=scored["failures"],
        json_valid_rate=scored["json_valid_rate"],
    )


def to_markdown(results: list[EvalResult]) -> str:
    """평가 결과 목록을 마크다운 비교표 문자열로 변환한다."""
    tags = sorted({t for r in results for t in r.by_tag})
    head = (
        "| extractor | exact_match | field_acc | area_acc | "
        + " | ".join(tags)
        + " | latency avg(s) |"
    )
    sep = "|" + "---|" * (5 + len(tags))
    lines = [head, sep]
    for r in results:
        lines.append(
            f"| {r.extractor} | {r.exact_match:.0%} | {r.field_acc:.0%} | {r.area_acc:.0%} | "
            + " | ".join(r.by_tag.get(t, "-") for t in tags)
            + f" | {r.latency_avg_s} |"
        )
    return "\n".join(lines)


def build_extractor(cfg: Config) -> tuple[Extractor, float]:
    """EvalConfig.mode에 따라 추출기와 호출 간 대기시간(초)을 생성한다."""
    mode = cfg.eval.mode
    if mode == "rule":
        return RuleExtractor(), 0.0
    if mode == "gemini":
        return (
            LLMExtractor(
                use_normalizer=cfg.eval.use_place_normalizer,
                place_threshold=cfg.eval.place_threshold,
            ),
            cfg.eval.sleep_between_calls_s,
        )
    raise ValueError(f"아직 지원하지 않는 평가 모드입니다: {mode}")


def run_eval_with_config(cfg: Config) -> EvalResult:
    """주어진 Config로 평가를 실행하고 설정 및 결과 파일을 저장한다."""
    log = setup_logging(log_file=Path("logs") / f"{cfg.run_name}.log")
    saved_cfg_path = cfg.save()
    log.info("config_saved", run_name=cfg.run_name, path=str(saved_cfg_path))

    rows = load_testset(cfg.eval.testset)
    extractor, sleep_s = build_extractor(cfg)
    result = evaluate(extractor, rows, sleep_s=sleep_s)

    out_dir = cfg.output_dir
    out_dir.mkdir(parents=True, exist_ok=True)
    result_path = out_dir / f"{result.extractor}.json"
    result_path.write_text(
        json.dumps(result._asdict(), ensure_ascii=False, indent=2),
        encoding="utf-8",
    )

    table = to_markdown([result])
    summary_path = out_dir / f"summary_{cfg.eval.mode}.md"
    summary_path.write_text(table + "\n", encoding="utf-8")

    eval_results_dir = Path("eval/results")
    eval_results_dir.mkdir(parents=True, exist_ok=True)
    (eval_results_dir / f"{result.extractor}.json").write_text(
        json.dumps(result._asdict(), ensure_ascii=False, indent=2),
        encoding="utf-8",
    )
    (eval_results_dir / f"summary_{cfg.eval.mode}.md").write_text(
        table + "\n",
        encoding="utf-8",
    )

    log.info(
        "eval_completed",
        extractor=result.extractor,
        n=result.n,
        exact_match=result.exact_match,
        field_acc=result.field_acc,
        area_acc=result.area_acc,
        by_tag=result.by_tag,
        latency_avg_s=result.latency_avg_s,
        result_path=str(result_path),
    )
    return result


def main() -> None:
    """터미널 인자를 파싱하여 조건 추출 평가를 실행한다."""
    cfg = parse_args("eval")
    run_eval_with_config(cfg)


if __name__ == "__main__":
    main()
