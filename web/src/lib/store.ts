// 사용자 설정, 즐겨찾기, 만족도 기록.
// 지금은 브라우저 저장소. 6일차에 Supabase(익명 피드백 + 카카오 로그인 즐겨찾기)로 교체한다.
import type { GeoPoint, ParkingLot } from './types'

export type ThemeSetting = 'auto' | 'light' | 'dark'
export type VoiceRate = 'normal' | 'fast'

export interface Settings {
  theme: ThemeSetting
  voiceRate: VoiceRate
}

export interface Favorite {
  lotId: string
  name: string
  address: string
  destCell: string // 목적지를 약 150m 칸으로 뭉뚱그린 값 (정확한 좌표는 저장하지 않음)
  savedAt: string
}

export const CURRENT_MODEL_ID = 'kimrahui/parking-gemma-270m-v2-ko-onnx'

export type BackendPref = 'auto' | 'webgpu' | 'wasm'

export interface LlmStats {
  hasDownloaded: boolean
  disabled: boolean
  downloadTimeMs?: number
  loadTimeMs?: number
  modelId?: string
}

export interface LlmLoadingMarker {
  startedAt: string
  timestampMs: number
}

export interface LlmStageInfo {
  stage: string
  time: string
  timestampMs: number
  detail?: string
}

export type RuleReason =
  | 'ready_not_yet'    // 준비 안 됨
  | 'loading'          // 불러오는 중
  | 'disabled'         // AI 꺼짐
  | 'timeout'          // 시간 초과
  | 'invalid_output'   // 잘못된 출력
  | 'error'            // 오류
  | 'worker_missing'   // 워커 미생성
  | 'my_parking'       // 내 주차장 규칙

export interface RecentQueryLog {
  id: string
  time: string            // "14:05:12"
  query: string
  source: 'llm' | 'rule'
  latencyMs: number
  ruleReason?: RuleReason
  statusText: string
  workerReady: boolean
  workerLoading: boolean
  hasWorker: boolean
  appStartedAt: string    // "13:58:00"
  backend: string
}

const KEY = {
  settings: 'vc.settings',
  favs: 'vc.favorites',
  feedback: 'vc.feedback',
  kakao: 'vc.kakaoLinked',
  llm: 'vc.llm',
  llmLoading: 'vc.llm_loading',
  llmBackendPref: 'vc.llm_backend_pref',
  llmLastStage: 'vc.llm_last_stage',
  recentQueries: 'vc.recent_queries',
  devMode: 'vc.dev_mode',
  pendingFav: 'vc.pending_fav',
  llmCrashCount: 'vc.llm_crash_count',
  modelDismissedDate: 'vc.model_dismissed_date',
}

function read<T>(key: string, fallback: T): T {
  try {
    const raw = localStorage.getItem(key)
    return raw ? (JSON.parse(raw) as T) : fallback
  } catch {
    return fallback
  }
}

function write(key: string, value: unknown) {
  try {
    localStorage.setItem(key, JSON.stringify(value))
  } catch {
    /* 저장소를 못 쓰는 환경에서는 이번 세션 동안만 유지 */
  }
}

export const getSettings = (): Settings => ({ theme: 'auto', voiceRate: 'normal', ...read<Partial<Settings>>(KEY.settings, {}) })
export const saveSettings = (s: Settings) => write(KEY.settings, s)

export const destCell = (p: GeoPoint) => `${Math.round(p.lat / 0.00135)}:${Math.round(p.lng / 0.0017)}`

export const getFavorites = (): Favorite[] => read<Favorite[]>(KEY.favs, [])

export function addFavorite(lot: ParkingLot, dest: GeoPoint) {
  const cell = destCell(dest)
  const favs = getFavorites().filter((f) => !(f.lotId === lot.id && f.destCell === cell))
  favs.unshift({ lotId: lot.id, name: lot.name, address: lot.address, destCell: cell, savedAt: new Date().toISOString() })
  write(KEY.favs, favs)
}

export function removeFavorite(lotId: string, cell: string) {
  write(KEY.favs, getFavorites().filter((f) => !(f.lotId === lotId && f.destCell === cell)))
}

export const clearFavorites = () => write(KEY.favs, [])

