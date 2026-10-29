# 프론트엔드 작업 지시서 (Voice Copilot · 음성 주차 안내)

오늘 목표: **프론트엔드만 완성**. 백엔드(조건 추출 모델, 검색 API, DB)는 아직 없으므로 `src/lib` 의 데모 서비스로 동작하게 만들고, 나중에 같은 함수 시그니처로 실제 API를 끼운다.

## 이미 있는 것
- `web/` : Vite + React 18 + TypeScript 프로젝트. `three`, `pretendard` 설치됨.
- `web/src/lib/furBall.ts` : **코드로 그리는 털공** (Three.js 셸 텍스처링, 모델 파일 없음). `createFurBall(canvas)` → `setLevel(0~1)`, `setMode()`, `resize()`, `dispose()`. 미리보기: `npm run dev` 후 `/dev/fur-test.html`
- `web/src/lib/types.ts` : ParkingQuery, ParkingLot, RankedLot, SearchResult 타입
- `web/src/lib/extract.ts` : 임시 조건 추출기 `extractQuery(text)`, 후속 대답 해석 `parseFollowUp(text)`, 지명 좌표 `PLACES`, STT 오인식 지명 보정 `findPlace`
- `web/src/lib/parkingService.ts` : 데모 검색 `search(query, origin, {excludeId})` → 상위 3곳. 실시간 빈자리는 갱신 20분 이내만 신뢰(`realtimeFresh`)
- `web/src/lib/store.ts` : 설정, 즐겨찾기, 익명 만족도(같은 주차장 하루 1회) — localStorage
- `web/src/lib/voice.ts` : `listen()`(Web Speech, ko-KR), `MicLevel`(마이크 소리 크기 0~1), `speak()`(speechSynthesis, 단어마다 onPulse)
- `web/src/lib/wakeLock.ts` : 화면 꺼짐 방지
- 디자인 원본: `D:\parking\stitch_voice_parking_assistant_ui.zip` (화면 7개 PNG + code.html + DESIGN.md)

## 만들 것
1. `vite.config.ts` 에 `base: './'`. `index.html` 은 `lang="ko"`, `viewport-fit=cover`, manifest 링크.
2. `src/components/FurBall.tsx`
   - `src/lib/furBall.ts` 의 `createFurBall` 을 감싸는 얇은 React 컴포넌트. GLB 모델은 쓰지 않는다.
   - props: `mode: 'idle' | 'listening' | 'thinking' | 'speaking'`, `level` (0~1: 듣는 중엔 MicLevel.level, 말하는 중엔 단어마다 1로 올렸다 감쇠하는 pulse), `size`(px).
   - requestAnimationFrame 으로 level 을 계속 `setLevel` 에 넘긴다. 언마운트 시 `dispose()`.
   - WebGL 생성 실패 시 CSS 털공(하늘색 방사형 그라디언트 원 + 같은 크기 변화)으로 대체.
