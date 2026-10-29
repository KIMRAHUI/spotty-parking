"""조건 추출기 평가 실행 스크립트.

사용법:
  uv run python eval/run_eval.py --config configs/exp-001-rule-baseline.json
"""

from __future__ import annotations

from parking_assistant.config import parse_args
from parking_assistant.evaluate import run_eval_with_config


def main() -> None:
    """설정(config.parse_args("eval"))을 읽어 평가를 실행하고 cfg.save() 및 structlog로 기록한다."""
    cfg = parse_args("eval")
    run_eval_with_config(cfg)


if __name__ == "__main__":
    main()