/** 익명 만족도. 같은 주차장은 하루 한 번만 받는다 (순위 조작 방지). */
export function recordFeedback(lotId: string, liked: boolean): boolean {
  const log = read<{ lotId: string; liked: boolean; at: string }[]>(KEY.feedback, [])
  const today = new Date().toDateString()
  if (log.some((f) => f.lotId === lotId && new Date(f.at).toDateString() === today)) return false
  log.push({ lotId, liked, at: new Date().toISOString() })
  write(KEY.feedback, log.slice(-200))
  return true
}

export const isKakaoLinked = () => read<boolean>(KEY.kakao, false)
export const setKakaoLinked = (v: boolean) => write(KEY.kakao, v)

export const getLlmStats = (): LlmStats => {
  const data = read<Partial<LlmStats>>(KEY.llm, {})
  const isCurrentModel = data.modelId === CURRENT_MODEL_ID
  return {
    hasDownloaded: isCurrentModel ? Boolean(data.hasDownloaded) : false,
    disabled: Boolean(data.disabled),
    downloadTimeMs: isCurrentModel ? data.downloadTimeMs : undefined,
    loadTimeMs: isCurrentModel ? data.loadTimeMs : undefined,
    modelId: data.modelId,
  }
}

export function saveLlmStats(updates: Partial<LlmStats>) {
  const current = getLlmStats()
  write(KEY.llm, { ...current, ...updates, modelId: CURRENT_MODEL_ID })
}

/** 모델 로드 시작 직전 표시를 기록한다 (시각 포함). */
export function setLlmLoadingMarker(): void {
  try {
    const marker: LlmLoadingMarker = {
      startedAt: new Date().toISOString(),
      timestampMs: Date.now(),
    }
    localStorage.setItem(KEY.llmLoading, JSON.stringify(marker))
  } catch {
    /* ignore */
  }
}

/** 모델 로드 완료 또는 실패 시 표시를 삭제한다. */
export function clearLlmLoadingMarker(): void {
  try {
    localStorage.removeItem(KEY.llmLoading)
  } catch {
    /* ignore */
  }
}

/** 지난 세션에서 모델 로드 중 앱이 종료(크래시)되었는지 확인한다. */
export function getLlmLoadingMarker(): LlmLoadingMarker | null {
  try {
    const raw = localStorage.getItem(KEY.llmLoading)
    return raw ? (JSON.parse(raw) as LlmLoadingMarker) : null
  } catch {
    return null
  }
}

/** 사용자가 선호하는 AI 실행 방식('auto' | 'webgpu' | 'wasm')을 반환한다. 기본값 'auto' */
export function getLlmBackendPref(): BackendPref {
  try {
    const val = localStorage.getItem(KEY.llmBackendPref)
    if (val === 'auto' || val === 'webgpu' || val === 'wasm') return val
    return 'auto'
  } catch {
    return 'auto'
  }
}

/** AI 실행 방식을 저장한다. */
export function setLlmBackendPref(pref: BackendPref): void {
  try {
    localStorage.setItem(KEY.llmBackendPref, pref)
  } catch {
    /* ignore */
  }
}

/** 모델 로드 단계(Stage)와 시각을 기록한다. (앱이 비정상 종료되어도 위치 추적 가능) */
export function saveLlmLastStage(stage: string, detail?: string): void {
  try {
    const now = new Date()
    const timeStr = now.toTimeString().split(' ')[0] // HH:mm:ss
    const info: LlmStageInfo = {
      stage,
      time: timeStr,
      timestampMs: now.getTime(),
      detail,
    }
    localStorage.setItem(KEY.llmLastStage, JSON.stringify(info))
  } catch {
    /* ignore */
  }
}

/** 지난 세션에서 기록된 마지막 모델 로드 단계를 반환한다. */
export function getLlmLastStage(): LlmStageInfo | null {
  try {
    const raw = localStorage.getItem(KEY.llmLastStage)
    return raw ? (JSON.parse(raw) as LlmStageInfo) : null
  } catch {
    return null
  }
}

/** 모델 로드 단계 기록을 삭제한다. */
export function clearLlmLastStage(): void {
  try {
    localStorage.removeItem(KEY.llmLastStage)
  } catch {
    /* ignore */
  }
}

/** 최근 질문 5개 로그를 읽어온다. */
export function getRecentQueryLogs(): RecentQueryLog[] {
  return read<RecentQueryLog[]>(KEY.recentQueries, [])
}

