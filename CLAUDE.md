# 이 프로젝트는
- 운전자용 음성 주차장 검색 (서울). 음성 질문 → 조건 추출(튜닝한 소형 LLM, 폰 브라우저 ONNX) → 주차장 검색·조례 RAG → 근거 있는 음성 답변.
- 파이썬(`src/`, `eval/`, `configs/`): 데이터 정제, 학습 데이터 생성, LoRA 학습, 평가.
- 프론트(`web/`): Vite + React + TypeScript PWA. 작업 지시는 `web/HANDOFF.md`.

# 환경
- 패키지 관리: uv (`uv add`, `uv sync`, `uv run`). pip 직접 사용 금지. Python 3.12 이상.
- 코드 정리: 커밋 전 `uvx ruff check . --fix` → `uvx ruff format .`
- 타입 검사: `uvx pyright src/`, 테스트: `uv run pytest`

# 코드 규칙
- 모든 함수에 타입 힌트와 짧은 docstring. 새 문법 사용 (`str | None`, `list[int]`, `type X = ...`).
- 데이터 묶음 기준:
  - 우리 코드끼리 주고받는 값 → `@dataclass` / `NamedTuple` (+ 타입 힌트, pyright로 검사)
  - 바깥에서 들어오는 값 (LLM 출력 JSON, 서울시·카카오 API 응답) → Pydantic 으로 실행 중 검증
  - 함수가 값 여러 개를 반환 → `NamedTuple` (예: `PlaceMatch`, `EvalResult`)
  - 대량 레코드 (정제한 주차장 행) → `@dataclass(slots=True)`
- 설정은 `config.py` 의 frozen dataclass 로만 관리. 하드코딩 금지.
  - 실험 값은 `configs/*.json`, 터미널 덮어쓰기는 `config.parse_args()`.
  - 실행할 때 `cfg.save()` 로 `outputs/{run_name}/config.json` 저장.
- 추출기 공통 타입 `type Extractor = Callable[[str], ParkingQuery]`. 새 모델은 이 모양으로 붙인다.
- print 대신 structlog (`logger.py` 의 `setup_logging`). 메시지는 짧은 이벤트 이름, 값은 키워드 인자.
  예: `log.info("row_dropped", reason="coord_zero", lot_id=...)` → 품질 리포트를 로그에서 집계.
- 비밀값은 `.env` 에서 `require_env()` 로만 읽기. 코드·주석·설정 파일에 절대 적지 않기.

# 서비스 원칙 (코드에도 지킬 것)
- 데이터에 없는 정보는 추측하지 않는다 (가게 자체 주차 여부, 실시간 미지원 주차장의 빈자리, 정산 요금).
- 실시간 빈자리는 갱신 20분 이내만 숫자로 말하고, 항상 기준 시각을 붙인다.
- 운전 중에는 확인 화면·인증 화면을 띄우지 않는다. 질문과 인증은 멈춘 뒤에만.
- 이동 경로·실시간 위치·음성 원본은 저장하지 않는다.

# 파일 위치
- 소스: `src/parking_assistant/`, 테스트: `tests/`, 설정: `configs/`, 노트북: `notebooks/`, 로그: `logs/`, 결과: `outputs/`

# 하지 말 것
- `uv.lock` 직접 수정
- 파일 삭제·덮어쓰기 전 확인 없이 진행
- 외부 3D 모델 파일 추가 (털공은 `web/src/lib/furBall.ts` 로 코드로 그린다)
