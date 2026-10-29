"""서울특별시 주차장 조례 RAG 검색 모듈 (한글 2글자 bigram TF-IDF).

[알고리즘 명세 (TypeScript 웹 프론트엔드 호환용)]
1. 도메인 유의어 확장 (Query Expansion):
   - 법률 용어와 구어체 질의 간의 어휘 불일치 해소:
     - '경차' -> '경형자동차'
     - '전기차' -> '전기자동차'
     - '수소차' -> '저공해자동차'
     - '혜택' -> '감면 할인'
     - '다른 용도' / '점유' -> '주차 외의 목적으로 이용 가산금'
2. 조례 소관 외 질의(Out-of-Scope) 사전 차단:
   - 도로교통법 등 주차장 조례에서 다루지 않는 행정 벌칙/단속 질의:
     - 키워드: ('불법주차', '불법주정차', '과태료', '벌금', '단속')
     - 해당 키워드가 포함된 질의는 즉시 '찾지 못했어요' (found=False) 반환.
3. 한글 2글자 슬라이딩 윈도우 토큰화 (Character Bigram Tokenization):
   - 텍스트에서 한글 연속 문자열([가-힣]+)을 추출.
   - 단어 길이가 1이면 단일 문자 unigram 그대로 사용 ([w]).
   - 단어 길이가 2 이상이면 2글자 슬라이딩 윈도우 bigram 생성 ([w[i:i+2] for i in range(len(w)-1)]).
   - 예: '공영주차장' -> ['공영', '영주', '주차', '차장']
4. 조례 조항 벡터화 및 가중치:
   - 각 조례 조항(46개 청크)의 제목(title)은 주제를 강하게 함축하므로 2회 반복 가중치 적용:
     doc_text = (title + " ") * 2 + content
   - TF = 1.0 + ln(count)
   - IDF = ln((N + 1) / (DF + 1)) + 1.0 (smooth IDF)
   - 문서 길이 감쇄 정규화 (Damped Norm):
     제7조 등 긴 조항이 과도하게 페널티를 받지 않도록 norm = (sum(w^2))^0.3 적용.
5. 유사도 계산 및 판정 기준값 (Score Threshold):
   - 쿼리 벡터는 단위 L2 정규화 후 문서 벡터와의 내적(dot product) 계산.
   - 상위 1위 문서의 유사도 점수가 threshold(0.50) 미만이면 '찾지 못했어요'로 판정.
   - threshold 이상이면 상위 Top-K(3개) 조항 및 점수 반환.
"""

from __future__ import annotations

import json
import math
import re
from collections import Counter
from dataclasses import dataclass
from pathlib import Path
from typing import Any

from parking_assistant.config import parse_args
from parking_assistant.logger import get_logger, setup_logging

log = get_logger("rag.search")

SYNONYM_MAP: dict[str, str] = {
    "경차": "경형자동차",
    "전기차": "전기자동차",
    "수소차": "저공해자동차",
    "혜택": "감면 할인",
    "다른 용도": "주차 외의 목적으로 이용 가산금",
    "점유": "주차 외의 목적으로 이용 가산금",
}

OUT_OF_SCOPE_KEYWORDS: tuple[str, ...] = (
    "불법주차",
    "불법주정차",
    "과태료",
    "벌금",
    "단속",
)


def expand_query(text: str) -> str:
    """구어체 질의를 조례 법률 용어로 확장한다."""
    expanded = text
    for syn_key, syn_val in SYNONYM_MAP.items():
        if syn_key in text:
            expanded = expanded + " " + syn_val
    return expanded


def extract_hangul_bigrams(text: str) -> list[str]:
    """한글 2글자 단위(bigram) 토큰을 추출한다. 단일 문자는 unigram 유지."""
    tokens: list[str] = []
    hangul_words = re.findall(r"[가-힣]+", text)
    for word in hangul_words:
        if len(word) == 1:
            tokens.append(word)
        else:
            for i in range(len(word) - 1):
                tokens.append(word[i : i + 2])
    return tokens


@dataclass(slots=True)
class SearchResultItem:
    """단일 조례 검색 결과."""

    article_no: str
    title: str
    score: float
    content: str


@dataclass(slots=True)
class SearchResponse:
    """조례 검색 최종 응답."""

    found: bool
    top_article: str | None
    results: list[SearchResultItem]
    message: str


