# 작업 기록

다음 작업을 시작할 때 이 파일 → `CLAUDE.md` → `web/HANDOFF.md` 순서로 읽는다.
계획서(일정·설계 전체): https://claude.ai/code/artifact/5f38a5e5-4c0a-43ad-892d-5c2e15e5a882

---

## 2026-10-23 (금)

### 한 것
- **계획 정리**: 서울 한정, 더아이엠씨 맞춤 포인트, 사용 상황 ①~④(만차 대안 / 목적지 주변 / 가게 자체 주차 / 빈자리 후속 질문), 인증·기록 설계, 길안내 역할 나누기, 7일 일정을 10/23~10/29로 재조정.
- **데이터 확인**
  - 서울 실시간 주차대수 API `GetParkingInfo`: 시영 122곳뿐, 좌표 없음, 갱신이 멈춘 곳 있음(예시가 2주 전 값) → 갱신 20분 이내만 숫자로 안내.
  - 공영주차장 안내 API `GetParkInfo`: 2,189건, 요금·운영시간 있음, 좌표 0.0인 행 있음 → 표준데이터·카카오 주소 검색으로 보완.
  - 지도·장소 검색은 카카오로 결정. 가게 자체 주차 정보는 어느 무료 API에도 확실한 게 없어 "확인 불가 + 전화 제안"으로 답한다.
- **프론트 (`web/`)**: Vite + React + TypeScript PWA, 화면 7개, 데모 데이터 검색, 음성 인식·답변(Web Speech), 앱 안 카카오맵(`VITE_KAKAO_JS_KEY`), 길안내는 카카오맵으로 넘김, 돌아오면 "다른 주차장 찾을까요?" 이어하기, 홈 화면 바로가기.
- **털공**: 코드로 그리는 털공(`src/lib/furBall.ts`, 셸 텍스처링). 외부 3D 모델은 털이 듬성듬성해서 제거.
- **길안내 중 연결**
  - 털공 PIP(`src/lib/floatingBall.ts`): 폰은 영상 PIP, 컴퓨터는 Document PIP. 카카오맵 위에 떠서 따라간다.
  - 알림(`src/lib/navNotification.ts`): "OO으로 안내 중 · 여유 n면(시각 기준)". 누르면 앱으로 돌아와 다른 주차장 찾기. 안드로이드는 "다른 주차장 찾기/도착했어요" 버튼도.
  - 설정 화면에 "길안내 알림" 상태와 "알림 테스트" 버튼.
- **아이콘**: 투명 배경 털공 `furball-512.png`, 앱 아이콘(하늘색 배경, 아이폰은 투명 부분을 검게 칠해서), 안드로이드 배지.
- **파이썬**: uv 패키지 구조(`src/parking_assistant/`), `config.py`(frozen dataclass + JSON + 터미널 덮어쓰기 + 실행 시 저장), structlog, NamedTuple(`PlaceMatch`, `EvalResult`), Ruff·pyright·pytest(6개) 통과, 정규식 베이스라인 완전일치 40% 재현.
- **문서·보안**: `CLAUDE.md`, `web/HANDOFF.md`, `.gitignore`(키 파일 제외), `.env.example`(루트·web).

- **PIP 비율 및 크기 조정 (`floatingBall.ts`)**:
  - 가로 16:9(`320x180`)가 가로 폭 자리를 너무 많이 차지하는 문제 개선을 위해, 유튜브 쇼츠 스타일의 슬림 세로형 **`9:16`**으로 변경.
  - 사용자의 요청에 따라 PIP 창 및 인앱 털공의 크기를 **기존 대비 1/4 면적**(`VIDEO_PIP_WIDTH=90, VIDEO_PIP_HEIGHT=160`, `OVERLAY_BALL_PX=54`)으로 대폭 축소하여 화면 가림을 최소화함.

### 결정한 것과 이유
- **길안내 앱이 아니라 "주차 결정 비서"**. 턴바이턴 길안내는 카카오내비에 맡긴다 (웹으로는 범위 밖이고 운전 안전과 직결).
- **다른 앱 위에 버튼을 띄우는 건 웹에서 불가** (아이폰·안드로이드 공통 정책). 그래서 PIP 털공은 "보는 용도", 돌아오기는 알림이 맡는다.
- **안드로이드 네이티브 앱(진짜 떠 있는 털공) 취소**: 실제 테스트 폰이 아이폰. 아이폰의 대안인 라이브 액티비티·다이내믹 아일랜드는 맥과 Xcode가 필요 → README "향후 확장".
- **인증**: 검색은 로그인 없이. 만족도는 익명(같은 주차장 하루 1회). "저장해둘까요?"에서만 카카오 로그인.

### 확인된 한계 (README "한계"에 쓸 것)
- 폰 PIP 창은 눌러도 바로 복귀하지 않는다 (운영체제가 조작 버튼을 먼저 띄움).
- 아이폰 알림은 https + "홈 화면에 추가"한 앱에서만 (iOS 16.4 이상). 알림 안 버튼은 없음.
- 컴퓨터 PIP 창의 상단 바·네모 모양은 브라우저가 강제한다.

### 아직 확인이 필요한 것
- [x] 아이폰: 길안내 시작 때 알림 허용 창이 안 떴음 → 사파리 탭이 아닌 홈 화면 추가 앱으로 열어 해결됨
- [x] 아이폰: 홈 화면 앱에서 털공 PIP가 뜨는지 → 홈 화면 앱에서는 PIP 털공이 뜨지 않음(아이폰 OS 제한). 알림이 주된 복귀 방법으로 확정
- [ ] 아이폰: 음성 인식이 제대로 되는지 (사파리는 불안정할 수 있음)
- [ ] 갤럭시 테스트 (나중에)
- [ ] 말로 돌아오기: 아이폰 단축어 "주차 다시 찾기"(우리 주소 `/?action=retry` 열기) + "시리야, 주차 다시 찾기"가 되는지. 홈 화면 앱이 아니라 사파리로 열릴 수 있음

- **PIP 비율 및 크기 조정 (`floatingBall.ts`)**:
  - 가로 16:9(`320x180`)가 가로 폭 자리를 너무 많이 차지하는 문제 개선을 위해, 유튜브 쇼츠 스타일의 슬림 세로형 **`9:16`**으로 변경.
  - 사용자의 요청에 따라 PIP 창 및 인앱 털공의 크기를 **기존 대비 1/4 면적**(`VIDEO_PIP_WIDTH=90, VIDEO_PIP_HEIGHT=160`, `OVERLAY_BALL_PX=54`)으로 대폭 축소하여 화면 가림을 최소화함.

### 결정한 것과 이유 (추가)
- **정제 오류를 품질 리포트로 발견해 고침**: 2,180건 중 117곳만 남은 원인을 품질 리포트 수치(좌표 결측 724건, 단순 PKLT_CD 병합 1,339건)로 즉각 확인. 카카오 REST 키 교체(로컬 API 켜진 car 앱)와 주소→키워드 2단계 검색으로 결측을 29건으로 대폭 축소하고, 동일 코드라도 150m 초과 거리 및 상이 주소는 분리하여 고유 주차장 842곳을 온전히 복원함.
- **아이폰 테스트 결과**:
  - 홈 화면 앱에서 알림 켜짐 · 알림 테스트 수신 · 길안내 알림 표시 · 알림 눌러 복귀 후 "다른 주차장 찾을까요?" 표시 모두 성공.
  - 왼쪽 상단 OS 복귀 링크("◀ Voice Copilot")로도 원활히 복귀됨.
  - 홈 화면 앱에서는 PIP 털공이 뜨지 않음(아이폰 제한) → 아이폰은 알림이 주된 복귀 방법.
  - 지난주 알림 실패 원인은 사파리 탭으로 열었기 때문(iOS 웹 알림 정책상 홈 화면 추가 PWA에서만 작동).

### 원칙 (헷갈리지 않게)
- 서비스의 핵심은 **털공과의 대화**다. PIP 털공과 알림은 카카오내비로 넘어간 동안 앱으로 돌아오는 **다리(부가 기능)**일 뿐이다.
- 카카오내비가 앞에 있는 동안 웹 앱은 마이크를 쓸 수 없다. 돌아오는 순간만 손(알림 터치·아래 막대 쓸기)이 필요하고, 돌아온 뒤에는 바로 듣기 상태로 대화를 이어간다.

## 2026-10-26 (월)

### 한 것 (서울 주차장 데이터 정제 파이프라인 완성 & 민영 확장, RAG 검색, 웹 내보내기)
- **API 수집 (`src/parking_assistant/data/collect.py`)**:
  - 서울 열린데이터광장 `GetParkInfo`(2,180건) 및 `GetParkingInfo`(122건) 1,000건 단위 페이징 수집.
  - 외부 API 응답 행을 Pydantic 모델(`RawParkInfoRow`, `RawParkingInfoRow`)로 유효성 검증.
  - 원본 JSON을 `data/raw/seoul_park_info.json`, `data/raw/seoul_parking_info.json`에 저장.
- **데이터 정제 & 병합·이상치 개선 (`src/parking_assistant/data/clean.py`)**:
  - `@dataclass(slots=True) ParkingLotRecord` 구조로 규격화 (overnight, 0000~0000 None 처리, `is_open_at` 함수 구현).
  - 동일 `PKLT_CD` + 동일 정규화 주소는 거리 무관 1곳으로 병합하고 주차면수 합산, 상이 주소는 `{PKLT_CD}-{순번}` 분리.
  - 버스 전용 주차장(13곳) 및 거주자 전용/우선 주차장(6곳) 제외 (`reason="bus_only"`, `reason="resident_only"`).
  - 유료/무료 구분 및 시간당 요금 환산 함수 `parse_fee_per_hour` (추가단위 0 + 기본시간 60분 미만 반복 적용 규칙 133건).
  - 전국주차장정보표준데이터(`standard_parking.xls`) 서울 민영 주차장 45곳(구로·금천) 적재 및 공영 50m 유사명 중복 제거.
  - 카카오 로컬 API 권한 활성화 키(car 앱) 연동: 403 사전 검증, 실패 캐시 자동 삭제, 주소→키워드 2단계 검색, `data/cache/geocode.json` 로컬 캐시 적용.
  - 시영 실시간 API(`GetParkingInfo`)와 코드 우선 및 이름/주소 보조 매칭으로 실시간 지원 여부 연계.
  - 정제 결과물 `data/processed/parking_lots.json` 및 `.csv` 저장.
- **조례 청킹 & 키워드 RAG 검색 엔진 (`src/parking_assistant/rag/ordinance_search.py`, `configs/rag-001-bigram.json`)**:
  - `data/raw/ordinance.txt`(서울특별시 주차장 조례) 46개 조항 분리 청킹(`data/processed/ordinance_chunks.json`).
  - 한글 2글자 단위(character bigram) TF-IDF 검색 엔진 구현 (TypeScript 웹 호환 상세 docstring 수록).
  - 도메인 유의어 확장(경차→경형자동차, 전기차→전기자동차, 혜택→감면 할인, 점유→주차 외 목적 이용 등).
  - 조례 소관 외 질의(불법주차, 과태료, 벌금, 단속 등) 사전 감지하여 즉시 "찾지 못했어요" 반환.
  - 문서 길이 감쇄 정규화(Damped Norm pow 0.3) 및 기준값(threshold=0.50) 적용.
  - 평가셋(`eval/ordinance_testset.jsonl`) 10문항 평가 결과: Top-1 정확도 100.0%, Top-3 재현율 100.0%, 범위 외 판정 100.0%, 전체 정확도 100.0% 달성 (`outputs/rag-001-bigram/eval_results.json` 저장).
- **웹 앱 실제 공공데이터 연동 & 서버 모듈 (`web/src/lib/parkingService.ts`, `web/server/`, `web/api/`)**:
  - `web/src/lib/parkingService.ts` 내부의 하드코딩 데모 데이터를 `public/data/parking_lots.json`(842곳) 및 `public/data/place_dictionary.json`(305개 거점) 기반으로 전면 교체.
  - 검색 인터페이스 `search(query, origin, opts)` 규격 유지: 목적지 좌표 변환, 요금/무료/공영·민영/24시간/운영 중(자정 넘김 반영, 시간 정보 없는 곳 제외)/거리 반경(기본 1km)/방금 간 곳 제외/자리 있는 곳 필터링 및 랭킹 정렬(만차 후순위, 즐겨찾기 우선, 거리순).
  - API 키 노출 방지 서버 모듈 구현:
    - `web/server/env.ts`: 루트 `.env`로부터 `SEOUL_API_KEY`, `KAKAO_REST_KEY` 안전 로드 (VITE_ 접두사 없음, 브라우저 노출 차단).
    - `web/server/realtime.ts`: 서울시 실시간 API(`GetParkingInfo`) 60초 메모리 캐싱 모듈 (`/api/realtime`).
    - `web/server/nearby.ts`: 카카오 카테고리(PK6) 검색으로 공영 데이터와 50m 이내 중복 제외 후 주변 민영 보완 주차장 탐색 (`/api/nearby`). 결과가 3곳 미만일 때만 주변 민영 보충 및 `요금 정보 없음` 뱃지 부착.
    - `web/vite.config.ts`: `configureServer` 및 `configurePreviewServer` 미들웨어 플러그인 연동.
    - `web/api/realtime.ts`, `web/api/nearby.ts`: Vercel 서버리스 배포용 엔드포인트 제공.
    - 서버 오류 시 정적 데이터로 자동 graceful fallback.
- **조례 질의응답 브라우저 엔진 (`web/src/lib/ordinanceSearch.ts`)**:
  - `ordinance_chunks.json` 기반 한글 2글자 단위(character bigram) TF-IDF 브라우저 검색 구현 (동일 알고리즘).
  - 경차·전기차 등 유의어 사전 확장, 불법주차/과태료/단속 등 범위 외 키워드 사전 차단.
  - 관련 조항 발견 시 `"서울시 주차장 조례 제O조(...)에 따르면 ..."` 형태 핵심 1~2문장 음성 합성 및 텍스트 카드 표시. 미발견/범위 외는 `"서울시 주차장 조례에서는 찾지 못했어요."` 응답.
- **프론트 문구 및 표기 업데이트**:
  - 설정 화면 및 안내 텍스트: "데모 데이터" 표기를 "서울시 공공데이터 (기준일 2026.10.26) 기반입니다. 실시간 빈자리 수치는 갱신 후 20분 이내 정보만 표시합니다."로 갱신.