3. 화면 7개 (디자인 PNG 기준, 아래 수정 사항 반영)
   - ① 홈/듣는 중: 털공, 상태 문구(듣고 있어요…), 인식 중인 문장, 큰 마이크 버튼(80px). 음성 인식 미지원이면 "글자로 입력" 시트(예시 문장 칩 2개 포함).
   - ② 생각 중/말하는 중: 인식된 문장 카드 + 털공 + "강남역 주변 탐색 중…". 말하는 중 화면을 누르면 음성 중단.
   - ③ 결과: 작은 털공 + 요약, 카드 최대 3개(순위, 이름 두 줄 허용, 거리, 시간당 요금, 운영 상태, 실시간 배지 "여유 41면 · 14:10 기준" 또는 "실시간 정보 없음", 즐겨찾기면 "지난번 만족한 곳"). 하단에 "“1번으로 안내해줘”라고 말해보세요" + 마이크.
   - ④ 지도: `VITE_KAKAO_JS_KEY` 가 있으면 카카오맵 SDK, 없으면 SVG 데모 지도(격자 도로 + 요금 핀 + 현위치 점). 하단 시트: 이름, 주소, 실시간 배지, 거리/요금/운영 3칸, 주황 "길안내 시작" → `https://map.kakao.com/link/to/{이름},{lat},{lng}` 새 창. 보조 버튼 "주차 완료".
   - ⑤ 만족도: "주차 완료" 배지, "이 주차장 만족하셨나요?", 털공, 좋았어요/아쉬워요. **정산요금·이용시간 표시 금지** (알 수 없는 값).
   - ⑥ 저장 시트: "다음에도 먼저 추천하도록 저장할까요?" + 주차장 카드 + **"카카오로 저장하기"**(카카오 노랑 #FEE500, 검정 글씨) + "괜찮아요". 지금은 로그인 흉내(0.7초 후 연결됨) → `addFavorite`.
   - ⑦ 설정: 저장된 주차장(삭제 X), 음성 안내 속도(보통/빠르게), 화면 테마(자동/주간/야간, 자동 = 18시~7시 야간), "즐겨찾기 전체 삭제"(확인 시트, `window.confirm` 금지), "데모 데이터 사용 중" 안내.
4. 대화 흐름 (`App.tsx` 상태 머신)
   - 검색 결과 음성 요약: "{지역} 근처 주차장 N곳을 찾았어요. 가장 가까운 곳은 {이름}, {거리}, 시간당 {요금}이에요." 즐겨찾기가 있으면 먼저 "지난번 만족하셨던 {이름}이 있어요."
   - 결과 중 실시간 지원 곳이 하나라도 있으면 "지금 기준으로 몇 대 비어 있는지 알려드릴까요?" 묻고 자동으로 다시 듣기. 하나도 없으면 묻지 말고 "실시간 빈자리는 알 수 없는 곳들이에요."
   - `parseFollowUp`: availability → 지원 곳은 "{이름} {n}면 비어 있어요({시}시 {분}분 기준)", 미지원은 "실시간 빈자리 안내가 지원되지 않는 곳이에요". navigate → 지도. decline → "알겠어요".
   - 가게 이름(`place_name`)이 있으면 먼저 "{가게} 자체 주차 여부는 확인할 수 없어요. 대신 근처 공영주차장을 찾아봤어요."
   - `parking_rule` → "주차 규정 안내는 준비 중이에요"(데모). `out_of_scope` → "주차장 찾기와 주차 규정 질문을 도와드릴 수 있어요."
   - 첫 마이크 탭에서 위치 요청(실패 시 강남역), 화면 꺼짐 방지 시작.
   - 음성 인식과 MicLevel 이 마이크를 다투면(`audio-capture` 오류) MicLevel 을 끄고 인식만 다시 시작.
   - 하단 탭(음성 안내/주차장/설정)은 듣는 중·말하는 중·지도·만족도 화면에서 숨김.
5. PWA: `public/manifest.webmanifest`(이름 "Voice Copilot", short_name "Voice Copilot", 세로, 아이콘 192/512), 간단한 서비스 워커(앱 셸 캐시, 운영 빌드에서만 등록).

## 디자인 규칙 (DESIGN.md 기반 + 수정)
- 글꼴: **Pretendard** (`import 'pretendard/dist/web/variable/pretendardvariable-dynamic-subset.css'`). 숫자는 `font-variant-numeric: tabular-nums`. Plus Jakarta Sans 쓰지 않음(한글 없음).
- 라이트: 배경 #FFFFFF, 카드 #F8FAFC, 오목 #F1F5F9, 테두리 #E2E8F0, 글자 #0F172A, 보조 #64748B, 주요 동작 #EA580C(눌림 #C2410C), 실시간·위치 #2563EB, 여유 #16A34A, 만차 #DC2626.
- 다크: 배경 #0B1220, 카드 #111A2B, 오목 #172235, 테두리 #24324A, 글자 #F1F5F9, 보조 #94A3B8, 주요 #F97316, 여유 #22C55E.
- 버튼 최소 높이 56px, 화면당 주요 동작 1개, 카드 모서리 16px, 칩 8px, 그림자 약하게. 이모지 금지.
- 디자인 시안에서 뺄 것: 홈의 "급속충전소" 칩, "테헤란로 주행 중" 카드, 지도 위 경로선, 만족도 화면의 정산요금.
- 글자가 잘리거나 이상하게 줄바꿈되지 않게 (390px 폭 기준 확인).

## 완료 기준
- `npm run build` 성공, 콘솔 에러 없음.
- 390×844 폭에서 7개 화면이 라이트/다크 모두 깨짐 없음.
- 데스크톱 크롬에서 "글자로 입력"으로 전체 흐름(질문 → 결과 → 빈자리 → 지도 → 주차 완료 → 만족 → 저장 → 설정에서 확인/삭제) 동작.
- 안드로이드 크롬에서 음성으로 같은 흐름 동작, 털공이 목소리에 반응.