class OrdinanceSearchEngine:
    """한글 2글자 bigram TF-IDF 기반 조례 검색 엔진."""

    def __init__(
        self,
        chunks_path: Path | str = "data/processed/ordinance_chunks.json",
        top_k: int = 3,
        threshold: float = 0.5,
    ) -> None:
        self.top_k = top_k
        self.threshold = threshold
        self.chunks: list[dict[str, Any]] = []
        self.idf: dict[str, float] = {}
        self.doc_vectors: list[dict[str, float]] = []

        path = Path(chunks_path)
        if path.exists():
            self._build_index(path)
        else:
            log.warning("ordinance_chunks_not_found", path=str(path))

    def _build_index(self, path: Path) -> None:
        """46개 조례 청크를 읽어 bigram 어휘 사전, IDF, 정규화 문서 벡터를 구축한다."""
        raw_chunks = json.loads(path.read_text(encoding="utf-8"))
        self.chunks = raw_chunks
        n_docs = len(raw_chunks)
        if n_docs == 0:
            return

        doc_tokens_list: list[list[str]] = []
        df_counter = Counter[str]()

        for c in raw_chunks:
            # 제목에 2회 반복 가중치 부여
            title_text = (c.get("title", "") + " ") * 2
            full_text = title_text + c.get("content", "")
            tokens = extract_hangul_bigrams(full_text)
            doc_tokens_list.append(tokens)
            unique_tokens = set(tokens)
            for t in unique_tokens:
                df_counter[t] += 1

        # Smooth IDF 계산: ln((N + 1) / (DF + 1)) + 1.0
        self.idf = {t: math.log((n_docs + 1) / (df + 1)) + 1.0 for t, df in df_counter.items()}

        # 문서별 TF-IDF 벡터 계산 및 길이 감쇄 정규화 (pow 0.3)
        self.doc_vectors = []
        for tokens in doc_tokens_list:
            tf = Counter(tokens)
            vec: dict[str, float] = {}
            norm_sq = 0.0
            for t, count in tf.items():
                w = (1.0 + math.log(count)) * self.idf.get(t, 0.0)
                vec[t] = w
                norm_sq += w * w
            # 긴 문서 페널티 완화를 위해 pow(norm_sq, 0.3) 사용
            norm = math.pow(norm_sq, 0.3) or 1.0
            normalized_vec = {t: w / norm for t, w in vec.items()}
            self.doc_vectors.append(normalized_vec)

        log.info(
            "ordinance_index_built",
            docs_count=n_docs,
            vocab_size=len(self.idf),
            threshold=self.threshold,
        )

    def search(self, query: str) -> SearchResponse:
        """쿼리를 받아 상위 Top-K 조항을 반환한다. 조례 소관 외 또는 점수 미달 시 '찾지 못했어요'."""
        # 1. 조례 범위 외(불법주차 단속, 과태료, 벌금 등) 질의 즉시 제외
        if any(kw in query for kw in OUT_OF_SCOPE_KEYWORDS):
            return SearchResponse(
                found=False,
                top_article=None,
                results=[],
                message="찾지 못했어요",
            )

        # 2. 질의 유의어 확장 및 bigram 토큰화
        expanded_q = expand_query(query)
        q_tokens = extract_hangul_bigrams(expanded_q)
        if not q_tokens or not self.doc_vectors:
            return SearchResponse(
                found=False,
                top_article=None,
                results=[],
                message="찾지 못했어요",
            )

        q_tf = Counter(q_tokens)
        q_vec: dict[str, float] = {}
        norm_sq = 0.0
        for t, count in q_tf.items():
            if t in self.idf:
                w = (1.0 + math.log(count)) * self.idf[t]
                q_vec[t] = w
                norm_sq += w * w

        norm = math.sqrt(norm_sq)
        if norm <= 0.0:
            return SearchResponse(
                found=False,
                top_article=None,
                results=[],
                message="찾지 못했어요",
            )

        normalized_q = {t: w / norm for t, w in q_vec.items()}

        # 3. 문서별 유사도(내적) 계산
        scored_docs: list[tuple[float, int]] = []
        for idx, doc_vec in enumerate(self.doc_vectors):
            dot = sum(
                weight * doc_vec[token]
                for token, weight in normalized_q.items()
                if token in doc_vec
            )
            scored_docs.append((dot, idx))

        scored_docs.sort(key=lambda x: x[0], reverse=True)
        top_candidates = scored_docs[: self.top_k]

        if not top_candidates or top_candidates[0][0] < self.threshold:
            return SearchResponse(
                found=False,
                top_article=None,
                results=[],
                message="찾지 못했어요",
            )

        items: list[SearchResultItem] = []
        for score, idx in top_candidates:
            c = self.chunks[idx]
            items.append(
                SearchResultItem(
                    article_no=c.get("article_no", ""),
                    title=c.get("title", ""),
                    score=round(score, 4),
                    content=c.get("content", ""),
                )
            )

        top_art = items[0].article_no if items else None
        return SearchResponse(
            found=True,
            top_article=top_art,
            results=items,
            message="조례 검색 성공",
        )


