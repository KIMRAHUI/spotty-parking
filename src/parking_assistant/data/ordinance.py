"""서울특별시 주차장 설치 및 관리 조례 청킹 및 평가셋 생성 모듈.

- data/raw/ordinance.txt 를 읽어 "제N조(제목)" / "제N조의M(제목)" 단위로 청킹
- PDF 추출 텍스트의 문장 중간 줄바꿈 이어 붙이기
- 본문 44개 조 및 부칙 2개 조 분리 저장 (data/processed/ordinance_chunks.json)
- 조례 테스트셋 생성 (eval/ordinance_testset.jsonl)
"""

from __future__ import annotations

import json
import re
from dataclasses import asdict, dataclass
from pathlib import Path
from typing import Any

from parking_assistant.logger import get_logger

log = get_logger("data.ordinance")


@dataclass(slots=True)
class OrdinanceChunk:
    """조례 청크 레코드."""

    article_no: str
    title: str
    content: str
    char_count: int
    section: str = "본문"


def clean_and_stitch_text(text: str) -> str:
    """PDF 추출 텍스트의 불필요한 줄바꿈을 문맥에 맞게 이어 붙인다."""
    raw_lines = [line.strip() for line in text.splitlines()]
    blocks: list[str] = []
    current_block: list[str] = []

    # 새 문단 또는 목록의 시작 패턴
    start_prefixes = (
        "①",
        "②",
        "③",
        "④",
        "⑤",
        "⑥",
        "⑦",
        "⑧",
        "⑨",
        "⑩",
        "1.",
        "2.",
        "3.",
        "4.",
        "5.",
        "6.",
        "7.",
        "8.",
        "가.",
        "나.",
        "다.",
        "라.",
        "마.",
        "바.",
        "[전문개정",
        "[본조신설",
        "[제목개정",
        "[개정",
    )

    for line in raw_lines:
        if not line:
            continue

        starts_new = any(line.startswith(p) for p in start_prefixes)
        if starts_new:
            if current_block:
                blocks.append(" ".join(current_block))
                current_block = []
            current_block.append(line)
        else:
            if not current_block:
                current_block.append(line)
            else:
                prev = current_block[-1]
                # 따옴표, 괄호가 중간에 끊긴 경우 공백 없이 붙이기
                if prev.endswith(('"', "'", "「")) or line.startswith(
                    ('"', "'", "」", ")", "]", ">")
                ):
                    current_block[-1] = prev + line
                # 한글 단어 중간 끊김 (예: "적법하" -> "지 않은")
                elif prev and not prev.endswith((".", "!", "?", "다", "함", "음", "조", "호", ">")):
                    # 조사나 어미로 이어지는 경우 자연스럽게 붙이기
                    if line.startswith(
                        (
                            "지 ",
                            "고 ",
                            "며 ",
                            "라 ",
                            "는 ",
                            "은 ",
                            "이 ",
                            "가 ",
                            "를 ",
                            "을 ",
                            "에 ",
                            "로 ",
                        )
                    ):
                        current_block[-1] = prev + line
                    else:
                        current_block.append(line)
                else:
                    current_block.append(line)

    if current_block:
        blocks.append(" ".join(current_block))

    return "\n".join(blocks)


def parse_articles_from_section(section_text: str, section_name: str) -> list[OrdinanceChunk]:
    """조례 섹션 텍스트에서 각 조항을 분리하여 청크 리스트를 생성한다."""
    # 조항 헤더 패턴: 행 시작에 제N조 또는 제N조의M + (제목) 또는 삭제
    header_pattern = re.compile(
        r"^(제\d+조(?:의\d+)?)(?:\(([^)]+)\)|\s*(삭제[^\n]*))",
        re.MULTILINE,
    )

    matches = list(header_pattern.finditer(section_text))
    chunks: list[OrdinanceChunk] = []

    for i, match in enumerate(matches):
        raw_article_no = match.group(1)
        raw_title = match.group(2) or match.group(3) or ""
        raw_title = raw_title.strip()

        start_idx = match.end()
        end_idx = matches[i + 1].start() if i + 1 < len(matches) else len(section_text)
        body_raw = section_text[start_idx:end_idx].strip()
        body_cleaned = clean_and_stitch_text(body_raw)

        # 부칙인 경우 article_no에 부칙 표기
        if section_name == "부칙":
            article_no = f"부칙 {raw_article_no}"
        else:
            article_no = raw_article_no

        chunk = OrdinanceChunk(
            article_no=article_no,
            title=raw_title,
            content=body_cleaned,
            char_count=len(body_cleaned),
            section=section_name,
        )
        chunks.append(chunk)

    return chunks


