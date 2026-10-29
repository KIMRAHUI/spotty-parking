"""프로젝트 설정 (config-management.md 방식).

- 묶음별 frozen dataclass + 모든 필드 기본값
- 우선순위: dataclass 기본값 < configs/*.json < 터미널 옵션
- 실행할 때 실제로 쓴 설정을 결과 폴더에 config.json 으로 저장
- API 키는 여기 넣지 않는다 → .env + require_env()
"""

from __future__ import annotations

import argparse
import json
import os
import typing
from dataclasses import asdict, dataclass, field, fields, is_dataclass, replace
from pathlib import Path
from typing import Any, Literal

from dotenv import load_dotenv

load_dotenv()

type EvalMode = Literal["rule", "gemini", "base", "lora"]


@dataclass(frozen=True)
class DataConfig:
    """공공데이터 정제·적재 (2일차)."""

    region: str = "서울"
    raw_dir: str = "data/raw"
    processed_dir: str = "data/processed"
    realtime_fresh_minutes: int = 20  # 이보다 오래된 실시간 값은 "지원 안 됨"으로 취급
    coord_match_max_m: int = 150  # 표준데이터와 주소 매칭 시 허용 거리
    dest_cell_m: int = 150  # 즐겨찾기 목적지를 뭉뚱그리는 칸 크기
    min_feedback_to_publish: int = 3  # 만족도 집계 공개 최소 건수
    use_cached_raw: bool = False  # True: API 를 부르지 않고 data/raw 저장본으로 다시 정제


@dataclass(frozen=True)
class DataGenConfig:
    """학습 데이터 생성 (5일차)."""

    n_train: int = 3000
    n_val: int = 300
    stt_noise_prob: float = 0.3  # 지명·띄어쓰기를 일부러 틀리게 만드는 비율
    out_dir: str = "data/sft"
    rule_ratio: float = 0.10  # 조례 질문 비율 (약 10%)
    followup_ratio: float = (
        0.10  # 후속 발화(target_ref, has_space_now, exclude_current) 비율 (약 10%)
    )
    place_ratio: float = 0.10  # 특정 장소/가게명 검색 비율 (약 10%)
    oos_ratio: float = 0.05  # 범위 밖 질문 비율 (약 5%)


@dataclass(frozen=True)
class ModelConfig:
    """조건 추출 모델."""

    base_model: str = "google/gemma-3-270m-it"
    max_new_tokens: int = 160
    lora_r: int = 16
    lora_alpha: int = 32
    lora_dropout: float = 0.05
    target_modules: tuple[str, ...] = ("q_proj", "k_proj", "v_proj", "o_proj")


@dataclass(frozen=True)
class TrainConfig:
    """LoRA 학습 (Colab T4)."""

    lr: float = 2e-4
    epochs: int = 3
    batch_size: int = 16
    grad_accum: int = 1
    max_seq_len: int = 512


@dataclass(frozen=True)
class EvalConfig:
    """조건 추출 평가."""

    testset: str = "eval/testset.jsonl"
    mode: EvalMode = "rule"
    use_place_normalizer: bool = True
    place_threshold: float = 0.75
    sleep_between_calls_s: float = 4.0  # Gemini 무료 티어 분당 제한 대응


@dataclass(frozen=True)
class SearchConfig:
    """주차장 검색 (3일차)."""

    default_radius_m: int = 1000
    top_k: int = 3


@dataclass(frozen=True)
class RagConfig:
    """조례 검색 (RAG)."""

    ordinance_chunks_path: str = "data/processed/ordinance_chunks.json"
    testset_path: str = "eval/ordinance_testset.jsonl"
    top_k: int = 3
    score_threshold: float = 0.5


@dataclass(frozen=True)
class Config:
    run_name: str = "exp-001"
    seed: int = 42
    output_root: str = "outputs"
    data: DataConfig = field(default_factory=DataConfig)
    datagen: DataGenConfig = field(default_factory=DataGenConfig)
    model: ModelConfig = field(default_factory=ModelConfig)
    train: TrainConfig = field(default_factory=TrainConfig)
    eval: EvalConfig = field(default_factory=EvalConfig)
    search: SearchConfig = field(default_factory=SearchConfig)
    rag: RagConfig = field(default_factory=RagConfig)

    @property
    def output_dir(self) -> Path:
        return Path(self.output_root) / self.run_name

    @classmethod
    def from_json(cls, path: str | Path) -> Config:
        """파일에 적은 값만 덮어쓴다. 오타 키가 있으면 TypeError 로 바로 멈춘다."""
        return _build(cls, json.loads(Path(path).read_text(encoding="utf-8")))

    def save(self, path: str | Path | None = None) -> Path:
        """실제로 쓴 설정을 결과 폴더에 남긴다."""
        target = Path(path) if path else self.output_dir / "config.json"
        target.parent.mkdir(parents=True, exist_ok=True)
        target.write_text(json.dumps(asdict(self), indent=2, ensure_ascii=False), encoding="utf-8")
        return target


def _build[T](cls: type[T], data: dict[str, Any]) -> T:
    """dict → 중첩 dataclass. 리스트는 tuple 필드면 tuple 로 바꾼다."""
    hints = typing.get_type_hints(cls)
    kwargs: dict[str, Any] = {}
    for key, value in data.items():
        hint = hints.get(key)  # 없는 키면 아래 cls(**kwargs) 에서 TypeError
        if hint is not None and is_dataclass(hint) and isinstance(value, dict):
            kwargs[key] = _build(hint, value)  # type: ignore[arg-type]
        elif typing.get_origin(hint) is tuple and isinstance(value, list):
            kwargs[key] = tuple(value)
        else:
            kwargs[key] = value
    return cls(**kwargs)


def parse_args(
    section: Literal["train", "eval", "datagen", "data", "rag"] = "data",
) -> Config:
    """`--config configs/exp-002.json --lr 0.0001` 처럼 한 묶음의 값만 터미널에서 덮어쓴다."""
    p = argparse.ArgumentParser()
    p.add_argument("--config", default=None)
    p.add_argument("--run-name", default=None)
    sub_cls = type(getattr(Config(), section))
    for f in fields(sub_cls):
        if isinstance(f.default, bool):
            p.add_argument(
                f"--{f.name.replace('_', '-')}", type=lambda s: s.lower() in {"1", "true", "yes"}
            )
        elif isinstance(f.default, int | float | str):
            p.add_argument(f"--{f.name.replace('_', '-')}", type=type(f.default), default=None)
    args = p.parse_args()

    cfg = Config.from_json(args.config) if args.config else Config()
    if args.run_name:
        cfg = replace(cfg, run_name=args.run_name)
    overrides = {
        f.name: v for f in fields(sub_cls) if (v := getattr(args, f.name, None)) is not None
    }
    return replace(cfg, **{section: replace(getattr(cfg, section), **overrides)})


def require_env(name: str) -> str:
    """비밀값은 환경변수에서만 읽는다 (.env 는 Git 에 올리지 않음)."""
    value = os.environ.get(name)
    if not value:
        raise RuntimeError(f"환경변수 {name} 가 없어요. .env.example 을 참고해 .env 에 넣어주세요.")
    return value