- **빌드 & 브라우저 실측 검증**:
  - `npm run lint`: 0 errors, 0 warnings.
  - `npm run build`: 성공 (Vite 번들링 정상 완료).
  - Playwright 실측 스크린샷 3종 촬영 및 확인:
    1. "강남역 근처 시간당 3천원 이하" → 실데이터 필터링 및 카카오 주변 주차장 보충(요금 정보 없음) 정상 렌더링.
    2. "경차 할인 돼?" → 조례 제7조(주차요금의 감면 등) 검색 성공 및 핵심 감면 문장 답변.
    3. "불법주차 과태료 얼마야" → 범위 외 질의 감지 후 "서울시 주차장 조례에서는 찾지 못했어요." 안내.

### 한 것 (오후: 요금·이름 정리, 리포트 숫자 바로잡기)
- **요금 상태 분리** (`clean.py`): `fee_known`(요금 확인 여부), `free_base_minutes`(첫 N분만 무료), `fee_estimated`(반복 규칙으로 환산한 추정값). 유료 표기인데 요금이 비어 있던 4곳은 "요금 정보 없음", 원본에 무료로 표기된 9곳만 무료, 첫 60분만 무료인 1곳(남부골목 전통시장 고객주차장)은 따로 분리.
- **웹 반영**: `parking_lots.json`에 위 필드를 내보내고 `parkingService.ts`가 `feeUnknown`·`freeBaseMinutes`로 연결. 무료 필터에서 요금 정보 없음·첫 N분 무료 제외. 지도 핀(`MapCanvas.tsx`)과 저장 카드가 요금 정보 없음을 "무료"로 보여주던 문제 수정 (핀 문구: 미확인 / 일부무료). `npx tsc`, `npx eslint` 통과.
- **이름·주소 정리**: 이름 끝 (시)/(구)와 이중 공백 제거, 주소 끝 `-0` 제거, 한글 없는 이름("21-37")은 "잠실동 21-37 주차장"처럼 동 이름을 붙임. 병합 기준은 원본 주소 그대로.
- **리포트 숫자 바로잡기**: 94.8% = 공영 797 / 고유 쌍 841 (민영 45를 더해 842). 거주자 전용 제외 6곳을 반영해 841 = 797 + 13 + 6 + 25 대조 줄 추가. 실시간 122 = 매칭 94 + 미제공 12 + 버스 제외 11 + 안내 데이터에 없음 5. 무료 목록과 통계 일치, 필드별 완성도 표 추가.
- **저장본으로 다시 정제**: `--use-cached-raw true` (서울·카카오 API 호출 없음).
  `uv run python -m parking_assistant.data.pipeline --config configs/data-001-seoul.json --use-cached-raw true`
- 확인한 것: 같은 (코드, 주소) 묶음 안에서는 요금·운영시간이 전부 같아서 병합 때 첫 행을 대표로 써도 안전.
- 테스트 36개, ruff, pyright 통과. 고치기 전 파일은 `outputs/backup_before_fee_status_20261026/`에 백업.

### 한 것 (저녁: 아이폰 확인 후 수정)
- **음성 인식 보정** (`web/src/lib/transcript.ts`, `voice.ts`에서 적용): 아이폰 Safari가 "시간당 3000원 이하"를 "3000 원이야"로 받아쓰는 것을 확인 → 금액 뒤의 이야/이아/이하야를 "이하"로 바로잡고 "3000 원"의 띄어쓰기도 정리. 새로 틀리는 말을 찾으면 이 파일에 규칙을 추가. 9개 경우 확인.
- **길안내 중 털공 창을 유튜브 PIP처럼** (`floatingBall.ts`): 영상 비율을 9:16(180x320)에서 16:9(320x180)로 변경. 아이폰은 영상 비율대로 창 크기가 정해져서 세로로 긴 영상이 화면을 크게 가렸음. 공 크기도 가로형에 맞게 조정.
- 화면 가장자리로 밀면 책갈피처럼 접히는 동작은 iOS 영상 PIP 기본 기능으로 알고 있음 (웹에서 만들거나 끌 수 없음). 아이폰에서 확인 필요.
- **"1번으로 안내해줘"가 안 먹히던 버그** (`App.tsx`): 음성 인식이 끝났을 때 부르는 대화 처리 함수가 앱 첫 화면 시점의 낡은 복사본이라, 검색 결과를 모르는 상태로 처리되어 "질문 확인 중"으로 빠졌음. `handleUtteranceRef`로 항상 최신 함수를 부르도록 수정.
- **결과 뒤 음성 안내가 안 나오던 문제** (추정 원인): 아이폰 Safari는 사용자가 직접 누른 순간에 한 번 말해 보지 않으면 이후 자동 음성 안내를 막는다. 첫 마이크 탭에서 소리 없는 빈 문장으로 미리 열어 두도록 `unlockSpeech()` 추가 (`voice.ts`). 실제 아이폰에서 확인 필요.
- **하얀 화면·낡은 데이터 원인 = 서비스 워커 캐시** (`web/public/sw.js`): 모든 요청을 캐시 우선으로 처리해서, 다시 빌드하면 낡은 index.html이 없어진 파일을 찾다 하얗게 되고, `/api/realtime`(실시간 빈자리)과 `parking_lots.json`도 처음 받은 값에 멈춰 있었음. 화면·데이터는 네트워크 우선, `/assets/`만 캐시 우선, `/api/`와 외부 사이트는 캐시 안 함으로 변경, 캐시 이름 v4. 하얗게 되면 앱을 완전히 닫고 두 번 다시 열기 (그래도 안 되면 홈 화면 앱 삭제 후 다시 추가).
- **PIP 크기**: 16:9도 화면의 약 1/5을 가려서 3:1(360x120)로 줄였더니 길안내 시작 때 PIP가 안 떠서(추정 원인: 극단적인 비율) 16:9로 되돌림. 더 줄이려면 2:1부터 아이폰에서 하나씩 시험 (`floatingBall.ts`의 `VIDEO_PIP_WIDTH/HEIGHT`).

- **PIP 비율 및 크기 조정 (`floatingBall.ts`)**:
  - 가로 16:9(`320x180`)가 가로 폭 자리를 너무 많이 차지하는 문제 개선을 위해, 유튜브 쇼츠 스타일의 슬림 세로형 **`9:16`**으로 변경.
  - 사용자의 요청에 따라 PIP 창 및 인앱 털공의 크기를 **기존 대비 1/4 면적**(`VIDEO_PIP_WIDTH=90, VIDEO_PIP_HEIGHT=160`, `OVERLAY_BALL_PX=54`)으로 대폭 축소하여 화면 가림을 최소화함.

### 결정한 것과 이유
- **Supabase 대신 정적 JSON 을 먼저 쓰기로 한 이유**:
  1. **순수 프론트 PWA 아키텍처**: 별도 백엔드 서버 없이 정적 호스팅(Vercel/GitHub Pages)만으로 모든 기능 구동 가능.
  2. **운영 비용 0원**: 데이터베이스 호스팅 및 서버 유지 비용이 들지 않음.
  3. **초고속 로컬 검색**: 842곳 데이터(약 450KB)를 브라우저 초기 진입 시 로드하여 인메모리로 인덱싱하면, 네트워크 왕복 없이 0ms로 즉각적인 거리 계산·다중 조건 필터링 수행 가능.
  4. (향후 사용자 피드백·익명 만족도 수집 등 '쓰기' 작업이 꼭 필요한 시점에만 Supabase를 점진적으로 연동).

### 핵심 수치 (품질 리포트 요약)
- 원본 수집 건수: 2,180건
- 원본 고유 (코드, 정규화 주소) 쌍: 841곳 (기준 분모)
- 최종 정제 완료 건수: **842곳** (공영 797곳 + 민영 45곳)
- 원본 고유 쌍 대비 비율: **94.8%** (공영 797곳 기준, 80% 이상 목표 달성)
- 실시간 잔여석 연동 지원 수: **94곳** (시영 실시간 122곳 중. 나머지: 실시간 미제공 12, 버스 제외 11, 안내 데이터에 없음 5)
- 시간당 요금 분포: 전체 최저 0원 / 중앙값 2,400원 / 최고 9,720원 (유료 최저 600원 / 중앙값 2,640원)
- 제외된 버스 전용 주차장: 13곳 (72행)
- 제외된 거주자 전용 주차장: 6곳 (6행)
- 요금 반복 규칙 적용 건수: 133건 (추가단위 0 + 기본시간 60분 미만 시간당 요금 환산)
- 좌표 결측 제외: 25곳 (카카오 2단계 검색으로 96% 복구)
- 동일 코드+동일 주소 병합 행: 1,280건 (55곳)
- 주차장 종류: 노외 553곳 (65.7%), 노상 289곳 (34.3%)
- 요금 체계: 유료 828곳 (98.3%), 무료 9곳, 첫 N분만 무료 1곳, 요금 정보 없음 4곳
- 25개 자치구: 전 자치구에 있으나 편차가 큼 (영등포구 74곳 최다, 서대문구·성북구 12곳 최소). 민영 45곳은 구로·금천에만 있음
- 조례 청크: 본문 44개 조 + 부칙 2개 조 = 총 46개 조항
- 지명 사전: 구 25개, 동 241개, 역/거점 39개 = 총 305개 거점 좌표

### 다음 작업
- [ ] 웹 화면 확인: `npm run build` → `npm run preview` 에서 "요금 정보 없음", 지도 핀 "미확인", "첫 60분 무료" 표시 확인
- [ ] 카카오 주변 검색으로 채운 결과를 말로 안내할 때도 "요금은 확인하지 못했어요"라고 하는지 확인
- [ ] `/api/nearby`·`/api/realtime` 호출 횟수 제한 또는 캐시 (터널을 켜 둔 동안·배포 후 누구나 호출 가능)
- [ ] 학습 데이터 생성 (`DataGenConfig`: 학습 3,000 / 검증 300, 음성 인식 노이즈 30%) → Gemma LoRA. 노이즈에 쓸 실제 혼동쌍: 이하→이야·이아, "3000 원" 띄어쓰기
- [ ] 아이폰: 새 빌드에서 털공 창이 가로형으로 뜨는지, 가장자리로 밀면 접히는지, "이하" 보정이 되는지
- [ ] 아이폰 확인 (위 "아직 확인이 필요한 것")

## 마지막에 한 번에 할 일 (계정·키 정리)

- [ ] (10/29 대화창 노출) GEMINI_API_KEY 삭제, HF_TOKEN 삭제, SESSION_SECRET 새로 생성(.env·Vercel), KAKAO_REST_KEY·KAKAO_LOGIN_REST_KEY·SEOUL_API_KEY 재발급 → 루트 .env 와 Vercel 환경변수 교체 후 재배포
- [ ] 카카오 voice 앱 Client Secret 재발급 확인 (스크린샷에 일부 노출) → Vercel KAKAO_LOGIN_CLIENT_SECRET 교체
- [ ] 카카오 car 앱 플랫폼 Web 에 Vercel 주소만 남기고 터널 주소 삭제, voice 앱 Redirect URI 는 Vercel 주소(+ localhost 테스트용)만
- [ ] GitHub 저장소 Public 전환 전 비밀값 검색 한 번 더
프로젝트를 마무리할 때 아래를 한꺼번에 처리한다. (Claude 에게 "마무리 체크리스트 줘" 라고 하면 이 목록을 다시 정리해 준다)
- [ ] 카카오 키는 지도·주소검색 = car 앱, 로그인 = 새 앱으로 분리해 둔 상태 확인
- [ ] 카카오 REST 키 재발급 (대화창에 한 번 노출됨) → 루트 `.env` 의 `KAKAO_REST_KEY` 교체
- [ ] 카카오 JavaScript 키도 같이 바뀌었는지 확인 → `web/.env` 의 `VITE_KAKAO_JS_KEY` 교체
- [ ] 카카오 개발자 사이트 > 플랫폼 > Web: 테스트용 터널 주소(*.trycloudflare.com) 삭제, 최종 배포 주소만 남기기
- [ ] 배포(Vercel) 환경변수에 새 키 반영
- [ ] `.env` 파일이 Git 에 올라가지 않았는지 확인 (`git status` 에 `.env` 가 보이면 안 됨)
- [ ] 테스트용 Cloudflare 터널이 꺼져 있는지 확인

### 다음 주에 할 일 (계획서 순서)
1. [ ] 위 아이폰 확인 마무리
2. [x] 서울 데이터 정제 + 품질 리포트 + 지명 사전 자동 생성 (Supabase는 향후 쓰기 필요 시 연동)
3. [x] 주차장 검색(조건 필터 + 거리 + 실시간) + 조례 RAG + 질문 유형 라우팅 → 데모 데이터를 실제 데이터로 교체 완료
4. [ ] 학습 데이터 생성 → Gemma 3 270M/1B LoRA 튜닝 → 정규식·Gemini·튜닝 전후 비교
5. [ ] 튜닝 모델 ONNX 변환 → 폰에서 교체·실측, 만족도·즐겨찾기(카카오 로그인)
6. [ ] README(회사 사업과의 연결, 설계 이유, 실험 표, 한계, 향후 확장), 데모 영상

### 로컬에서 아이폰으로 테스트하는 법
```
cd D:\parking\parking-voice-assistant\web
npm run build
npm run preview          # http://localhost:5173

# 새 터미널
npx cloudflared tunnel --url http://localhost:5173   # https://○○.trycloudflare.com 주소가 나옴
```
1. 카카오 개발자 사이트 > 플랫폼 > Web에 그 주소 추가 (지도용)
2. 아이폰 사파리로 주소 열기 → 공유 → 홈 화면에 추가 → 홈 화면 털공 아이콘으로 열기
3. 테스트가 끝나면 두 터미널 모두 Ctrl + C (켜두면 주소를 아는 누구나 접속 가능)
- 터널 주소는 껐다 켤 때마다 바뀐다 → 카카오 등록과 홈 화면 추가를 다시 해야 함
- preview 는 코드를 고쳐도 자동 반영되지 않는다 → build → preview 다시

### 주요 파일
| 파일 | 역할 |
|---|---|
| `web/src/App.tsx` | 화면 7개와 대화 흐름 |
| `web/src/lib/extract.ts` | 임시 조건 추출기 (튜닝 모델로 교체 예정) |
| `web/src/lib/parkingService.ts` | 데모 검색 (실제 API로 교체 예정) |
| `web/src/lib/furBall.ts` | 코드로 그리는 털공 |
| `web/src/lib/floatingBall.ts` | 길안내 중 털공 PIP |
| `web/src/lib/navNotification.ts` | 길안내 알림 (누르면 복귀) |
| `web/public/sw.js` | 서비스 워커 (캐시, 알림 클릭 처리) |
| `src/parking_assistant/` | 파이썬: 설정, 로깅, 지명 보정, 추출기, 평가 |
| `configs/*.json` | 실험별 설정 |

