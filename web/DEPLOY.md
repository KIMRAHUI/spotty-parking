# Spotty 배포 가이드 (Vercel)

`web/` 디렉토리를 루트로 Vercel에 배포할 때 필요한 설정 및 환경변수 안내입니다.

---

## 1. Vercel 프로젝트 설정

- **Framework Preset**: `Vite`
- **Root Directory**: `web` (루트 저장소 연결 시) 또는 `web` 단독 배포
- **Build Command**: `npm run build`
- **Output Directory**: `dist`
- **Node.js Version**: 20.x 또는 22.x

---

## 2. Vercel 환경변수 (Environment Variables)

Vercel 프로젝트 대시보드 (`Settings > Environment Variables`)에 등록할 환경변수 이름 목록입니다.  
**주의: 실제 키 값은 절대로 코드나 저장소에 커밋하지 않고, Vercel 대시보드에만 직접 입력합니다.**

| 환경변수 이름 | 구분 | 용도 및 설명 |
|---|---|---|
| `SEOUL_API_KEY` | 서버 전용 | 서울시 열린데이터 광장 공공주차장 실시간 빈자리 API 연동 |
| `KAKAO_REST_KEY` | 서버 전용 | 카카오 로컬 검색 API (주변 주차장 검색 및 좌표 변환) |
| `KAKAO_LOGIN_REST_KEY` | 서버 전용 | 카카오 로그인 OAuth 토큰 발급 및 사용자 프로필 조회용 REST API 키 |
| `KAKAO_LOGIN_CLIENT_SECRET` | 서버 전용 | 카카오 로그인 보안 코드 (카카오 개발자 콘솔에서 활성화된 경우) |
| `SESSION_SECRET` | 서버 전용 | 우리 서버의 세션 쿠키 서명용 HMAC-SHA256 비밀키 (32자 이상의 임의 문자열) |
| `SUPABASE_URL` | 서버 전용 | Supabase 프로젝트 URL (`https://<project-ref>.supabase.co`) |
| `SUPABASE_SERVICE_ROLE_KEY` | 서버 전용 | Supabase `parking` 스키마 접근을 위한 `service_role` 비밀키 |
| `VITE_KAKAO_JS_KEY` | 클라이언트 노출 | 카카오 지도 웹 SDK 렌더링용 JavaScript 키 |

> [!NOTE]
> 서버 전용 환경변수(`SEOUL_API_KEY`, `KAKAO_REST_KEY`, `KAKAO_LOGIN_REST_KEY`, `KAKAO_LOGIN_CLIENT_SECRET`, `SESSION_SECRET`, `SUPABASE_URL`, `SUPABASE_SERVICE_ROLE_KEY`)에는 절대로 `VITE_` 접두사를 붙이지 않습니다. `VITE_`가 붙은 값만 빌드 시 브라우저 번들에 포함됩니다.

---

## 3. 카카오 개발자 콘솔 (Kakao Developers) 설정

### A. Car 앱 (주차장 검색 / 지도 연동용 앱)
1. **내 애플리케이션 > 앱 설정 > 플랫폼**:
   - **Web 플랫폼 등록**: 배포된 Vercel 도메인 추가  
     예: `https://<your-project>.vercel.app`

### B. Voice 앱 (카카오 로그인용 앱)
1. **내 애플리케이션 > 앱 설정 > 플랫폼**:
   - **Web 플랫폼 등록**: 배포된 Vercel 도메인 추가  
     예: `https://<your-project>.vercel.app`
2. **제품 설정 > 카카오 로그인**:
   - **활성화 설정**: `ON`
   - **Redirect URI 등록**:
     - 운영 환경: `https://<your-project>.vercel.app/api/auth/kakao/callback`
     - 로컬 테스트: `http://localhost:5173/api/auth/kakao/callback`
3. **제품 설정 > 카카오 로그인 > 동의항목**:
   - **프로필 정보 (닉네임)**: `필수 동의` 설정

---

## 4. Supabase 스키마 확인

`supabase/migrations/001_parking_favorites.sql` 내용이 대상 Supabase 프로젝트에 반영되어 있고, `parking` 스키마가 Exposed schemas에 포함되어 있어야 합니다.
(서버 함수는 `SUPABASE_SERVICE_ROLE_KEY`를 사용하여 RLS를 안전하게 우회 및 격리된 `parking.favorites` 테이블에만 접근합니다.)
