"""조례 청킹 및 전처리 단위 테스트."""

from __future__ import annotations

from pathlib import Path

from parking_assistant.data.ordinance import (
    clean_and_stitch_text,
    process_ordinance,
)


def test_clean_and_stitch_text() -> None:
    """PDF 추출 줄바꿈 이어붙이기 테스트."""
    sample = """① 구청장은 「주차장법」 제3조에 따라
주차장 수급 실태조사를 실시하여야 한다.
1. 조사 대상
가. 법에 따른 주차시설 현황을 조사하되, 적법하
지 않은 공간은 제외한다."""
    stitched = clean_and_stitch_text(sample)
    lines = stitched.splitlines()
    assert len(lines) == 3
    assert "적법하지 않은" in lines[2]


def test_ordinance_chunking(tmp_path: Path) -> None:
    """조례 텍스트 청킹: 조 개수(44개 조), 제3조의2 인식, 부칙 분리 검증."""
    raw_path = Path("data/raw/ordinance.txt")
    out_path = tmp_path / "ordinance_chunks.json"

    chunks = process_ordinance(raw_path, out_path)

    # 1. 조 개수 검증 (본문 44개, 부칙 2개)
    main_chunks = [c for c in chunks if c.section == "본문"]
    addendum_chunks = [c for c in chunks if c.section == "부칙"]

    assert len(main_chunks) == 44, f"본문 조항 개수가 44개가 아닙니다: {len(main_chunks)}"
    assert len(addendum_chunks) == 2, f"부칙 조항 개수가 2개가 아닙니다: {len(addendum_chunks)}"
    assert len(chunks) == 46

    # 2. 제3조의2 같은 조항 인식 검증
    art_3_2 = next((c for c in chunks if c.article_no == "제3조의2"), None)
    assert art_3_2 is not None, "제3조의2가 인식되지 않았습니다."
    assert "안전관리" in art_3_2.title
    assert art_3_2.char_count > 0

    # 3. 부칙 분리 검증
    for add_chunk in addendum_chunks:
        assert add_chunk.section == "부칙"
        assert "부칙" in add_chunk.article_no

    add_art_1 = next((c for c in addendum_chunks if "제1조" in c.article_no), None)
    assert add_art_1 is not None
    assert "시행일" in add_art_1.title