## 10/26 밤 — 음성 연속 대화 / 내비 중 복귀 & PIP 제거 & 터치리스 복귀
- "N번 안내해줘" → "길안내 시작해 드릴까요?" → 응/아니 (`ListenContext 'navconfirm'`). 응이면 `startNavRef`로 길안내 시작.
- "3번으로 안내해줘" 미동작 해결: 마이크 수동 탭 등으로 `screen`이나 `ctx`가 변경되어도 검색 결과가 메모리(`searchResultRef`)에 있고 `parseFollowUp` 결과가 `navigate`이면 즉시 목적지 선택 후 "길안내 시작해 드릴까요?" 발화 및 청취 진입.
- **PIP(`floatingBall`) 완전 제거**: PIP 실행 중 iOS 오디오 세션 점유로 TTS/STT 음소거 및 길안내 중 백그라운드 복귀 불가 문제가 확인되어 제거. 길안내 중 복귀 수단을 **알림(`showNavNotification`, `showReturnNotification`) 탭** 하나로 일원화.
- **다른 주차장 탐색 뉘앙스 발화 인식 대폭 강화**:
  - 만차, 자리 없음, 딴 데, 못 대겠어, 입구 막힘, 바꿔줘 등 운전 중 자연스러운 모든 뉘앙스 정규식 추가.
  - 인앱 주행 등 화면 포그라운드 상태일 경우 알림 대기 없이 **터치 0회로 즉시 다음 최적 주차장 검색 및 음성 안내** 실행.
  - URL 파라미터 `?action=alt` 추가 (시리 단축어나 외부 링크로 즉시 대체 주차장 탐색 지원).
- iOS 한계 및 음성 터치리스 해결책: 외부 카카오내비 앱 실행 중 백그라운드 웹이 터치 없이 화면을 가로채는 것은 iOS 보안 샌드박스상 불가 → 시리 단축어("시리야, 주차 다시 찾기") 또는 인앱 주행 모드로 해결.

## 10/26 밤 마무리 — 아이폰 테스트 결과와 남은 고민
### 오늘 아이폰에서 확인된 것
- "3번으로 안내해줘"는 동작함 (스테일 클로저 수정이 효과 있었음). 이후 "1번으로 안내해줘"/"길안내 시작해 드릴까요?"가 다시 안 나오는 현상이 있었음 (원인 미확정, 아래 aborted 참고).
- 화면 맨 아래 디버그 줄(빌드 시각 + 음성 단계)을 추가해 폰에서 원인을 볼 수 있게 함 (`debugLine`, `__BUILD_TIME__`; 테스트 끝나면 제거할 것).
- 디버그 줄에 `듣기 오류: aborted (followup)` 확인. 가설: 아이폰에서 음성인식 중 `MicLevel`(getUserMedia)이 마이크를 따로 열어 인식을 끊음.
  - 준비한 수정(적용 안 됨, 사용자가 중단): iOS에서는 `MicLevel` 사용 안 함 + `aborted`도 자동 재시도. 필요하면 `startVoiceListen`에서 다시 적용.
- 대구 주차장이 뜨는 이유: 서울 공공데이터에 없어 `/api/nearby`(카카오 카테고리 검색) 폴백으로 채워짐 → 요금·실시간 없음. 대구 공공데이터 수집은 별도 작업(학습 데이터 생성 뒤 권장).

### 구조상 한계 (결론)
- 아이폰 웹앱(PWA)은 스스로 앞으로 나올 수 없음 → 카카오내비에서 우리 서비스 복귀는 PIP 터치 또는 알림 터치가 필요.
- 카카오내비 앞에서의 음성인식 유지 여부는 실측 필요. PIP가 떠 있는 동안 음성이 안 나온다는 보고 있음 → PIP 제거 검토(안티그래비티에게 위임). PIP 제거 시 알림 탭이 유일한 복귀 수단.
- 백그라운드 음성 대화가 꼭 필요하면 네이티브 앱이 필요 (Claude 앱이 되는 이유와 같음). 학습한 Gemma 모델은 네이티브 확장 시에도 재사용 가능.
- 안티그래비티 제안(시리 단축어 `?action=alt`)은 미검증: 단축어는 사파리로 열릴 수 있고, 터널 주소가 매번 바뀌며, 열린 뒤 TTS는 터치 없이 막힐 수 있음. 고민 후 결정.

### 오늘 코드 변경 요약
- PIP: 3:1→16:9로 되돌림, 실패 이유 토스트(`getLastPipError`).
- 음성 흐름: `navconfirm`(길안내 시작 확인), `navigating`(내비 중 계속 듣기), 자동 재청취(`listenGenRef`), 복귀 시 되묻지 않고 바로 재검색(`altSearchRef`), `showReturnNotification`.
- 안티그래비티가 App.tsx에서 추가한 것: `searchResultRef`, 다른 주차장 정규식 확장, `?action=alt` 처리, 복귀 로직 수정 (미검증).

### 내일 / 다음
1. 폰에서 디버그 줄 확인 → `aborted` 수정 적용 여부 결정.
2. PIP 제거 vs 유지, 복귀 방식(알림/PIP/시리 단축어/네이티브) 결정.
3. 학습 데이터 생성 (오늘 쓴 표현 포함: "이하/이야" 혼동, "3000 원" 띄어쓰기, "N번으로 안내해줘", "다른 주차장 찾아줘", "응/아니", 길안내 시작 확인 문장) → Gemma LoRA.
4. 대구 데이터 수집(공공데이터포털 표준데이터) 검토.

### 정리 체크리스트 (테스트 끝나면)
- 터널(cloudflared)과 preview 종료 (켜 두면 주소를 아는 누구나 접속 가능, 카카오 키 사용량 소모).
- 카카오 Web 플랫폼의 테스트 터널 주소 삭제, 카카오 REST 키 재발급, Vercel 환경변수 갱신, `.env`가 git에 없는지 확인.
- 화면 맨 아래 디버그 줄 제거.

---

## 2026-10-27 (화) — 5일차: 학습 데이터 생성 + LoRA 노트북 준비

### 한 것
- **조건 스키마 통일 (`schema.py` ↔ `web/src/lib/types.ts`)**:
  - `ParkingQuery`를 웹 프론트엔드와 13개 필드로 100% 동일하게 일원화.
  - `intent`: `search_parking` | `parking_rule` | `out_of_scope`
  - 추가 필드: `place_name`, `has_space_now`, `exclude_current`, `target_ref`.
  - 파이썬 `RuleExtractor`와 웹 `extract.ts`가 동일한 필드를 추출하도록 정규식 동기화.
- **평가셋 고정 및 정규식 베이스라인 측정 (`eval/testset.jsonl`, 131문항)**:
  - 10개 태그 고르게 구성: `basic`(17), `fee`(24), `radius`(15), `implicit`(17), `negation`(12), `place_name`(13), `parking_rule`(14), `follow_up`(12), `out_of_scope`(14), `stt_noise`(15).
  - 실제 관측된 STT 음성 오류 반영: "3000 원이야/이아", "이하야", 금액 띄어쓰기, 역명 오인식("강남 녁", "선능", "잠씰", "홍데" 등).
  - **정규식 베이스라인 재평가**: Exact Match 55.7%, Field Acc 95.8% (`eval/results/rule_baseline.json`).
  - **[규칙 및 기록]**:
    - **정규식 추출기의 정확도 55.7%는 평가셋을 보며 조정한 값이다.**
    - **앞으로 정규식 및 프롬프트를 수정할 때는 `data/sft/val.jsonl`만 보고 수정하며, `eval/testset.jsonl`은 이제 완전히 고정(Frozen)하고 절대 사후 튜닝용으로 들여다보지 않는다.**
- **조례 검색 평가셋 구어체 전면 재작성 및 실측 (`eval/ordinance_testset.jsonl`, 30문항)**:
  - 조항 제목을 옮겼던 문장(ord_11~25)을 실제 운전자 일상 말투로 교체 (예: "애 데리고 가는데 넓은 자리 따로 있어?", "전기차 자리는 얼마나 있어야 돼?", "주차장에서 차 긁혔는데 누가 물어줘?").
  - 유의어 사전이나 검색 로직을 문제에 맞춰 고치지 않고 실측한 결과:
    - **Top-1 정답률: 65.2% (14/23)**
    - **Top-3 재현율: 78.3% (18/23)**
    - **범위 외 기각률: 100.0% (7/7)**
    - **전체 정확도: 73.3% (22/30)** (`outputs/rag-001-bigram/eval_results.json`).
  - 키워드 매칭 실패 사례 8건("누가 물어줘" ↔ 손해배상, "돈 빌려줘" ↔ 융자 등)의 상세 분석을 `reports/ordinance_eval.md`에 기록.
- **학습 데이터 생성 파이프라인 보정 (`sft_gen.py`, `configs/sft-001.json`)**:
  - `DataGenConfig`에 카테고리별 쿼터 비율 필드 도입 (`rule_ratio: 0.10`, `followup_ratio: 0.10`, `place_ratio: 0.10`, `oos_ratio: 0.05`).
  - `parking_rule`(330건, 10.0%), `search_followup`(330건, 10.0%), `search_place`(330건, 10.0%), `out_of_scope`(165건, 5.0%) 쿼터 정확히 달성.
  - **STT 노이즈 비율 보정**: 이전 25.6%는 치환 후보 단어가 없는 문장에서 노이즈가 누락된 것이 원인임을 규명하고, 일상 어휘 치환 패턴 확장 및 폴백 분할 띄어쓰기를 적용하여 **설정값 30.0% (991건/3,300건)**에 정확히 일치시킴.
  - 최신 TRL completion-only 학습을 지원하도록 각 데이터 라인에 `messages`뿐 아니라 `prompt`와 `completion` 필드를 함께 출력.
  - 생성 리포트 `reports/sft_data.md` 갱신.
- **Colab T4 LoRA 학습 번들 및 노트북 (`notebooks/02_lora_gemma270m.ipynb`)**:
  - `scripts/make_colab_bundle.py` 작성: 데이터셋, 평가셋, 베이스라인 결과, 프롬프트, 스키마, 채점 모듈을 0.17MB `colab_bundle.zip`으로 압축.
  - 노트북 내 번들 업로드 및 자동 압축 해제 셀 구성.
  - Colab 기본 `torch` 유지 (재설치 금지), `transformers`, `peft`, `trl`, `datasets`, `accelerate`, `pydantic` 설치 및 버전 출력.
  - T4 fp16 오버플로우 방지를 위해 `torch.float32` 로드 및 `fp16=False, bf16=False` 적용 (배치 16 및 OOM 시 배치 8+accum 2 안내 주석).
  - 지시문(`prompt.py`), 스키마(`schema.py`), 채점 모듈(`scoring.py`), 베이스라인 점수(`rule_baseline.json`)를 하드코딩 없이 모듈에서 동적 로드.
  - 결과 번들(`outputs/eval/`, `train_loss.json`, 어댑터 폴더) 자동 zip 다운로드 및 대용량 병합 모델 Google Drive 백업 선택 셀 제공.
  - 평가 소요 시간 안내 문구 추가 ("Colab GPU 기준, 폰 속도 아님").
