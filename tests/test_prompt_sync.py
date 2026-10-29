"""Python prompt.py 와 TypeScript prompt.ts 사이의 시스템 프롬프트 일치 검사."""

from __future__ import annotations

import re
from pathlib import Path

from parking_assistant.prompt import SYSTEM_PROMPT


def test_system_prompt_matches_typescript() -> None:
    """web/src/lib/prompt.ts 의 SYSTEM_PROMPT 가 파이썬 SYSTEM_PROMPT 와 한 글자도 다르지 않은지 검증한다."""
    ts_path = Path("web/src/lib/prompt.ts")
    assert ts_path.exists(), f"{ts_path} 파일이 존재해야 합니다."

    ts_content = ts_path.read_text(encoding="utf-8")

    # export const SYSTEM_PROMPT = ... ; 사이의 문자열 조각들 추출
    m = re.search(r"export\s+const\s+SYSTEM_PROMPT\s*=\s*(.*?);", ts_content, re.DOTALL)
    assert m is not None, "SYSTEM_PROMPT 상수가 prompt.ts 에 정의되어 있어야 합니다."

    raw_expr = m.group(1)
    # 따옴표로 감싸진 문자열 리터럴 추출 후 합치기
    fragments = re.findall(r"['\"](.*?)['\"]", raw_expr)
    ts_prompt = "".join(fragments)

    assert ts_prompt == SYSTEM_PROMPT, (
        f"시스템 프롬프트가 불일치합니다:\n[TS]\n{ts_prompt}\n\n[PY]\n{SYSTEM_PROMPT}"
    )
