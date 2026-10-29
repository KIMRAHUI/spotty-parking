"""Colab LoRA 학습용 번들 압축 스크립트.

Colab 환경에서 즉시 학습 및 평가할 수 있도록 필요한 데이터셋, 평가셋,
베이스라인 결과, 공용 프롬프트, 스키마, 채점 모듈을 zip 파일로 패키징한다.
"""

from __future__ import annotations

import argparse
import zipfile
from pathlib import Path


def create_colab_bundle(
    version: str = "v2",
    output_zip: str | Path | None = None,
) -> Path:
    """Colab 실행에 필요한 파일들을 단일 zip 파일로 패키징한다."""
    if output_zip is None:
        output_zip = f"colab_bundle_{version}.zip" if version == "v2" else "colab_bundle.zip"

    out_path = Path(output_zip)

    if version == "v1":
        bundle_files: list[Path] = [
            Path("data/sft/train.jsonl"),
            Path("data/sft/val.jsonl"),
            Path("eval/testset.jsonl"),
            Path("eval/results/rule_baseline.json"),
            Path("src/parking_assistant/prompt.py"),
            Path("src/parking_assistant/schema.py"),
            Path("src/parking_assistant/scoring.py"),
            Path("src/parking_assistant/logger.py"),
        ]
    else:
        # v2 번들: v2 데이터셋 + 전/후처리 모듈 + v1 결과 파일들 포함
        bundle_files = [
            Path("data/sft-v2/train.jsonl"),
            Path("data/sft-v2/val.jsonl"),
            Path("eval/testset.jsonl"),
            Path("eval/results/rule_baseline.json"),
            Path("eval/results/gemma270m_lora_post.json"),
            Path("outputs/colab/gemma270m_lora.json"),
            Path("src/parking_assistant/prompt.py"),
            Path("src/parking_assistant/schema.py"),
            Path("src/parking_assistant/scoring.py"),
            Path("src/parking_assistant/korean_numbers.py"),
            Path("src/parking_assistant/postprocess.py"),
            Path("src/parking_assistant/place_normalizer.py"),
            Path("src/parking_assistant/logger.py"),
        ]

    # __init__.py 는 넣지 않는다: 진짜 __init__ 은 config·evaluate 등 번들에 없는 모듈을 불러와
    # Colab 에서 ImportError 가 난다. 없으면 이름공간 패키지로 동작한다.

    # 누락된 파일 검증
    missing = [str(p) for p in bundle_files if not p.exists()]
    if missing:
        msg = f"번들에 포함할 파일이 존재하지 않습니다: {missing}"
        raise FileNotFoundError(msg)

    print(f"Creating Colab bundle ({version}): {out_path.name}")
    total_uncompressed = 0

    with zipfile.ZipFile(out_path, "w", zipfile.ZIP_DEFLATED) as zipf:
        for file_path in bundle_files:
            file_size = file_path.stat().st_size
            total_uncompressed += file_size
            # zip 내 상대 경로 유지
            zipf.write(file_path, arcname=file_path.as_posix())
            print(f"  + {file_path.as_posix()} ({file_size / 1024:.1f} KB)")

    bundle_size = out_path.stat().st_size
    print(f"Bundle successfully created: {out_path} ({bundle_size / (1024 * 1024):.2f} MB)")
    print(f"Compression ratio: {bundle_size / total_uncompressed * 100:.1f}%")
    return out_path


def main() -> None:
    parser = argparse.ArgumentParser(description="Create Colab bundle zip file.")
    parser.add_argument(
        "--version",
        choices=["v1", "v2"],
        default="v2",
        help="Bundle version to generate (v1 or v2). Default: v2",
    )
    parser.add_argument(
        "--out",
        type=str,
        default=None,
        help="Optional custom output path for zip file.",
    )
    args = parser.parse_args()
    create_colab_bundle(version=args.version, output_zip=args.out)


if __name__ == "__main__":
    main()