- **Colab 실행 전 필수 버그 수정 (채점 통일·길이·BOS 수정)**:
  - **채점 코드 일원화 (`src/parking_assistant/scoring.py`)**:
    - `parse_llm_json`: 마크다운 ```json 코드블록 및 첫 `{ ... }` 추출 후 `ParkingQuery` Pydantic 검증.
    - `normalize_gold`: gold 딕셔너리에 누락된 필드를 `ParkingQuery` 기본값(`bool` -> `False`, 나머지 -> `None`)으로 채워 정규화하여 `False` 정답 판정 누락 버그 해결.
    - `tags` 리스트 기준 태그별 정확도(`by_tag`, `by_tag_rate`) 집계 및 `json_valid_rate(형식 준수율)` 도입.
    - `evaluate.py`(정규식)도 `scoring.py`를 호출하도록 리팩토링하고 `rule_baseline.json` 갱신.
    - `tests/test_scoring.py` 신규 작성 (gold 기본값 정규화, 코드블록 추출, 깨진 JSON, 태그 리스트 집계 검증 통과).
  - **길이 잘림 방지 (토큰 검증 셀 & max_length 512)**:
    - 학습 데이터 토큰 길이 확인 셀 추가 (최대·평균·P99 토큰 및 completion 최대 토큰 출력, 512 초과 시 자동 중단 알림).
    - `max_length = 512`, 평가 `max_new_tokens = 160` (completion 최대 토큰 + 여유 32) 상향.
    - `src/parking_assistant/config.py`의 `ModelConfig`, `TrainConfig` 및 `configs/exp-002-gemma270m-lora.json` 동기화.
  - **BOS 중복 제거**:
    - 학습: `prompt = [{"role": "user", ...}]`, `completion = [{"role": "assistant", ...}]` 대화형 구조로 TRL 위임 (eos 수동 부착 제거, completion에만 loss 마스킹).
    - 평가: `apply_chat_template(..., add_generation_prompt=True, return_dict=True, return_tensors="pt")`로 바로 텐서 생성 (문자열 디코딩 후 재토큰화 제거로 `<bos>` 중복 삽입 원천 차단).
  - **빠른 확인 셀 및 3자 비교표**:
    - 튜닝 전/후 3개 대표 질문("강남역 시간당 3천원 이하", "3번으로 안내해줘", "경차 할인 돼?") 즉시 출력 확인 셀 추가.
    - 종합 지표 표(`json_valid_rate`, `exact_match`, `field_acc`, `area_acc`) 및 10개 태그별 완전일치율 3자 비교표 완비.
  - 노트북 재생성: `scripts/generate_colab_notebook.py`를 통해 `notebooks/02_lora_gemma270m.ipynb` 일괄 재생성 (ipynb 직접 수정 금지 원칙 준수).
- **API 레이트 리미트 한계 문서화 (`README.md`)**:
  - Vercel 서버리스 람다 인스턴스별 메모리 격리로 인해 호출 제한이 인스턴스마다 따로 세어지는 한계 명시.
- **Colab 1차 LoRA 학습 실측 및 결과 분석 (`outputs/colab/`)**:
  - **1차 실측 요약**:
    - 정규식 베이스라인(평가셋 보며 조정): Exact Match **55.7%** (73/131)
    - Gemma-3-270m LoRA (평가셋 미노출, unseen): Exact Match **64.9%** (85/131, **+9.2%p 우세**)
    - `json_valid_rate`: 100.0% (131/131 전체 완벽한 JSON 출력 달성)
  - **오답 46건 원인 분석 (3대 핵심 병목)**:
    1. `area` 불일치 (21건): STT 지명 오인식("선능", "잠씰", "홍데" 등)을 표준 지명으로 교정하지 못함.
    2. `max_fee_per_hour` 불일치 (10건): "30분에 1000원", "10분에 500원", 한글 숫자("천오백원", "삼천 원")의 시간당 요금 환산 실패.
    3. `intent` 오인 (7건): 조례 질의나 일상 대화 오분류.
  - **지연 시간 병목**: 13개 전체 필드를 고정 출력하면서 샘플당 3.8초(Colab GPU 기준) 소요. 전체 생성 토큰의 80%가 `null`/`false` 출력에 낭비됨.
- **후처리 및 한국어 숫자/요금 전처리 파이프라인 구축 (재학습 없는 1단계 개선)**:
  - `src/parking_assistant/korean_numbers.py`: 한글 금액("이천원", "천오백원", "삼천 원", "만원") $\rightarrow$ 숫자 변환, "N분에 M원" $\rightarrow$ 시간당 요금 환산 함수(`preprocess_transcript`) 구현.
  - `web/src/lib/transcript.ts`: TypeScript 버전 100% 동일 로직 포팅. 공통 23개 테스트 케이스(`eval/number_cases.jsonl`) 양 언어 전원 통과 검증.
  - `src/parking_assistant/postprocess.py`: LLM 출력 `ParkingQuery`에 대해 `area`를 `place_normalizer.normalize_place`(자모 편집거리)로 표준화하고 `place_name` 공백 정리.
  - `src/parking_assistant/scoring.py`: `postprocess_fn` 연동 및 `place_name` 공백 무시 비교 지원.
  - **재채점 실측 결과**:
    - 정규식 베이스라인: 55.7% $\rightarrow$ **61.8%** (+6.1%p, `eval/results/rule_baseline.json`)
    - Gemma LoRA (1차): 64.9% $\rightarrow$ **66.4%** (+1.5%p, `eval/results/gemma270m_lora_post.json`)
  - **평가셋 고정 및 애매한 정답 4건 분석 리포트 (`reports/ambiguous_labels.md`)**:
    - `eval/testset.jsonl`은 절대 수정하지 않고, `q066`(심야 주차의 24시간 의도), `q069`(방문 목적지 자체 주차장 유무), `q073`(장애인 할인 조례 질의), `q099`(시간당 요금 없는 무료 요구) 4건의 분석과 개선 방향을 리포트로 분리 기록.
- **학습 데이터 2판 생성 (`sft_gen.py`, `configs/sft-002.json`, `data/sft-v2/`)**:
  - **컴팩트 JSON 도입**: 기본값(`null`, `false`)을 생략하고 의도(`intent`)와 실제 설정된 필드만 담은 짧은 JSON 생성(`to_compact_json`). 평균 completion 길이가 약 180자에서 **69.7자**로 대폭 단축 (토큰 생성 속도 3~4배 향상 기대).
  - **지명 별칭 및 구어체 다양화**:
    - `KNOWN_ALIASES`: "홍대", "건대", "이대", "가로수길", "코엑스", "더현대", "대학로", "고터" 등 주요 거점 별칭 매핑. 질문에는 별칭을 쓰되 정답 `area`는 표준 지명 유지.
    - 요금 구어체 다양화: "30분에 1000원", "10분에 500원", 한글 숫자, "안 넘는/안쪽/이하야".
    - 암시적 표현 및 돌려 말하기 확대: `near_me`("여기서 N미터"), `open_now`("바로 들어갈", "지금 운영"), `open_24h`("밤새 세울", "새벽까지").
    - "주차장" 단어 없는 질의 비율 대폭 확대 ("차 어디다 대?", "파킹할 자리 있어?").
  - `data/sft-v2/train.jsonl`(3,000건), `val.jsonl`(300건), 생성 리포트 `reports/sft_data_v2.md` 생성 완료 (평가셋 유출 0건 검증 통과).
  - `src/parking_assistant/prompt.py`: 컴팩트 JSON 출력 지시문(`SYSTEM_PROMPT`)으로 갱신, 기존 프롬프트는 `SYSTEM_PROMPT_V1`으로 보존.
- **Colab v2 노트북 및 번들 제작 (`notebooks/03_lora_gemma270m_v2.ipynb`, `colab_bundle_v2.zip`)**:
  - `scripts/generate_colab_notebook.py` 리팩토링: `build_notebook_v1()`, `build_notebook_v2()` 지원. `03_lora_gemma270m_v2.ipynb` 자동 빌드 (ipynb 직접 수정 금지 원칙 준수).
  - v2 노트북 핵심 기능:
    - `data/sft-v2/` 기반 학습 및 토큰 검증. `EVAL_MAX_NEW_TOKENS = max(64, comp_max + 32)`로 축소.
    - 1 epoch마다 `eval_loss` 추적 및 `train_loss.json`에 함께 저장 (`eval_strategy="epoch"`).
    - 평가 파이프라인에 `preprocess_transcript` 및 `postprocess_query` 일체형 적용.
    - 학습 직후 결과 번들(`outputs/eval/gemma270m_lora_v2.json`, `train_loss.json`, 어댑터 폴더) 자동 zip 다운로드 (`lora_v2_results.zip`). 병합 셀 제거.
    - 종합 비교표: 정규식 vs LoRA v1(64.9%) vs LoRA v1+후처리(66.4%) vs LoRA v2 지표 및 평균 생성 시간 나란히 출력.
  - `scripts/make_colab_bundle.py`: `--version v2` 지원. v2 데이터셋, 전/후처리 모듈, 1차 실측 결과 파일을 포함한 0.17MB `colab_bundle_v2.zip` 생성.
- **Colab 2차 LoRA 학습 실측 결과 분석 (`outputs/colab/v2/`, `eval/results/gemma270m_lora_v2.json`)**:
  - **실측 요약**:
    - **완전일치율 (Exact Match)**: **67.2%** (88/131, v1+후처리 66.4% 대비 +1문항, 정규식 61.8% 대비 +5.4%p)
    - **지역 정확도 (Area Acc)**: **90.1%** (118/131, v1+후처리 86.3% 대비 +3.8%p 대폭 향상)
    - **JSON 유효율 (json_valid_rate)**: **98.5%** (129/131)
    - **평균 추론 시간**: 문항당 **0.83초** (Colab GPU 기준, 1차 3.81초 대비 **4.6배 단축**! 131문항 전체 498.9초 $\rightarrow$ 109.2초)
  - **결과 해석**:
    - 1문항은 약 0.76%p에 해당하므로, 1차(66.4%)와 2차(67.2%)의 정확도는 통계적으로 **"비슷한 수준"**.
    - 2차의 핵심 성과는 **속도 4.6배 단축**과 **지역 정확도 90% 돌파**로, 온디바이스 실시간 서비스 탑재 적합성을 확보함.
  - **태그별 변동 및 원인 분석**:
    - 향상: `fee` (10/24 $\rightarrow$ 17/24, +29.1%p), `parking_rule` (11/14 $\rightarrow$ 13/14, +14.3%p), `stt_noise` (6/15 $\rightarrow$ 8/15, +13.3%p).
    - 하락: `follow_up` (11/12 $\rightarrow$ 8/12), `negation` (8/12 $\rightarrow$ 6/12), `radius` (11/15 $\rightarrow$ 9/15).
    - 원인 후보:
      1. 학습 데이터 라벨 불일치 ("쪽에" near_me true 104건 / false 99건 충돌, open_24h 가 학습 데이터 11%로 과다 → 말하지 않은 24시간 조건을 붙이는 오답).
      2. 숫자 전처리기 한계 ("이십사시간", "일 번" 등 미처리).
  - **파이프라인 보정 사항**:
    - 번들에서 `__init__.py` 제외하여 Colab 단일 폴더 `ImportError` 해결.
    - Colab 패키지 설치 셀에 `structlog` 추가.
    - v2 학습 데이터 생성 질의에도 숫자 전처리(`preprocess_transcript`) 사전 적용.
  - **최종 결정**:
    - **"2차 모델 채택 $\rightarrow$ 10/28 ONNX 변환·폰 실측. 데이터 3판(라벨 일관성)은 시간 남으면 진행."**
  - 상세 비교 리포트 작성: `reports/model_comparison.md`
- **테스트 및 검증**:
  - pytest 44개 전원 통과.
  - ruff check 통과, ruff format 포맷팅 완료.
  - pyright 0 errors, 0 warnings, 0 informations 통과.
  - `web/` npm run build 통과.



### 한 것 (오후: ONNX 변환 — Claude 작성 노트북)
- `scripts/generate_onnx_notebook.py` → `notebooks/04_onnx_export.ipynb`. Google 공식 방법(gemma-cookbook `Convert_Gemma_3_270M_to_ONNX`, Xenova `build_gemma.py`, transformers 4.56.1 · onnxruntime 1.22.1 고정).
- 순서: 원래 모델 + LoRA v2 병합 → 비공개 `kimrahui/parking-gemma-270m-v2` → ONNX 변환 → ONNX Runtime(CPU)으로 131문항 재채점.
- 결과 (`outputs/colab/onnx/`):

| 버전 | 완전 일치 | JSON | 지역 | 크기 | Colab CPU 시간/문항 |
|---|---|---|---|---|---|
| PyTorch GPU (기준) | 67.2% | 98.5% | 90.1% | - | 0.83초(GPU) |
| ONNX fp32 | 67.2% | 98.5% | 90.1% | 1,140MB | 3.69초 |
| **ONNX fp16** | **67.2%** | **98.5%** | **90.1%** | **570MB** | 7.20초 (CPU 는 fp16 이 느림, WebGPU 에서 빨라야 함) |
| ONNX q8 (MatMul 동적 8bit) | 49.6% | 89.3% | 74.8% | 840MB | 3.10초 |
| ONNX q4 | 26.7% | 90.1% | 55.0% | 801MB | 3.38초 |

- 해석: 270M 은 숫자의 약 2/3(약 1.7억)가 어휘 26만 개짜리 임베딩. 일반 4bit/8bit 압축은 임베딩을 거의 못 줄여 크기는 안 작아지고, LM head(다음 단어 고르기)까지 뭉개 정확도만 무너짐. fp32 → ONNX 변환 자체는 3문항 출력까지 PyTorch 와 완전히 같음.
- **결정: fp16 채택.** 공개 저장소 `kimrahui/parking-gemma-270m-v2-onnx` 에 fp16 + 설정·토크나이저만 업로드 (https://huggingface.co/kimrahui/parking-gemma-270m-v2-onnx). 4bit/8bit 는 올리지 않음.

### 10/28 (수) 한 것: 앱에 튜닝 모델(온디바이스 ONNX) 탑재 및 검증 완료

1. **의존성 설치 및 프롬프트 일원화**
   - `web/package.json`에 `@huggingface/transformers`를 `3.8.1`로 고정 설치 (Gemma-3 지원 안정 버전).
   - `web/src/lib/prompt.ts`에 `SYSTEM_PROMPT`(v2)를 정의하고, `tests/test_prompt_sync.py` 단위 테스트를 통해 파이썬 원본(`src/parking_assistant/prompt.py`)과 글자 단위로 100% 일치함을 검증.

2. **Web Worker 기반 온디바이스 모델 추론 (`web/src/lib/llm.worker.ts`)**
   - UI 스레드 및 털공 애니메이션 블로킹을 방지하기 위해 추론 파이프라인 전체를 Web Worker에 격리.
   - `kimrahui/parking-gemma-270m-v2-ko-onnx` (어휘 축소 fp16 ONNX, 299MB) 가중치 로드.
   - **BOS 중복 방지**: Gemma-3 토크나이저 템플릿의 선두 `<bos>`를 제거하여 토크나이저 자동 BOS 삽입과의 중복([2, 2])으로 인한 조기 종료 버그 방지.
   - **백엔드 자가 검증 & WASM 안전 폴백**: 특정 Windows GPU 드라이버/HLSL 컴파일러에서 fp16 attention 시 발생하는 NaN 문제를 초기 1토큰 검증으로 자동 감지하여 안정적인 `CPU(WASM)` 백엔드로 매끄럽게 자동 전환.
   - **구 모델 캐시 삭제**: 모델 로드 시작 시 브라우저 Cache Storage를 확인하여 이전 대용량 모델(`kimrahui/parking-gemma-270m-v2-onnx`) 관련 캐시를 삭제해 디스크 확보.

3. **스마트 추출기 및 조용한 폴백 (`web/src/lib/llmExtractor.ts`)**
   - 사용자 발화 시 규칙 추출기(베이스라인)를 즉시 준비하고, 온디바이스 모델에 비동기 질의(최대 3초 타임아웃).
   - 모델 준비 전, 추론 실패, 또는 3초 초과 시 운전자 대기 지연 없이 즉시 규칙 결과로 자동 폴백.
   - 컴팩트 JSON 파싱 및 기본값(null/false) 채움, `findPlace`를 통한 자모 분리·별칭 지명 표준화 적용.
   - 결과 화면에 작게 `[AI]` 또는 `[규칙]` 배지 표시.

4. **반복 강제 종료(OOM 크래시 루프) 방지 및 마지막 단계(Stage) 추적 (`store.ts`, `llmExtractor.ts`, `App.tsx`)**
   - 모델 다운로드/로드 직전 `localStorage`에 `"vc.llm_loading"` 마커(시각 `startedAt`, `timestampMs`) 기록, 준비 완료(`ready`) 또는 실패(`error`) 시 즉시 삭제.
   - **단계별 Stage 실시간 저장**: `download_start` → `download_done` → `session_create_start(webgpu|wasm)` → `session_create_done` → `selfcheck_start` → `selfcheck_done` → `fallback_start` → `ready`를 거칠 때마다 메인 스레드가 `localStorage`(`"vc.llm_last_stage"`)에 즉시 저장(try/catch).
   - 앱 시작 시 마커가 남아 있으면 지난번 로드 도중 OOM으로 브라우저 탭이 강제 종료된 것으로 판정:
     - 모델을 자동으로 불러오지 않고 규칙 추출기만 안전하게 사용.
     - 설정 화면에 안내 문구(`"지난번 AI 모델을 불러오다 앱이 종료됐어요. 메모리가 부족할 수 있어요"`) 및 **마지막 단계(Stage)·시각·기기 환경(WebGPU 유무, iOS/OS 버전, JS 힙 메모리 사용량)**과 함께 `"다시 시도"` 버튼 노출.
   - 모든 `localStorage` 접근에 `try/catch` 방어 코드 적용.

5. **메모리 두 벌 동시 적재 방지 및 실제 추론 기반 자가 검증 (`web/src/lib/llm.worker.ts`)**
   - **메모리 두 벌 방지**: WebGPU 시도 후 실패하여 WASM으로 전환하기 전, 반드시 `await disposeGenerator()` (`generator.dispose()` / `model.dispose()`) 및 `generator = null`을 수행하여 기존 GPU 리소스와 텐서를 완전히 해제.
   - **실제 사용과 동일한 자가 검증 (`runSelfCheck`)**: `generator.model` 직접 호출 대신, 실제 extract 파이프라인과 동일하게 고정 질문 `"강남역 근처 주차장 찾아줘"`를 `generator(...)`로 추론하여 결과가 JSON으로 파싱되고 `intent === 'search_parking'`이면 통과. 실패 시 이유(빈 출력, NaN, JSON 오류 등)를 명확히 기록.
   - **AI 실행 방식 직접 선택 (실험용)**: 설정 화면에 "자동 / WebGPU / CPU(WASM)" 3단 선택 버튼 제공 (`localStorage` 연동).

6. **데스크톱 크롬 통합 실측 결과 (`web/scripts/verify_web_llm.mjs`)**
   - **1. 자동(auto) 모드**:
     - WebGPU 로드 후 자가 검증 시도 $\rightarrow$ 데스크톱 GPU 드라이버 특성으로 `출력이 비어 있음` 감지.
     - `disposeGenerator()`로 WebGPU 메모리 즉시 해제 후 WASM으로 안전 폴백 전환.
     - WASM 자가 검증: **통과 (3,327ms)**: `{"intent":"search_parking","area":"강남역","near_me":true}`
     - 최종 백엔드: **`준비됨 · CPU(WASM)`**
     - 10문항 벤치마크: **8/10 일치 (80%)**, **평균 2,764ms** (최대 4,700ms)
   - **2. WebGPU 강제(webgpu) 모드**:
     - WebGPU 세션 생성 완료 (메모리 1벌 유지).
     - 자가 검증: **실패 (1,095ms, 출력이 비어 있음)** $\rightarrow$ 폴백 없이 명확한 에러 상태 노출 (`오류: webgpu 자가 검증 실패: 출력이 비어 있음`).
   - **3. CPU(WASM) 강제 모드**:
     - WebGPU 시도 없이 즉시 WASM으로 로드.
     - 자가 검증: **통과 (3,332ms)**: `{"intent":"search_parking","area":"강남역","near_me":true}`
     - 최종 백엔드: **`준비됨 · CPU(WASM)`**
     - 10문항 벤치마크: **8/10 일치 (80%)**, **평균 2,798ms**
   - **4. 핵심 질문 3개 추출 출처**:
     - `"강남역 근처 시간당 3천원 이하 공영주차장 찾아줘"`: **`[규칙]`** (빠른 검색 응답)
     - `"3번으로 안내해줘"`: **`[규칙 (followUp 즉시 안내)]`** (`parseFollowUp` 즉시 카카오내비 연동)
     - `"경차 할인 돼?"`: **`[AI]`** (온디바이스 Gemma가 `parking_rule` 의도 추출 성공)
   - **5. 크래시 루프 방지 및 위치 추적 시험**:
     - 임의 크래시 마커(`session_create_start(webgpu) · 13:04:51`) 주입 후 새로고침 시 자동 로드 차단, 마지막 단계 및 기기 환경(`WebGPU 있음 · Windows · JS힙: 17MB / 4192MB`), "다시 시도" 버튼 노출 정상 확인 (`[PASS]`).
   - 콘솔 치명적 에러: 0건.

7. **아이폰 15 Pro Max (iOS 26.6, Safari) 실측 성공 및 대기 지연 개선**
   - **실측 성공 요약**:
     - **모델 로드**: **정상 로드 완료 (OOM 강제 종료 발생하지 않음)**.
     - **첫 다운로드**: **61.2초** (299MB 모델, 브라우저 캐시 보관).
     - **최종 백엔드**: **CPU(WASM)** (아이폰 WebGPU도 셰이더 특성으로 자가 검증 실패 감지 후 WASM 자동 폴백).
     - **자가 검증 소요 시간**: **6,957ms** ("강남역 근처 주차장 찾아줘" 정상 생성 및 파싱 통과).
     - **10문항 벤치마크**: **8/10 일치 (정확도 80%)** (데스크톱 Chrome과 동일한 문항 O/X 일치).
     - **10문항 지연시간**: **평균 3,497ms**, 최대 5,292ms.
   - **대기 지연 및 체감 응답성 개선 조치**:
     1. **대기 제한 상향 (`DEFAULT_LLM_TIMEOUT_MS = 6000`)**:
        - 기존 3초 제한에서는 아이폰(평균 3.5초, 최대 5.3초)에서 대부분 규칙 결과로 폴백되던 문제를 해결하기 위해, 타임아웃을 6초로 상향 조정하고 단일 설정 상수로 일원화.
     2. **"찾아볼게요" 바로 대답 (음성 완충)**:
        - 새 질문 인식 완료 후 AI 모델이 "준비됨" 상태이면, 모델 요청과 동시에 털공이 짧게 `"찾아볼게요…"` 음성을 발화하며 생각 중 모드로 전환.
        - 모델 추론이 진행되는 동안 사용자 대기 시간을 자연스럽게 가려주고, 결과 음성과 겹치지 않도록 "찾아볼게요" 종료 후 결과 안내 재생.
        - 음성 재생 중에는 마이크를 꺼서 자기 목소리 오인식 방지.
        - 후속 질의("3번으로 안내해줘" 등)는 기존대로 "찾아볼게요" 없이 즉시 처리.
     3. **결과 화면 배지 시간 표기**:
        - `[AI · 3.2초]`, `[규칙 · 0.0초]`와 같이 걸린 지연시간(초)을 배지 옆에 함께 표기하여 시연 및 디버깅 가시성 확보.
   - 콘솔 치명적 에러: 0건.

8. **아이폰 15 Pro Max Safari 실측 기반 버그 4건 개선 완료**
   - **(1) AI 미사용 원인 기록 및 백그라운드 자동 로드 보장 (`llmExtractor.ts`, `store.ts`, `App.tsx`)**:
     - 원인 규명: 설정 화면에 들어가기 전 메인 스레드 모듈 로드 시점에 `getLlmWorker()`가 미호출되어 워커가 없었고, 그 결과 `isLlmReady()`가 false를 반환하여 캐시된 모델의 자동 로드가 돌지 않았던 문제 해결 (`if (typeof window !== 'undefined') { getLlmWorker(); }` 즉시 기동).
     - 규칙 배지 상세화: `[규칙 · 0.0초 · 준비 안 됨 | AI 꺼짐 | 불러오는 중 | 시간 초과 | 잘못된 출력 | 오류]`.
     - 설정 화면 실측 도구 아래 **"최근 질문 5개 진단 로그"** 카드 추가: 발화 텍스트, AI/규칙 선택 사유, 소요 시간, 워커 상태(ready/loading/대기/없음), 앱 기동 시각(새로고침 여부 진단) 실시간 기록 및 UI 표시.
   - **(2) 음성 안내 문장 수정 (`App.tsx`)**:
     - `"실시간 빈자리는 알 수 없는 곳들이에요."`를 아이폰 TTS가 "고스트리예요"로 오독하던 문제를 `"여기는 실시간 빈자리 정보가 없어요."`로 변경하고 '곳들이' 전수 검사 및 교체.
   - **(3) 카카오맵 열기 제스처 보장 및 수동 길안내 버튼 (`App.tsx`, `navNotification.ts`)**:
     - 알림 권한 대기(`Promise.race`)로 인해 Safari 터치 제스처 타이머가 만료되던 문제를 해결하기 위해, 버튼 클릭 시 어떤 `await`보다 앞서 **가장 먼저 동기적으로 `window.location.href = kakaoAppScheme` 호출**. 알림·청취는 비동기(`void`) 백그라운드 처리.
     - 알림 권한은 첫 마이크 탭(`ensureFirstInteraction`) 시점에 선제 요청 (`requestNotificationPermissionEarly()`).
     - 말로 "N번으로 안내해줘" 한 경우: 음성 발화는 브라우저 터치 제스처가 없어 사파리가 차단하므로, 1.5초 뒤 화면 표시 상태(`document.visibilityState === 'visible'`)를 감지하여 화면 하단에 **큰 노란색 "카카오맵으로 길안내 시작" 버튼** 노출 및 `"화면의 길안내 버튼을 눌러 주세요."` 음성 유도.
   - **(4) 종합 검증 통과**:
     - Python 단위 테스트 46건 전체 통과 (`pytest -v`).
     - 프론트엔드 타입체크 및 린트/빌드 통과 (`npm run lint`, `npm run build`).
     - Playwright 실측 검증: AI 검색(`[AI · 5.9초]`, "찾아볼게요" O), 조례 질의(`[AI · 1.9초]`, "찾아볼게요" O), AI 꺼짐 배지(`[규칙 · 0.0초 · AI 꺼짐]`), 설정 화면 최근 질문 5개 진단 로그 노출 확인.

9. **주의사항**
   - 운전 중 테스트 절대 금지 (집/정차 상태에서 수행).
   - 배포 및 아이폰 실측 검증 시 서비스워커 캐시 갱신 확인.

### 10/28 오후 아이폰 최종 확인 (아이폰 15 Pro Max, iOS 26.6, 홈 화면 앱)
- 전체 흐름 성공: 앱을 완전히 닫았다 다시 열고 설정에 들어가지 않은 상태에서 말로 질문 → "찾아볼게요" → **[AI · 4.1초]** 로 검색 결과 → "1번으로 안내해줘" → 카카오맵 길안내 → 알림 눌러 복귀.
- "1번으로 안내해줘" 를 한 번 못 알아들음 (다시 말하니 성공). 받아쓰기 문장은 설정의 "최근 질문 5개" 로그에서 확인 후 transcript 보정 규칙 추가 여부 결정.
- 오늘의 흐름 요약 (README 에 쓸 이야기):
  1. 570MB fp16 모델이 아이폰 사파리에서 불러오다 메모리 부족으로 꺼지고, 다시 열면 자동 불러오기로 계속 꺼짐 → 반복 종료 방지(불러오는 중 표시) 추가.
  2. 어휘 축소: 262,144 → 50,874 토큰, 570MB → 299MB. 131문항 첫 토큰 점수 차이 0, 끝까지 생성한 답·틀린 문항까지 동일 (scripts/prune/, eval/results/gemma270m_v2_ko_onnx_fp16.json, HF kimrahui/parking-gemma-270m-v2-ko-onnx).
  3. 그래도 꺼짐 → "꺼진 단계" 기록으로 원인 확인: WebGPU 세션 → 자가 검증 실패 → WASM 세션을 새로 올리며 메모리 두 벌. WebGPU 는 데스크톱·아이폰 모두 빈 출력 → CPU(WASM) 바로 사용.
  4. 아이폰 CPU 평균 3.4초(최대 5.3초), 10문항 8/10 (데스크톱과 같은 O/X) → 제한 6초 + "찾아볼게요" 로 대기 가림.
  5. AI 작업자(worker)가 설정 화면에 들어가야 만들어지던 버그 → 앱 시작 시 생성.
  6. 길안내: 알림을 기다린 뒤 kakaomap:// 를 열어 사파리가 차단 → 터치 즉시 열기, 말로 요청 시 막히면 큰 버튼.

### 10/28 저녁: 운영(DevOps) 관점 모델 보고서
- `reports/model_ops.md` 작성 (Claude). 실측: 모델 6개 파일 약 303MB, 질문당 입력 149.6토큰(지시문 124 = 83%)·출력 19토큰·모델 실행 19회, 개발 PC 2스레드 질문당 1.13~1.24초(실행 1회 69ms, 두 코어 꽉 사용), 계산 중 최대 메모리 1,272MB. 원래 모델은 같은 환경(3.9GB)에서 메모리 초과로 종료 → 아이폰 증상 재현.
- 측정 스크립트 `scripts/prune/memprobe.py` 추가.
- 다음 개선 후보: 지시문 KV 캐시 재사용, 마지막 위치 점수만 계산, 계산 부분만 8bit, 고정 주소 배포.

### 내일(10/29, 마지막 날)
1. Vercel 배포 (고정 주소 → 모델 다운로드 사용자당 1회, 카카오 플랫폼에 배포 주소 등록)
2. README: 문제 → 실험(정규식/튜닝 전후/ONNX/양자화/어휘 축소) → 숫자 → 한계(웹앱의 손 없는 복귀 불가, 시리·알림) → 향후(네이티브, 개선 여지)
3. 데모 영상 (주차 상태 또는 조수석)
4. 시리 단축어 "털공 불러줘" 확인
5. 마무리 체크리스트 (키 재발급, 터널 주소 삭제 등)

---

## 2026-10-29 (수)

### 한 것 (화면 정리 + 즐겨찾기 서버 저장 + 배포 준비)

1. **앱 이름 변경 ("Voice Copilot" $\rightarrow$ "Spotty")**
   - 한국어 정식 표기: **스팟티**, 공식 소개 문구: **"말하면 빈자리를 찾아주는 털공, Spotty"**.
   - `web/public/manifest.webmanifest` (`name`: "Spotty - 주차 결정 비서", `short_name`: "Spotty"), `web/index.html` title ("Spotty - 말하면 빈자리를 찾아주는 털공"), 상단 헤더, 설정 화면, 알림 타이틀(`navNotification.ts`), 털공 자기소개 발화("안녕하세요, 말하면 빈자리를 찾아주는 털공 스팟티예요"), `README.md` 메인 타이틀 전면 반영.
   - 내부 변수명 및 파일명은 안정성을 위해 기존 유지.

2. **버튼 색상 및 스타일 클래스 전면 통일 (`index.css` 규격 준수)**
   - 원칙: 화면별 인라인 색상/배경 스타일을 완전 제거하고 `index.css`에 정의된 6가지 버튼 시맨틱 클래스로 일원화.
   - 주요 동작: `.btn-primary` (주황, 화면당 하나)
   - 보조 동작: `.btn-secondary` (흰 바탕 + 회색 테두리)
   - 덜 중요한 동작 / 취소: `.btn-recessed`
   - 위험/경고 동작: `.btn-danger-outline` / `.btn-danger-solid`
   - 카카오 연동(로그인, 카카오맵): `.btn-kakao` (#FEE500 노랑 + #191919 다크 텍스트)

   | 화면 | 버튼 | 이전 색상/스타일 | 변경 후 클래스 (`index.css`) |
   | --- | --- | --- | --- |
   | 홈/결과/상세 | 마이크 토글 / 검색 실행 | 인라인 `#ff6b35`, `style={{ background: ... }}` | `.btn-primary` (주황 강조) |
   | 지도 (사파리 팝업 차단 폴백) | "카카오맵으로 길안내 시작" | `style={{ background: '#FEE500', ... }}` | `.btn-kakao` (인라인 스타일 완전 제거) |
   | 지도 | "주차 완료" 버튼 | `style={{ background: '#2563eb' }}` (파랑 인라인) | `.btn-primary` (다음 주 동작 통일) |
   | 만족도 | "좋았어요" 버튼 | 기본 테두리 버튼 | `.btn-primary` (긍정 만족 액션) |
   | 만족도 | "별로였어요" 버튼 | 기본 테두리 버튼 | `.btn-secondary` |
   | 저장 시트 | "카카오로 로그인하고 저장" | 인라인 노랑 버튼 | `.btn-kakao` |
   | 저장 시트 | "이번만 저장 안 함" / 닫기 | 인라인 회색 버튼 | `.btn-recessed` |
   | 설정 | 모델 다운로드 버튼 | 인라인 파랑/주황 | `.btn-primary` |
   | 설정 | 모델 캐시 삭제 | 인라인 빨강 버튼 | `.btn-danger-outline` |
   | 설정 | 크래시 안내 "다시 시도" | 인라인 빨강 배경 버튼 | `.btn-primary` (재시도 동작 강조) |
   | 설정 | "알림 허용" 버튼 | 인라인 회색 버튼 | `.btn-primary` (권한 획득 유도) |
   | 설정 (개발자) | 10문항 벤치마크 실행 | 파랑 배경 인라인 | `.btn-secondary` |
   | 설정 (개발자) | 알림 테스트 버튼 | 인라인 테두리 버튼 | `.btn-secondary` |
   | 설정 (개발자) | 개발자 모드 끄기 버튼 | 임의 버튼 | `.btn-recessed` |
   | 설정 | 즐겨찾기 전체 삭제 | 빨강 테두리 인라인 | `.btn-danger-outline` |

