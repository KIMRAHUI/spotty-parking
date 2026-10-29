# SFT 학습 데이터셋 생성 리포트

Gemma-3-270m LoRA 파인튜닝을 위한 음성 질의 - 조건 추출(JSON) 지도학습(SFT) 데이터 통계 요약입니다.

## 1. 데이터 규모
- **학습용 (train.jsonl)**: 3,000건
- **검증용 (val.jsonl)**: 300건
- **총합계**: 3,300건
- **평가셋(eval/testset.jsonl)과의 중복**: 0건 (Zero Leakage 완전 분리 검증 통과)
- **STT 음성 노이즈 주입 건수**: 991건 (30.0%, 설정값 990건 30.0%에 정확히 일치)

### 노이즈 비율 보정 기록
- **이전 결과(25.6%) 원인**: `apply_stt_noise`가 사전 정의된 소수 단어(`이하`, `원`, `역` 등)가 포함된 문장에서만 치환을 수행하여, 해당 단어가 없는 문장에서는 노이즈 주입이 조용히 건너뛰어짐.
- **개선 조치**: 일상 어휘("주차", "어디", "알려줘", "찾아줘", "근처", "할인", "자리" 등)로 치환 패턴을 대폭 확장하고 폴백 분할 띄어쓰기를 적용하여 카테고리별 30.0% 쿼터를 정확히 충족시킴.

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
| `parking_rule` | 231 | 7.0% |
| `search_place` | 231 | 7.0% |
| `search_followup` | 231 | 7.0% |
| `search_implicit` | 225 | 6.8% |
| `search_negation` | 225 | 6.8% |
| `search_radius` | 225 | 6.8% |
| `search_basic+noise` | 193 | 5.8% |
| `search_fee+noise` | 161 | 4.9% |
| `out_of_scope` | 115 | 3.5% |
| `search_place+noise` | 99 | 3.0% |
| `search_followup+noise` | 99 | 3.0% |
| `parking_rule+noise` | 99 | 3.0% |
| `search_implicit+noise` | 97 | 2.9% |
| `search_radius+noise` | 97 | 2.9% |
| `search_negation+noise` | 96 | 2.9% |
| `out_of_scope+noise` | 50 | 1.5% |

## 4. 데이터 예시 (Gemma 채팅 및 Prompt/Completion 형식)
```json
{
  "messages": [
    {
      "role": "user",
      "content": "너는 운전자의 음성 질문을 주차 검색 조건 JSON으로 변환하는 파서다. 질문의 의도(intent: search_parking | parking_rule | out_of_scope)와 지명(area), 가게(place_name), 조건(near_me, radius_m, max_fee_per_hour, free_only, operator_type, open_now, open_24h, has_space_now, exclude_current, target_ref)을 추출하여 JSON 한 줄로만 답하라. 없는 조건은 null 또는 false로 채운다.\n\n질문: 국가유공자 대상자인데 공영주차장 무료 주차 시간 제공되는 규정 있니?"
    },
    {
      "role": "assistant",
      "content": "{\"intent\":\"parking_rule\",\"area\":null,\"place_name\":null,\"near_me\":false,\"radius_m\":null,\"max_fee_per_hour\":null,\"free_only\":false,\"operator_type\":null,\"open_now\":false,\"open_24h\":false,\"has_space_now\":false,\"exclude_current\":false,\"target_ref\":null}"
    }
  ],
  "prompt": "너는 운전자의 음성 질문을 주차 검색 조건 JSON으로 변환하는 파서다. 질문의 의도(intent: search_parking | parking_rule | out_of_scope)와 지명(area), 가게(place_name), 조건(near_me, radius_m, max_fee_per_hour, free_only, operator_type, open_now, open_24h, has_space_now, exclude_current, target_ref)을 추출하여 JSON 한 줄로만 답하라. 없는 조건은 null 또는 false로 채운다.\n\n질문: 국가유공자 대상자인데 공영주차장 무료 주차 시간 제공되는 규정 있니?",
  "completion": "{\"intent\":\"parking_rule\",\"area\":null,\"place_name\":null,\"near_me\":false,\"radius_m\":null,\"max_fee_per_hour\":null,\"free_only\":false,\"operator_type\":null,\"open_now\":false,\"open_24h\":false,\"has_space_now\":false,\"exclude_current\":false,\"target_ref\":null}"
}
```

## 5. 품질 원칙 준수 확인
- [x] LLM 환각 없는 100% 정규식·룰 기반 무작위 슬롯 조합 (코드 결정론적 정답 보장)
- [x] 305개 실제 서울 지명 사전(`place_dictionary.json`) 연계
- [x] 실제 사용자 환경 관측 STT 오류 패턴 반영 ('이하'→'이야/이아', 지명 오인식, 띄어쓰기)
- [x] 카테고리 쿼터 배분 (`parking_rule` ~10%, `search_followup` ~10%, `search_place` ~10%, `out_of_scope` ~5%)
- [x] 평가 데이터셋(131문항)과 완전 분리 (Zero Leakage)