def process_ordinance(
    raw_path: Path,
    out_path: Path,
) -> list[OrdinanceChunk]:
    """조례 텍스트 파일을 청킹하여 JSON으로 저장한다."""
    text = raw_path.read_text(encoding="utf-8")

    # 부칙 분리
    addendum_marker = "부칙 <제10187호, 2026.10.1>"
    if addendum_marker in text:
        parts = text.split(addendum_marker)
        main_text = parts[0]
        addendum_text = parts[1]
    else:
        # 혹시 공백 차이가 있는 경우 정규식 분리
        split_match = re.search(r"부칙\s*<[^>]+>", text)
        if split_match:
            main_text = text[: split_match.start()]
            addendum_text = text[split_match.end() :]
        else:
            main_text = text
            addendum_text = ""

    main_chunks = parse_articles_from_section(main_text, section_name="본문")
    addendum_chunks = (
        parse_articles_from_section(addendum_text, section_name="부칙") if addendum_text else []
    )

    all_chunks = main_chunks + addendum_chunks

    out_path.parent.mkdir(parents=True, exist_ok=True)
    dict_chunks = [asdict(c) for c in all_chunks]
    out_path.write_text(
        json.dumps(dict_chunks, indent=2, ensure_ascii=False),
        encoding="utf-8",
    )

    log.info(
        "ordinance_chunked",
        total_chunks=len(all_chunks),
        main_count=len(main_chunks),
        addendum_count=len(addendum_chunks),
        out_path=str(out_path),
    )
    return all_chunks


ORDINANCE_TESTSET_ITEMS: list[dict[str, Any]] = [
    {
        "id": "ord_01",
        "query": "경차는 공영주차장 요금 감면 얼마나 받을 수 있어?",
        "gold_article": "제7조",
        "gold_answer": "경형자동차는 주차요금의 100분의 50(50%)을 감면합니다.",
    },
    {
        "id": "ord_02",
        "query": "장애인 자동차 주차요금 감면율이 어떻게 돼?",
        "gold_article": "제7조",
        "gold_answer": "장애인 표지를 부착한 차량은 주차요금의 100분의 80(80%)을 감면합니다.",
    },
    {
        "id": "ord_03",
        "query": "다둥이 행복카드 소지자는 주차요금 할인되나요?",
        "gold_article": "제7조",
        "gold_answer": "다둥이 행복카드 소지자는 자녀 수에 따라 30% 또는 50% 감면합니다.",
    },
    {
        "id": "ord_04",
        "query": "전기차나 수소차 공영주차장 요금 혜택은 어떻게 되나요?",
        "gold_article": "제7조",
        "gold_answer": "환경친화적 자동차는 최초 1시간 면제 후 50%를 감면합니다.",
    },
    {
        "id": "ord_05",
        "query": "공영주차장에서 주차요금을 안 내면 가산금이 얼마 부과되나요?",
        "gold_article": "제6조",
        "gold_answer": "정당한 사유 없이 주차요금을 납부하지 않은 경우 해당 주차요금의 4배에 해당하는 가산금을 부과합니다.",
    },
    {
        "id": "ord_06",
        "query": "주차 목적이 아닌 다른 용도로 주차장을 점유하면 어떻게 되나요?",
        "gold_article": "제6조",
        "gold_answer": "주차장 이용 목적 외 사용 시 해당 주차요금과 4배의 가산금을 부과할 수 있습니다.",
    },
    {
        "id": "ord_07",
        "query": "시청이나 구청 같은 공공기관 주차장도 주말에 일반 시민이 쓸 수 있나요?",
        "gold_article": "제23조",
        "gold_answer": "공공기관 부설주차장은 야간 또는 공휴일에 일반 시민에게 무료 또는 유료로 개방할 수 있습니다.",
    },
    {
        "id": "ord_08",
        "query": "공공기관 부설주차장을 일반인에게 개방할 때 주차요금을 받을 수 있어?",
        "gold_article": "제23조",
        "gold_answer": "부설주차장을 일반 이용에 제공하는 경우 주차요금을 징수할 수 있습니다.",
    },
    {
        "id": "ord_09",
        "query": "일반 도로 불법주차 과태료 얼마야?",
        "gold_article": None,
        "gold_answer": "찾지 못했어요",
    },
    {
        "id": "ord_10",
        "query": "어린이보호구역 불법주정차 단속 벌금은 얼마인가요?",
        "gold_article": None,
        "gold_answer": "찾지 못했어요",
    },
]


def create_ordinance_testset(out_path: Path) -> Path:
    """조례 평가셋(10문항)을 JSONL 파일로 생성한다."""
    out_path.parent.mkdir(parents=True, exist_ok=True)
    with open(out_path, "w", encoding="utf-8") as f:
        f.writelines(
            json.dumps(item, ensure_ascii=False) + "\n" for item in ORDINANCE_TESTSET_ITEMS
        )
    log.info("ordinance_testset_created", count=len(ORDINANCE_TESTSET_ITEMS), path=str(out_path))
    return out_path
