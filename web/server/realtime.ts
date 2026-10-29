/**
 * 서울시 시영주차장 실시간 잔여석 조회 모듈 (60초 인메모리 캐시).
 * API: http://openapi.seoul.go.kr:8088/{KEY}/json/GetParkingInfo/1/1000/
 */
import { getServerEnv } from './env.js'

export interface RealtimeInfo {
  total: number
  available: number
  updatedAt: string
}

interface CacheEntry {
  data: Record<string, RealtimeInfo>
  timestamp: number
}

let memoryCache: CacheEntry | null = null
const CACHE_TTL_MS = 60 * 1000 // 60초 캐시

export async function fetchRealtimeParking(): Promise<Record<string, RealtimeInfo>> {
  const now = Date.now()
  if (memoryCache && now - memoryCache.timestamp < CACHE_TTL_MS) {
    return memoryCache.data
  }

  const apiKey = getServerEnv('SEOUL_API_KEY')
  if (!apiKey) {
    console.warn('[server:realtime] SEOUL_API_KEY 환경변수가 설정되지 않았습니다.')
    return memoryCache?.data ?? {}
  }

  try {
    const url = `http://openapi.seoul.go.kr:8088/${apiKey}/json/GetParkingInfo/1/1000/`
    const res = await fetch(url, { headers: { Accept: 'application/json' } })
    if (!res.ok) {
      console.warn(`[server:realtime] 서울 API 응답 오류: ${res.status}`)
      return memoryCache?.data ?? {}
    }

    const json = (await res.json()) as {
      GetParkingInfo?: {
        row?: Array<{
          PKLT_CD: string
          TPKCT?: string | number
          NOW_PRK_VHCL_CNT?: string | number
          NOW_PRK_VHCL_UPDT_TM?: string
        }>
      }
    }

    const rows = json.GetParkingInfo?.row ?? []
    const result: Record<string, RealtimeInfo> = {}

    for (const row of rows) {
      if (!row.PKLT_CD) continue
      const total = Math.max(0, Math.round(Number(row.TPKCT || 0)))
      const occupied = Math.max(0, Math.round(Number(row.NOW_PRK_VHCL_CNT || 0)))
      const available = Math.max(0, total - occupied)

      let updatedAtIso = new Date().toISOString()
      if (row.NOW_PRK_VHCL_UPDT_TM) {
        try {
          const rawTm = row.NOW_PRK_VHCL_UPDT_TM.trim()
          // "2026-10-26 13:00:00" 형식 파싱 (KST +09:00)
          const isoCandidate = rawTm.includes('T')
            ? rawTm
            : `${rawTm.replace(' ', 'T')}+09:00`
          const parsed = new Date(isoCandidate)
          if (!isNaN(parsed.getTime())) {
            updatedAtIso = parsed.toISOString()
          }
        } catch {
          // 파싱 실패 시 현재 시각 유지
        }
      }

      result[row.PKLT_CD] = {
        total,
        available,
        updatedAt: updatedAtIso,
      }
    }

    memoryCache = {
      data: result,
      timestamp: now,
    }

    return result
  } catch (err) {
    console.warn('[server:realtime] 실시간 데이터 요청 실패:', err)
    return memoryCache?.data ?? {}
  }
}