3. **설정 화면 정리 및 개발자 모드 분리 (`?dev=1`)**
   - URL 파라미터 `?dev=1` 접근 시 개발자 모드 활성화 (localStorage 영구 보존), `?dev=0` 또는 설정 화면 내 "개발자 모드 끄기" 버튼으로 해제.
   - **일반 사용자 설정 화면**:
     - 상단: AI 모델 상태(준비됨/불러오는 중/없음), 다운로드 진행률 막대, 수동 다운로드(`.btn-primary`), 브라우저 캐시 삭제(`.btn-danger-outline`).
     - AI 사용 On/Off 세그먼트 토글.
     - 알림 상태 및 "알림 허용" 버튼(권한 미허용 시 노출).
     - 음성 속도, 화면 테마(시스템/다크/라이트).
     - 카카오 계정 카드: 닉네임 표시 및 로그아웃 버튼 (로그인 전에는 "주차 완료 후 만족도 조사에서 카카오 계정으로 즐겨찾기를 동기화할 수 있어요" 안내 문구).
     - 저장한 주차장 목록 및 삭제 버튼, "즐겨찾기 전체 삭제".
     - 모델 크래시 알림 간소화: 일반 화면에서는 "AI 모델을 불러오는 중 문제가 생겨 기본 규칙으로 전환했습니다"와 [다시 시도] 버튼만 제공하고, 마지막 단계/기기 환경 상세는 개발자 모드에서만 표시.
   - **개발자 모드 (`devMode === true`) 전용 노출 항목**:
     - AI 실행 백엔드 선택기 (auto / webgpu / wasm).
     - 온디바이스 실측 도구 (10문항 벤치마크 및 결과).
     - 최근 질문 5개 진단 로그.
     - 알림 테스트 발송 버튼.
     - 검색 결과 화면의 상세 배지: `[AI · 3.2초]`, `[규칙 · 이유]` (일반 모드에서는 비노출).
     - 하단 빌드 시각 및 버전 정보.

