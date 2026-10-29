"""운전자 음성 질문에서 뽑아낼 '주차장 검색 조건' 스키마.

이 스키마가 프로젝트의 중심이다.
- LLM은 자유 문장 → 이 JSON으로만 답한다 (구조화 출력).
- 이후 단계의 SQL 필터 / 벡터 검색은 이 필드를 그대로 사용한다.
- 평가(eval)도 이 필드 단위로 정확도를 잰다.
"""

from __future__ import annotations

from typing import Literal

from pydantic import BaseModel, Field

type IntentType = Literal["search_parking", "parking_rule", "out_of_scope"]
type OperatorType = Literal["공영", "민영"]


class ParkingQuery(BaseModel):
    """음성 질문에서 추출한 주차장 검색 조건 (외부/LLM 출력 검증용 Pydantic 모델)."""

    intent: IntentType = Field(
        description="주차장 찾기면 search_parking, 조례·규정·할인·과태료 질문이면 parking_rule, 그 외는 out_of_scope"
    )
    area: str | None = Field(
        default=None,
        description="질문에 나온 지역/역/랜드마크 이름. 표준 표기로 (예: '강남역', '홍대입구역', '여의도'). 없으면 null",
    )
    place_name: str | None = Field(
        default=None,
        description="가게·식당·건물 이름 (예: OO고깃집, OO카페). 없으면 null",
    )
    near_me: bool = Field(
        default=False,
        description="'근처', '여기', '주변'처럼 현재 위치 기준이면 true",
    )
    radius_m: int | None = Field(
        default=None,
        description="거리 조건(미터). '500미터 안' → 500, '1키로' → 1000",
    )
    max_fee_per_hour: int | None = Field(
        default=None,
        description="1시간 기준 최대 요금(원). '30분에 천원 이하' → 2000. 무료 조건은 free_only로",
    )
    free_only: bool = Field(default=False, description="무료 주차장만 원하면 true")
    operator_type: OperatorType | None = Field(
        default=None,
        description="'공영/시영/구립' → 공영, '민영/사설' → 민영",
    )
    open_now: bool = Field(default=False, description="'지금 열려있는', '지금 가능한' → true")
    open_24h: bool = Field(default=False, description="'24시간', '밤새' → true")
    has_space_now: bool = Field(default=False, description="지금 자리 있는 곳만 원하면 true")
    exclude_current: bool = Field(
        default=False, description="방금 간 곳(만차) 제외하고 다른 곳 찾으면 true"
    )
    target_ref: str | None = Field(
        default=None, description="후속 질문 대상 ('첫 번째', '1번', '두 번째' 등)"
    )


FIELDS: list[str] = list(ParkingQuery.model_fields.keys())
