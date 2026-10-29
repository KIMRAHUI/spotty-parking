/**
 * 서버 전용 환경변수 리더.
 * 루트 .env 및 로컬 환경변수에서 SEOUL_API_KEY, KAKAO_REST_KEY를 안전하게 읽는다.
 * 브라우저 클라이언트에 키를 절대 노출하지 않는다.
 */
import fs from 'node:fs'
import path from 'node:path'

const envCache = new Map<string, string>()

export function getServerEnv(key: string): string | undefined {
  if (process.env[key]) return process.env[key]
  if (envCache.has(key)) return envCache.get(key)

  // 루트 및 현재 디렉토리 기준 .env 탐색
  const candidates = [
    path.resolve(process.cwd(), '.env'),
    path.resolve(process.cwd(), '../.env'),
    path.resolve(process.cwd(), '../../.env'),
  ]

  for (const filePath of candidates) {
    try {
      if (fs.existsSync(filePath)) {
        const content = fs.readFileSync(filePath, 'utf-8')
        for (const line of content.split('\n')) {
          const trimmed = line.trim()
          if (!trimmed || trimmed.startsWith('#')) continue
          const eqIdx = trimmed.indexOf('=')
          if (eqIdx > 0) {
            const k = trimmed.slice(0, eqIdx).trim()
            let v = trimmed.slice(eqIdx + 1).trim()
            if (
              (v.startsWith('"') && v.endsWith('"')) ||
              (v.startsWith("'") && v.endsWith("'"))
            ) {
              v = v.slice(1, -1)
            }
            envCache.set(k, v)
          }
        }
        if (envCache.has(key)) {
          return envCache.get(key)
        }
      }
    } catch {
      // 파일 읽기 실패 시 무시하고 다음 후보 탐색
    }
  }

  return undefined
}