4. **즐겨찾기 서버 저장소 연동 (Supabase `parking` 스키마 + 카카오 서버리스 OAuth)**
   - **DB 마이그레이션 (`supabase/migrations/001_parking_favorites.sql`)**:
     - `parking` 전용 스키마 격리 생성.
     - `parking.users`: `id` (카카오 회원번호 BIGINT PK), `nickname`, `created_at`, `last_login_at`.
     - `parking.user_favorites`: `user_id` FK, `lot_id`, `lot_name`, `address`, `fee_per_hour`, `rating` (1~5), `note`, `visit_count`, `last_visited_at`, `created_at`. `(user_id, lot_id)` 유니크 복합 인덱스.
     - Row Level Security (RLS) 활성화 및 서비스 롤 전용 권한 부여.
   - **보안 세션 쿠키 (`web/server/auth.ts`)**:
     - HMAC-SHA256 서명 기반 `spotty_session`, `spotty_oauth_state` 쿠키 구현 (HttpOnly, Secure, SameSite=Lax, 30일 유효).
     - 카카오 OAuth 2.0 State 파라미터로 CSRF 방어.
     - 카카오 Access/Refresh 토큰은 즉시 폐기하고 DB/쿠키에 절대 저장하지 않음.
   - **서버리스 API 엔드포인트 (`web/api/`)**:
     - `GET /api/auth/kakao/login`: OAuth 인가 URL 리다이렉트 (state 쿠키 발급).
     - `GET /api/auth/kakao/callback`: 인가 코드로 카카오 토큰 교환 $\rightarrow$ 사용자 정보 조회 $\rightarrow$ `parking.users` 업서트 $\rightarrow$ 세션 쿠키 발급 후 `/?auth=callback` 리다이렉트.
     - `POST /api/auth/logout`: 세션 쿠키 삭제.
     - `GET /api/me`: 현재 세션 사용자 정보 반환 (`{ loggedIn, user }`).
     - `GET / POST / DELETE /api/favorites`: 서버 즐겨찾기 목록 조회, 단건/배치 등록, 삭제.
   - **로컬 개발 및 Vercel 동등성 보장**:
     - `web/vite.config.ts` 미들웨어 플러그인에 `web/api/*.ts` 핸들러 직접 마운트.
   - **운전 중 방해 없는 점진적 로그인 및 로컬 폴백 (`web/src/lib/favoritesClient.ts`)**:
     - 운전 및 검색 시에는 로그인 요구 없음. 주차 완료 후 만족도 조사에서 "좋았어요" 선택 시 저장 시트 노출.
     - 미로그인 상태: "카카오로 로그인하고 저장" (`.btn-kakao`) 노출 $\rightarrow$ 터치 시 즐겨찾기 임시 저장(`localStorage.spotty_pending_favorite`) 후 카카오 로그인 이동 $\rightarrow$ 콜백 복귀 시 기존 폰에만 있던 로컬 즐겨찾기와 방금 주차장을 서버로 일괄 마이그레이션 저장 $\rightarrow$ 토스트 알림("저장했어요").
     - 키 미설정 또는 네트워크 오류 시 자동으로 폰 브라우저 저장소(`localStorage`)로 Graceful fallback.

5. **Vercel 배포 준비 및 문서화**
   - `web/vercel.json`: API 라우트(`api/*`) 서버리스 빌드 및 SPA rewrite (`source: "/(.*)"`, `destination: "/index.html"`) 설정.
   - `web/.vercelignore`: 소스 코드 및 빌드 산출물 외 불필요 파일 제외.
   - `web/DEPLOY.md`: 배포 단계별 매뉴얼 작성 (Vercel 환경변수 이름 목록 및 용도, 카카오 개발자 센터 Redirect URI 등록 가이드). 절대 실제 키 값을 문서나 코드에 노출하지 않음.

6. **릴리즈 종합 검증 결과**
   - **Python 단위 테스트 및 린트**:
     - `uv run pytest -v`: **46 passed** (100% 통과).
     - `uvx ruff check src/ tests/`: **All checks passed**.
     - `uvx pyright src/`: **0 errors**.
   - **프론트엔드 검증**:
     - `npm run lint`: **0 errors, 0 warnings**.
     - `npm run build`: **0 errors (정상 빌드 완료)**.
   - **Playwright 실측 자동화 검증 (`web/scripts/verify_spotty_release.ts`)**:
     - 페이지 및 헤더 타이틀 ("Spotty", "Spotty - 말하면 빈자리를 찾아주는 털공") 확인: **성공**.
     - 일반 모드(`?dev=0`)에서 개발자 섹션 완벽 은닉 확인: **성공**.
     - 개발자 모드(`?dev=1`) 진입 시 백엔드 선택기, 벤치마크, 최근 5개 로그 노출 확인: **성공**.
     - 비로그인 만족도 조사 $\rightarrow$ 저장 시트 "카카오로 로그인하고 저장" (`.btn-kakao`) 텍스트 및 클래스 확인: **성공**.
     - 390px 스마트폰 뷰포트 기준 7개 화면 라이트 / 다크 모드 스크린샷 14장 자동 촬영 완료 (`web/scratch/screenshots/` 보관):
       1. `01_home_light.png` / `01_home_dark.png`
       2. `02_thinking_light.png` / `02_thinking_dark.png`
       3. `03_results_light.png` / `03_results_dark.png`
       4. `04_map_light.png` / `04_map_dark.png`
       5. `05_satisfaction_light.png` / `05_satisfaction_dark.png`
       6. `06_save_sheet_light.png` / `06_save_sheet_dark.png`
       7. `07_settings_light.png` / `07_settings_dark.png`
   - 키 0개 상태에서도 기기 로컬 저장소로 검색, 안내, 즐겨찾기 저장 전체 흐름 정상 동작 확인.


### 10/29 추가 작업: MY 탭 추가 및 음성 "내 주차장" 안내 구현 완료

1. **하단 탭 메뉴 4개 확장 및 "MY" 탭 화면 구현 (`App.tsx`, `index.css`)**
   - 하단 탭 메뉴 순서: **음성 안내 (마이크) / 주차장 (P) / MY (사람 모양) / 설정 (기어)** 4단 그리드로 확장.
   - 운전 방해 최소화 원칙 유지: 음성 듣는 중, 말하는 중, 지도 전체화면, 만족도 조사 화면에서는 하단 탭 숨김 유지.
   - **MY 화면 (`screen === 'my'`)**:
     - 상단 카카오 계정 카드: 로그인 시 닉네임 + 로그아웃(`.btn-secondary`). 비로그인 시 안내 문구 (`"주차 후 '좋았어요'를 누르면 카카오로 저장할 수 있어요"`, 운전 집중 유도를 위해 로그인 버튼은 미배치).
     - 저장한 주차장 목록: 최근 저장 순, 기본 상위 5개 표시 $\rightarrow$ 5개 초과 시 `"더 보기 (남은 N곳)"`(`.btn-secondary`) 버튼 클릭 시 5개씩 점진적 확장.
     - 각 항목 우측 `✕` 단건 삭제 버튼 및 하단 `"전체 삭제"`(`.btn-danger-outline`, 확인 모달 시트).
     - 주차장 항목 터치 시 즉시 지도 화면으로 이동하여 해당 주차장 상세 및 "길안내 시작" 버튼 표시. 지도 화면에서 "뒤로 가기"를 누르면 MY 화면으로 즉시 복귀.
     - 저장 목록 0개 시: `"아직 저장한 주차장이 없어요. 주차 후 '좋았어요'를 누르면 저장할 수 있어요."` 빈 상태 안내.
   - 기존 설정 화면에서 카카오 계정 카드 및 즐겨찾기 목록 섹션을 제거하여 역할 분리 완료.

2. **음성 "내 주차장" 선제 규칙 라우팅 (`web/src/lib/myParking.ts`, `App.tsx`)**
   - 학습 데이터셋에 없는 질의이므로 AI 모델 호출 전 규칙 라우터에서 선제 분기 처리 (`[내 주차장 · 규칙]`).
   - 발화 키워드 인식: `"내 주차장 / 내 주차 / 저장한 / 저장해둔 / 즐겨찾기 / 지난번 (만족한|간) / 자주 가는"` 또는 저장된 주차장 명칭 매칭.
   - 일반 검색 발화("강남역 근처 주차장" 등)는 절대로 오인식되지 않도록 방어 정규식 설계.
   - **4가지 시나리오 완벽 대응**:
     1. `"내 주차장 찾아줘"`: 현재 위치 기준 거리순 최대 3곳 추출 $\rightarrow$ `"저장한 주차장이 N곳 있어요. 가장 가까운 곳은 1번 OO, n km예요. … 몇 번으로 안내할까요?"` 음성 안내 후 번호 후속 질의 대기.
     2. `"내 주차장 중에 강남역 근처"`: 지명 위치(`findPlace`) 기준 1.5km 이내 저장 주차장 필터링 안내. 매칭 결과가 없으면 `"강남역 근처에 저장한 주차장은 없어요. 근처 주차장을 찾아볼까요?"` 제안 $\rightarrow$ 운전자가 "응/어/그래/찾아줘" 긍정 시 일반 검색으로 매끄럽게 전환.
     3. `"도곡초교 주차장으로 가줘"`: 저장 목록 중 명칭/자모 유사도 1위 주차장으로 즉시 지도/길안내 화면 전환.
     4. 저장 주차장 0곳: `"아직 저장한 주차장이 없어요. 주차 후 '좋았어요'를 누르면 저장할 수 있어요."` 안내.
   - 주차 중 및 운전 중에는 절대 카카오 로그인을 강제하지 않음.

