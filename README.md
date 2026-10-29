# Spotty (스팟티) - 말하면 빈자리를 찾아주는 털공 (Voice + LLM + RAG)

운전 중에는 손으로 검색할 수 없다. 말로 "강남역 근처 시간당 3천원 이하 공영주차장"이라고 물으면
조건에 맞는 주차장을 음성으로 답해주는 서비스.

## 1단계: 질문 → 검색 조건 추출 (현재)

주차장 데이터는 요금·거리·운영시간 같은 **숫자/범주 조건**이 핵심이라 벡터 검색만으로는
"3천원 이하"를 거르지 못한다. 그래서 LLM이 먼저 질문을 **구조화된 조건(JSON)**으로 바꾸고,
이후 SQL 필터 + 벡터 검색에 넘기는 구조로 설계했다.

```
음성 → STT(브라우저) → [LLM 조건 추출 → 지명 보정] → SQL 필터 + 벡터 검색 → LLM 답변 → TTS
                        ^^^^^^^^^^^^^^^^^^^^^^^^^ 이번 단계
```

| 파일 | 역할 |
|---|---|
| `src/schema.py` | 추출 스키마 (Pydantic). LLM 출력·DB 쿼리·평가가 모두 이 스키마 기준 |
| `src/extractors.py` | 정규식 베이스라인 / Gemini 구조화 출력 추출기 |
| `src/place_normalizer.py` | STT 오인식 지명 보정 (한글 자모 분해 + 편집거리) |
| `eval/testset.jsonl` | 정답 라벨 30문항 (기본·요금·STT 오류·우회 표현·범위 밖) |
| `eval/run_eval.py` | 필드 정확도·완전일치율·태그별 성능·지연시간 측정 |

### 실행

```bash
pip install -r requirements.txt
python eval/run_eval.py rule                # API 키 없이 베이스라인
export GEMINI_API_KEY=...                   # https://aistudio.google.com 에서 무료 발급
python eval/run_eval.py all                 # 베이스라인 vs LLM vs LLM+지명보정
```

### 결과

| extractor | exact_match | field_acc | area_acc | stt_noise | implicit | fee |
|---|---|---|---|---|---|---|
| rule_baseline | 40% | 91% | 63% | 0/8 | 0/7 | 2/6 |
| llm (보정 없음) | _측정 예정_ | | | | | |
| llm + 지명 보정 | _측정 예정_ | | | | | |

베이스라인의 실패 유형: "3천원"을 1000으로 읽음, "30분에 천원"을 시간당으로 환산 못 함,
"차 어디다 세우지"처럼 '주차'가 없는 문장을 범위 밖으로 판정, STT 오류 지명(간남역)을 그대로 사용.

### 코드 설계 원칙
- **내부 데이터는 dataclass·NamedTuple, 외부 입력은 Pydantic으로 검증.** 우리 코드끼리 주고받는 값은 타입 힌트와 pyright로 실행 전에 검사하고, LLM이 만든 JSON이나 공공 API 응답처럼 형식을 믿을 수 없는 값은 Pydantic으로 실행 중에 검증한다.
- **설정은 frozen dataclass + 실험별 JSON.** 실행할 때 쓴 설정을 결과 폴더에 저장해 모든 실험을 재현할 수 있다.

### 설계 메모
- 질문에 없는 조건은 지어내지 않도록 기본값을 명시하고, 범위 밖 질문(`out_of_scope`)을 정상 출력으로 둔다.
- 지명 보정은 유사도 임계값(0.75) 미만이면 바꾸지 않는다. 엉뚱한 지역으로 바꾸는 것이 원문을 두는 것보다 위험하기 때문.
- `max_fee_per_hour`처럼 단위를 하나로 통일해 LLM에 환산을 맡기고, 환산 정확도를 따로 측정한다.

### 알려진 한계
- **호출 제한(Rate Limiting)**: 현재 API 호출 제한(`/api/nearby`, `/api/realtime`)은 프로세스 인메모리 슬라이딩 윈도우로 동작하므로, Vercel 서버리스 환경에서는 람다 인스턴스마다 메모리가 격리되어 호출 수가 따로 세어져 완벽하지 않은 한계가 있습니다 (프로덕션 환경의 엄격한 분산 제한을 위해서는 Upstash Redis나 KV 연동 필요).

## 다음 단계
2. 공공데이터 주차장 CSV 정제 → Supabase(pgvector) 적재, 지명 사전을 실제 데이터에서 자동 생성
3. 조건 → SQL 필터 + 벡터 검색 → 근거 기반 답변 (없으면 "찾지 못했어요")
4. 브라우저 음성 입출력 + 위치, Vercel 배포
