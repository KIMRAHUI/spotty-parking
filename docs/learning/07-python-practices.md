# 07. 파이썬 코드 습관 — 구조, 타입, 설정

## 질문과 배운 점

### 프로젝트 구조
- **uv**: 패키지 설치·가상환경을 빠르게 관리. `uv run pytest` 처럼 실행.
- 코드는 `src/parking_assistant/` 아래 패키지로.
- 검사 도구: Ruff(스타일, 한 줄 100자), pyright(타입 검사), pytest(테스트).

### 타입 힌트·데이터클래스는 언제 뭘 써?
| 도구 | 언제 | 예 |
|---|---|---|
| `@dataclass(frozen=True)` | 바뀌면 안 되는 설정 | `DataConfig`, `ModelConfig` |
| `@dataclass(slots=True)` | 많이 만드는 내부 데이터 (메모리 절약) | `ParkingLotRecord` |
| `NamedTuple` | 함수가 여러 값을 돌려줄 때 | `PlaceMatch`, `EvalResult`, `FeeParse` |
| **Pydantic** | **밖에서 들어오는 값** (검증 필요) | API 응답 행, 모델 출력 `ParkingQuery` |
| `type X = ...` | 긴 타입에 이름 붙이기 | `type Extractor = Callable[[str], ParkingQuery]` |

- 원칙: **안은 dataclass, 바깥 경계는 Pydantic.**

### 설정(config) 관리
- 우선순위: 기본값 < JSON 파일(`configs/exp-001-*.json`) < 터미널 옵션.
- 실행할 때 실제 쓴 설정을 `cfg.save()` 로 결과 폴더에 저장 → **실험 재현** 가능.
- 실험마다 JSON 파일 하나: rule 베이스라인, gemma270m-lora, 데이터 수집.

### 로그
- `print` 대신 **structlog**: 키=값 형태로 남겨서 나중에 검색·분석하기 쉽다.
- 키·토큰은 절대 로그에 남기지 않는다.

### 환경변수
- `require_env("KAKAO_REST_KEY")`: 없으면 바로 알기 쉬운 에러로 멈춤.

## 한 줄 정리
> 타입과 설정을 엄격하게 하면, 코드가 **스스로 설명**하고 실험을 **다시 돌릴 수** 있다.