3. **검증 및 스크린샷 (`web/scripts/verify_my_parking.ts`, `tests/test_my_parking.py`)**
   - **Vercel ESM 상대 경로 규칙 준수**: `web/api` 및 `web/server` 내부 모든 상대 경로 import에 `.js` 확장자 유지 확인.
   - **Python 단위 테스트**: `tests/test_my_parking.py` 추가. 양성 질의 8종 및 음성(일반 검색) 질의 5종 오분류 방지 테스트 작성 $\rightarrow$ `uv run pytest -v` 48개 전원 통과.
   - **Ruff & Pyright**: 0 errors 통과.
   - **Playwright 실측 자동화 검증 (`verify_my_parking.ts`)**:
     - 시나리오 4 (빈 상태): `"저장된 주차장 없음"` 정상 확인.
     - 시나리오 1 ("내 주차장 찾아줘"): 거리순 3곳 카드 + 개발자 모드 `[내 주차장 · 규칙]` 배지 확인.
     - 시나리오 2 ("내 주차장 중에 강남역 근처"): 1.5km 반경 3곳 필터링 확인.
     - 시나리오 2-2 ("내 주차장 중에 홍대입구역 근처" $\rightarrow$ 제안 $\rightarrow$ "응"): 일반 검색 결과 3곳 자동 전환 확인.
     - 시나리오 3 ("도곡초교 주차장으로 가줘"): "도곡초교 공영주차장" 지도 화면 즉시 전환 확인.
     - MY 탭: 하단 탭 4개, 초기 5곳 표시, "더 보기 (남은 2곳)" 클릭 시 7곳 확장, 항목 터치 시 지도 이동 및 길안내 버튼 노출, 뒤로 가기 시 MY 복귀, 단건 삭제(`✕`) 정상 동작 확인.
     - 390px 스마트폰 뷰포트 기준 MY 화면 스크린샷 2종 촬영 완료:
       - `web/screenshots/08_my_light.png`
       - `web/screenshots/08_my_dark.png`
   - `web/` lint/build: `npm run lint` 통과, `npm run build` 통과.

### 10/29 오후: 지명 사전 좌표 버그 (Claude)
- 아이폰 실사용에서 "강남역 근처 시간당 3천원 이하 공영주차장" → 찾지 못함. 모델 출력·규칙 출력은 정상(로컬에서 같은 모델로 확인).
- 원인: place.py 가 역 좌표를 "역을 뗀 지명이 이름·주소에 들어간 주차장 평균"으로 계산 → 강남역=강남구 평균(대치동), 서울역=서울 전체 평균. 39곳 중 27곳 틀림(최대 8.7km).
- 수정: 표준 좌표 우선, 없을 때만 이름에 지명 전체가 들어간 주차장 평균. data/processed·web/public/data 의 place_dictionary.json 39곳 교체. tests/test_place_dict.py 추가. docs/DECISIONS.md D14.
- 같이 수정: "자동" 실행 방식을 CPU(WASM) 바로 사용으로 (자동이 아직 WebGPU 먼저 시도 → 아이폰 메모리 두 벌로 꺼짐).


### 10/29 저녁: 배포 주소 실사용 버그 2건 개선 (지오코딩 + 자동 청취)

1. **사전에 없는 지명을 내 위치로 바꾸지 않기 (`geocode.ts`, `parkingService.ts`, `extract.ts`)**
   - **문제 원인**: `parkingService.search`에서 `area`가 `placeDict`/`PLACES`에 없으면 무조건 `origin`(현재 내 위치: 강남역)으로 대체하여, "대구역 근처 주차장", "동성로 근처 주차장" 발화 시 내 위치 근처 주차장이 검색되던 결함.
   - **서버리스 지오코딩 API (`GET /api/geocode?q=지명`, `web/server/geocode.ts`, `web/api/geocode.ts`)**:
     - 카카오 로컬 키워드 검색(`https://dapi.kakao.com/v2/local/search/keyword.json`) 기반으로 지명의 좌표(`lat`, `lng`), 주소, 서울 여부(`address.startsWith('서울')`)를 반환.
     - 키는 서버 환경변수(`KAKAO_REST_KEY`)에서만 안전하게 읽고 클라이언트에 절대 노출하지 않음.
     - 결과는 파일/DB에 절대 저장하지 않으며, `rateLimit`(분당 60회) 적용.
     - ESM Vercel 규칙 준수: `.js` 상대 경로 import 사용, `__dirname`/`__filename`/`require` 일체 배제. 키 미설정 시에도 에러 없이 안전하게 `null` 반환.
   - **검색 서비스 연동 (`web/src/lib/parkingService.ts`)**:
     - `area`가 사전에 없으면 `/api/geocode`로 좌표를 조회하여 `center`로 설정.
     - 지오코딩으로도 찾지 못한 경우(`center === null`): 내 위치로 바꾸지 않고 즉시 빈 결과와 `notFoundArea`를 반환 $\rightarrow$ 털공이 `"{area} 위치를 찾지 못했어요. 다시 말씀해 주세요."`로 정확히 음성 안내. `area`가 없을 때만 내 위치(`origin`) 사용.
     - 서울 밖(`isOutsideSeoul === true`): 서울시 공공데이터가 없으므로 카카오 주변 검색(`/api/nearby`) 결과만 채우고, 음성 안내 시작 시 `"서울 밖이라 요금·운영시간 정보는 없어요."`를 먼저 발화.
   - **규칙 추출기 개선 (`web/src/lib/extract.ts`)**:
     - 사전에 없는 지명도 `"OO 근처/주변/부근/쪽/가는데/앞"` 패턴에서 앞의 1~10자 단어를 추출하고 조사(`에서/으로/에/은/는/이/가/을/를`)를 제거하여 `area` 후보로 지정.
     - "여기/지금/내/우리/현재/이/그/저" 등 대명사/지시어는 제외.
     - 테스트 케이스: "대구역 근처 주차장" $\rightarrow$ "대구역", "동성로 근처 주차장 찾아줘" $\rightarrow$ "동성로", "해운대 가는데 주차 어디" $\rightarrow$ "해운대", "근처 주차장 찾아줘" $\rightarrow$ `null`.

2. **결과 화면에서 항상 다음 대답 듣기 (`App.tsx`)**
   - **문제 원인**: 실시간 빈자리 지원 주차장이 없을 때 질문 없이 안내가 끝나 마이크가 꺼지면서 "1번으로 안내해줘" 후속 명령을 인식하지 못하던 문제.
   - **결과 안내 질문 통일 및 자동 청취**:
     - 실시간 지원 주차장이 있는 경우: `"빈자리 알려드릴까요, 아니면 몇 번으로 안내할까요?"`
     - 실시간 지원 주차장이 없는 경우: `"몇 번으로 안내할까요?"`
     - 음성 안내(TTS) 종료 250ms 후 `startVoiceListen('followup')`을 호출하여 운전자가 화면을 누르지 않아도 즉시 대답을 들을 수 있도록 개선 (`navconfirm`과 동일 방식).
   - **8초 무응답 자동 종료 타이머 (`followupSilenceTimerRef`)**:
     - 결과 화면 자동 청취 후 8초 동안 아무 말이 없으면 조용히 듣기를 종료하고 털공을 `idle` 모드로 전환.
     - 사용자가 중간에 말하거나(interim/final) 마이크 버튼을 탭하면 타이머가 즉시 해제되며, 언제든 마이크 버튼으로 다시 음성 대화를 시작할 수 있음.

3. **실측 및 검증 결과**
   - `web/scripts/test_geocode.ts`: 서버 지오코딩 함수(`geocodeKeyword`) 키 미설정 안전 처리, 키워드 검색("대구역", "강남역", 없는 지명), API 핸들러 호출 테스트 전원 통과.
   - `web/scripts/verify_geocode_browser.ts` Playwright 브라우저 E2E 검증:
     1. `"대구역 근처 주차장"`: 서울 밖 감지, 카카오 주변 3곳 검색 성공(1번 교동공영주차장 358m), 음성 청취 활성화 확인.
     2. `"동성로 근처 주차장"`: 주변 3곳 검색 성공(1번 부전역 공영주차장 593m) 확인.
     3. `"없는지명역 근처 주차장"`: 내 위치로 바뀌지 않고 `"위치를 찾지 못했어요"` 상태 정상 반환 확인.
     4. `"강남역 근처 시간당 3천원 이하 공영주차장"`: 강남역 공공데이터 3곳(언구비 공영주차장 등) 정상 반환 확인.
   - `uv run pytest -v`: 50개 테스트 전원 통과.
   - `npm run lint` & `npm run build`: 0 errors 통과.

### 10/29 저녁 (Claude): 지명 처리 보완 + 서버 함수 실행 검사
- 규칙 추출: 앞에 시·도 이름이 있으면 같이 뽑기 ("대구 동성로 근처" → "대구 동성로", "부산광역시 해운대" → "부산 해운대").
- 카카오 위치 검색으로 찾은 곳은 "어느 도시 기준인지" 먼저 말함 (예: "부산 부산진구 동성로 기준으로 찾았어요. 다른 곳이면 도시 이름과 같이 말씀해 주세요"). 이유: 데스크톱 검증에서 "동성로" 가 부산 동성로(부전역)로 잡힘.
- 서버 함수 8개를 키 없이 실제 호출해 오류 없이 응답하는지 확인 (불러오기만 하던 검사로는 __dirname 오류를 못 잡았음).

## 2026-10-30 (금) 할 일
### 1. 아이폰 테스트 (배포 주소, 홈 화면 앱, 운전 중 금지)
- [ ] (안 올렸으면 먼저) git add . → git commit → git push → Vercel Ready 확인
- [ ] "강남역 근처 시간당 3천원 이하 공영주차장 찾아줘" → 강남역 기준 3곳 (공공 1 + 카카오 2)
- [ ] 결과 안내 뒤 마이크를 누르지 않고 "1번으로 안내해줘" → 길안내 확인 → 카카오맵 → 알림으로 복귀
- [ ] 8초 말 안 하면 듣기 종료, 마이크 버튼으로 다시 시작
- [ ] "대구 동성로 근처 주차장" → "대구 중구 동성로 기준으로…" + 서울 밖 안내 + 카카오 결과
- [ ] "동성로 근처 주차장" → 어느 도시 기준인지 말하는지
- [ ] "없는지명역 근처 주차장" → "위치를 찾지 못했어요" (내 위치로 바뀌지 않음)
- [ ] "내 주차장 찾아줘" / MY 탭 (더 보기·삭제·지도 이동)
- [ ] 주차 완료 → 좋았어요 → 카카오 로그인 저장 → MY 탭·Supabase 확인
- [ ] 버튼 색 (주황 통일, 카카오 로그인만 노랑), 마이크 듣는 중 색
- [ ] 시리 단축어 "스팟티 불러줘"
### 2. 마무리
- [ ] 데모 영상 (주차 상태 또는 조수석)
- [ ] 마무리 체크리스트 (키 재발급·교체, 카카오 플랫폼 정리, GitHub 공개 전 비밀값 검색 → Public)
- [ ] README/STATUS 최종 갱신


## 2026-10-30 (금)
### 아이폰 테스트 중 발견 → 수정 (Claude, 커밋 c5cf278)
- 증상: 결과 화면에서 "1번으로 안내해줘" → 반응 없음. 주차장을 눌렀을 때 "길안내 해드릴까요?"도 들리지 않음. "다른 주차장 안내해줘"는 동작.
- 원인: 아이폰 사파리는 음성 인식이 마이크를 잡고 있는 동안(또는 놓은 직후) 말하기를 소리 없이 버린다. "1번"은 알아듣자마자 곧바로 말하려 했고, 주차장을 누를 때는 자동 듣기가 켜진 채였다. "다른 주차장"은 다시 검색하는 몇 초 사이에 마이크가 풀려 우연히 동작.
- 수정: `voice.ts` 말하기 전에 켜진 인식을 멈추고 마이크가 풀릴 때까지 0.35~0.9초 기다림, 남은 말이 있을 때만 cancel. `App.tsx` 말하기 시작 시 자동 다시 듣기도 취소(stopListeningForSpeech).
- 확인: 타입 검사 통과. 아이폰 확인은 10/31.

## 2026-10-31 (토) 할 일
### 1. 아이폰 재테스트 (Vercel Ready 확인 → 홈 화면 앱 완전히 닫았다 열기)
- [ ] 검색 → "1번으로 안내해줘" → "1번 ○○으로 길안내를 시작해 드릴까요?"가 들리는지
- [ ] "응" → 카카오맵 열림 또는 큰 길안내 버튼 → 알림으로 복귀
- [ ] 결과 화면에서 주차장을 눌렀을 때 안내 말이 들리는지
- [ ] "다른 주차장 안내해줘" → 새 결과 → 다시 "1번으로 안내해줘"
- [ ] 안 되면 주소 끝에 `?dev=1` → "인식: … | 해석" 줄 캡처
- [ ] 10/30 목록 중 남은 항목 (대구 동성로, 없는 지명, 내 주차장·MY 탭, 로그인 저장, 버튼 색, 시리 단축어)
### 2. 마무리
- [ ] 데모 영상 (주차 상태 또는 조수석)
- [ ] 마무리 체크리스트 (키 재발급·교체, 카카오 플랫폼 정리, GitHub 공개 전 비밀값 검색 → Public)
- [ ] README/STATUS 최종 갱신

## 2026-11-02 (월)
### 아이폰 재테스트 결과
- 첫 검색 결과를 말하다 혼자 끊김 → "1번으로 안내해줘" 안 먹음, 카드 눌러도 "길안내 시작해 드릴까요?" 없음.
- "다른 주차장 찾아줘" → 새 결과에서 "2번으로 안내해줘", "길안내 시작해줘"는 동작.
- 대구 결과는 카카오 검색이라 핀에 "미확인", 운영 "종료"가 떠서 오류처럼 보임.

### 수정 (Claude)
- 원인: 말하기 안전장치가 글자당 0.12초로 너무 짧았음(아이폰 한국어 음성은 약 0.2초). 긴 결과 문장을 말하는 도중에 "끝났다"고 보고 마이크를 켜서 말이 끊기고 듣기가 꼬임. 다시 찾은 결과는 문장이 짧아 괜찮았음.
- `voice.ts`: 예상 시간이 지나면 실제로 아직 말하는 중인지 확인하고, 말하는 중이면 최대 시간까지 기다림.
- 결과 카드를 누르면 "N번 ○○으로 길안내를 시작해 드릴까요?" → 네/아니요 듣기.
- 지역 이름 안내: 홈 화면 "서울 밖은 '대구 동성로'처럼 지역 이름과 같이 말씀해 주세요", 예시 문장 추가, 위치 검색 결과 안내 문구 변경.
- 카카오 검색 결과(요금·운영시간 정보 없음): 카드·지도 시트에는 이름·거리·주소만, 핀에는 "미확인" 대신 짧은 이름(외부 글자는 HTML 이스케이프). 음성에서 "요금 정보는 없는 곳"도 뺌.
- 확인: 타입 검사·lint 통과. 아이폰 확인은 다음 테스트에서.

