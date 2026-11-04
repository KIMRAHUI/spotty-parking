"""질문 → ParkingQuery 추출기.

1. RuleExtractor  : 정규식 기반 베이스라인. "LLM이 왜 필요한가"를 수치로 보여주는 비교 대상.
2. LLMExtractor   : Gemini 구조화 출력(response_schema). 무료 티어로 동작.

공통 함수 타입 `type Extractor = Callable[[str], ParkingQuery]`를 만족하여
평가 스크립트에서 동일하게 바꿔 끼울 수 있다.
"""

from __future__ import annotations

import os
import re
from collections.abc import Callable

from parking_assistant.config import require_env
from parking_assistant.korean_numbers import preprocess_transcript
from parking_assistant.place_normalizer import normalize_place
from parking_assistant.postprocess import postprocess_query
from parking_assistant.prompt import SYSTEM_PROMPT
from parking_assistant.schema import IntentType, OperatorType, ParkingQuery

type Extractor = Callable[[str], ParkingQuery]

KOR_NUM: dict[str, int] = {
    "천": 1000,
    "이천": 2000,
    "삼천": 3000,
    "사천": 4000,
    "오천": 5000,
    "만": 10000,
}


def parse_fee_per_hour(text: str) -> int | None:
    """문장에서 요금 표현을 추출해 1시간 기준 요금(원)으로 환산한다."""
    t = text.replace(" ", "")
    fee: int | None = None
    m = re.search(r"(\d[\d,]*)\s*원", text)
    if m:
        fee = int(m.group(1).replace(",", ""))
    else:
        for k, v in sorted(KOR_NUM.items(), key=lambda x: -len(x[0])):
            if k + "원" in t:
                fee = v
                break
    if fee is None:
        return None

    per_min = re.search(r"(\d+)\s*분에", t)
    if per_min:
        minutes = int(per_min.group(1))
        if minutes > 0:
            return round(fee * 60 / minutes)
    return fee


PLACE_SUFFIX_RE = re.compile(
    r"([가-힣A-Za-z0-9]{1,12}(?:고깃집|고기집|식당|카페|맛집|갈비|치킨|국밥|병원|마트|백화점|호텔|문고|서점|빌딩|타워|센터|아울렛|몰|극장|영화관|베이커리))"
)
TARGET_REF_RE = re.compile(
    r"(첫\s*번째|1\s*번|일\s*번|두\s*번째|2\s*번|이\s*번|세\s*번째|3\s*번|삼\s*번)"
)


class RuleExtractor:
    """정규식 기반 베이스라인 조건 추출기."""

    name: str = "rule_baseline"

    def extract(self, text: str) -> ParkingQuery:
        """질문 문자열에서 정규식으로 주차 검색 조건을 추출한다."""
        text = preprocess_transcript(text)
        t = text.replace(" ", "")
        place_m = PLACE_SUFFIX_RE.search(text)
        place_name = place_m.group(1) if place_m else None

        area: str | None = None
        m_area = re.search(r"([가-힣0-9]+(?:역|입구|동|길))", text)
        if m_area:
            area = m_area.group(1)

        fee = parse_fee_per_hour(text)

        intent: IntentType = "out_of_scope"
        if re.search(r"과태료|단속|위반|견인|조례|규정|벌금|감면|할인|혜택", t):
            intent = "parking_rule"
        elif (
            re.search(r"주차|댈\s*(?:곳|데|만한)|세우|세울|둘\s*(?:곳|데)|파킹", text)
            or place_name
            or area
            or fee is not None
        ):
            intent = "search_parking"

        radius: int | None = None
        m_m = re.search(r"(\d+)\s*(?:미터|m)", text)
        if m_m:
            radius = int(m_m.group(1))
        m_k = re.search(r"(\d+)\s*(?:키로|킬로|km)", text)
        if m_k:
            radius = int(m_k.group(1)) * 1000
        if re.search(r"반\s*(?:키로|킬로)", text):
            radius = 500

        op: OperatorType | None = None
        if re.search(r"민영\s*말고|사설\s*말고", text) or re.search(r"공영|공용|시영|구립", text):
            op = "공영"
        elif re.search(r"민영|사설", text):
            op = "민영"

        ref_m = TARGET_REF_RE.search(text)
        target_ref = ref_m.group(1) if ref_m else None

        result = ParkingQuery(
            intent=intent,
            area=area if intent == "search_parking" else None,
            place_name=place_name,
            near_me=bool(re.search(r"근처|주변|여기|가까운|다른\s*(?:데|곳)", text)),
            radius_m=radius,
            max_fee_per_hour=fee if intent == "search_parking" else None,
            free_only=bool(re.search(r"무료|공짜|돈\s*안", text)),
            operator_type=op,
            open_now=bool(re.search(r"지금\s*(?:열|하는|운영|되)|지금", text)),
            open_24h=bool(re.search(r"24\s*시간|이십사\s*시간|밤새", text)),
            has_space_now=bool(re.search(r"자리\s*있는|빈\s*자리|여유\s*있는|만차\s*아닌", text)),
            exclude_current=bool(re.search(r"다른\s*(?:데|곳)|만차|꽉\s*차", text)),
            target_ref=target_ref,
        )
        return postprocess_query(result)

    def __call__(self, text: str) -> ParkingQuery:
        """Extractor(Callable[[str], ParkingQuery]) 인터페이스를 지원한다."""
        return self.extract(text)


class LLMExtractor:
    """Gemini 구조화 출력 기반 조건 추출기."""

    def __init__(
        self,
        model: str | None = None,
        use_normalizer: bool = True,
        place_threshold: float = 0.75,
    ) -> None:
        """Gemini 클라이언트를 초기화한다."""
        from google import genai

        self.client = genai.Client(api_key=require_env("GEMINI_API_KEY"))
        self.model: str = model or os.environ.get("GEMINI_MODEL", "gemini-2.5-flash")
        self.use_normalizer: bool = use_normalizer
        self.place_threshold: float = place_threshold
        self.name: str = f"llm_{self.model}" + ("+normalizer" if use_normalizer else "")

    def extract(self, text: str) -> ParkingQuery:
        """Gemini 구조화 출력과 지명 보정기로 ParkingQuery를 추출한다."""
        from google.genai import types

        resp = self.client.models.generate_content(
            model=self.model,
            contents=text,
            config=types.GenerateContentConfig(
                system_instruction=SYSTEM_PROMPT,
                response_mime_type="application/json",
                response_schema=ParkingQuery,
                temperature=0,
            ),
        )
        raw_json = resp.text or "{}"
        q = ParkingQuery.model_validate_json(raw_json)
        if self.use_normalizer and q.area:
            q.area = normalize_place(q.area, threshold=self.place_threshold).place
        return q

    def __call__(self, text: str) -> ParkingQuery:
        """Extractor(Callable[[str], ParkingQuery]) 인터페이스를 지원한다."""
        return self.extract(text)
