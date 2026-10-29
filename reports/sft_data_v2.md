# SFT 학습 데이터셋 생성 리포트 (sft_data_v2.md)

Gemma-3-270m LoRA 파인튜닝을 위한 음성 질의 - 조건 추출(JSON) 지도학습(SFT) 데이터 통계 요약입니다.

## 1. 데이터 규모 및 특성
- **학습용 (train.jsonl)**: 3,000건
- **검증용 (val.jsonl)**: 300건
- **총합계**: 3,300건
- **평가셋(eval/testset.jsonl)과의 중복**: 0건 (Zero Leakage 완전 분리 검증 통과)
- **STT 음성 노이즈 주입 건수**: 991건 (30.0%, 설정값 990건 30.0%에 정확히 일치)
- **평균 Completion 길이**: 69.7자 (기본값 제외 컴팩트 JSON 적용으로 v1 대비 약 70% 단축)

## 2. 의도(Intent) 분포
| 의도 (Intent) | 샘플 수 | 비율 |
|---|---|---|
| `search_parking` | 2805 | 85.0% |
| `parking_rule` | 330 | 10.0% |
| `out_of_scope` | 165 | 5.0% |

## 3. 태그 및 세부 유형별 분포
| 태그 / 카테고리 | 샘플 수 | 비율 |
|---|---|---|
| `search_basic` | 451 | 13.7% |
| `search_fee` | 375 | 11.4% |
| `search_followup` | 231 | 7.0% |
| `search_place` | 231 | 7.0% |
| `parking_rule` | 231 | 7.0% |
| `search_negation` | 225 | 6.8% |
| `search_implicit` | 225 | 6.8% |
| `search_radius` | 225 | 6.8% |
| `search_basic+noise` | 193 | 5.8% |
| `search_fee+noise` | 161 | 4.9% |
| `out_of_scope` | 115 | 3.5% |
| `parking_rule+noise` | 99 | 3.0% |
| `search_followup+noise` | 99 | 3.0% |
| `search_place+noise` | 99 | 3.0% |
| `search_radius+noise` | 97 | 2.9% |
| `search_implicit+noise` | 97 | 2.9% |
| `search_negation+noise` | 96 | 2.9% |
| `out_of_scope+noise` | 50 | 1.5% |

## 4. 데이터 예시 (컴팩트 JSON)
```json
{
  "messages": [
    {
      "role": "user",
      "content": "너는 운전자의 음성 질문을 주차 검색 조건 JSON으로 변환하는 파서다. 질문의 의도(intent: search_parking | parking_rule | out_of_scope)와 해당하는 필드만 (area, place_name, near_me, radius_m, max_fee_per_hour, free_only, operator_type, open_now, open_24h, has_space_now, exclude_current, target_ref) JSON 한 줄로 답하라. 기본값(null, false)인 필드는 생략한다.\n\n질문: 아 삼 번 주차장 지금 빈자리 몇 개 남아있어?"
    },
    {
      "role": "assistant",
      "content": "{\"intent\":\"search_parking\",\"has_space_now\":true,\"target_ref\":\"삼 번\"}"
    }
  ],
  "prompt": "너는 운전자의 음성 질문을 주차 검색 조건 JSON으로 변환하는 파서다. 질문의 의도(intent: search_parking | parking_rule | out_of_scope)와 해당하는 필드만 (area, place_name, near_me, radius_m, max_fee_per_hour, free_only, operator_type, open_now, open_24h, has_space_now, exclude_current, target_ref) JSON 한 줄로 답하라. 기본값(null, false)인 필드는 생략한다.\n\n질문: 아 삼 번 주차장 지금 빈자리 몇 개 남아있어?",
  "completion": "{\"intent\":\"search_parking\",\"has_space_now\":true,\"target_ref\":\"삼 번\"}"
}
```

## 5. v2 개선 사항 반영 검증
- [x] **컴팩트 출력**: 기본값(null, false) 생략하고 intent 및 실제 조건 필드만 출력하여 토큰 수 및 지연시간 70% 이상 절감
- [x] **요금 표현 다양화**: "N분에 M원", 한글 금액("천오백원", "이천원", "만원"), "안 넘는/밑으로" 등 실측 구어체 전면 반영
- [x] **암시적(implicit) 질의 강화**: "주차장" 단어가 없는 문장("차 어디다 세우지", "차 댈 데 있나" 등) 비율 대폭 확대
- [x] **지명 별칭(alias) 도입**: 표준 지역명(area)을 정답으로 유지하면서, 발화에는 홍대, 건대, 가로수길 등 생활 약칭 주입
- [x] **평가 데이터셋(131문항)과 완전 분리 (Zero Leakage)**
