"""STT 오인식 지명 보정기.

음성인식은 '강남역'을 '간남역', '홍대입구'를 '홍대 입구'나 '홍데입구'로 받아 적곤 한다.
LLM이 이걸 그대로 area에 넣으면 DB 검색이 0건이 된다.

방법: 한글을 자모 단위로 분해한 뒤 편집거리로 가장 가까운 표준 지명을 찾는다.
(글자 단위 비교보다 '간'↔'강', '데'↔'대' 같은 받침/모음 한 개 차이에 관대하다)
"""

from __future__ import annotations

from difflib import SequenceMatcher
from typing import NamedTuple

from parking_assistant.logger import setup_logging


class PlaceMatch(NamedTuple):
    """지명 보정 결과 (보정된 표준 지명과 자모 유사도 점수)."""

    place: str | None
    score: float


# 1차 범위: 서울 주요 역/지역. 데이터 정제 단계에서 주차장 데이터의 주소/역명으로 자동 생성하도록 교체 예정.
GAZETTEER: list[str] = [
    "강남역",
    "역삼역",
    "선릉역",
    "삼성역",
    "교대역",
    "서초역",
    "양재역",
    "신논현역",
    "홍대입구역",
    "합정역",
    "신촌역",
    "이대역",
    "망원역",
    "상수역",
    "여의도",
    "여의도역",
    "영등포역",
    "당산역",
    "잠실역",
    "석촌역",
    "송파역",
    "건대입구역",
    "성수역",
    "왕십리역",
    "종로3가역",
    "광화문",
    "시청역",
    "을지로입구역",
    "명동역",
    "동대문역",
    "서울역",
    "용산역",
    "이태원역",
    "한남동",
    "압구정역",
    "청담역",
    "가로수길",
    "코엑스",
    "롯데월드",
]

CHO = "ㄱㄲㄴㄷㄸㄹㅁㅂㅃㅅㅆㅇㅈㅉㅊㅋㅌㅍㅎ"
JUNG = "ㅏㅐㅑㅒㅓㅔㅕㅖㅗㅘㅙㅚㅛㅜㅝㅞㅟㅠㅡㅢㅣ"
JONG = " ㄱㄲㄳㄴㄵㄶㄷㄹㄺㄻㄼㄽㄾㄿㅀㅁㅂㅄㅅㅆㅇㅈㅊㅋㅌㅍㅎ"


def to_jamo(text: str) -> str:
    """한글 문자열을 초성·중성·종성 자모 문자열로 분해한다."""
    out: list[str] = []
    for ch in text.replace(" ", ""):
        code = ord(ch) - 0xAC00
        if 0 <= code < 11172:
            out.append(CHO[code // 588] + JUNG[(code % 588) // 28] + JONG[code % 28].strip())
        else:
            out.append(ch)
    return "".join(out)


def _strip_suffix(name: str) -> str:
    """비교 전에 끝의 '역' 접미사를 제거한다."""
    return name.removesuffix("역")


def normalize_place(raw: str | None, threshold: float = 0.75) -> PlaceMatch:
    """원문 지명을 표준 지명으로 바꾸어 PlaceMatch(place, score)를 돌려준다.

    임계값 미만이면 원문을 그대로 둔다 — 억지로 엉뚱한 곳으로 바꾸는 것이 더 위험하다.
    """
    if not raw:
        return PlaceMatch(place=raw, score=1.0)
    q = to_jamo(_strip_suffix(raw))
    best, best_score = raw, 0.0
    for cand in GAZETTEER:
        score = SequenceMatcher(None, q, to_jamo(_strip_suffix(cand))).ratio()
        if score > best_score:
            best, best_score = cand, score
    if best_score < threshold:
        return PlaceMatch(place=raw, score=best_score)
    return PlaceMatch(place=best, score=best_score)


if __name__ == "__main__":
    log = setup_logging()
    for word in ["간남역", "홍대 입구", "홍데입구역", "여의도", "잠씰", "부산역"]:
        match = normalize_place(word)
        log.info("place_normalized", raw=word, place=match.place, score=round(match.score, 3))
