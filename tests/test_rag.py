"""조례 RAG 키워드 검색 단위 테스트."""

from __future__ import annotations

from pathlib import Path

from parking_assistant.rag.ordinance_search import OrdinanceSearchEngine


def test_ordinance_search_fee_reduction() -> None:
    """주차요금 감면 관련 질의는 제7조(주차요금의 감면 등)를 최상위로 반환한다."""
    chunks_path = Path("data/processed/ordinance_chunks.json")
    if not chunks_path.exists():
        return

    engine = OrdinanceSearchEngine(chunks_path=chunks_path, threshold=0.5)
    query = "경차는 공영주차장 요금 감면 얼마나 받을 수 있어?"
    resp = engine.search(query)

    assert resp.found is True
    assert resp.top_article == "제7조"
    assert len(resp.results) >= 1
    assert resp.results[0].article_no == "제7조"
    assert resp.results[0].score >= 0.5


def test_ordinance_search_out_of_scope_penalty() -> None:
    """도로 불법주차 과태료 등 조례 범위 외 질의는 '찾지 못했어요'를 반환한다."""
    chunks_path = Path("data/processed/ordinance_chunks.json")
    if not chunks_path.exists():
        return

    engine = OrdinanceSearchEngine(chunks_path=chunks_path, threshold=0.5)
    query = "일반 도로 불법주차 과태료 얼마야?"
    resp = engine.search(query)

    assert resp.found is False
    assert resp.top_article is None
    assert resp.results == []
    assert resp.message == "찾지 못했어요"


def test_ordinance_search_top3_results() -> None:
    """유효한 검색에 대해 상위 3개 결과를 순위대로 반환한다."""
    chunks_path = Path("data/processed/ordinance_chunks.json")
    if not chunks_path.exists():
        return

    engine = OrdinanceSearchEngine(chunks_path=chunks_path, top_k=3, threshold=0.5)
    query = "공공기관 부설주차장을 일반인에게 개방할 때 주차요금을 받을 수 있어?"
    resp = engine.search(query)

    assert resp.found is True
    assert resp.top_article == "제23조"
    assert len(resp.results) == 3
    # 점수 내림차순 정렬 검증
    assert resp.results[0].score >= resp.results[1].score >= resp.results[2].score