/** 최근 질문 로그를 추가한다 (최대 5개 유지). */
export function saveRecentQueryLog(log: RecentQueryLog): void {
  try {
    const list = getRecentQueryLogs()
    list.unshift(log)
    write(KEY.recentQueries, list.slice(0, 5))
  } catch {
    /* ignore */
  }
}

if (typeof window !== 'undefined') {
  try {
    // 개발자 모드는 localStorage에 저장하지 않는다 (이전 잔여 값 청소)
    localStorage.removeItem(KEY.devMode)
  } catch {
    /* ignore */
  }
}

/** 개발자 모드 활성화 여부 확인 (?dev=1 / ?dev=0 주소창 파라미터 처리 포함). sessionStorage만 사용 */
export function getDevMode(): boolean {
  if (typeof window !== 'undefined') {
    try {
      localStorage.removeItem(KEY.devMode)
      const sp = new URLSearchParams(window.location.search)
      const devParam = sp.get('dev')
      if (devParam === '1') {
        sessionStorage.setItem(KEY.devMode, 'true')
        return true
      }
      if (devParam === '0') {
        sessionStorage.setItem(KEY.devMode, 'false')
        return false
      }
      return sessionStorage.getItem(KEY.devMode) === 'true'
    } catch {
      return false
    }
  }
  return false
}

export function setDevMode(active: boolean): void {
  try {
    localStorage.removeItem(KEY.devMode)
    sessionStorage.setItem(KEY.devMode, active ? 'true' : 'false')
  } catch {
    /* ignore */
  }
}

export interface PendingFavorite {
  lot: ParkingLot
  dest: GeoPoint
}

export function getPendingFavorite(): PendingFavorite | null {
  return read<PendingFavorite | null>(KEY.pendingFav, null)
}

export function setPendingFavorite(item: PendingFavorite): void {
  write(KEY.pendingFav, item)
}

export function clearPendingFavorite(): void {
  try {
    localStorage.removeItem(KEY.pendingFav)
  } catch {
    /* ignore */
  }
}

/** 브라우저 Cache Storage 에서 모델 파일을 삭제하고 상태를 초기화한다. */
export async function deleteModelCache(): Promise<void> {
  if (typeof window !== 'undefined' && 'caches' in window) {
    try {
      const cacheNames = await caches.keys()
      for (const name of cacheNames) {
        const cache = await caches.open(name)
        const requests = await cache.keys()
        for (const req of requests) {
          if (
            req.url.includes('parking-gemma-270m') ||
            req.url.includes('gemma-270m') ||
            req.url.includes('onnx')
          ) {
            await cache.delete(req)
          }
        }
      }
    } catch (e) {
      console.warn('[store] 캐시 삭제 중 오류:', e)
    }
  }
  saveLlmStats({
    hasDownloaded: false,
    downloadTimeMs: undefined,
    loadTimeMs: undefined,
  })
  clearLlmLoadingMarker()
  clearLlmLastStage()
  clearLlmCrashCount()
}

/** 모델 로드 중 비정상 종료(크래시) 연속 횟수를 반환한다. */
export function getLlmCrashCount(): number {
  try {
    const raw = localStorage.getItem(KEY.llmCrashCount)
    return raw ? parseInt(raw, 10) || 0 : 0
  } catch {
    return 0
  }
}

/** 모델 로드 크래시 횟수를 1 증가시키고 반환한다. */
export function incrementLlmCrashCount(): number {
  try {
    const next = getLlmCrashCount() + 1
    localStorage.setItem(KEY.llmCrashCount, String(next))
    return next
  } catch {
    return 1
  }
}

/** 모델 로드 크래시 횟수를 초기화한다. */
export function clearLlmCrashCount(): void {
  try {
    localStorage.removeItem(KEY.llmCrashCount)
  } catch {
    /* ignore */
  }
}

/** AI 모델 다운로드 모달 [나중에]를 누른 날짜(YYYY-MM-DD)를 반환한다. */
export function getModelDismissedDate(): string | null {
  try {
    return localStorage.getItem(KEY.modelDismissedDate)
  } catch {
    return null
  }
}

/** AI 모델 다운로드 모달 [나중에]를 누른 날짜를 저장한다. */
export function setModelDismissedDate(dateStr: string): void {
  try {
    localStorage.setItem(KEY.modelDismissedDate, dateStr)
  } catch {
    /* ignore */
  }
}