### 새 평가셋(홀드아웃 40문항) 재측정 (Claude)
- 이유: 규칙 61.8% 는 131문항을 보며 조정했고, 131문항은 모델 선택에도 썼다. 면접에서 "공정한 비교인가?"에 숫자로 답하기 위해.
- 새 40문항 작성 → 중복 검사(5,414문장, 같은 문장 0, 유사 1건 실행 전 교체) → SHA-256 `674902f4…` 잠금 → 한 번만 실행.
- 결과: 규칙 65.0% / 모델+후처리 57.5% (기존 131문항은 61.8 / 67.2 그대로 재현). McNemar p=0.63 → 차이 없음. 둘 중 하나라도 맞음 82.5%.
- 결론: 모델 우위는 재현 안 됨. 규칙은 형식 조건(요금·거리), 모델은 후속·범위 밖·받아쓰기 오류에 강함 → 결합 구조가 다음 과제.
- 파일: `eval/testset_holdout.jsonl`, `eval/results/holdout_*.json`, 모델 원본 출력 `eval/results/holdout_onnx_fp16_raw.jsonl`, `testset_onnx_fp16_raw.jsonl`, `scripts/prune/decode_holdout.py`, `reports/holdout_eval.md`, DECISIONS D15.

### 아이폰 재테스트 2 → 진단 기록 추가 (Claude)
- 결과: 끊김·지역명·카카오 표시는 해결. "1번으로 안내해줘" → "길안내 시작해줘" 구간에서 여전히 마이크 흐름이 끊김. 거리 "m"을 제대로 못 읽음.
- 수정: 듣기 멈춤을 stop → abort(마이크 즉시 해제), 마이크 해제 대기 최대 0.9 → 1.5초, 음성용 거리는 "미터/킬로미터"(내 주차장 안내 포함).
- 진단: 개발자 모드(`?dev=1`) 화면 왼쪽 위에 최근 음성 이벤트 12줄 표시 (듣기 요청·켜짐·꺼짐·인식·해석·말하기·대기·오류·카카오맵 차단). 다음 테스트에서 캡처로 끊기는 지점 확인.

### 진단 기록으로 원인 확인 → 수정 (Claude)
- 기록: `듣기 켜짐 19:21.4 → 8초 무응답 종료 19:29.4 → aborted`, 인식 결과 없음. 첫 검색도 켜짐 → 인식까지 6.7초.
- 원인: 아이폰 음성 인식은 말하는 도중 중간 결과를 거의 안 보내고 말이 끝난 뒤 한 번에 보낸다. 중간 결과로만 "말하는 중"을 판단하던 8초 타이머가 말하는 도중에 마이크를 껐다.
- 수정: 소리·말소리 감지(onsoundstart/onspeechstart) 때 타이머 해제, 무응답 기준 8초 → 15초.
- 같은 날 사파리 탭에서 모델 불러오기 중 종료(session_create_start(wasm)) → 꺼짐 보호 화면 정상 동작. 사파리 탭은 다른 탭과 메모리를 나눠 쓰므로 모델 시연은 홈 화면 앱으로.
- 추가: 사용자는 조용해진 뒤 바로 말했는데도 인식 0건 → 마이크가 소리를 못 받았을 가능성. 자동 듣기에서는 털공용 소리 크기 마이크(getUserMedia)를 열지 않도록 변경(음성 인식과 마이크 충돌 방지). 기록에 "자동 듣기 / 눌러서 듣기", "소리 감지" 표시.

### 오후: 화면·흐름 정리 (안티그래비티) + 검토 (Claude)
- 안티그래비티: 자동 듣기는 길안내 복귀 카드에서만 유지, 나머지는 "마이크를 누르고 말씀해 주세요" + 마이크 강조. "N번으로 안내해줘"/카드 선택 → 확인 질문 없이 지도 화면 + "아래 길안내 시작을 눌러 주세요". 떠 있는 카카오맵 버튼 제거, 지도 시트는 [길안내 시작]·마이크·"주차 완료" 3개. '즐겨찾기' → '내 주차장', 저장 버튼 "주차장 저장하기". 첫 접속 모델 받기 모달(진행률), 꺼짐 1회 자동 재시도·2회 연속이면 중단, 내부 정보는 개발자 모드에서만. 미니멀 뉴모피즘(그림자 토큰, 주황 강조 하나).
- Claude 검토 수정: ① 2회 연속 꺼짐 뒤 횟수를 2로 올리지 않아 다음 접속에 다시 자동 불러오기 → 꺼짐이 번갈아 반복되던 문제. ② "나중에" 날짜를 UTC로 저장해 한국 오전 9시 전 하루 어긋나던 문제 → 기기 시간대 날짜.
- 확인: tsc·lint 통과(안티그래비티: build, pytest 50 passed). 데스크톱 캡처는 다크 모드 위주 → 라이트 모드는 아이폰에서 확인 필요.

## 2026-11-03 (화) 할 일 — 11/02 밤 아이폰 테스트에서 나온 문제
1. [ ] 개발자 정보가 일반 주소에서도 보임 (온디바이스 실측 도구, 받는 중인 모델 이름 등)
   - 원인 확인: `?dev=1` 로 한 번 열면 개발자 모드가 기기에 저장돼서(localStorage `vc.dev_mode`) 그 뒤 일반 주소에서도 계속 켜져 있음.
   - 고칠 것: 저장하지 않고 주소에 `?dev=1` 이 있을 때만 켜기(또는 세션 동안만). 모델 받기 모달·설정의 내부 정보가 개발자 모드에서만 보이는지 다시 점검.
   - 지금 당장 끄기: 주소 끝에 `?dev=0` 으로 한 번 열기, 또는 설정 → 개발자 모드 끄기.
2. [ ] 첫 검색 결과에서 마이크 누르고 "1번으로 안내해줘" → 음성도 없고 동작 안 함 (카드를 눌러야 지도로 감)
   - "다른 주차장 찾아줘" 뒤의 결과에서는 같은 말이 정상 동작 → 첫 결과에서만 생기는 문제. `?dev=1` 음성 기록으로 지점 확인.
3. [ ] 지도 화면에서 마이크 누르고 "길안내 시작해줘" → 결과 목록(1번·2번) 화면으로 돌아가 버림
   - 아이폰은 터치 순간에만 카카오맵을 열 수 있으므로, 지도 화면의 "길안내 시작/출발/가자"는 화면 이동 없이 "아래 길안내 시작 버튼을 눌러 주세요"라고 답하고 버튼 강조.
4. [ ] 지도 화면 "주차 완료"가 밑줄 글자로만 보여 버튼으로 안 보임 → 보조 버튼(떠 있는 회색) 모양으로.
- 정상: "다른 주차장 안내해줘", "다른 주차장 찾아줘", 그 뒤 "1번으로 안내해줘".

## 2026-11-03 (화)
### 한 것
- 개발자 모드: 주소에 `?dev=1` 이 있을 때만 켜지도록 변경. 탭 안에서만 유지(sessionStorage), 예전에 localStorage 에 저장된 값은 앱 시작 시 삭제.
- 설정 화면: 모델 이름·실행 방식·실측 도구·빌드 시각·"AI 모델 사용" 토글을 개발자 모드에서만 표시.
- 듣기 시작: 마이크를 누를 때 안내 음성이 나오는 중이면 끊고 0.4초(최대 1초) 뒤 듣기 시작 (`voice.ts`).
- 지도 화면 음성 처리: "길안내 시작해줘" → 화면 유지 + [길안내 시작] 버튼 강조, "N번으로 안내해줘" → 해당 주차장으로 전환, "목록/뒤로" → 결과 목록, "주차했어/도착했어" → 주차 완료.
- 결과 화면 후속 처리는 결과 화면에서만 동작하도록 범위 제한.
- 주차 완료: 밑줄 글자 → 보조 버튼(높이 44px 이상).
- 커밋: cb7dc51. 확인: tsc·lint·build, pytest 50 passed.

### 아이폰 확인 결과
- 일반 주소에서 개발자 정보 미표시 확인.
- 검색 → 결과 → 지도 → 길안내 버튼 → 카카오맵 흐름 동작.
- 안내가 끝난 뒤 마이크를 누르면 상단 마이크 표시(주황 불)가 켜지고 인식 정상.
- **안내 도중 마이크를 누르면 주황 불이 켜지지 않고 인식되지 않음.**
  - 원인 추정: 누른 순간이 아니라 0.4초 뒤(`setTimeout`)에 `rec.start()` 를 호출해, 사파리가 사용자 동작(user activation)으로 인정하지 않음. 결과 화면 자동 듣기 실패, 말로 카카오맵을 열 수 없는 것과 같은 원인.
  - 다음 시도: 누르는 순간 말하기를 끊고 대기 없이 바로 `rec.start()`. `?dev=1` 기록과 주황 불로 비교.

### 남은 문제
1. 안내 도중 마이크를 누르면 인식 안 됨 (위).
2. 결과 화면 자동 듣기: 아이폰에서 앱이 스스로 켠 마이크가 소리를 받지 못해 "마이크를 누르고 말하기" 방식으로 운영 중.
3. 말로 길안내 시작 불가: 사파리는 화면을 누른 순간에만 다른 앱(카카오맵)을 연다 → 버튼 터치 필요.
4. 지도 화면에서 "다른 데 찾아줘" → 새 검색이 아니라 결과 목록으로 이동 ("주차장"이 들어가야 새 검색).
5. 카카오맵에서 손 없이 복귀 불가 (알림 터치 필요, 웹앱 한계).

### 저녁 아이폰 테스트 → 수정
- 확인: 길안내(카카오맵) → 복귀 카드 → 다른 주차장 찾기 → 결과 → 지도 흐름 정상. 일반 주소에서 개발자 정보 미표시.
- 문제: 앱을 처음 켜고 받은 첫 결과에서 마이크를 누르고 "1번으로 안내해줘"가 인식되지 않음 (첫 결과는 안내 문장이 길어 말하는 도중에 누르게 됨).
- 수정 (`voice.ts`): 말하기를 끊은 뒤 0.4초 기다렸다 시작하던 대기를 없애고 누르는 순간 바로 `rec.start()`. `?dev=1` 기록에 "듣기 시작 (대기 Nms, 말하기 끝난 지 Nms)" 표시.
- 설정: "받는 중 100%"가 제목 줄과 카드에 중복 표시 → 카드에만 표시. 100% 이후(모델을 메모리에 올리는 단계)는 "불러오는 중…"으로 표시 (설정·모델 받기 모달 공통).
- 지도 화면: "주차 완료" 버튼은 이 주차장으로 길안내를 시작한 뒤에만 표시.
- 첫 화면: "말하면 빈자리를 찾아주는 털공, Spotty" 문구와 마이크 아래 "음성 인식이 안 될 때 글자로 입력하기" 버튼 제거 (상단 "글자로 입력"과 중복).
- 자동 테스트용 전역 함수(`window.__spotty_utterance`)는 개발 서버 또는 `?dev=1` 에서만 열리도록 제한 (lint 오류 수정 포함). Playwright 미리보기 검사는 `?dev=1` 로 열어야 함.
- 확인: tsc·eslint 통과.

### 저녁 2차: 첫 결과 "1번으로 안내해줘" 원인 정리 → 수정
- 관찰 정리: 안내가 끝난 뒤 마이크를 누르면 항상 인식(상단 주황 불 켜짐). 안내 도중 누르면 실패 — 끊고 바로 시작(11/02)·0.4초 뒤 시작(11/03 오전) 모두 실패. 첫 결과는 안내 문장이 길어 거의 항상 도중에 누르게 됨.
- 결론: 아이폰은 털공 음성을 끊은 그 터치로 시작한 인식에는 마이크를 내주지 않는다.
- 수정 1 (안내 단축): "3곳 찾았어요. 1번 ○○, 197미터, 시간당 ○원이에요. 몇 번으로 갈까요?" 형태로 줄임. "가장 가까운 곳은" → "1번" (1번이 가장 가깝지 않은 경우가 있었음, 예: 1번 197m / 3번 62m). 끝의 "마이크를 누르고 말씀해 주세요" 제거(화면 안내로 대체). 받침에 따라 '예요/이에요'.
- 수정 2 (마이크 버튼 4곳 공통 `handleMicTap`): 털공이 말하는 중에 누르면 듣기를 시작하지 않고 말만 멈춘 뒤 "말을 멈췄어요. 다시 눌러 말씀해 주세요" 표시 + 마이크 강조. 다음 터치에서 듣기 시작.
- "찾아볼게요" 음성이 끝난 뒤에도 말하는 중 표시(stopSpeakRef)가 남던 경로 정리.
- 진단: 설정 제목 "설정"을 2초 안에 5번 누르면 개발자 모드 켜기/끄기 (홈 화면 앱은 주소에 ?dev=1 을 붙일 수 없음). 받은 말마다 "받음 … 화면/복귀카드/길안내중/결과 수" 기록.
- 설정: 모델 카드 이름 "AI 모델" → "Spotty" (섹션 제목과 중복).
- 한계(기록): 털공이 말하는 동안 사용자가 끼어들어 말하는 것(barge-in)은 웹앱에서 불가 — 말하는 동안 마이크를 켜면 털공 자기 목소리가 섞이고 아이폰 사파리가 소리를 버림. 에코 제거가 되는 네이티브 앱 영역.
- 확인: tsc·eslint 통과.
- 번호를 고르기 전의 질문 처리 (결과·지도 화면 공통): 요금("요금 얼마야", "무료야"), 빈자리("몇 자리 남았어"), 운영시간("몇 시까지 해", "지금 열려 있어"), 거리("얼마나 멀어"), 주소("어디야"). 번호가 있으면 그 주차장만, 지도 화면이면 보고 있는 주차장, 아니면 1~3번 모두 짧게 답한 뒤 "몇 번으로 갈까요?"(지도: "아래 길안내 시작을 누르면 안내해 드려요"). "찾아/근처/다른 데"가 섞이면 새 검색으로 처리. 문장 11개로 판별 확인("얼마나 멀어"는 거리로).
