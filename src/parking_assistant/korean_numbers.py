"""한국어 숫자 및 주차 요금 표현 정규화 모듈.

"이천원/천오백원/삼천 원" 등 한글 금액을 아라비아 숫자로 변환하고,
"30분에 1000원/10분에 500원" 등 분 단위 요금을 "시간당 2000원/시간당 3000원"으로 환산한다.
동일한 로직이 웹 프론트엔드(web/src/lib/transcript.ts)에도 적용된다.
"""

from __future__ import annotations

import re

# 한글 기본 숫자 매핑
DIGIT_MAP: dict[str, int] = {
    "일": 1,
    "이": 2,
    "삼": 3,
    "사": 4,
    "오": 5,
    "육": 6,
    "칠": 7,
    "팔": 8,
    "구": 9,
}

# 분 단위 한글 매핑 (십분, 이십분, 삼십분 등)
MINUTE_MAP: dict[str, int] = {
    "십": 10,
    "이십": 20,
    "삼십": 30,
    "사십": 40,
    "오십": 50,
}


def parse_korean_amount(kor_str: str) -> int | None:
    """한글 금액 표현 문자열(예: '천오백', '이천', '만', '1만')을 정수 금액으로 파싱한다."""
    s = kor_str.replace(" ", "").strip()
    if not s:
        return None

    # 이미 순수 아라비아 숫자인 경우
    if s.isdigit():
        return int(s)

    total = 0
    # 만 단위 분리 (예: '1만', '만', '이만')
    if "만" in s:
        parts = s.split("만", 1)
        man_part = parts[0]
        rest_part = parts[1]
        if not man_part:
            man_val = 1
        elif man_part.isdigit():
            man_val = int(man_part)
        elif man_part in DIGIT_MAP:
            man_val = DIGIT_MAP[man_part]
        else:
            man_val = 1
        total += man_val * 10000
        s = rest_part

    if not s:
        return total

    # 천 단위 분리
    if "천" in s:
        parts = s.split("천", 1)
        chun_part = parts[0]
        rest_part = parts[1]
        if not chun_part:
            chun_val = 1
        elif chun_part.isdigit():
            chun_val = int(chun_part)
        elif chun_part in DIGIT_MAP:
            chun_val = DIGIT_MAP[chun_part]
        else:
            chun_val = 1
        total += chun_val * 1000
        s = rest_part

    if not s:
        return total

    # 백 단위 분리
    if "백" in s:
        parts = s.split("백", 1)
        baek_part = parts[0]
        rest_part = parts[1]
        if not baek_part:
            baek_val = 1
        elif baek_part.isdigit():
            baek_val = int(baek_part)
        elif baek_part in DIGIT_MAP:
            baek_val = DIGIT_MAP[baek_part]
        else:
            baek_val = 1
        total += baek_val * 100
        s = rest_part

    if not s:
        return total

    # 십 단위 분리
    if "십" in s:
        parts = s.split("십", 1)
        ship_part = parts[0]
        rest_part = parts[1]
        if not ship_part:
            ship_val = 1
        elif ship_part.isdigit():
            ship_val = int(ship_part)
        elif ship_part in DIGIT_MAP:
            ship_val = DIGIT_MAP[ship_part]
        else:
            ship_val = 1
        total += ship_val * 10
        s = rest_part

    if not s:
        return total

    # 일 단위
    if s in DIGIT_MAP:
        total += DIGIT_MAP[s]
    elif s.isdigit():
        total += int(s)

    return total if total > 0 else None


def normalize_korean_numbers(text: str) -> str:
    """문장 내 한글 금액 표현을 아라비아 숫자로 정규화한다. (예: '삼천 원' -> '3000원')."""
    # 띄어쓰기 정돈: 숫자 뒤 '원' 붙이기 (3000 원 -> 3000원)
    res = re.sub(r"(\d+)\s+원", r"\1원", text)

    # 1만 원, 2만 원 등 -> 10000원, 20000원
    res = re.sub(r"(\d+)\s*만\s*원", lambda m: f"{int(m.group(1)) * 10000}원", res)

    # N천 원 -> N000원 (예: 3천원, 3천 원 -> 3000원)
    res = re.sub(r"(\d+)\s*천\s*원", lambda m: f"{int(m.group(1)) * 1000}원", res)

    # 순수 한글 금액 패턴 치환: (일|이|삼|사|오|육|칠|팔|구|십|백|천|만)+ 원
    kor_amount_pat = r"([일이삼사오육칠팔구십백천만]+)\s*원"

    def repl_kor(m: re.Match[str]) -> str:
        amt = parse_korean_amount(m.group(1))
        return f"{amt}원" if amt is not None else m.group(0)

    res = re.sub(kor_amount_pat, repl_kor, res)
    return res


def normalize_minute_and_hourly_rates(text: str) -> str:
    """'30분에 1000원' 등을 시간당 요금(60분 기준)으로 계산하여 '시간당 2000원'으로 바꾼다."""
    # 1. '한 시간[에]', '1시간[에]' -> '시간당'
    res = re.sub(r"(?:한\s*시간|1\s*시간)\s*에\s*(\d+)원", r"시간당 \1원", text)

    # 2. 한글 분 단위 ('십분', '삼십분' 등) -> 숫자 분으로 치환
    def repl_min_kor(m: re.Match[str]) -> str:
        m_str = m.group(1)
        mins = MINUTE_MAP.get(m_str, 0)
        return f"{mins}분에 {m.group(2)}원" if mins > 0 else m.group(0)

    res = re.sub(r"(십|이십|삼십|사십|오십)\s*분\s*에\s*(\d+)원", repl_min_kor, res)

    # 3. 'N분에 M원' -> 시간당 환산
    def repl_min_calc(m: re.Match[str]) -> str:
        mins = int(m.group(1))
        fee = int(m.group(2))
        if mins > 0 and 60 % mins == 0:
            hourly = (60 // mins) * fee
            return f"시간당 {hourly}원"
        if mins > 0:
            hourly = round((60.0 / mins) * fee)
            return f"시간당 {hourly}원"
        return m.group(0)

    res = re.sub(r"(\d+)\s*분\s*에\s*(\d+)원", repl_min_calc, res)
    return res


def preprocess_transcript(text: str) -> str:
    """전체 음성 전사 텍스트 전처리 파이프라인.

    1. STT 노이즈 보정 ('3000 원이야' -> '3000원 이하')
    2. 한글 금액 숫자화 ('삼천 원' -> '3000원')
    3. 분 단위 및 한 시간 요금 시간당 환산 ('30분에 1000원' -> '시간당 2000원')
    """
    # 1. 띄어쓰기 정돈 및 이하/이야 보정
    res = re.sub(r"(\d)\s+(원|분)", r"\1\2", text)
    res = re.sub(r"(\d+원)\s*(?:이야|이아|이하야|이하)(?=[\s?!.,]|$)", r"\1 이하", res)

    # 2. 한글 금액 숫자화
    res = normalize_korean_numbers(res)

    # 금액이 숫자화된 후 다시 "3000원이야" 패턴이 생겼을 수 있으므로 재적용
    res = re.sub(r"(\d+원)\s*(?:이야|이아|이하야)(?=[\s?!.,]|$)", r"\1 이하", res)

    # 3. 분 단위 및 시간 요금 시간당 환산
    res = normalize_minute_and_hourly_rates(res)

    return res