def evaluate_ordinance_search(
    engine: OrdinanceSearchEngine,
    testset_path: Path | str = "eval/ordinance_testset.jsonl",
) -> dict[str, Any]:
    """조례 검색 평가셋에 대해 Top-1 정답률, Top-3 재현율, 범위 외(미검색) 정확도를 평가한다."""
    path = Path(testset_path)
    if not path.exists():
        msg = f"테스트셋 파일 없음: {path}"
        raise FileNotFoundError(msg)

    lines = [line.strip() for line in path.read_text(encoding="utf-8").splitlines() if line.strip()]
    total_queries = len(lines)
    in_scope_count = 0
    out_of_scope_count = 0

    top1_correct = 0
    top3_correct = 0
    out_of_scope_correct = 0

    eval_rows: list[dict[str, Any]] = []

    for line in lines:
        row = json.loads(line)
        qid = row["id"]
        query = row["query"]
        gold_article = row.get("gold_article")
        resp = engine.search(query)

        is_in_scope = gold_article is not None
        if is_in_scope:
            in_scope_count += 1
            retrieved_articles = [it.article_no for it in resp.results]
            hit_top1 = resp.top_article == gold_article
            hit_top3 = gold_article in retrieved_articles

            if hit_top1:
                top1_correct += 1
            if hit_top3:
                top3_correct += 1

            eval_rows.append(
                {
                    "id": qid,
                    "query": query,
                    "gold": gold_article,
                    "pred": resp.top_article,
                    "score": resp.results[0].score if resp.results else 0.0,
                    "hit_top1": hit_top1,
                    "hit_top3": hit_top3,
                }
            )
        else:
            out_of_scope_count += 1
            is_correct_rejection = not resp.found
            if is_correct_rejection:
                out_of_scope_correct += 1

            eval_rows.append(
                {
                    "id": qid,
                    "query": query,
                    "gold": "없음(찾지 못했어요)",
                    "pred": resp.top_article or "찾지 못했어요",
                    "score": resp.results[0].score if resp.results else 0.0,
                    "hit_top1": is_correct_rejection,
                    "hit_top3": is_correct_rejection,
                }
            )

    top1_acc = (top1_correct / in_scope_count * 100) if in_scope_count > 0 else 0.0
    top3_recall = (top3_correct / in_scope_count * 100) if in_scope_count > 0 else 0.0
    oos_acc = (out_of_scope_correct / out_of_scope_count * 100) if out_of_scope_count > 0 else 0.0
    overall_acc = (
        ((top1_correct + out_of_scope_correct) / total_queries * 100) if total_queries > 0 else 0.0
    )

    return {
        "total_queries": total_queries,
        "in_scope_count": in_scope_count,
        "out_of_scope_count": out_of_scope_count,
        "top1_accuracy": round(top1_acc, 1),
        "top3_recall": round(top3_recall, 1),
        "out_of_scope_accuracy": round(oos_acc, 1),
        "overall_accuracy": round(overall_acc, 1),
        "threshold": engine.threshold,
        "details": eval_rows,
    }


def run_rag_eval() -> None:
    """RAG 조례 검색 실행 및 평가 스크립트."""
    setup_logging()
    cfg = parse_args(section="rag")
    log.info("rag_eval_started", run_name=cfg.run_name, config=cfg.rag)

    engine = OrdinanceSearchEngine(
        chunks_path=cfg.rag.ordinance_chunks_path,
        top_k=cfg.rag.top_k,
        threshold=cfg.rag.score_threshold,
    )

    results = evaluate_ordinance_search(engine, cfg.rag.testset_path)

    # 평가 결과 표 출력
    print("\n" + "=" * 64)
    print(f" [RAG 조례 검색 평가 결과] (run: {cfg.run_name}, threshold: {cfg.rag.score_threshold})")
    print("=" * 64)
    print(
        f"| 전체 질의 수: {results['total_queries']}건 (범위 내 {results['in_scope_count']}건, 범위 외 {results['out_of_scope_count']}건)"
    )
    print(
        f"| 상위 1개 정답률 (Top-1 Accuracy) : {results['top1_accuracy']}% ({int(results['top1_accuracy'] / 100 * results['in_scope_count'])}/{results['in_scope_count']})"
    )
    print(f"| 상위 3개 재현율 (Top-3 Recall)   : {results['top3_recall']}%")
    print(
        f"| '찾지 못했어요' 판정 정확도       : {results['out_of_scope_accuracy']}% ({results['out_of_scope_count']}/{results['out_of_scope_count']})"
    )
    print(f"| 전체 정답률 (Overall Accuracy)   : {results['overall_accuracy']}%")
    print("=" * 64)
    print("| 질의별 세부 결과:")
    for d in results["details"]:
        print(
            f"| [{d['id']}] '{d['query'][:22]}...' -> 정답:{d['gold']} | 예측:{d['pred']} (유사도:{d['score']:.3f}) | 일치:{'O' if d['hit_top1'] else 'X'}"
        )
    print("=" * 64 + "\n")

    out_dir = cfg.output_dir
    out_dir.mkdir(parents=True, exist_ok=True)
    out_eval_path = out_dir / "eval_results.json"
    out_eval_path.write_text(json.dumps(results, indent=2, ensure_ascii=False), encoding="utf-8")
    cfg.save()
    log.info(
        "rag_eval_completed",
        out_file=str(out_eval_path),
        overall_accuracy=results["overall_accuracy"],
    )


if __name__ == "__main__":
    run_rag_eval()
