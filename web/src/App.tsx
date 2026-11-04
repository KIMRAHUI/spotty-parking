import { useCallback, useEffect, useRef, useState } from 'react'
import FurBall, { type FurBallMode } from './components/FurBall'
import LoadingSplash from './components/LoadingSplash'
import MapCanvas from './components/MapCanvas'
import { extractQuery, extractDestinationPlace, parseFollowUp, ORDINALS } from './lib/extract'
import {
  extractQuerySmart,
  getLlmStatus,
  subscribeLlmStatus,
  startLoadModel,
  retryLoadModel,
  changeBackendPref,
  disposeLlm,
  isLlmReady,
  formatRuleReason,
  type LlmStatus,
  type QuerySource,
  isModelLoadDeferred,
  resumeDeferredModelLoad,
} from './lib/llmExtractor'
import { runBenchmark, type BenchmarkReport } from './lib/benchSet'
import {
  closeNavNotification,
  getNotificationStatus,
  sendTestNotification,
  showNavNotification,
  requestNotificationPermissionEarly,
  type NotificationStatus,
  showReturnNotification,
} from './lib/navNotification'
import {
  DEFAULT_ORIGIN,
  search,
  loadStaticLots,
  fetchGeocode,
  distanceM,
  isFresh,
  isOpenNow,
} from './lib/parkingService'
import { searchOrdinance } from './lib/ordinanceSearch'
import {
  isMyParkingQuery,
  matchSavedLotsByName,
  processMyParkingRequest,
} from './lib/myParking'
import {
  addFavorite,
  getFavorites,
  getLlmStats,
  getSettings,
  recordFeedback,
  saveLlmStats,
  saveSettings,
  getLlmBackendPref,
  getLlmLastStage,
  getRecentQueryLogs,
  getDevMode,
  setDevMode,
  getPendingFavorite,
  setPendingFavorite,
  clearPendingFavorite,
  deleteModelCache,
  getModelDismissedDate,
  setModelDismissedDate,
  type BackendPref,
  type Favorite,
  type LlmStats,
  type Settings,
  type ThemeSetting,
  type VoiceRate,
  type RuleReason,
  type RecentQueryLog,
} from './lib/store'
import {
  checkUserSession,
  logoutUser,
  fetchFavoritesUnified,
  saveFavoriteUnified,
  migrateLocalFavoritesToServer,
  removeFavoriteUnified,
  clearFavoritesUnified,
  type UserSession,
} from './lib/favoritesClient'
import {
  type GeoPoint,
  type ParkingQuery,
  type RankedLot,
  type SearchResult,
  createDefaultParkingQuery,
} from './lib/types'
import { getVoiceLog, listen, MicLevel, speak, sttSupported, unlockSpeech, vlog } from './lib/voice'
import { keepScreenOn } from './lib/wakeLock'

export type ScreenId =
  | 'home'
  | 'thinking'
  | 'results'
  | 'map'
  | 'satisfaction'
  | 'save_sheet'
  | 'my'
  | 'settings'

function getDeviceInfo() {
  const hasGpu = typeof navigator !== 'undefined' && 'gpu' in navigator
  const ua = typeof navigator !== 'undefined' ? navigator.userAgent : ''
  let osVer = '기타'
  const iosMatch = ua.match(/OS (\d+[._]\d+([._]\d+)?)/)
  if (iosMatch) {
    osVer = `iOS ${iosMatch[1].replace(/_/g, '.')}`
  } else if (ua.includes('Macintosh')) {
    osVer = 'macOS'
  } else if (ua.includes('Windows')) {
    osVer = 'Windows'
  } else if (ua.includes('Android')) {
    osVer = 'Android'
  }

  let memStr = '미지원(브라우저 보안)'
  const perf = performance as unknown as { memory?: { usedJSHeapSize: number; jsHeapSizeLimit: number } }
  if (perf && perf.memory && typeof perf.memory.usedJSHeapSize === 'number') {
    const used = Math.round(perf.memory.usedJSHeapSize / 1048576)
    const total = Math.round(perf.memory.jsHeapSizeLimit / 1048576)
    memStr = `${used}MB / ${total}MB`
  }

  return { hasGpu, osVer, memStr }
}

type ListenContext =
  | 'initial'
  | 'followup'
  | 'retry'
  | 'navconfirm'
  | 'navigating'
  | 'storechoice'
  | 'searchbase'

interface PendingRoute {
  lotId: string
  name: string
  startedAt: string
  asked?: boolean
  lat?: number
  lng?: number
}

const PENDING_ROUTE_KEY = 'vc.pendingRoute'

/**
 * 소리를 쓰는 다른 앱(카카오맵 길안내 음성, 전화)에 다녀오면 아이폰 사파리의 마이크 입력이 끊김 상태로 남는다.
 * 말하기는 되는데 듣기만 무음이고, 그 앱을 닫아도 풀리지 않으며, Spotty 를 새로 열면 바로 풀린다 (11/04 실측).
 * 그래서 그런 앱으로 넘어갈 때 표시를 남기고, 돌아오면 페이지를 새로 연 뒤 복귀 흐름을 이어 간다.
 */
const RELOAD_ON_RETURN_KEY = 'vc.reloadOnReturn'
const RETURN_AFTER_RELOAD_KEY = 'vc.returnAfterReload'
function markReloadOnReturn() {
  try {
    sessionStorage.setItem(RELOAD_ON_RETURN_KEY, '1')
  } catch {
    /* 무시 */
  }
}
/** 이번 페이지가 "돌아와서 새로 연" 페이지인지 (모듈을 읽을 때 한 번만 판단) */
const RETURNING_AFTER_RELOAD = (() => {
  try {
    const returning =
      sessionStorage.getItem(RETURN_AFTER_RELOAD_KEY) === '1' || sessionStorage.getItem(RELOAD_ON_RETURN_KEY) === '1'
    // 카카오맵으로 갔다가 아이폰이 앱을 정리해 새로 열린 경우에도 표시가 남아 있다 → 돌아온 페이지로 보고 표시 정리
    sessionStorage.removeItem(RELOAD_ON_RETURN_KEY)
    if (returning) sessionStorage.setItem(RETURN_AFTER_RELOAD_KEY, '1')
    return returning
  } catch {
    return false
  }
})()

function readPendingRoute(): PendingRoute | null {
  try {
    const raw = localStorage.getItem(PENDING_ROUTE_KEY)
    return raw ? (JSON.parse(raw) as PendingRoute) : null
  } catch {
    return null
  }
}

function writePendingRoute(value: PendingRoute | null) {
  try {
    if (!value) localStorage.removeItem(PENDING_ROUTE_KEY)
    else localStorage.setItem(PENDING_ROUTE_KEY, JSON.stringify(value))
  } catch {
    /* ignore storage error */
  }
}

function hasFeedbackToday(lotId: string): boolean {
  try {
    const raw = localStorage.getItem('vc.feedback')
    if (!raw) return false
    const log = JSON.parse(raw) as { lotId: string; liked: boolean; at: string }[]
    const today = new Date().toDateString()
    return log.some((f) => f.lotId === lotId && new Date(f.at).toDateString() === today)
  } catch {
    return false
  }
}

/** 기기 시간대 기준 오늘 날짜(YYYY-MM-DD). toISOString 은 UTC 라 한국에서 오전 9시 전에는 하루 어긋난다. */
function localDateString(): string {
  const d = new Date()
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`
}

function formatDistance(m: number): string {
  return m >= 1000 ? `${(m / 1000).toFixed(1)}km` : `${m}m`
}

/** 음성용 거리. 아이폰은 "350m"를 "엠"으로 읽어서 단위를 한글로 쓴다. */
function formatDistanceSpoken(m: number): string {
  return m >= 1000 ? `${(m / 1000).toFixed(1)}킬로미터` : `${m}미터`
}

function formatFee(fee: number, feeUnknown = false, freeBaseMinutes = 0): string {
  if (feeUnknown) return '요금 정보 없음'
  if (fee === 0 && freeBaseMinutes > 0) return `첫 ${freeBaseMinutes}분 무료`
  return fee === 0 ? '무료' : `${fee.toLocaleString('ko-KR')}원`
}

/** "시간당 ○○" 문구. 요금 정보 없음·첫 N분 무료에는 '시간당'을 붙이지 않는다. */
function feePerHourText(fee: number, feeUnknown = false, freeBaseMinutes = 0): string {
  if (feeUnknown || (fee === 0 && freeBaseMinutes > 0)) {
    return formatFee(fee, feeUnknown, freeBaseMinutes)
  }
  return `시간당 ${formatFee(fee)}`
}

function formatTimeHHMM(iso: string): { h: number; m: number; hhmm: string } {
  const d = new Date(iso)
  const h = d.getHours()
  const m = d.getMinutes()
  const hhmm = `${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}`
  return { h, m, hhmm }
}

/** 카카오 검색으로만 찾은 곳(요금·운영시간 정보 없음)은 이름·거리·주소만 보여 준다. "미확인"·"정보 없음"이 오류처럼 보이기 때문. */
function basicInfoOnly(lot: { isNearbyKakao?: boolean; feeUnknown?: boolean }): boolean {
  return Boolean(lot.isNearbyKakao || lot.feeUnknown)
}

type LotQuestionKind = 'fee' | 'space' | 'hours' | 'distance' | 'address'

/**
 * 결과·지도 화면에서 번호를 고르기 전에 묻는 질문("요금 얼마야?", "몇 자리 남았어?", "몇 시까지 해?")을 알아본다.
 * 새로 찾아 달라는 말(찾아/검색/근처/다른)이 섞이면 질문이 아니라 새 검색으로 본다.
 */
function detectLotQuestion(text: string): LotQuestionKind[] {
  if (/찾아|검색|근처|주변|다른\s*(데|곳|주차장)|딴\s*(데|곳)/.test(text)) return []
  const kinds: LotQuestionKind[] = []
  if (/요금|얼마(?!나)|주차비|가격|비용|무료/.test(text)) kinds.push('fee')   // '얼마나 멀어'는 요금이 아님
  if (/몇\s*(대|자리|면)|빈\s*자리|자리\s*(있|남|없)|남은\s*자리|만차|여유/.test(text)) kinds.push('space')
  if (/몇\s*시|운영\s*시간|영업|24\s*시간|열려|열었|문\s*닫|언제까지|지금\s*(해|하|돼|되)/.test(text)) kinds.push('hours')
  if (/거리|얼마나\s*(멀|걸|가)|멀어|멀지|가까워|몇\s*(미터|키로|분\s*걸)/.test(text)) kinds.push('distance')
  if (/주소|어디\s*(야|에\s*있|있어)|위치/.test(text)) kinds.push('address')
  return kinds
}

function spokenHours(lot: RankedLot): string {
  if (lot.open24h) return '24시간 운영해요'
  if (lot.isNearbyKakao || !lot.openTime || !lot.closeTime || (lot.openTime === '0000' && lot.closeTime === '0000')) {
    return '운영시간 정보가 없어요'
  }
  const hm = (t: string) => {
    const h = Number(t.slice(0, 2))
    const m = Number(t.slice(2, 4))
    return m ? `${h}시 ${m}분` : `${h}시`
  }
  return `${lot.openNow ? '지금 운영 중이고' : '지금은 운영 시간이 아니고'} ${hm(lot.openTime)}부터 ${hm(lot.closeTime)}까지예요`
}

/** 질문 종류마다 한 주차장에 대한 짧은 답 */
function answerLotQuestion(lot: RankedLot, kinds: LotQuestionKind[]): string {
  const parts: string[] = []
  for (const k of kinds) {
    if (k === 'fee') {
      if (lot.feeUnknown) {
        parts.push('요금 정보가 없어요')
      } else {
        const fee = feePerHourText(lot.feePerHour, false, lot.freeBaseMinutes)
        const code = fee.charCodeAt(fee.length - 1) - 0xac00
        parts.push(`${fee}${code >= 0 && code < 11172 && code % 28 !== 0 ? '이에요' : '예요'}`)   // 원이에요 / 무료예요
      }
    } else if (k === 'space') {
      if (lot.realtimeFresh && lot.realtime) {
        const { h, m } = formatTimeHHMM(lot.realtime.updatedAt)
        parts.push(`${h}시 ${m}분 기준 ${lot.realtime.available}면 비어 있어요`)
      } else {
        parts.push('실시간 빈자리 정보가 없어요')
      }
    } else if (k === 'hours') {
      parts.push(spokenHours(lot))
    } else if (k === 'distance') {
      parts.push(`${formatDistanceSpoken(lot.distanceM)} 거리예요`)
    } else if (k === 'address') {
      parts.push(lot.address ? `${lot.address}에 있어요` : '주소 정보가 없어요')
    }
  }
  return parts.join(', ')
}

function formatOperatingStatus(lot: RankedLot): string {
  if (lot.open24h) return '24시간 운영'
  if (
    lot.isNearbyKakao ||
    !lot.openTime ||
    !lot.closeTime ||
    (lot.openTime === '0000' && (lot.closeTime === '0000' || lot.closeTime === '2400'))
  ) {
    return '운영시간 정보 없음'
  }
  const openFormatted = `${lot.openTime.slice(0, 2)}:${lot.openTime.slice(2, 4)}`
  const closeFormatted = `${lot.closeTime.slice(0, 2)}:${lot.closeTime.slice(2, 4)}`
  return `${lot.openNow ? '운영 중' : '운영 종료'} (${openFormatted}~${closeFormatted})`
}

function resolveEffectiveDark(theme: ThemeSetting): boolean {
  if (theme === 'dark') return true
  if (theme === 'light') return false
  const hour = new Date().getHours()
  return hour >= 18 || hour < 7
}

// 깔끔한 기하학 SVG 아이콘 모음 (이모지 금지)
function MicIcon({ size = 28 }: { size?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <rect x="9" y="2" width="6" height="12" rx="3" />
      <path d="M5 10v1a7 7 0 0 0 14 0v-1" />
      <line x1="12" y1="18" x2="12" y2="22" />
      <line x1="8" y1="22" x2="16" y2="22" />
    </svg>
  )
}

function ParkingIcon({ size = 22 }: { size?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.1" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <rect x="3" y="3" width="18" height="18" rx="4" />
      <path d="M9 17V7h4a3 3 0 0 1 0 6H9" />
    </svg>
  )
}

function UserIcon({ size = 22 }: { size?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.1" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d="M20 21v-2a4 4 0 0 0-4-4H8a4 4 0 0 0-4 4v2" />
      <circle cx="12" cy="7" r="4" />
    </svg>
  )
}

function SettingsIcon({ size = 22 }: { size?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.1" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <circle cx="12" cy="12" r="3" />
      <path d="M19.4 15a1.65 1.65 0 0 0 .33 1.82l.06.06a2 2 0 1 1-2.83 2.83l-.06-.06a1.65 1.65 0 0 0-1.82-.33 1.65 1.65 0 0 0-1 1.51V21a2 2 0 1 1-4 0v-.09A1.65 1.65 0 0 0 9 19.4a1.65 1.65 0 0 0-1.82.33l-.06.06a2 2 0 1 1-2.83-2.83l.06-.06a1.65 1.65 0 0 0 .33-1.82 1.65 1.65 0 0 0-1.51-1H3a2 2 0 1 1 0-4h.09A1.65 1.65 0 0 0 4.6 9a1.65 1.65 0 0 0-.33-1.82l-.06-.06a2 2 0 1 1 2.83-2.83l.06.06a1.65 1.65 0 0 0 1.82.33H9a1.65 1.65 0 0 0 1-1.51V3a2 2 0 1 1 4 0v.09a1.65 1.65 0 0 0 1 1.51 1.65 1.65 0 0 0 1.82-.33l.06-.06a2 2 0 1 1 2.83 2.83l-.06.06a1.65 1.65 0 0 0-.33 1.82V9a1.65 1.65 0 0 0 1.51 1H21a2 2 0 1 1 0 4h-.09a1.65 1.65 0 0 0-1.51 1z" />
    </svg>
  )
}

function ArrowBackIcon({ size = 22 }: { size?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <line x1="19" y1="12" x2="5" y2="12" />
      <polyline points="12 19 5 12 12 5" />
    </svg>
  )
}

function NavArrowIcon({ size = 20 }: { size?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <polygon points="3 11 22 2 13 21 11 13 3 11" />
    </svg>
  )
}

function CloseIcon({ size = 20 }: { size?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <line x1="18" y1="6" x2="6" y2="18" />
      <line x1="6" y1="6" x2="18" y2="18" />
    </svg>
  )
}

function SpinnerIcon({ size = 20 }: { size?: number }) {
  return (
    <svg className="spinner-icon" width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" aria-hidden="true">
      <path d="M21 12a9 9 0 1 1-6.219-8.56" />
    </svg>
  )
}

function PhoneIcon({ size = 16 }: { size?: number }) {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="2"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      <path d="M22 16.92v3a2 2 0 0 1-2.18 2 19.79 19.79 0 0 1-8.63-3.07 19.5 19.5 0 0 1-6-6 19.79 19.79 0 0 1-3.07-8.67A2 2 0 0 1 4.11 2h3a2 2 0 0 1 2 1.72 12.84 12.84 0 0 0 .7 2.81 2 2 0 0 1-.45 2.11L8.09 9.91a16 16 0 0 0 6 6l1.27-1.27a2 2 0 0 1 2.11-.45 12.84 12.84 0 0 0 2.81.7A2 2 0 0 1 22 16.92z" />
    </svg>
  )
}

function InfoIcon({ size = 16 }: { size?: number }) {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="2"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      <circle cx="12" cy="12" r="10" />
      <line x1="12" y1="16" x2="12" y2="12" />
      <line x1="12" y1="8" x2="12.01" y2="8" />
    </svg>
  )
}

const EXAMPLE_CHIPS_INITIAL = [
  '강남역 근처 공영주차장 찾아줘',
  '역삼역 근처 시간당 3천원 이하 주차장',
  '대구 동성로 근처 주차장 찾아줘',
]

const EXAMPLE_CHIPS_FOLLOWUP = [
  '응 빈자리 알려줘',
  '1번으로 안내해줘',
]

const EXAMPLE_CHIPS_RETRY = [
  '응 다른 데 찾아줘',
  '아니 도착했어',
]

export default function App() {
  const [settings, setSettingsState] = useState<Settings>(() => getSettings())
  const [favorites, setFavorites] = useState<Favorite[]>(() => getFavorites())
  const [notiStatus, setNotiStatus] = useState<NotificationStatus>(() => getNotificationStatus())
  const [screen, setScreen] = useState<ScreenId>('home')
  const [mapReturnScreen, setMapReturnScreen] = useState<'results' | 'my'>('results')
  const screenRef = useRef<ScreenId>(screen)
  screenRef.current = screen
  const [furMode, setFurMode] = useState<FurBallMode>('idle')

  const [origin, setOrigin] = useState<GeoPoint>(DEFAULT_ORIGIN)
  const [userLocation, setUserLocation] = useState<GeoPoint | null>(null)
  const firstInteractionDoneRef = useRef(false)
  const disableMicLevelRef = useRef(false)

  const [transcript, setTranscript] = useState<string>('')
  const [statusMessage, setStatusMessage] = useState<string>('')
  const [spokenText, setSpokenText] = useState<string>('')

  const [searchResult, setSearchResult] = useState<SearchResult | null>(null)
  const searchResultRef = useRef<SearchResult | null>(null)
  searchResultRef.current = searchResult
  const [selectedLotIndex, setSelectedLotIndex] = useState<number>(0)
  const selectedLotIndexRef = useRef<number>(0)
  selectedLotIndexRef.current = selectedLotIndex
  const [lastVisitedLotId, setLastVisitedLotId] = useState<string | null>(null)
  const [feedbackOverrideLot, setFeedbackOverrideLot] = useState<{ id: string; name: string } | null>(null)
  const [retryPrompt, setRetryPrompt] = useState<PendingRoute | null>(null)
  const retryPromptRef = useRef<PendingRoute | null>(null)
  retryPromptRef.current = retryPrompt
  const retrySilenceTimerRef = useRef<number | null>(null)
  const followupSilenceTimerRef = useRef<number | null>(null)

  const [textSheetOpen, setTextSheetOpen] = useState<boolean>(false)
  const textSheetOpenRef = useRef<boolean>(false)
  textSheetOpenRef.current = textSheetOpen
  const [textSheetContext, setTextSheetContext] = useState<ListenContext>('initial')
  const [textDraft, setTextDraft] = useState<string>('')

  const [confirmClearOpen, setConfirmClearOpen] = useState<boolean>(false)
  // MY 저장 목록 탭: 왼쪽 가게, 오른쪽 주차장 (가게는 lotId 가 'store-' 로 시작)
  const [myFavTab, setMyFavTab] = useState<'store' | 'lot'>('lot')
  // "마지막으로 안내한 ○○ 근처 / 지금 위치 근처" 질문 중이면 그 주차장 이름 (버튼으로도 고를 수 있게)
  const [searchBasePrompt, setSearchBasePrompt] = useState<string | null>(null)

  // 복귀 후 새로 연 페이지에서 미뤄 둔 모델 불러오기: 3분이 지나고, 듣기·말하기·생각 중이 아닐 때 시작
  const furModeForModelRef = useRef<string>('idle')
  useEffect(() => {
    furModeForModelRef.current = furMode
  }, [furMode])
  useEffect(() => {
    if (!isModelLoadDeferred()) return
    const startedAt = Date.now()
    const timer = window.setInterval(() => {
      if (!isModelLoadDeferred()) {
        window.clearInterval(timer)
        return
      }
      if (Date.now() - startedAt < 3 * 60 * 1000) return
      if (furModeForModelRef.current !== 'idle') return
      vlog('조용해짐 → 미뤄 둔 모델 불러오기')
      resumeDeferredModelLoad()
      window.clearInterval(timer)
    }, 15000)
    return () => window.clearInterval(timer)
  }, [])
  const [pcLocationConfirmOpen, setPcLocationConfirmOpen] = useState<boolean>(false)
  const [devMode, setDevModeState] = useState<boolean>(() => getDevMode())
  const [userSession, setUserSession] = useState<UserSession>({ loggedIn: false })
  const [toastMsg, setToastMsg] = useState<string | null>(null)
  const [myVisibleCount, setMyVisibleCount] = useState<number>(5)
  const [pendingAreaSearch, setPendingAreaSearch] = useState<string | null>(null)
  // 테스트용: 폰에서 최신 빌드인지, 음성이 어느 단계에서 끊기는지 화면 맨 아래에 작게 표시 (테스트 후 제거)
  const [debugLine, setDebugLine] = useState('')
  const [voiceLogView, setVoiceLogView] = useState<string[]>([])
  const devTapRef = useRef<number[]>([])
  const lastMicStopAtRef = useRef<number>(0)
  // 개발자 모드에서만 음성 이벤트 기록을 0.5초마다 화면에 반영
  useEffect(() => {
    if (!devMode) return
    const timer = window.setInterval(() => setVoiceLogView(getVoiceLog()), 500)
    return () => window.clearInterval(timer)
  }, [devMode])
  const [isMapNavigating, setIsMapNavigating] = useState<boolean>(false)
  const [naviPanelOpen, setNaviPanelOpen] = useState<boolean>(true)
  const [kakaoNaviIframeUrl, setKakaoNaviIframeUrl] = useState<string | null>(null)

  const [furLevel, setFurLevel] = useState<number>(0)
  const micLevelObjRef = useRef<MicLevel | null>(null)
  const stopListenRef = useRef<(() => void) | null>(null)

  // 온디바이스 LLM 모델 상태 및 결과 출처 ('llm' | 'rule')
  const [lastQuerySource, setLastQuerySource] = useState<QuerySource | null>(null)
  const [lastQueryLatencyMs, setLastQueryLatencyMs] = useState<number | null>(null)
  const [lastRuleReason, setLastRuleReason] = useState<RuleReason | undefined>(undefined)
  const [highlightMic, setHighlightMic] = useState<boolean>(false)
  const [highlightNaviBtn, setHighlightNaviBtn] = useState<boolean>(false)
  const [showModelUpdateModal, setShowModelUpdateModal] = useState<boolean>(false)
  const [recentLogs, setRecentLogs] = useState<RecentQueryLog[]>(() => getRecentQueryLogs())
  const [llmStatus, setLlmStatus] = useState<LlmStatus>(() => getLlmStatus())
  const [llmStats, setLlmStats] = useState<LlmStats>(() => getLlmStats())
  const [llmBackendPref, setLlmBackendPrefState] = useState<BackendPref>(() => getLlmBackendPref())
  const [benchReport, setBenchReport] = useState<BenchmarkReport | null>(null)
  const [benchRunning, setBenchRunning] = useState<boolean>(false)
  const [benchProgress, setBenchProgress] = useState<{ done: number; total: number } | null>(null)

  useEffect(() => {
    const unsub = subscribeLlmStatus((st) => {
      setLlmStatus(st)
      setLlmStats(getLlmStats())
      setLlmBackendPrefState(st.backendPref ?? getLlmBackendPref())
    })
    return () => unsub()
  }, [])
  const stopSpeakRef = useRef<(() => void) | null>(null)
  // startVoiceListen 은 한 번 만들어 두고 계속 쓰므로, 인식이 끝났을 때는 항상 '최신' 대화 처리 함수를 불러야 한다
  const handleUtteranceRef = useRef<(text: string, ctx: ListenContext) => void>(() => {})
  // 음성 듣기 세대 번호: 새로 듣기 시작하거나 멈추면 올라가서, 예전 인식의 자동 재시작을 막는다
  const listenGenRef = useRef(0)
  // 길안내 중(카카오내비가 앞에 있는 동안) 계속 듣기
  const isNavigatingRef = useRef(false)
  // 길안내 중 "다른 주차장 찾아줘"/"도착했어"를 들었을 때, 우리 앱으로 돌아오면 처리할 일
  const altRequestRef = useRef<'alt' | 'arrived' | null>(null)
  const startNavRef = useRef<(mode: 'auto' | 'manual', customDest?: { name: string; lat: number; lng: number }) => void>(() => {})
  const altSearchRef = useRef<() => void>(() => {})
  const storeChoiceAttemptRef = useRef<number>(0)
  const searchBaseAttemptRef = useRef<number>(0)
  // 다른 앱에서 돌아온 시각. 돌아온 뒤 몇 분 동안은 다른 앱이 마이크를 쥐고 있을 수 있다 (11/04 실측: 약 5분 뒤에야 정상)
  // 직전 듣기가 "켜졌는데 소리 0"으로 끝났는지 (다음 터치에서 마이크 깨우기 시도)
  const lastListenSilentRef = useRef<boolean>(false)
  const lastReturnFromAppAtRef = useRef<number>(RETURNING_AFTER_RELOAD ? Date.now() : 0)   // 새로 연 복귀 페이지도 "방금 돌아옴"으로
  const lastSearchBaseLotRef = useRef<{ id: string; name: string; lat: number; lng: number } | null>(null)
  const lastVisitedLotRef = useRef<{ id: string; name: string; lat: number; lng: number } | null>(null)
  const rafLevelSyncRef = useRef<number>(0)
  const pulseValueRef = useRef<number>(0)

  // 말할 때 단어마다 1로 올렸다 감쇠하는 pulse 루프
  useEffect(() => {
    if (furMode !== 'speaking') {
      pulseValueRef.current = 0
      return
    }
    let raf = 0
    let last = performance.now()
    const decayLoop = (now: number) => {
      const dt = Math.min(0.05, (now - last) / 1000)
      last = now
      if (pulseValueRef.current > 0) {
        pulseValueRef.current = Math.max(0, pulseValueRef.current - dt * 3.8)
        setFurLevel(pulseValueRef.current)
      }
      raf = requestAnimationFrame(decayLoop)
    }
    raf = requestAnimationFrame(decayLoop)
    return () => cancelAnimationFrame(raf)
  }, [furMode])

  const showToast = useCallback((msg: string) => {
    setToastMsg(msg)
    setTimeout(() => {
      setToastMsg((prev) => (prev === msg ? null : prev))
    }, 2400)
  }, [])

  // 테마 동기화 (자동 = 18시~7시 야간)
  useEffect(() => {
    const apply = () => {
      const isDark = resolveEffectiveDark(settings.theme)
      document.documentElement.classList.toggle('dark', isDark)
    }
    apply()
    const timer = setInterval(apply, 60000)
    return () => clearInterval(timer)
  }, [settings.theme])

  const updateSettings = (patch: Partial<Settings>) => {
    setSettingsState((prev) => {
      const next = { ...prev, ...patch }
      saveSettings(next)
      return next
    })
  }

  // 음성/마이크 정리 함수
  const stopAllVoice = useCallback(() => {
    listenGenRef.current += 1
    if (followupSilenceTimerRef.current !== null) {
      window.clearTimeout(followupSilenceTimerRef.current)
      followupSilenceTimerRef.current = null
    }
    cancelAnimationFrame(rafLevelSyncRef.current)
    stopListenRef.current?.()
    stopListenRef.current = null
    micLevelObjRef.current?.stop()
    micLevelObjRef.current = null
    stopSpeakRef.current?.()
    stopSpeakRef.current = null
    pulseValueRef.current = 0
    setFurLevel(0)
  }, [])

  useEffect(() => {
    return () => stopAllVoice()
  }, [stopAllVoice])

  // 첫 마이크 탭에서 위치 요청(실패 시 강남역), 화면 꺼짐 방지 시작, 알림 권한 사전 획득
  const ensureFirstInteraction = useCallback((opts?: { skipSpeechUnlock?: boolean }) => {
    if (firstInteractionDoneRef.current) return
    firstInteractionDoneRef.current = true
    if (!opts?.skipSpeechUnlock) unlockSpeech()
    keepScreenOn()
    void requestNotificationPermissionEarly()
    if ('geolocation' in navigator) {
      navigator.geolocation.getCurrentPosition(
        (pos) => {
          const loc = { lat: pos.coords.latitude, lng: pos.coords.longitude }
          setOrigin(loc)
          setUserLocation(loc)
        },
        () => {
          setOrigin(DEFAULT_ORIGIN)
          setUserLocation(null)
        },
        { timeout: 3500, maximumAge: 60000 },
      )
    }
  }, [])

  // 앱 진입 시에도 현위치 확인 시도 (실패 시 userLocation은 null 유지 → 지도에서 내 위치 점 숨김)
  useEffect(() => {
    if (!('geolocation' in navigator)) return
    navigator.geolocation.getCurrentPosition(
      (pos) => {
        const loc = { lat: pos.coords.latitude, lng: pos.coords.longitude }
        setOrigin(loc)
        setUserLocation(loc)
      },
      () => {
        setUserLocation(null)
      },
      { timeout: 3500, maximumAge: 60000 },
    )
  }, [])

  // 카카오 세션 및 즐겨찾기 동기화, ?auth=callback 및 ?dev=1 처리
  useEffect(() => {
    setDevModeState(getDevMode())

    const params = new URLSearchParams(window.location.search)
    const authStatus = params.get('auth')

    void (async () => {
      const session = await checkUserSession()
      setUserSession(session)

      if (authStatus === 'callback') {
        window.history.replaceState({}, '', window.location.pathname)
        if (session.loggedIn) {
          // 기기에 저장되어 있던 즐겨찾기들을 서버로 이관
          await migrateLocalFavoritesToServer()
          // 로그인 전 대기 중이던 즐겨찾기 항목이 있으면 서버 저장
          const pending = getPendingFavorite()
          if (pending) {
            await saveFavoriteUnified(pending.lot, pending.dest, true)
            clearPendingFavorite()
            showToast('저장했어요')
            // 로그인하고 돌아와 저장한 경우도 MY 의 저장 목록으로
            setMyFavTab(pending.lot.id.startsWith('store-') ? 'store' : 'lot')
            setScreen('my')
          } else {
            showToast('카카오 계정으로 로그인되었어요')
          }
        }
      } else if (authStatus === 'error') {
        window.history.replaceState({}, '', window.location.pathname)
        showToast('카카오 로그인이 취소되었거나 실패했어요')
      }

      // 최신 즐겨찾기 목록 불러오기
      const favs = await fetchFavoritesUnified(session.loggedIn)
      setFavorites(favs)
    })()
  }, [showToast])

  // AI 모델 첫 접속 시 다운로드 권유 모달
  useEffect(() => {
    try {
      const stats = getLlmStats()
      if (!stats.hasDownloaded) {
        const today = localDateString()
        const dismissed = getModelDismissedDate()
        if (dismissed !== today) {
          setShowModelUpdateModal(true)
        }
      }
    } catch {
      /* ignore */
    }
  }, [])

  // 모델 다운로드 완료 시 1초 뒤 모달 자동 닫힘
  useEffect(() => {
    if (showModelUpdateModal && llmStatus.ready) {
      const timer = window.setTimeout(() => {
        setShowModelUpdateModal(false)
      }, 1000)
      return () => window.clearTimeout(timer)
    }
  }, [showModelUpdateModal, llmStatus.ready])

  const clearRetrySilenceTimer = useCallback(() => {
    if (retrySilenceTimerRef.current !== null) {
      window.clearTimeout(retrySilenceTimerRef.current)
      retrySilenceTimerRef.current = null
    }
  }, [])

  const clearFollowupSilenceTimer = useCallback(() => {
    if (followupSilenceTimerRef.current !== null) {
      window.clearTimeout(followupSilenceTimerRef.current)
      followupSilenceTimerRef.current = null
    }
  }, [])

  const openSatisfactionForPending = useCallback(
    (pending: PendingRoute) => {
      if (pending.asked || hasFeedbackToday(pending.lotId)) return
      clearRetrySilenceTimer()
      stopAllVoice()
      setFurMode('idle')
      setTextSheetOpen(false)
      setRetryPrompt(null)
      writePendingRoute({ ...pending, asked: true })
      setFeedbackOverrideLot({ id: pending.lotId, name: pending.name })
      setScreen('satisfaction')
    },
    [clearRetrySilenceTimer, stopAllVoice],
  )

  // 말하기 전에 듣기를 멈춘다. 아이폰은 마이크가 켜진 채로 말하면 소리를 버리고,
  // 듣기가 끊기면 자동 다시 듣기가 켜져 또 막으므로 세대 번호도 올려 다시 듣기를 취소한다.
  const stopListeningForSpeech = useCallback(() => {
    if (!stopListenRef.current) return
    listenGenRef.current += 1
    if (followupSilenceTimerRef.current !== null) {
      window.clearTimeout(followupSilenceTimerRef.current)
      followupSilenceTimerRef.current = null
    }
    cancelAnimationFrame(rafLevelSyncRef.current)
    stopListenRef.current?.()
    stopListenRef.current = null
    micLevelObjRef.current?.stop()
    micLevelObjRef.current = null
  }, [])

  const speakMessage = useCallback(
    (text: string, onDone?: () => void) => {
      stopListeningForSpeech()
      stopSpeakRef.current?.()
      setSpokenText(text)
      setFurMode('speaking')
      const rate = settings.voiceRate === 'fast' ? 1.25 : 1.0
      let cancelled = false
      const stopFn = speak(text, {
        rate,
        onPulse: () => {
          if (cancelled) return
          pulseValueRef.current = 1
          setFurLevel(1)
        },
        onEnd: () => {
          stopSpeakRef.current = null
          pulseValueRef.current = 0
          setFurLevel(0)
          setFurMode('idle')
          if (!cancelled) onDone?.()
        },
      })
      stopSpeakRef.current = () => {
        cancelled = true
        stopFn()
      }
    },
    [settings.voiceRate, stopListeningForSpeech],
  )
  const speakMessageRef = useRef(speakMessage)
  useEffect(() => {
    speakMessageRef.current = speakMessage
  }, [speakMessage])

  // AI 모델 추론 대기 중 사용자 대기 시간을 가려주는 짧은 음성 ("찾아볼게요")
  const speakWaitPhrase = useCallback((): Promise<void> => {
    return new Promise((resolve) => {
      stopListeningForSpeech()
      stopSpeakRef.current?.()
      setFurMode('thinking')
      setStatusMessage('찾아볼게요…')
      const rate = settings.voiceRate === 'fast' ? 1.25 : 1.0
      let finished = false
      const finish = () => {
        if (!finished) {
          finished = true
          resolve()
        }
      }
      // 음성 엔진 지연 대비 안전 타임아웃
      const timer = window.setTimeout(finish, 2000)
      const stopFn = speak('찾아볼게요', {
        rate,
        onPulse: () => {
          setFurLevel(1)
        },
        onEnd: () => {
          window.clearTimeout(timer)
          setFurLevel(0)
          if (stopSpeakRef.current === stopper) stopSpeakRef.current = null   // 끝났으면 "말하는 중" 표시도 지운다
          finish()
        },
      })
      const stopper = () => {
        finish()
        stopFn()
      }
      stopSpeakRef.current = stopper
    })
  }, [settings.voiceRate, stopListeningForSpeech])

  // 음성 중단 (말하는 중 화면을 누르면 음성 중단)
  const interruptSpeaking = useCallback(() => {
    setHighlightMic(false)
    if (furMode === 'speaking' && stopSpeakRef.current) {
      stopSpeakRef.current()
    }
  }, [furMode])

  const startVoiceListen = useCallback(
    async (ctx: ListenContext, opts?: { silentPermissionError?: boolean; attempt?: number; handsFree?: boolean }) => {
      setHighlightMic(false)
      console.log(`[App] startVoiceListen 호출 ctx=${ctx}`, opts)
      vlog(`듣기 요청 ${ctx}${opts?.attempt ? ` 재시도${opts.attempt}` : ''}`)
      ensureFirstInteraction()
      stopAllVoice()
      const gen = listenGenRef.current
      setDebugLine(`듣기 시작: ${ctx}${opts?.attempt ? ` (재시도 ${opts.attempt})` : ''}`)
      const attempt = opts?.attempt ?? 0
      // 말이 없어 끊겨도 자연스럽게 이어지도록 자동으로 다시 듣는다 (길안내 중에는 계속)
      const maxAttempts =
        ctx === 'navigating'
          ? 100000
          : ctx === 'followup' || ctx === 'navconfirm' || ctx === 'storechoice' || ctx === 'searchbase'
            ? 2
            : 0
      let errored = false
      const restartIfWanted = () => {
        if (gen !== listenGenRef.current || attempt >= maxAttempts || textSheetOpenRef.current) return
        if (ctx === 'navigating' && !isNavigatingRef.current) return
        window.setTimeout(
          () => {
            if (gen !== listenGenRef.current) return
            if (ctx === 'navigating' && !isNavigatingRef.current) return
            console.log(`[App] ${ctx} 재청취 시도 (attempt=${attempt + 1})`)
            void startVoiceListen(ctx, { ...opts, silentPermissionError: true, attempt: attempt + 1 })
          },
          ctx === 'navigating' ? 800 : 300,
        )
      }

      if (!sttSupported()) {
        console.warn('[App] STT 미지원 브라우저')
        if (!opts?.silentPermissionError) {
          setTextSheetContext(ctx)
          setTextDraft('')
          setTextSheetOpen(true)
        }
        return
      }

      if ((ctx === 'initial' || ctx === 'retry') && screenRef.current !== 'results' && screenRef.current !== 'map') {
        setScreen('home')
      }
      setTranscript('')
      setFurMode('listening')

      // MicLevel 시작 (audio-capture 충돌 이력이 없을 때만)
      // 앱이 스스로 켠 듣기(자동 듣기)에서는 열지 않는다: 아이폰은 사용자가 누르지 않은 상태에서
      // 마이크를 두 곳(음성 인식 + 소리 크기)이 동시에 열면 음성 인식이 빈 소리만 받을 수 있다.
      const autoStarted = Boolean(opts?.silentPermissionError)
      vlog(autoStarted ? '자동 듣기 (털공 마이크 끔)' : '눌러서 듣기')
      // 11/03: 누른 듣기에서도 털공 마이크(MicLevel)를 열지 않는다. 개발자 모드를 끄면 아이폰이 마이크를 켜 놓고도
      // 소리를 안 넣어 주는 일이 반복됐다 → 마이크는 음성 인식 하나만 쓴다 (털공은 듣는 중 애니메이션만).
      const useMicLevel = false
      if (useMicLevel && !disableMicLevelRef.current && ctx !== 'navigating' && !autoStarted) {
        const mic = new MicLevel()
        micLevelObjRef.current = mic
        mic.start().then((ok) => {
          if (!ok) return
          const syncLevel = () => {
            if (!micLevelObjRef.current) return
            setFurLevel(micLevelObjRef.current.level)
            rafLevelSyncRef.current = requestAnimationFrame(syncLevel)
          }
          syncLevel()
        })
      }

      if ((ctx === 'followup' || ctx === 'storechoice' || ctx === 'searchbase') && attempt === 0) {
        clearFollowupSilenceTimer()
        followupSilenceTimerRef.current = window.setTimeout(() => {
          console.log(`[App] ${ctx} 무응답 -> 듣기 조용히 종료 (idle)`)
          vlog('15초 무응답 종료')
          followupSilenceTimerRef.current = null
          listenGenRef.current += 1
          cancelAnimationFrame(rafLevelSyncRef.current)
          stopListenRef.current?.()
          stopListenRef.current = null
          micLevelObjRef.current?.stop()
          micLevelObjRef.current = null
          setFurLevel(0)
          setFurMode('idle')
        }, 15000)
      }

      // 마이크는 켜졌는데 5초 동안 소리가 하나도 안 들어오면(아이폰이 소리를 안 넘겨줌) 기다리지 않고 바로 알린다.
      // 사용자는 계속 말하고 있는데 앱만 못 듣는 상황이라, 15초 조용히 기다리면 고장처럼 보인다.
      let noSoundTimer: number | null = null
      const clearNoSoundTimer = () => {
        if (noSoundTimer !== null) {
          window.clearTimeout(noSoundTimer)
          noSoundTimer = null
        }
      }
      // 손 안 대고 듣기(handsFree)는 한 번 못 들으면 마이크 버튼으로 넘긴다 (말로 "마이크를 눌러 말씀해 주세요").
      const handsFree = Boolean(opts?.handsFree)
      if ((!autoStarted || handsFree) && ctx !== 'navigating') {
        noSoundTimer = window.setTimeout(() => {
          noSoundTimer = null
          if (gen !== listenGenRef.current) return
          vlog(`5초 동안 소리 안 들어옴 → ${handsFree ? '마이크 누르기 안내(음성)' : '다시 누르기 안내'}`)
          clearFollowupSilenceTimer()
          listenGenRef.current += 1
          stopListenRef.current?.()
          stopListenRef.current = null
          setFurMode('idle')
          setHighlightMic(true)
          lastListenSilentRef.current = true
          const sinceReturnMs = Date.now() - lastReturnFromAppAtRef.current
          if (lastReturnFromAppAtRef.current > 0 && sinceReturnMs < 10 * 60 * 1000) {
            // 다른 앱(카카오맵)에서 돌아온 지 얼마 안 됐으면 그 앱이 아직 마이크를 쥐고 있을 가능성이 크다
            vlog(`돌아온 지 ${Math.round(sinceReturnMs / 1000)}초 → 다른 앱 마이크 점유 안내`)
            speakMessageRef.current('다른 앱이 아직 마이크를 쓰고 있어 잘 안 들려요. 화면의 버튼을 눌러 주세요.', () =>
              setHighlightMic(true),
            )
          } else if (handsFree) {
            speakMessageRef.current('마이크를 눌러 말씀해 주세요.', () => setHighlightMic(true))
          } else {
            showToast('잘 안 들렸어요. 다시 눌러 말씀해 주세요')
          }
        }, 5000)
      }

      let handledFinal = false
      stopListenRef.current = listen({
        // 말소리가 들리기 시작하면 무응답 종료 타이머를 끈다 (아이폰은 말이 끝나야 결과가 온다)
        onSpeechStart: () => {
          lastListenSilentRef.current = false
          clearNoSoundTimer()
          clearFollowupSilenceTimer()
        },
        onInterim: (t) => {
          clearNoSoundTimer()
          clearRetrySilenceTimer()
          clearFollowupSilenceTimer()
          setTranscript(t)
        },
        onFinal: (t) => {
          handledFinal = true
          clearNoSoundTimer()
          clearRetrySilenceTimer()
          clearFollowupSilenceTimer()
          setTranscript(t)
          cancelAnimationFrame(rafLevelSyncRef.current)
          micLevelObjRef.current?.stop()
          micLevelObjRef.current = null
          setFurLevel(0)
          console.log(`[App] handleUtteranceRef 호출 (ctx=${ctx}):`, t)
          handleUtteranceRef.current(t, ctx)
        },
        onError: (code) => {
          console.warn(`[App] listen onError 수신 (ctx=${ctx}, code=${code})`)
          clearNoSoundTimer()
          errored = true
          setDebugLine(`듣기 오류: ${code} (${ctx})`)
          if (
            code === 'no-speech' ||
            (ctx === 'navigating' && (code === 'aborted' || code === 'network' || code === 'audio-capture' || code === 'not-allowed'))
          ) {
            restartIfWanted()
          }
          cancelAnimationFrame(rafLevelSyncRef.current)
          micLevelObjRef.current?.stop()
          micLevelObjRef.current = null
          setFurLevel(0)

          // 음성 인식과 MicLevel 이 마이크를 다투면(audio-capture 오류) MicLevel 을 끄고 인식만 다시 시작
          if (code === 'audio-capture' && !disableMicLevelRef.current) {
            disableMicLevelRef.current = true
            stopListenRef.current?.()
            stopListenRef.current = null
            setTimeout(() => {
              startVoiceListen(ctx, opts)
            }, 150)
            return
          }

          setFurMode('idle')

          // retry 카드 상태에서 10분 이상 지났고 아무 말이 없으면 만족도 화면
          if (ctx === 'retry' && code === 'no-speech' && retryPromptRef.current && !textSheetOpenRef.current) {
            const pending = readPendingRoute() ?? retryPromptRef.current
            const elapsedMs = Date.now() - Date.parse(pending.startedAt)
            if (elapsedMs >= 10 * 60 * 1000 && !pending.asked && !hasFeedbackToday(pending.lotId)) {
              openSatisfactionForPending(pending)
              return
            }
          }

          if (
            !opts?.silentPermissionError &&
            (code === 'not-allowed' || code === 'service-not-allowed') &&
            (screenRef.current === 'home' || screenRef.current === 'results')
          ) {
            setTextSheetContext(ctx)
            setTextDraft('')
            setTextSheetOpen(true)
          }
        },
        onEnd: () => {
          console.log(`[App] listen onEnd 수신 (ctx=${ctx}, handledFinal=${handledFinal})`)
          clearNoSoundTimer()
          cancelAnimationFrame(rafLevelSyncRef.current)
          micLevelObjRef.current?.stop()
          micLevelObjRef.current = null
          setFurLevel(0)
          if (!handledFinal) {
            if (!errored) restartIfWanted()
            setFurMode((prev) => (prev === 'listening' ? 'idle' : prev))
            if (ctx === 'retry' && retryPromptRef.current && !textSheetOpenRef.current) {
              const pending = readPendingRoute() ?? retryPromptRef.current
              const elapsedMs = Date.now() - Date.parse(pending.startedAt)
              if (elapsedMs >= 10 * 60 * 1000 && !pending.asked && !hasFeedbackToday(pending.lotId)) {
                openSatisfactionForPending(pending)
              }
            }
          }
        },
      })
    },
    [clearFollowupSilenceTimer, clearRetrySilenceTimer, ensureFirstInteraction, openSatisfactionForPending, showToast, stopAllVoice],
  )

  /**
   * 마이크 버튼을 사람이 눌렀을 때.
   * 털공이 말하는 도중이면 듣기를 시작하지 않고 말만 멈춘다. 아이폰은 음성을 끊은 그 터치로 시작한 인식에는
   * 마이크를 내주지 않아(상단 주황 불이 안 켜짐) "1번으로 안내해줘"가 묻혔다 — 바로 시작·0.4초 뒤 시작 둘 다 실패(11/02~03).
   * 말이 끝난 뒤의 터치는 항상 됐으므로, 한 번 더 누르게 한다.
   */
  const handleMicTap = useCallback(
    (ctx: ListenContext) => {
      // 브라우저의 speechSynthesis.speaking 은 보지 않는다: 아이폰은 카카오맵 등 다른 앱이 음성을 쓰고 돌아오면
      // 말이 끝났는데도 speaking 이 true 로 남는 경우가 있어, 누를 때마다 "말을 멈췄어요"만 반복될 수 있다.
      // 우리 앱이 실제로 말하는 중(furMode === 'speaking' 이고 멈춤 함수가 있음)일 때만 멈춘다.
      // 카카오맵에서 돌아와 새로 연 페이지의 첫 터치 (11/04 실측):
      // - 새로 연 직후에는 터치 전이라 복귀 질문 음성이 안 나온다.
      // - 첫 터치에서 바로 듣기(음성 잠금 해제와 겹침), 먼저 말하고 자동 듣기 둘 다 무음. 두 번째 터치부터 정상.
      // 그래서 첫 터치는 질문을 들려주는 데 쓰고(이게 음성 잠금 해제), 바로 "마이크를 눌러 대답해 주세요"로 두 번째 터치를 받는다.
      // 그 뒤로는 다시 손 없이 이어진다. (일반적으로 앱을 처음 켠 경우는 기존대로 첫 터치에 바로 듣기)
      if (RETURNING_AFTER_RELOAD && !firstInteractionDoneRef.current) {
        // 새로 연 페이지 첫 터치 (11/04 실측 정리):
        //  - 첫 터치에 듣기(잠금 해제와 함께든 아니든) → 무음. 먼저 말하고 자동 듣기 → 무음. 말하고 난 뒤 "터치로" 듣기 → 정상.
        //  - 첫 터치에 말하기 잠금 해제를 건너뛰면 그 뒤 안내 음성이 전부 안 나온다 (11:46).
        //  → 첫 터치: 잠금 해제 + 짧은 안내만. 두 번째 터치부터 듣기 (그 뒤로는 손 없이).
        stopAllVoice()
        ensureFirstInteraction()
        const retry = retryPromptRef.current
        vlog('새로 연 뒤 첫 터치 → 음성 준비 + 안내, 다음 터치에서 듣기')
        speakMessage(
          retry ? '네, 마이크를 한 번 더 누르고 말씀해 주세요.' : '마이크를 한 번 더 누르고 말씀해 주세요.',
          () => setHighlightMic(true),
        )
        return
      }
      const now = Date.now()
      const secondTap = now - lastMicStopAtRef.current < 3000   // 방금 말을 멈춘 뒤 다시 누름 → 무조건 듣기
      const ttsBusy = !secondTap && stopSpeakRef.current !== null
      vlog(`마이크 버튼 누름 (${ttsBusy ? '말하는 중 → 말만 멈춤' : secondTap ? '다시 누름 → 듣기 시작' : '듣기 시작'})`)
      if (ttsBusy) {
        lastMicStopAtRef.current = now
        stopAllVoice()
        setFurMode('idle')
        setHighlightMic(true)
        showToast('말을 멈췄어요. 다시 눌러 말씀해 주세요')
        return
      }
      lastMicStopAtRef.current = 0
      setHighlightMic(false)
      // 다른 앱에서 돌아온 지 10분 안일 때만 (평소에 사용자가 그냥 말을 안 해서 무음이었던 경우엔 하지 않는다:
      // getUserMedia 는 처음 쓸 때 마이크 권한 창이 따로 뜰 수 있고, 인식 시작이 터치 직후에서 밀린다)
      const recentlyReturned =
        lastReturnFromAppAtRef.current > 0 && Date.now() - lastReturnFromAppAtRef.current < 10 * 60 * 1000
      if (lastListenSilentRef.current && recentlyReturned && navigator.mediaDevices?.getUserMedia) {
        // 실험(11/04): 카카오맵 길안내에 다녀온 뒤 듣기가 계속 무음일 때, 이 터치로 마이크 장치를 직접 열어
        // 아이폰 소리 장치를 우리 쪽으로 다시 가져오게 해 본다. 열자마자 닫고(인식과 겹치지 않게) 바로 듣기.
        lastListenSilentRef.current = false
        vlog('직전 듣기 무음 → 마이크 깨우기 시도')
        navigator.mediaDevices
          .getUserMedia({ audio: true })
          .then((stream) => {
            stream.getTracks().forEach((t) => t.stop())
            vlog('마이크 깨우기: 열기 성공')
          })
          .catch((err: unknown) => {
            vlog(`마이크 깨우기: 실패 ${(err as { name?: string })?.name ?? ''}`)
          })
          .finally(() => {
            void startVoiceListen(ctx)
          })
        return
      }
      void startVoiceListen(ctx)
    },
    [ensureFirstInteraction, showToast, speakMessage, startVoiceListen, stopAllVoice],
  )

  const startRetryFlow = useCallback(
    (pending: PendingRoute) => {
      clearRetrySilenceTimer()
      setRetryPrompt(pending)
      setTextSheetOpen(false)
      setScreen('home')
      console.log('[App] 복귀 흐름 시작 (retryPrompt):', pending.name)
      // 돌아오자마자 "어디 근처로 다른 주차장을 찾을까요?"를 바로 묻는다 (11/04 사용자 요청: 한 단계 줄이기).
      // 새로 연 페이지는 터치 전이라 음성이 막힐 수 있어, 카드 글자와 버튼([○○ 근처][지금 위치 근처][도착했어요])이 같은 질문을 보여 준다.
      if (pending.lat && pending.lng) {
        lastSearchBaseLotRef.current = { id: pending.lotId, name: pending.name, lat: pending.lat, lng: pending.lng }
      }
      // 돌아오자마자 마이크 버튼을 깜빡여 "여기를 누르면 된다"를 보여 준다 (음성이 막혀도 바로 보이게)
      setHighlightMic(true)
      const promptText = `${pending.name}으로 안내 중이에요. 다른 주차장을 찾을까요? ${pending.name} 근처, 지금 위치 근처 중에 말씀해 주세요.`
      if (RETURNING_AFTER_RELOAD && !firstInteractionDoneRef.current) {
        // 새로 연 페이지는 터치 전에 말하면 소리 없이 "말하는 중"으로만 남아, 첫 마이크 터치가 "말을 멈췄어요"로 낭비된다 (11/04 실측)
        vlog('새로 연 페이지: 터치 전이라 질문은 화면으로만')
      } else {
        speakMessage(promptText, () => {
          if (retryPromptRef.current && !textSheetOpenRef.current) setHighlightMic(true)
        })
      }

      // 10분 이상 지났고 위 카드에서 아무 말이 없으면 만족도 화면으로 전환
      const elapsedMs = Date.now() - Date.parse(pending.startedAt)
      if (elapsedMs >= 10 * 60 * 1000 && !pending.asked && !hasFeedbackToday(pending.lotId)) {
        retrySilenceTimerRef.current = window.setTimeout(() => {
          if (retryPromptRef.current && !textSheetOpenRef.current) {
            const latest = readPendingRoute() ?? pending
            openSatisfactionForPending(latest)
          }
        }, 5000)
      }
    },
    [clearRetrySilenceTimer, openSatisfactionForPending, speakMessage],
  )

  // 길안내 시작 후 알림 클릭으로 복귀하거나 앱이 다시 보일 때(visibilitychange):
  // - 30분 이내면 홈 대신 "{이름}으로 안내 중이에요. 다른 주차장 찾을까요?" 카드를 띄우고 음성 듣기 시작
  // - 10분 이상 지났고 카드에서 아무 말이 없거나 30분이 넘었으면 만족도 화면 (이미 물어본 주차장 제외)
  useEffect(() => {
    let lastReturnAt = 0
    const triggerReturnFlow = () => {
      // 알림 클릭(포커스)과 visibilitychange 가 연달아 와도 한 번만 처리
      if (Date.now() - lastReturnAt < 1500) return
      lastReturnAt = Date.now()
      void closeNavNotification()
      setIsMapNavigating(false)
      setNaviPanelOpen(true)
      setKakaoNaviIframeUrl(null)
      isNavigatingRef.current = false
      stopAllVoice()
      const pending = readPendingRoute()
      // 길안내 중 "다른 주차장 찾아줘"/"도착했어"를 이미 말했다면 되묻지 않고 바로 처리
      const req = altRequestRef.current
      if (req) {
        altRequestRef.current = null
        if (req === 'arrived') {
          if (pending) openSatisfactionForPending(pending)
          return
        }
        altSearchRef.current()
        return
      }
      if (!pending) return
      const elapsedMs = Date.now() - Date.parse(pending.startedAt)
      if (elapsedMs > 30 * 60 * 1000) {
        if (!pending.asked && !hasFeedbackToday(pending.lotId)) {
          openSatisfactionForPending(pending)
        }
        return
      }
      startRetryFlow(pending)
    }
    const handleVisibilityReturn = () => {
      if (document.visibilityState === 'visible') {
        let needReload = false
        try {
          needReload = sessionStorage.getItem(RELOAD_ON_RETURN_KEY) === '1'
          if (needReload) {
            sessionStorage.removeItem(RELOAD_ON_RETURN_KEY)
            sessionStorage.setItem(RETURN_AFTER_RELOAD_KEY, '1')
          }
        } catch {
          needReload = false
        }
        if (needReload) {
          vlog('소리 쓰는 앱에서 돌아옴 → 마이크를 되살리려고 새로 열기')
          window.location.reload()
          return
        }
        lastReturnFromAppAtRef.current = Date.now()
      }
      if (document.visibilityState !== 'visible') {
        // 다른 앱으로 넘어갈 때 켜져 있던 인식·음성을 끊어 둔다 (돌아왔을 때 마이크가 꼬이지 않게)
        vlog('앱이 뒤로 감 → 듣기·말하기 정리')
        stopAllVoice()
        setFurMode((prev) => (prev === 'listening' || prev === 'speaking' ? 'idle' : prev))
        return
      }
      // 다른 앱(카카오맵 음성 안내)에서 돌아오면 사파리 음성 상태가 "말하는 중"으로 남는 경우가 있어 먼저 비운다
      try {
        if (typeof speechSynthesis !== 'undefined' && !stopSpeakRef.current) speechSynthesis.cancel()
      } catch {
        /* 무시 */
      }
      triggerReturnFlow()
    }
    // 서비스 워커가 알림 클릭을 전달: nav-retry = 다른 주차장 찾기, nav-arrived = 도착(만족도)
    const handleSwMessage = (e: MessageEvent) => {
      const type = (e.data as { type?: string } | null)?.type
      if (type === 'nav-retry') {
        lastReturnAt = 0
        triggerReturnFlow()
      } else if (type === 'nav-arrived') {
        void closeNavNotification()
        const pending = readPendingRoute()
        if (pending) openSatisfactionForPending(pending)
      }
    }
    document.addEventListener('visibilitychange', handleVisibilityReturn)
    navigator.serviceWorker?.addEventListener('message', handleSwMessage)
    let returnTimer: number | null = null
    if (RETURNING_AFTER_RELOAD) {
      try {
        sessionStorage.removeItem(RETURN_AFTER_RELOAD_KEY)
      } catch {
        /* 무시 */
      }
      // 새로 연 페이지에서는 아직 터치가 없어 첫 음성이 막힐 수 있다 → 카드와 버튼은 바로 보이고, 마이크를 누르면 정상 동작
      returnTimer = window.setTimeout(() => {
        vlog('새로 연 뒤 복귀 흐름 이어 가기')
        lastReturnAt = 0
        triggerReturnFlow()
      }, 300)
    }
    return () => {
      if (returnTimer !== null) window.clearTimeout(returnTimer)
      document.removeEventListener('visibilitychange', handleVisibilityReturn)
      navigator.serviceWorker?.removeEventListener('message', handleSwMessage)
    }
  }, [openSatisfactionForPending, startRetryFlow, stopAllVoice])

  /**
   * 털공이 말을 마치면 손 안 대고 바로 듣는다 (11/03: 원래 목적은 음성으로 진행).
   * 5초 동안 소리가 안 들어오면 startVoiceListen 이 "마이크를 눌러 말씀해 주세요"로 버튼에 넘긴다.
   */
  const listenAfterSpeech = useCallback(
    (ctx: ListenContext) => {
      setHighlightMic(true)
      window.setTimeout(() => {
        if (textSheetOpenRef.current) return
        void startVoiceListen(ctx, { silentPermissionError: true, handsFree: true })
      }, 300)
    },
    [startVoiceListen],
  )

  /**
   * 말로 길안내 시작. 아이폰은 터치 없이 카카오맵을 못 여는 경우가 있어,
   * 2.5초 뒤에도 우리 화면이 그대로면 버튼 누르기로 안내한다.
   */
  const startNavByVoice = useCallback((customDest?: { name: string; lat: number; lng: number }) => {
    vlog('음성으로 길안내 시작 시도')
    startNavRef.current('auto', customDest)
    window.setTimeout(() => {
      if (document.visibilityState !== 'visible') return   // 카카오맵으로 넘어감
      vlog('카카오맵 안 열림 → 버튼 안내')
      try {
        sessionStorage.removeItem(RELOAD_ON_RETURN_KEY)   // 넘어가지 않았으니 돌아올 때 새로 열 필요 없음
      } catch {
        /* 무시 */
      }
      isNavigatingRef.current = false
      setIsMapNavigating(false)
      stopAllVoice()
      setHighlightNaviBtn(true)
      speakMessage('카카오맵을 열려면 아래 길안내 시작을 한 번 눌러 주세요.')
    }, 2500)
  }, [speakMessage, stopAllVoice])

  const runSearchAndSpeak = useCallback(
    async (
      q: ParkingQuery,
      excludeLotId: string | null,
      opts: { originOverride?: GeoPoint } = {},
    ) => {
      const areaLabel = q.place_name
        ? q.area
          ? `${q.area} ${q.place_name}`
          : q.place_name
        : (q.area ?? '현위치')
      setScreen('thinking')
      setFurMode('thinking')
      setStatusMessage(`${areaLabel} 주변 탐색 중…`)
      setSpokenText('')

      const res = await search(q, origin, {
        excludeId: excludeLotId,
        originOverride: opts.originOverride,
      })
      searchResultRef.current = res
      setSearchResult(res)
      setSelectedLotIndex(0)

      if (res.notFoundArea) {
        setStatusMessage('위치를 찾지 못했어요')
        speakMessage(`${res.notFoundArea} 위치를 찾지 못했어요. 다시 말씀해 주세요.`)
        return
      }

      if (res.lots.length === 0) {
        setStatusMessage('조건에 맞는 주차장이 없어요')
        speakMessage('조건에 맞는 근처 주차장을 찾지 못했어요. 조건을 조금 넓혀서 다시 말씀해 주세요.')
        return
      }

      // [1] & [2] 가게/건물 이름 검색인 경우 처리
      if (res.store) {
        const queryStr = q.area ? `${q.area} ${q.place_name}` : (q.place_name ?? '')
        vlog(`장소검색 ${queryStr} → ${res.store.name}`)
        vlog(res.store.hasOwnLot ? '자체주차장 있음' : '자체주차장 없음')

        if (!res.store.hasOwnLot) {
          storeChoiceAttemptRef.current = 0
          const question = res.store.phone
            ? `${res.store.name} 자체 주차장은 확인이 안 돼요. 가게로 바로 안내할까요, 근처 주차장을 찾을까요?`
            : `${res.store.name} 자체 주차장과 연락처를 확인할 수 없어요. 근처 주차장으로 안내할까요, 가게로 바로 갈까요?`
          setScreen('results')
          speakMessage(question, () => listenAfterSpeech('storechoice'))
          return
        }

        // hasOwnLot === true: 자체 주차장 포함 안내
        const first = res.lots[0]
        const feeSummary =
          res.isOutsideSeoul || first.feeUnknown
            ? ''
            : `, ${feePerHourText(first.feePerHour, false, first.freeBaseMinutes)}`
        const tail = feeSummary || formatDistanceSpoken(first.distanceM)
        const lastCode = tail.charCodeAt(tail.length - 1) - 0xac00
        const ending = lastCode >= 0 && lastCode < 11172 && lastCode % 28 !== 0 ? '이에요' : '예요'
        const speech = `${res.store.name} 주차장 포함 ${res.lots.length}곳 찾았어요. 1번 ${first.name}, ${formatDistanceSpoken(first.distanceM)}${feeSummary}${ending}. 몇 번으로 갈까요?`
        setScreen('results')
        speakMessage(speech, () => listenAfterSpeech('followup'))
        return
      }

      // 결과 안내는 짧게: 길면 사용자가 말이 끝나기 전에 마이크를 누르게 되고,
      // 아이폰은 털공 음성을 끊은 그 터치로는 마이크를 내주지 않는다 (11/03 아이폰 확인). 자세한 건 화면에.
      const speechParts: string[] = []
      if (res.geocoded) {
        speechParts.push(`${res.center.label} 기준이에요.`)
      }
      const first = res.lots[0]
      const feeSummary =
        res.isOutsideSeoul || first.feeUnknown ? '' : `, ${feePerHourText(first.feePerHour, false, first.freeBaseMinutes)}`
      // "미터예요" / "원이에요" — 끝 글자에 받침이 있으면 '이에요', 없으면 '예요'
      const tail = feeSummary || formatDistanceSpoken(first.distanceM)
      const lastCode = tail.charCodeAt(tail.length - 1) - 0xac00
      const ending = lastCode >= 0 && lastCode < 11172 && lastCode % 28 !== 0 ? '이에요' : '예요'
      speechParts.push(
        `${res.lots.length}곳 찾았어요. 1번 ${first.name}, ${formatDistanceSpoken(first.distanceM)}${feeSummary}${ending}.`,
      )
      const hasAnyRealtime = res.lots.some((l) => l.realtimeFresh && l.realtime !== null)
      speechParts.push(hasAnyRealtime ? '빈자리나 번호를 말씀해 주세요.' : '몇 번으로 갈까요?')

      const fullSpeech = speechParts.join(' ')
      setScreen('results')

      speakMessage(fullSpeech, () => listenAfterSpeech('followup'))
    },
    [listenAfterSpeech, origin, speakMessage],
  )

  useEffect(() => {
    altSearchRef.current = () => {
      const pending = readPendingRoute()
      const excludeId = pending?.lotId ?? lastVisitedLotId
      setRetryPrompt(null)
      writePendingRoute(null)
      void runSearchAndSpeak(
        { ...extractQuery('다른 주차장 찾아줘'), intent: 'search_parking', near_me: true, exclude_current: true },
        excludeId ?? null,
      )
    }
  }, [lastVisitedLotId, runSearchAndSpeak])

  const handleParkingComplete = useCallback(() => {
    void closeNavNotification()
    stopAllVoice()
    stopAllVoice()
    setFurMode('idle')
    setFeedbackOverrideLot(null)
    const activeRes = searchResultRef.current ?? searchResult
    const targetLot = activeRes?.lots[selectedLotIndexRef.current] ?? activeRes?.lots[0] ?? null
    if (targetLot) {
      const pending = readPendingRoute()
      if (pending && pending.lotId === targetLot.id) {
        writePendingRoute({ ...pending, asked: true })
      }
    }
    setScreen('satisfaction')
  }, [searchResult, stopAllVoice])

  /** 마지막으로 안내한 곳의 좌표 (예전 기록에 좌표가 없으면 검색 결과·최근 선택에서 찾는다) */
  const resolveLastLot = useCallback(
    (pending: PendingRoute | null): { id: string; name: string; lat: number; lng: number } | null => {
      if (pending?.lat && pending?.lng) return { id: pending.lotId, name: pending.name, lat: pending.lat, lng: pending.lng }
      const id = pending?.lotId ?? lastVisitedLotRef.current?.id ?? null
      const inResults = id ? searchResultRef.current?.lots.find((l) => l.id === id) : undefined
      if (inResults) return { id: inResults.id, name: inResults.name, lat: inResults.lat, lng: inResults.lng }
      return lastVisitedLotRef.current
    },
    [],
  )

  /**
   * 마지막 안내 장소가 지금 위치(GPS)와 300m 넘게 떨어져 있으면
   * "마지막으로 안내한 ○○ 근처로 찾을까요, 지금 위치 근처로 찾을까요?"를 묻고 true.
   * 가깝거나 기록이 없으면 false (호출한 쪽이 지금 위치 기준으로 바로 찾는다).
   */
  const askSearchBaseIfFar = useCallback(
    (pending: PendingRoute | null): boolean => {
      const lastLot = resolveLastLot(pending)
      if (!lastLot || !userLocation) return false
      const dist = distanceM(userLocation, { lat: lastLot.lat, lng: lastLot.lng })
      vlog(`다시찾기 기준 판단: ${lastLot.name} 까지 ${Math.round(dist)}m`)
      if (dist <= 300) return false
      lastSearchBaseLotRef.current = lastLot
      searchBaseAttemptRef.current = 0
      setSearchBasePrompt(lastLot.name)
      speakMessage(`마지막으로 안내한 ${lastLot.name} 근처로 찾을까요, 지금 위치 근처로 찾을까요?`, () =>
        listenAfterSpeech('searchbase'),
      )
      return true
    },
    [listenAfterSpeech, resolveLastLot, speakMessage, userLocation],
  )

  const runSearchBase = useCallback(
    async (choice: 'last' | 'current') => {
      setSearchBasePrompt(null)
      stopAllVoice()
      const lastLot = lastSearchBaseLotRef.current
      if (choice === 'last' && lastLot) {
        vlog('해석 searchbase/last')
        await runSearchAndSpeak(
          { ...createDefaultParkingQuery(), intent: 'search_parking', exclude_current: true },
          lastLot.id,
          { originOverride: { lat: lastLot.lat, lng: lastLot.lng } },
        )
        return
      }
      vlog('해석 searchbase/current')
      await runSearchAndSpeak(
        { ...createDefaultParkingQuery(), intent: 'search_parking', near_me: true, exclude_current: true },
        lastLot?.id ?? null,
      )
    },
    [runSearchAndSpeak, stopAllVoice],
  )

  const handleUserUtterance = useCallback(
    async (rawText: string, ctx: ListenContext) => {
      const text = rawText.trim()
      if (!text) {
        setFurMode('idle')
        return
      }

      clearRetrySilenceTimer()
      stopAllVoice()
      setTranscript(text)
      vlog(
        `받음 "${text.slice(0, 12)}" ${ctx}/${screenRef.current} 복귀카드:${retryPromptRef.current ? 'O' : 'X'} 길안내중:${isNavigatingRef.current ? 'O' : 'X'} 결과:${searchResultRef.current?.lots.length ?? 0}곳`,
      )

      // 카카오내비 또는 주행 안내 중: 도착 또는 "다른 주차장 찾는 뉘앙스" 발화 감지
      if (ctx === 'navigating') {
        console.log('[App] navigating 컨텍스트에서 발화 수신:', text)
        const arrived = /도착|주차\s*(했|완료|끝)|세웠|다\s*왔/.test(text)
        // 다른 주차장 찾는 다양한 뉘앙스 (만차, 자리 없음, 다른 곳, 딴 데, 못 세움 등)
        const altNuance =
          /다른\s*(주차장|곳|데)|주차장\s*(다시|찾|바꿔)|다시\s*찾|돌아|우리\s*서비스|취소|만차|자리\s*(없|부족|꽉)|차\s*댈\s*데|빈자리|꽉\s*찼|딴\s*(데|곳|주차장)|못\s*(세워|대|들어가)|입구\s*막|안\s*돼|바꿔줘|변경/.test(
            text,
          )

        if (arrived || altNuance) {
          console.log('[App] navigating 복귀 키워드 감지:', arrived ? 'arrived' : 'alt')
          altRequestRef.current = arrived ? 'arrived' : 'alt'
          isNavigatingRef.current = false
          stopAllVoice()
          try {
            window.focus()
          } catch {
            /* 무시 */
          }

          // 우리 서비스가 화면에 보이는 상태(인앱 주행 모드 등)라면 알림 대기 없이 터치 0회로 즉시 전환
          if (document.visibilityState === 'visible') {
            altRequestRef.current = null
            setIsMapNavigating(false)
            setNaviPanelOpen(true)
            void closeNavNotification()
            const pending = readPendingRoute()
            if (arrived) {
              if (pending) openSatisfactionForPending(pending)
            } else {
              altSearchRef.current()
            }
            return
          }

          const lotName = readPendingRoute()?.name ?? ''
          console.log('[App] showReturnNotification 호출:', arrived ? 'arrived' : 'alt', lotName)
          void showReturnNotification(arrived ? 'arrived' : 'alt', lotName)
          return
        }
        if (isNavigatingRef.current) {
          console.log('[App] navigating 무관 발화, 재청취 시작')
          void startVoiceListen('navigating', { silentPermissionError: true })
        }
        return
      }

      // "길안내 시작해 드릴까요?"에 대한 응답
      if (ctx === 'navconfirm') {
        vlog(`길안내 확인 대답: ${text}`)
        if (/아니|아냐|괜찮|취소|말고|안\s*해/.test(text)) {
          setFurMode('idle')
          return
        }
        if (/응|네|예|어|그래|좋아|시작|해\s*줘|해\s*주세요|안내|가자|출발/.test(text)) {
          startNavByVoice()
          return
        }
        speakMessage('길안내를 시작할까요? 네 또는 아니요로 말씀해 주세요.', () => listenAfterSpeech('navconfirm'))
        return
      }

      // [2] 자체 주차장 없는 가게 검색 후 선택 ("가게로 바로 안내할까요, 근처 주차장을 찾을까요?")
      if (ctx === 'storechoice') {
        const activeRes = searchResultRef.current ?? searchResult
        const store = activeRes?.store
        // 전화번호가 있으면 "가게로 / 근처" 순서, 없으면 "근처 / 가게로" 순서로 물었다 → 1번·2번도 그 순서대로
        const storeFirst = Boolean(store?.phone)
        const saidFirst = /첫\s*번째|1\s*번|일\s*번|앞에\s*거/.test(text)
        const saidSecond = /두\s*번째|2\s*번|이\s*번(?!에)|뒤에\s*거/.test(text)
        const saidStore = /가게로|가게\s*앞|매장으로|거기로|바로\s*(가|안내)/.test(text)
        const saidNearby = /근처|주차장|찾아/.test(text) && !saidStore
        const speakNearby = () => {
          if (!activeRes || activeRes.lots.length === 0) {
            speakMessage('근처 주차장을 찾지 못했어요. 가게로 바로 안내할까요?', () => listenAfterSpeech('storechoice'))
            return
          }
          const first = activeRes.lots[0]
          const feeSummary =
            activeRes.isOutsideSeoul || first.feeUnknown
              ? ''
              : `, ${feePerHourText(first.feePerHour, false, first.freeBaseMinutes)}`
          const tail = feeSummary || formatDistanceSpoken(first.distanceM)
          const lastCode = tail.charCodeAt(tail.length - 1) - 0xac00
          const ending = lastCode >= 0 && lastCode < 11172 && lastCode % 28 !== 0 ? '이에요' : '예요'
          speakMessage(
            `근처 주차장 ${activeRes.lots.length}곳 찾았어요. 1번 ${first.name}, ${formatDistanceSpoken(first.distanceM)}${feeSummary}${ending}. 몇 번으로 갈까요?`,
            () => listenAfterSpeech('followup'),
          )
        }
        const goStore =
          saidStore || (storeFirst ? saidFirst : saidSecond)
        const goNearby = saidNearby || (storeFirst ? saidSecond : saidFirst)
        if (goNearby && !saidStore) {
          vlog('해석 storechoice/근처')
          speakNearby()
          return
        }
        if (goStore) {
          vlog('해석 storechoice/가게')
          if (store) startNavByVoice({ name: store.name, lat: store.lat, lng: store.lng })
          return
        }
        if (storeChoiceAttemptRef.current === 0) {
          storeChoiceAttemptRef.current = 1
          speakMessage(
            storeFirst ? '가게로 바로 안내할까요, 근처 주차장을 찾을까요?' : '근처 주차장으로 안내할까요, 가게로 바로 갈까요?',
            () => listenAfterSpeech('storechoice'),
          )
          return
        }
        vlog('해석 storechoice/근처(기본)')
        speakNearby()
        return
      }

      // [4] "주차장 다시 찾아줘" 기준 위치 질문 ("마지막 안내한 주차장 근처 vs 지금 위치 근처")
      if (ctx === 'searchbase') {
        const lastLot = lastSearchBaseLotRef.current
        if (/거기|아까|그\s*근처|그쪽|마지막|첫\s*번째|1\s*번/.test(text) || (lastLot && text.includes(lastLot.name))) {
          await runSearchBase('last')
          return
        }
        if (/지금|여기|현\s*위치|내\s*위치|두\s*번째|2\s*번/.test(text)) {
          await runSearchBase('current')
          return
        }
        if (searchBaseAttemptRef.current === 0) {
          searchBaseAttemptRef.current = 1
          speakMessage('마지막 주차장 근처로 찾을까요, 지금 위치 근처로 찾을까요?', () => listenAfterSpeech('searchbase'))
          return
        }
        await runSearchBase('current')
        return
      }

      // 길안내 복귀 카드("다른 주차장 찾을까요?")에서의 응답 처리
      const activeRetry = retryPromptRef.current
      if (ctx === 'retry' || activeRetry) {
        const pending = activeRetry ?? readPendingRoute()
        if (/아니|아냐|괜찮|됐어|도착|주차\s*(했|완료|끝)|세웠|다\s*왔/.test(text)) {
          setRetryPrompt(null)
          if (pending) {
            writePendingRoute({ ...pending, asked: true })
            setFeedbackOverrideLot({ id: pending.lotId, name: pending.name })
          }
          setScreen('satisfaction')
          return
        }
        const retryLot = lastSearchBaseLotRef.current
        const saidLast =
          /거기|아까|그\s*근처|그쪽|마지막|첫\s*번째|1\s*번/.test(text) ||
          Boolean(retryLot && text.replace(/\s+/g, '').includes(retryLot.name.replace(/\s+/g, '').slice(0, 4)))
        const saidCurrent = /지금|여기|현\s*위치|내\s*위치|두\s*번째|2\s*번/.test(text)
        if (saidLast || saidCurrent) {
          setRetryPrompt(null)
          writePendingRoute(null)
          await runSearchBase(saidLast && retryLot ? 'last' : 'current')
          return
        }
        if (
          /응|네|어|그래|좋아|다른\s*(데|곳|주차장)|주차장\s*(다시|찾|바꿔)|다시|찾아|만차|자리\s*(없|부족|꽉)|차\s*댈\s*데|빈자리|꽉\s*찼|딴\s*(데|곳|주차장)|못\s*(세워|대|들어가)|입구\s*막|안\s*돼|바꿔줘|변경/.test(
            text,
          )
        ) {
          const excludeIdToUse = pending?.lotId ?? lastVisitedLotId
          setRetryPrompt(null)
          if (askSearchBaseIfFar(pending ?? null)) {
            writePendingRoute(null)
            return
          }
          writePendingRoute(null)
          const smartRetry = await extractQuerySmart(text)
          setLastQuerySource(smartRetry.source)
          const extracted = smartRetry.query
          const retryQuery: ParkingQuery = {
            ...extracted,
            intent: 'search_parking',
            near_me: true,
            exclude_current: true,
          }
          await runSearchAndSpeak(retryQuery, excludeIdToUse ?? null)
          return
        }
        // 그 외 새로운 목적지/질문을 말한 경우 retry 카드를 닫고 일반 질문으로 진행
        setRetryPrompt(null)
      }

      // [4] 일반 홈/결과 화면에서 "주차장 다시 찾아줘" 발화 감지
      const isSearchAgain = /다시\s*찾|주차장\s*다시|다른\s*주차장/.test(text)
      const againRule = isSearchAgain ? extractQuery(text) : null
      if (isSearchAgain && !againRule?.area && !againRule?.place_name && !activeRetry && ctx !== 'retry') {
        const pending = readPendingRoute()
        const lastLot = resolveLastLot(pending)
        if (askSearchBaseIfFar(pending)) return

        // 300m 이내이거나 마지막 주차장 기록이 없으면 현재 위치 기준으로 바로 재검색
        const retryQuery: ParkingQuery = {
          ...createDefaultParkingQuery(),
          intent: 'search_parking',
          near_me: true,
          exclude_current: true,
        }
        await runSearchAndSpeak(retryQuery, lastLot ? lastLot.id : null)
        return
      }

      // 결과 화면 후속 대답 해석 (parseFollowUp 및 "지도 보기")
      const activeSearchResult = searchResultRef.current ?? searchResult
      const currentScreen = screenRef.current
      const hasLots = Boolean(activeSearchResult && activeSearchResult.lots.length > 0)
      const follow = hasLots ? parseFollowUp(text) : null

      setDebugLine(`인식: "${text}" | ${ctx} | ${currentScreen} | 후보 ${activeSearchResult?.lots.length ?? 0}곳 | ${follow?.kind ?? '해석없음'}`)
      vlog(`해석 ${ctx}/${currentScreen}/${follow?.kind ?? '없음'}`)
      console.log('[App] 후속 대답 확인:', {
        text,
        ctx,
        currentScreen,
        hasLots,
        lotsCount: activeSearchResult?.lots.length ?? 0,
        follow,
      })

      // 번호를 고르기 전의 질문 ("요금 얼마야?", "몇 자리 남았어?", "2번 몇 시까지 해?") — 결과·지도 화면 공통
      if ((currentScreen === 'results' || currentScreen === 'map') && activeSearchResult && activeSearchResult.lots.length > 0) {
        const kinds = detectLotQuestion(text)
        const wantsNav = /안내|가자|가줘|출발|길\s*찾/.test(text)
        if (kinds.length > 0 && !wantsNav) {
          const lots = activeSearchResult.lots.slice(0, 3)
          let idx: number | null = null
          for (const [re, i] of ORDINALS) {
            if (re.test(text)) {
              idx = i
              break
            }
          }
          if (idx === null && currentScreen === 'map') idx = selectedLotIndexRef.current   // 지도에서는 지금 보고 있는 곳
          let msg: string
          if (idx !== null && lots[idx]) {
            msg = `${idx + 1}번은 ${answerLotQuestion(lots[idx], kinds)}.`
          } else {
            msg = lots.map((lot, i) => `${i + 1}번은 ${answerLotQuestion(lot, kinds)}`).join('. ') + '.'
          }
          msg += currentScreen === 'map' ? ' 길안내를 시작할까요?' : ' 몇 번으로 갈까요?'
          vlog(`해석 ${currentScreen}/질문 ${kinds.join(',')}${idx !== null ? ` ${idx + 1}번` : ''}`)
          speakMessage(msg, () => listenAfterSpeech(currentScreen === 'map' ? 'navconfirm' : 'followup'))
          return
        }
      }

      // 지도 화면 전용 분기 (번호 선택, 길안내 시작 유도, 목록 복귀, 주차 완료)
      if (currentScreen === 'map' && activeSearchResult && activeSearchResult.lots.length > 0) {
        // 1. 주차했어 / 도착했어
        if (/도착|주차\s*(했|완료|끝)|세웠|다\s*왔/.test(text)) {
          vlog('해석 map/주차완료')
          handleParkingComplete()
          return
        }

        // 2. 목록 / 다른 데 / 뒤로 (단, "주차장"이 들어간 새 검색 발화는 제외)
        if (/목록|뒤로|결과|다른\s*(데|곳)|딴\s*(데|곳)/.test(text) && !/주차장/.test(text)) {
          vlog('해석 map/목록')
          setScreen('results')
          speakMessage('목록으로 돌아왔어요.')
          return
        }

        // 3. N번 / N번째 가 포함된 경우 (예: "2번으로 안내해줘")
        let matchedIdx: number | null = null
        for (const [re, i] of ORDINALS) {
          if (re.test(text)) {
            matchedIdx = i
            break
          }
        }
        if (matchedIdx === null) {
          const numM = text.match(/([1-9])\s*번/)
          if (numM) matchedIdx = parseInt(numM[1], 10) - 1
        }

        if (matchedIdx !== null) {
          const targetIdx = Math.min(Math.max(0, matchedIdx), activeSearchResult.lots.length - 1)
          const targetLot = activeSearchResult.lots[targetIdx]
          vlog(`해석 map/번호 ${targetIdx + 1}번`)
          setFeedbackOverrideLot(null)
          setSelectedLotIndex(targetIdx)
          setLastVisitedLotId(targetLot.id)
          lastVisitedLotRef.current = { id: targetLot.id, name: targetLot.name, lat: targetLot.lat, lng: targetLot.lng }
          setHighlightNaviBtn(true)
          if (/안내|가자|가줘|출발|시작|길\s*찾/.test(text)) {
            startNavByVoice()
            return
          }
          speakMessage(`${targetIdx + 1}번 ${targetLot.name}이에요. 길안내를 시작할까요?`, () => listenAfterSpeech('navconfirm'))
          return
        }

        // 4. 길안내 시작 요청 (번호 없음): "길안내 / 안내 / 시작 / 출발 / 가자 / 가줘 / 여기로"
        if (/길\s*안내|안내|시작|출발|가자|가줘|여기로|거기로|길\s*찾/.test(text)) {
          vlog('해석 map/길안내시작(음성)')
          setHighlightNaviBtn(true)
          startNavByVoice()
          return
        }
      }

      if (currentScreen === 'results' && hasLots && activeSearchResult) {
        if (/지도/.test(text)) {
          const idxMatch = /2\s*번|두\s*번째/.test(text) ? 1 : /3\s*번|세\s*번째/.test(text) ? 2 : 0
          const targetIdx = Math.min(idxMatch, activeSearchResult.lots.length - 1)
          const targetLot = activeSearchResult.lots[targetIdx]
          setFeedbackOverrideLot(null)
          setSelectedLotIndex(targetIdx)
          setLastVisitedLotId(targetLot.id)
          lastVisitedLotRef.current = { id: targetLot.id, name: targetLot.name, lat: targetLot.lat, lng: targetLot.lng }
          setScreen('map')
          speakMessage(`${targetIdx + 1}번 ${targetLot.name} 위치를 지도에 표시했어요.`)
          return
        }
        if (follow) {
          if (follow.kind === 'navigate') {
            const targetIdx = Math.min(Math.max(0, follow.index), activeSearchResult.lots.length - 1)
            const targetLot = activeSearchResult.lots[targetIdx]
            console.log(`[App] follow.kind === 'navigate' 분기 실행: ${targetIdx + 1}번 ${targetLot.name}`)
            setFeedbackOverrideLot(null)
            setSelectedLotIndex(targetIdx)
            setLastVisitedLotId(targetLot.id)
            lastVisitedLotRef.current = { id: targetLot.id, name: targetLot.name, lat: targetLot.lat, lng: targetLot.lng }
            setScreen('map')
            setHighlightNaviBtn(true)
            if (/안내|가자|가줘|출발|길\s*찾/.test(text)) {
              // 지도 화면이 그려진 뒤 열도록 한 박자 늦춘다 (선택한 주차장이 반영된 다음)
              window.setTimeout(() => startNavByVoice(), 300)
              return
            }
            speakMessage(`${targetIdx + 1}번 ${targetLot.name}이에요. 길안내를 시작할까요?`, () => listenAfterSpeech('navconfirm'))
            return
          }
          if (follow.kind === 'decline') {
            setScreen('results')
            speakMessage('알겠어요.')
            return
          }
          if (follow.kind === 'availability') {
            const lots = activeSearchResult.lots
            const targets =
              follow.index !== null && lots[follow.index]
                ? [lots[follow.index]]
                : lots
            const parts = targets.map((lot) => {
              if (lot.realtimeFresh && lot.realtime) {
                const { h, m } = formatTimeHHMM(lot.realtime.updatedAt)
                return `${lot.name} ${lot.realtime.available}면 비어 있어요(${h}시 ${m}분 기준)`
              }
              return `${lot.name}은 실시간 빈자리 안내가 지원되지 않는 곳이에요`
            })
            const msg = parts.join('. ') + '. 몇 번으로 갈까요?'
            setScreen('results')
            speakMessage(msg, () => listenAfterSpeech('followup'))
            return
          }
        }
      }

      // 1) "강남역 근처에 저장한 주차장은 없어요. 근처 주차장을 찾아볼까요?" 후속 응답 처리
      if (pendingAreaSearch) {
        const areaToSearch = pendingAreaSearch
        setPendingAreaSearch(null)
        if (/응|네|예|어|그래|좋아|찾아|해줘|찾아줘|부탁해/.test(text)) {
          const areaQuery: ParkingQuery = createDefaultParkingQuery({
            intent: 'search_parking',
            area: areaToSearch,
            near_me: true,
          })
          await runSearchAndSpeak(areaQuery, null)
          return
        }
        if (/아니|아냐|괜찮|취소|싫어|됐어/.test(text)) {
          speakMessage('알겠어요.')
          return
        }
      }

      // 2) 내 주차장(저장한 주차장) 규칙 라우터 (AI 호출 전 우선 처리)
      const isExplicitMy = isMyParkingQuery(text)
      const lotOnlyFavorites = favorites.filter((f) => !f.lotId.startsWith('store-'))
      const savedMatches = lotOnlyFavorites.length > 0 ? matchSavedLotsByName(text, lotOnlyFavorites) : []
      const isDirectNameTarget =
        savedMatches.length > 0 &&
        savedMatches[0].score >= 0.78 &&
        (isExplicitMy || /(가줘|가자|안내|갈래|찍어|출발|선택|주차장)/.test(text))

      if (isExplicitMy || isDirectNameTarget) {
        console.log('[App] 내 주차장 규칙 라우터 감지:', text)
        setLastQuerySource('rule')
        setLastRuleReason('my_parking')
        setLastQueryLatencyMs(0)
        setRecentLogs(getRecentQueryLogs())

        const routeRes = await processMyParkingRequest(
          text,
          lotOnlyFavorites,
          userLocation ?? DEFAULT_ORIGIN,
        )

        if (routeRes.type === 'empty') {
          setScreen('thinking')
          setStatusMessage('저장된 주차장 없음')
          speakMessage(routeRes.spokenText)
          return
        }

        if (routeRes.type === 'area_empty') {
          setPendingAreaSearch(routeRes.place)
          setScreen('thinking')
          setStatusMessage(`${routeRes.place} 저장 주차장 없음`)
          speakMessage(routeRes.spokenText, () => {
            setHighlightMic(true)
          })
          return
        }

        if (routeRes.type === 'results') {
          setSearchResult(routeRes.searchResult)
          setSelectedLotIndex(0)
          setScreen('results')
          speakMessage(routeRes.spokenText, () => {
            setHighlightMic(true)
          })
          return
        }

        if (routeRes.type === 'direct_nav') {
          setSearchResult(routeRes.searchResult)
          setSelectedLotIndex(0)
          setLastVisitedLotId(routeRes.lot.id)
          setScreen('map')
          speakMessage(`${routeRes.lot.name}이에요. 아래 길안내 시작을 눌러 주세요.`)
          return
        }
      }

      // 새 질문(검색·규정 질문): 화면을 생각 중 모드로 전환
      setScreen('thinking')
      setStatusMessage('질문 확인 중…')
      setTranscript(text)

      // AI 모델이 준비되어 있는 경우에만 모델 질의와 동시에 "찾아볼게요" 재생 (털공 생각 중 모드)
      const isLlmActive = isLlmReady()
      let waitPromise: Promise<void> | null = null
      if (isLlmActive) {
        waitPromise = speakWaitPhrase()
      }

      // 일반 질문 조건 추출 (스마트 추출기: AI 모델 우선, 실패/타임아웃 시 규칙)
      const smartRes = await extractQuerySmart(text)
      setLastQuerySource(smartRes.source)
      setLastQueryLatencyMs(smartRes.latencyMs)
      setLastRuleReason(smartRes.ruleReason)
      setRecentLogs(getRecentQueryLogs())
      const q = smartRes.query

      // "찾아볼게요" 음성이 아직 끝나지 않았으면 끝날 때까지 대기하여 결과 음성과 겹치지 않게 함
      if (waitPromise) {
        await waitPromise
      }

      if (q.intent === 'parking_rule') {
        setScreen('thinking')
        setStatusMessage('주차 조례 확인 중…')
        setSpokenText('')
        const ruleRes = await searchOrdinance(text)
        setStatusMessage(
          ruleRes.found ? `서울시 주차장 조례 ${ruleRes.articleNo}` : '조례 확인 완료',
        )
        // 화면 카드는 ruleRes.summary (조례 원문 인용), 음성(TTS)은 ruleRes.spokenSummary (100분의 50 -> 50% 등 간결한 1문장)
        speakMessage(ruleRes.spokenSummary || ruleRes.summary)
        return
      }

      // "미남장어 수성점 안내해줘"처럼 주차라는 말 없이 갈 곳만 말하면, 그곳의 주차장을 찾는다 (11/04)
      if (q.intent === 'out_of_scope') {
        const dest = extractDestinationPlace(text)
        if (dest) {
          vlog(`목적지만 말함 → 가게 주차장 찾기: ${dest}`)
          q.intent = 'search_parking'
          q.place_name = dest
          q.area = null
        }
      }

      if (q.intent === 'out_of_scope') {
        setScreen('thinking')
        setStatusMessage('질문 확인 중…')
        speakMessage('저는 말하면 빈자리를 찾아주는 털공, 스팟티예요. 주차장 찾기와 주차 규정 질문을 도와드릴 수 있어요.')
        return
      }

      await runSearchAndSpeak(q, lastVisitedLotId)
    },
    [
      clearRetrySilenceTimer,
      handleParkingComplete,
      openSatisfactionForPending,
      lastVisitedLotId,
      runSearchAndSpeak,
      searchResult,
      speakMessage,
      speakWaitPhrase,
      startVoiceListen,
      stopAllVoice,
      listenAfterSpeech,
      startNavByVoice,
      askSearchBaseIfFar,
      resolveLastLot,
      runSearchBase,
      favorites,
      pendingAreaSearch,
      userLocation,
    ],
  )

  // 인식이 끝났을 때 불리는 함수를 항상 최신으로 맞춘다 (검색 결과·현재 화면을 알고 있어야 "1번으로 안내해줘"를 알아듣는다)
  useEffect(() => {
    handleUtteranceRef.current = handleUserUtterance
    // 자동 테스트(Playwright)용 입구: 개발 서버·미리보기(import.meta.env.DEV) 또는 개발자 모드에서만 연다
    if (typeof window !== 'undefined' && (import.meta.env.DEV || devMode)) {
      ;(window as unknown as { __spotty_utterance?: (text: string, ctx?: ListenContext) => void }).__spotty_utterance = (
        text: string,
        ctx: ListenContext = 'followup',
      ) => {
        void handleUserUtterance(text, ctx)
      }
    }
  }, [handleUserUtterance, devMode])

  // 데모 시나리오용 초기 데이터 보장 (결과/지도/만족도 탭을 바로 열었을 때도 빈 화면이 되지 않도록)
  const ensureSearchResultLoaded = useCallback(async () => {
    if (searchResult && searchResult.lots.length > 0) return searchResult
    // 강남역 고정이 아니라 지금 위치 기준 (위치를 모르면 search 가 기본 위치를 쓴다)
    const q = { ...createDefaultParkingQuery(), intent: 'search_parking' as const, near_me: true }
    const res = await search(q, userLocation ?? origin)
    searchResultRef.current = res
    setSearchResult(res)
    setSelectedLotIndex(0)
    return res
  }, [origin, searchResult, userLocation])

  // URL 쿼리 파라미터(?action=retry, ?screen=1..7, ?theme=light|dark) 지원
  useEffect(() => {
    const params = new URLSearchParams(window.location.search)
    const themeParam = params.get('theme')
    if (themeParam === 'light' || themeParam === 'dark') {
      document.documentElement.classList.toggle('dark', themeParam === 'dark')
      setSettingsState((prev) => ({ ...prev, theme: themeParam }))
    }

    const actionParam = params.get('action')
    if (actionParam === 'retry') {
      const initRetry = async () => {
        const res = await ensureSearchResultLoaded()
        let pending = readPendingRoute()
        if (!pending) {
          const fallbackLot = res.lots[0]
          pending = {
            lotId: fallbackLot?.id ?? '강남역-3',
            name: fallbackLot?.name ?? '강남 문화공원 공영주차장',
            startedAt: new Date().toISOString(),
            asked: false,
          }
          writePendingRoute(pending)
        }
        startRetryFlow(pending)
      }
      initRetry()
      return
    }
    if (actionParam === 'alt') {
      const initAlt = async () => {
        await ensureSearchResultLoaded()
        altSearchRef.current()
      }
      initAlt()
      return
    }
    if (actionParam === 'arrived') {
      const pending = readPendingRoute()
      if (pending) openSatisfactionForPending(pending)
      return
    }

    const screenParam = params.get('screen')
    if (!screenParam) return

    const setupDemoState = async () => {
      const q = extractQuery('강남역 근처 시간당 3천원 이하 주차장')
      const res = await search(q, DEFAULT_ORIGIN)
      setSearchResult(res)
      setSelectedLotIndex(0)

      if (screenParam === '1' || screenParam === 'home') {
        setTranscript('강남역 근처 공영주차장 찾아줘')
        setFurMode('listening')
        setScreen('home')
      } else if (screenParam === '2' || screenParam === 'thinking') {
        setTranscript('강남역 근처 시간당 3천원 이하')
        setStatusMessage('강남역 주변 탐색 중…')
        setFurMode('thinking')
        setScreen('thinking')
      } else if (screenParam === '3' || screenParam === 'results') {
        setFurMode('idle')
        setScreen('results')
      } else if (screenParam === '4' || screenParam === 'map') {
        setUserLocation(DEFAULT_ORIGIN)
        setFurMode('idle')
        setScreen('map')
      } else if (screenParam === '5' || screenParam === 'satisfaction') {
        setFurMode('idle')
        setScreen('satisfaction')
      } else if (screenParam === '6' || screenParam === 'save_sheet') {
        setFurMode('idle')
        setScreen('save_sheet')
      } else if (screenParam === '7' || screenParam === 'settings') {
        if (getFavorites().length === 0 && res.lots[0]) {
          addFavorite(res.lots[0], res.center)
          setFavorites(getFavorites())
        }
        setFurMode('idle')
        setScreen('settings')
      } else if (screenParam === 'my' || screenParam === '8') {
        if (getFavorites().length === 0 && res.lots[0]) {
          addFavorite(res.lots[0], res.center)
          setFavorites(getFavorites())
        }
        setFurMode('idle')
        setScreen('my')
      }
    }
    setupDemoState()
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  const currentLot: RankedLot | null =
    searchResult?.lots[selectedLotIndex] ?? searchResult?.lots[0] ?? null
  const storeFavorites = favorites.filter((f) => f.lotId.startsWith('store-'))
  const lotFavorites = favorites.filter((f) => !f.lotId.startsWith('store-'))
  const tabFavorites = myFavTab === 'store' ? storeFavorites : lotFavorites
  const visibleFavorites = tabFavorites.slice(0, myVisibleCount)
  const hasMoreFavorites = tabFavorites.length > myVisibleCount

  // 만족도 화면으로 가면 길안내 알림을 닫는다.
  useEffect(() => {
    if (screen === 'satisfaction') {
      void closeNavNotification()
    }
  }, [screen])

  // 주행(길안내) 중일 때 핸드폰/브라우저 실시간 GPS(watchPosition)로 내 위치를 실시간 추적해 지도 파란 점과 경로에 반영
  useEffect(() => {
    if (!isMapNavigating || screen !== 'map') return
    if (typeof navigator === 'undefined' || !navigator.geolocation) return
    const watchId = navigator.geolocation.watchPosition(
      (pos) => {
        const nextPt: GeoPoint = {
          lat: pos.coords.latitude,
          lng: pos.coords.longitude,
        }
        setUserLocation(nextPt)
      },
      () => {
        /* GPS 수신 일시 실패 시 기존 위치 유지 */
      },
      {
        enableHighAccuracy: true,
        maximumAge: 3000,
        timeout: 8000,
      },
    )
    return () => {
      navigator.geolocation.clearWatch(watchId)
    }
  }, [isMapNavigating, screen])

  // 가게로 길안내했으면 저장 대상은 가게. 주차장 정보(요금 등)는 모르므로 지어내지 않는다.
  const isStoreFeedback = Boolean(feedbackOverrideLot?.id.startsWith('store-'))
  const storeForFeedback =
    isStoreFeedback && searchResult?.store && feedbackOverrideLot?.id === `store-${searchResult.store.id || searchResult.store.name}`
      ? searchResult.store
      : null
  const unknownLot = (id: string, name: string, address: string, lat: number, lng: number, operator: string): RankedLot => ({
    id,
    name,
    address,
    lat,
    lng,
    operator,
    kind: '',
    feePerHour: 0,
    feeUnknown: true,
    open24h: false,
    openTime: '',
    closeTime: '',
    realtime: null,
    distanceM: 0,
    favorite: false,
    realtimeFresh: false,
    openNow: true,
  } as unknown as RankedLot)   // 모르는 값은 비워 둔다 (화면에는 이름·주소만)
  const saveCandidateLot: RankedLot | null = isStoreFeedback && feedbackOverrideLot
    ? unknownLot(
        feedbackOverrideLot.id,
        feedbackOverrideLot.name,
        storeForFeedback?.address ?? '',
        storeForFeedback?.lat ?? origin.lat,
        storeForFeedback?.lng ?? origin.lng,
        '',
      )
    : (feedbackOverrideLot && searchResult?.lots.find((l) => l.id === feedbackOverrideLot.id)) ||
      currentLot ||
      (feedbackOverrideLot
        ? unknownLot(feedbackOverrideLot.id, feedbackOverrideLot.name, '', origin.lat, origin.lng, '')
        : null)

  // 하단 탭(음성 안내/주차장/MY/설정)은 홈(듣는 중·말하는 중)·생각 중·지도·만족도 화면에서만 숨김 (주차장·MY·설정 페이지에서는 항상 표시)
  const isListeningOrSpeaking = furMode === 'listening' || furMode === 'speaking'
  const hideBottomNav =
    (screen === 'home' && isListeningOrSpeaking) ||
    screen === 'thinking' ||
    screen === 'map' ||
    screen === 'satisfaction' ||
    screen === 'save_sheet'

  const handleOpenTextSheet = (ctx: ListenContext) => {
    clearRetrySilenceTimer()
    ensureFirstInteraction()
    stopAllVoice()
    setFurMode('idle')
    setTextSheetContext(ctx)
    setTextDraft('')
    setTextSheetOpen(true)
  }

  const handleTextSubmit = (textToRun: string) => {
    const trimmed = textToRun.trim()
    if (!trimmed) return
    setTextSheetOpen(false)
    setTextDraft('')
    handleUserUtterance(trimmed, textSheetContext)
  }

  const handleSelectLotFromResults = (idx: number) => {
    stopAllVoice()
    setTextSheetOpen(false)
    setFurMode('idle')
    setFeedbackOverrideLot(null)
    setIsMapNavigating(false)
    setKakaoNaviIframeUrl(null)
    setSelectedLotIndex(idx)
    if (searchResult?.lots[idx]) {
      const pickedLot = searchResult.lots[idx]
      setLastVisitedLotId(pickedLot.id)
      lastVisitedLotRef.current = { id: pickedLot.id, name: pickedLot.name, lat: pickedLot.lat, lng: pickedLot.lng }
    }
    setMapReturnScreen('results')
    setScreen('map')
    const picked = searchResult?.lots[idx]
    if (picked) {
      speakMessage(`${idx + 1}번 ${picked.name}이에요. 아래 길안내 시작을 눌러 주세요.`)
    }
  }

  const handleSelectFavoriteForMap = async (fav: Favorite) => {
    if (fav.lotId.startsWith('store-')) {
      stopAllVoice()
      setTextSheetOpen(false)
      setFeedbackOverrideLot(null)
      await runSearchAndSpeak(
        { ...createDefaultParkingQuery(), intent: 'search_parking', place_name: fav.name },
        null,
      )
      return
    }
    stopAllVoice()
    setTextSheetOpen(false)
    setFurMode('idle')
    setFeedbackOverrideLot(null)
    setIsMapNavigating(false)
    setKakaoNaviIframeUrl(null)

    const staticLots = await loadStaticLots()
    const matched = staticLots.find((l) => l.id === fav.lotId)
    // 공공데이터에 없는 주차장(카카오 검색 결과)은 저장 기록에 좌표가 없어서, 예전에는 지금 위치를 목적지로 넣었다.
    // → 주소(없으면 이름)로 위치를 찾아 목적지로 쓴다. 못 찾으면 길안내하지 않고 알린다.
    let found: { lat: number; lng: number } | null = null
    if (!matched) {
      const geo = (fav.address ? await fetchGeocode(fav.address) : null) ?? (await fetchGeocode(fav.name))
      if (geo) found = { lat: geo.lat, lng: geo.lng }
      if (!found) {
        showToast(`${fav.name} 위치를 찾지 못했어요`)
        return
      }
    }
    const lotCenter: GeoPoint & { label: string } = matched
      ? { lat: matched.lat, lng: matched.lng, label: matched.name }
      : { lat: found!.lat, lng: found!.lng, label: fav.name }

    const originPoint = userLocation ?? DEFAULT_ORIGIN
    const rankedLot: RankedLot = matched
      ? {
          ...matched,
          distanceM: Math.round(distanceM(originPoint, matched)),
          favorite: true,
          realtimeFresh: isFresh(matched),
          openNow: isOpenNow(matched),
        }
      : {
          id: fav.lotId,
          name: fav.name,
          address: fav.address,
          lat: lotCenter.lat,
          lng: lotCenter.lng,
          operator: '민영',
          kind: '노외',
          feePerHour: 0,
          feeUnknown: true,
          freeBaseMinutes: 0,
          open24h: false,   // 모르는 값은 지어내지 않는다 (예전엔 24시간으로 표시됨)
          openTime: '',
          closeTime: '',
          isNearbyKakao: true,
          realtime: null,
          distanceM: 0,
          favorite: true,
          realtimeFresh: false,
          openNow: true,
        }

    const result: SearchResult = {
      query: createDefaultParkingQuery({ intent: 'search_parking', area: fav.name }),
      center: lotCenter,
      lots: [rankedLot],
      searchedAt: new Date().toISOString(),
      demo: false,
    }

    setSearchResult(result)
    setSelectedLotIndex(0)
    setLastVisitedLotId(fav.lotId)
    lastVisitedLotRef.current = { id: fav.lotId, name: fav.name, lat: rankedLot.lat, lng: rankedLot.lng }
    setMapReturnScreen('my')
    setScreen('map')
    speakMessage(`${fav.name}이에요. 아래 길안내 시작을 눌러 주세요.`)
  }

  const startKakaoNavigationWithMode = (
    mode: 'auto' | 'manual',
    customDest?: { name: string; lat: number; lng: number },
  ) => {
    const dest = customDest ?? currentLot
    if (!dest) return
    setPcLocationConfirmOpen(false)

    const startPoint = userLocation ?? searchResult?.center ?? origin
    const startLabel = userLocation
      ? '내 위치'
      : searchResult?.center?.label ?? '내 위치'

    const toWcongnamul = (lat: number, lng: number): { x: number; y: number } => {
      try {
        const kakao = (window as { kakao?: { maps?: { LatLng?: new (la: number, ln: number) => { toCoords?: () => { getX: () => number; getY: () => number } } } } }).kakao
        if (kakao?.maps?.LatLng) {
          const latlng = new kakao.maps.LatLng(lat, lng)
          if (typeof latlng.toCoords === 'function') {
            const coords = latlng.toCoords()
            return {
              x: Math.round(coords.getX()),
              y: Math.round(coords.getY()),
            }
          }
        }
      } catch {
        /* fallback below */
      }
      return {
        x: Math.round(506102 + (lng - 127.0276) * 221800),
        y: Math.round(1110679 + (lat - 37.4979) * 277300),
      }
    }

    const sCoord = toWcongnamul(startPoint.lat, startPoint.lng)
    const eCoord = toWcongnamul(dest.lat, dest.lng)
    const autoRouteUrl = `https://map.kakao.com/?map_type=TYPE_MAP&target=car&rt=${sCoord.x},${sCoord.y},${eCoord.x},${eCoord.y}&rt1=${encodeURIComponent(startLabel)}&rt2=${encodeURIComponent(dest.name)}&rtIds=%2C&rtTypes=%2C`
    const manualOriginUrl = `https://map.kakao.com/link/to/${encodeURIComponent(dest.name)},${dest.lat},${dest.lng}`
    const targetUrl = mode === 'auto' ? autoRouteUrl : manualOriginUrl

    const isMobile = /Android|iPhone|iPad|iPod|Mobile/i.test(navigator.userAgent)

    // 핸드폰(모바일)에서는 설치된 '카카오맵/카카오내비 앱(kakaomap://route)'을 외부로 호출
    if (isMobile) {
      setNaviPanelOpen(false)
      setKakaoNaviIframeUrl(null)
      setIsMapNavigating(true)

      const kakaoAppScheme =
        mode === 'auto'
          ? `kakaomap://route?sp=${startPoint.lat},${startPoint.lng}&ep=${dest.lat},${dest.lng}&by=CAR`
          : `kakaomap://route?ep=${dest.lat},${dest.lng}&by=CAR`

      // [가장 중요] 사파리 터치 제스처 보존: 어떤 await보다 앞에서 즉시 카카오맵 호출
      try {
        window.location.href = kakaoAppScheme
      } catch {
        /* ignore */
      }

      // 알림 및 복귀 경로 저장은 기다리지 않고 백그라운드 비동기로 진행
      const destLotId = customDest ? `store-${searchResult?.store?.id || customDest.name}` : (currentLot?.id ?? 'lot')
      writePendingRoute({
        lotId: destLotId,
        name: dest.name,
        startedAt: new Date().toISOString(),
        asked: false,
        lat: dest.lat,
        lng: dest.lng,
      })
      lastVisitedLotRef.current = {
        id: destLotId,
        name: dest.name,
        lat: dest.lat,
        lng: dest.lng,
      }
      if (!customDest && currentLot) {
        void showNavNotification(currentLot)
      }

      isNavigatingRef.current = true
      altRequestRef.current = null
      markReloadOnReturn()
      // 폰에서는 카카오맵으로 넘어가는 순간 듣기를 켜지 않는다 (11/04 실측):
      // 웹앱은 뒤에서 마이크를 쓸 수 없고, 넘어가면서 켠 인식이 사파리 마이크 상태를 꼬아
      // 돌아온 뒤 "듣기 켜짐"인데 소리가 안 들어왔다. 돌아오면 복귀 카드가 새로 듣는다.
      return
    }

    // PC 환경: 웹 카카오맵 열기
    const pcDestLotId = customDest ? `store-${searchResult?.store?.id || customDest.name}` : (currentLot?.id ?? 'lot')
    writePendingRoute({
      lotId: pcDestLotId,
      name: dest.name,
      startedAt: new Date().toISOString(),
      asked: false,
      lat: dest.lat,
      lng: dest.lng,
    })
    lastVisitedLotRef.current = {
      id: pcDestLotId,
      name: dest.name,
      lat: dest.lat,
      lng: dest.lng,
    }
    setNaviPanelOpen(true)
    window.open(targetUrl, '_blank', 'noopener,noreferrer')
  }

  useEffect(() => {
    startNavRef.current = startKakaoNavigationWithMode
  })

  const handleStartKakaoNavi = () => {
    if (!currentLot) return
    const isMobile = /Android|iPhone|iPad|iPod|Mobile/i.test(navigator.userAgent)
    if (!isMobile) {
      setPcLocationConfirmOpen(true)
      return
    }
    // 버튼 클릭이므로 동기적으로 즉시 카카오맵 실행
    startKakaoNavigationWithMode('auto')
  }

  const handleFeedbackGood = () => {
    const targetId = feedbackOverrideLot?.id ?? currentLot?.id
    if (targetId) {
      recordFeedback(targetId, true)
    }
    writePendingRoute(null)
    if (saveCandidateLot) {
      setScreen('save_sheet')
    } else {
      showToast('소중한 의견 고맙습니다')
      setScreen('home')
    }
  }

  const handleFeedbackBad = () => {
    const targetId = feedbackOverrideLot?.id ?? currentLot?.id
    if (targetId) {
      recordFeedback(targetId, false)
    }
    writePendingRoute(null)
    showToast('의견을 반영해 다음 추천을 개선할게요')
    setScreen(searchResult ? 'results' : 'home')
  }

  const handleKakaoSave = async () => {
    if (!saveCandidateLot) return
    const dest = searchResult?.center ?? origin

    if (!userSession.loggedIn) {
      // 미로그인: 대기 중 즐겨찾기 저장 후 카카오 로그인으로 이동
      setPendingFavorite({ lot: saveCandidateLot, dest })
      window.location.href = '/api/auth/kakao/login'
      return
    }

    // 이미 로그인된 상태: 즉시 서버 및 로컬 저장
    await saveFavoriteUnified(saveCandidateLot, dest, true)
    const updated = await fetchFavoritesUnified(true)
    setFavorites(updated)
    if (searchResult) {
      setSearchResult({
        ...searchResult,
        lots: searchResult.lots.map((l) =>
          l.id === saveCandidateLot.id ? { ...l, favorite: true } : l,
        ),
      })
    }
    const savedStore = saveCandidateLot.id.startsWith('store-')
    showToast(savedStore ? '가게를 저장했어요' : '내 주차장에 저장했어요')
    setMyFavTab(savedStore ? 'store' : 'lot')
    setScreen('my')
  }

  const handleRemoveSingleFavorite = async (fav: Favorite) => {
    await removeFavoriteUnified(fav.lotId, fav.destCell, userSession.loggedIn)
    const updated = await fetchFavoritesUnified(userSession.loggedIn)
    setFavorites(updated)
    showToast(fav.lotId.startsWith('store-') ? '저장된 가게를 삭제했어요' : '저장된 주차장을 삭제했어요')
  }

  const handleConfirmClearAllFavorites = async () => {
    // 지금 보고 있는 탭(가게 또는 주차장)만 지운다. 다른 탭까지 지워지는 사고 방지.
    const targets = myFavTab === 'store' ? storeFavorites : lotFavorites
    if (targets.length === favorites.length) {
      await clearFavoritesUnified(userSession.loggedIn)
    } else {
      for (const f of targets) await removeFavoriteUnified(f.lotId, f.destCell, userSession.loggedIn)
    }
    const updated = await fetchFavoritesUnified(userSession.loggedIn)
    setFavorites(updated)
    setConfirmClearOpen(false)
    showToast(myFavTab === 'store' ? '저장한 가게를 모두 삭제했어요' : '내 주차장을 모두 삭제했어요')
  }

  // 파형 막대 높이 계산 (듣는 중일 때 levelRef 반응)
  const waveMultipliers = [0.45, 0.85, 1.0, 0.7, 0.9, 0.5]

  // 받아 둔 모델을 메모리에 올리는 중이면(약 1분) 3D 털공 대신 가벼운 로딩 화면만 그린다.
  // 3D 렌더링을 멈춰 계산 자원을 모델 불러오기에 양보하고, 준비가 끝나면 첫 화면으로 넘어간다.
  // (처음 받는 경우는 '업데이트가 있어요' 모달이 따로 진행률을 보여 주므로 제외)
  if (llmStatus.loading && llmStats.hasDownloaded && !RETURNING_AFTER_RELOAD) {
    return (
      <LoadingSplash progress={llmStatus.progress} />
    )
  }

  return (
    <div className="app-shell">
      {/* 상단 헤더 (인앱 길안내 전체화면 중에는 숨김) */}
      {!(screen === 'map' && isMapNavigating) && (
        <header className="app-header">
        <div className="app-header__left">
          {(screen === 'map' || screen === 'satisfaction' || screen === 'save_sheet') && (
            <button
              type="button"
              className="icon-btn"
              aria-label="뒤로 가기"
              onClick={() => {
                stopAllVoice()
                setFurMode('idle')
                if (screen === 'save_sheet') setScreen('satisfaction')
                else if (screen === 'satisfaction') setScreen('map')
                else setScreen(mapReturnScreen)
              }}
            >
              <ArrowBackIcon />
            </button>
          )}
          <h1
            className="app-header__title"
            style={{ cursor: 'pointer' }}
            onClick={() => {
              if (screen === 'settings') {
                // 숨은 스위치: 설정 화면 제목을 2초 안에 5번 누르면 개발자 모드 켜기/끄기 (설정에서는 홈 이동 안 함)
                const now = Date.now()
                const taps = devTapRef.current.filter((t) => now - t < 2000)
                taps.push(now)
                devTapRef.current = taps
                if (taps.length >= 5) {
                  devTapRef.current = []
                  const next = !devMode
                  setDevMode(next)
                  setDevModeState(next)
                  showToast(next ? '개발자 모드를 켰어요' : '개발자 모드를 껐어요')
                }
                return
              }
              // 로고(제목)를 누르면 다른 화면에서는 음성 안내(홈)로 (11/04 사용자 요청)
              if (screen === 'home') return
              stopAllVoice()
              setFurMode('idle')
              setTextSheetOpen(false)
              setScreen('home')
            }}
          >
            {screen === 'results'
              ? '주차장 찾기'
              : screen === 'map'
                ? '주차장 상세'
                : screen === 'satisfaction' || screen === 'save_sheet'
                  ? '주차 완료 확인'
                  : screen === 'my'
                    ? 'MY'
                    : screen === 'settings'
                      ? '설정'
                      : 'Spotty'}
          </h1>
        </div>

        {(screen === 'home' || screen === 'results' || screen === 'thinking') && (
          <button
            type="button"
            className="header-text-btn"
            onClick={() =>
              handleOpenTextSheet(
                screen === 'results'
                  ? 'followup'
                  : retryPrompt
                    ? 'retry'
                    : 'initial',
              )
            }
          >
            글자로 입력
          </button>
        )}
      </header>
      )}

      {/* 메인 콘텐츠 영역 */}
      <main
        className={`app-main ${!hideBottomNav ? 'app-main--with-nav' : ''} ${
          screen === 'map' ? 'app-main--flush' : ''
        }`}
      >
        {/* ① 홈 / 듣는 중 */}
        {screen === 'home' && (
          <div className="home-screen">
            <div className="home-center">
              <FurBall
                mode={furMode === 'listening' ? 'listening' : 'idle'}
                level={furLevel}
                size={retryPrompt ? (window.innerHeight < 780 ? 84 : 176) : 220}   // 작은 폰(SE 등)에서 복귀 카드 버튼 3개와 마이크가 하단 탭에 가리지 않게
              />

              <div className="wave-bars" aria-hidden="true">
                {waveMultipliers.map((m, idx) => {
                  const active = furMode === 'listening'
                  const h = active ? Math.round(8 + m * 12) : 6
                  return (
                    <span
                      key={idx}
                      className="wave-bar"
                      style={{
                        height: `${h}px`,
                        opacity: active ? 0.9 : 0.3,
                      }}
                    />
                  )
                })}
              </div>

              {retryPrompt ? (
                <div className="retry-route-card" role="region" aria-label="길안내 중 안내 카드">
                  <span className="retry-route-card__badge">길안내 중</span>
                  <h2 className="retry-route-card__title">
                    어디 근처로 다른 주차장을 찾을까요?
                  </h2>
                  <p className="retry-route-card__desc">
                    {furMode === 'listening'
                      ? `듣고 있어요… “아까 거기”, “지금 위치” 또는 “도착했어”라고 말씀해 주세요`
                      : `${retryPrompt.name}으로 안내 중이에요. 버튼을 누르거나 마이크를 눌러 말씀해 주세요`}
                  </p>
                  <div className="retry-route-card__actions">
                    <button
                      type="button"
                      className="btn-primary"
                      onClick={() => {
                        ensureFirstInteraction()   // 새로 연 페이지에서도 결과 안내 음성이 나오도록 이 터치로 음성 준비
                        void handleUserUtterance(lastSearchBaseLotRef.current ? '아까 거기' : '지금 위치', 'retry')
                      }}
                    >
                      {lastSearchBaseLotRef.current ? `${retryPrompt.name} 근처` : '다른 주차장 찾기'}
                    </button>
                    {lastSearchBaseLotRef.current && (
                      <button
                        type="button"
                        className="btn-secondary"
                        onClick={() => {
                          ensureFirstInteraction()
                          void handleUserUtterance('지금 위치', 'retry')
                        }}
                      >
                        지금 위치 근처
                      </button>
                    )}
                    <button
                      type="button"
                      className="btn-secondary"
                      onClick={() => {
                        ensureFirstInteraction()
                        void handleUserUtterance('아니 도착했어', 'retry')
                      }}
                    >
                      아니요, 도착했어요
                    </button>
                  </div>
                </div>
              ) : (
                <>
                  <h2 className="home-status-title">
                    {furMode === 'listening' ? '듣고 있어요…' : '어디 근처 주차장을 찾을까요?'}
                  </h2>
                  {llmStatus.loading && furMode !== 'listening' && (
                    <p style={{ margin: '4px 0 0', fontSize: 13, color: 'var(--subtext)' }}>
                      AI 준비 중… 잠시 반응이 느릴 수 있어요
                    </p>
                  )}

                  <p
                    className={`home-transcript ${
                      transcript ? 'home-transcript--active' : ''
                    }`}
                  >
                    {transcript
                      ? `“${transcript}”`
                      : '“강남역 근처 공영주차장 찾아줘”'}
                  </p>
                  {furMode !== 'listening' && !transcript && (
                    <p style={{ margin: '6px 0 0', fontSize: 13, color: 'var(--subtext)' }}>
                      서울 밖은 “대구 동성로”처럼 지역 이름과 같이 말씀해 주세요
                    </p>
                  )}
                </>
              )}
            </div>

            <div className="home-actions">
              <button
                type="button"
                className={`mic-fab ${
                  furMode === 'listening' ? 'mic-fab--listening' : ''
                } ${highlightMic && furMode !== 'listening' ? 'pulse-highlight' : ''}`}
                aria-label={furMode === 'listening' ? '듣기 중지' : '음성으로 주차장 찾기'}
                onClick={() => {
                  if (furMode === 'listening') {
                    stopAllVoice()
                    setFurMode('idle')
                  } else {
                    handleMicTap(retryPrompt ? 'retry' : 'initial')
                  }
                }}
              >
                <MicIcon size={34} />
              </button>

            </div>
          </div>
        )}

        {/* ② 생각 중 / 말하는 중 */}
        {screen === 'thinking' && (
          <div
            className="thinking-screen"
            onClick={() => {
              if (furMode === 'speaking') interruptSpeaking()
            }}
          >
            <div className="recognized-card">
              <div className="recognized-card__label" style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between' }}>
                <span>인식된 문장</span>
                {devMode && lastQuerySource && (
                  <span
                    className="query-source-badge"
                    style={{
                      padding: '1px 5px',
                      borderRadius: 4,
                      fontSize: 10,
                      fontWeight: 600,
                      background: lastQuerySource === 'llm' ? '#2563EB' : '#64748B',
                      color: '#FFFFFF',
                      lineHeight: 1.3,
                    }}
                    title={lastQuerySource === 'llm' ? 'Gemma-3-270m 온디바이스 AI 모델로 해석됨' : '규칙 엔진으로 해석됨'}
                  >
                    {lastRuleReason === 'my_parking' ? (
                      <>내 주차장 · 규칙</>
                    ) : lastQuerySource === 'llm' ? (
                      <>AI{lastQueryLatencyMs !== null && ` · ${(lastQueryLatencyMs / 1000).toFixed(1)}초`}</>
                    ) : (
                      <>규칙 · {lastQueryLatencyMs !== null ? `${(lastQueryLatencyMs / 1000).toFixed(1)}초` : '0.0초'}{lastRuleReason ? ` · ${formatRuleReason(lastRuleReason)}` : ''}</>
                    )}
                  </span>
                )}
              </div>
              <p className="recognized-card__text">
                “{transcript || '강남역 근처 시간당 3천원 이하'}”
              </p>
            </div>

            <div className="thinking-center">
              <FurBall
                mode={furMode === 'speaking' ? 'speaking' : 'thinking'}
                level={furLevel}
                size={188}
              />

              <div className="thinking-status">
                {furMode === 'thinking' && <SpinnerIcon size={20} />}
                <span>{statusMessage || '강남역 주변 탐색 중…'}</span>
              </div>

              {spokenText && (
                <p className="thinking-spoken-box">{spokenText}</p>
              )}

              {furMode === 'speaking' && (
                <span className="thinking-tap-hint">
                  화면을 누르면 음성 안내를 멈춥니다
                </span>
              )}
            </div>

            <div style={{ display: 'flex', flexDirection: 'column', gap: '10px' }}>
              <button
                type="button"
                className="btn-primary"
                onClick={(e) => {
                  e.stopPropagation()
                  handleMicTap('initial')
                }}
              >
                <MicIcon size={20} />
                <span>다시 말하기</span>
              </button>
              <button
                type="button"
                className="btn-recessed"
                onClick={(e) => {
                  e.stopPropagation()
                  stopAllVoice()
                  setFurMode('idle')
                  setScreen('home')
                }}
              >
                취소
              </button>
            </div>
          </div>
        )}

        {/* ③ 결과 화면 */}
        {screen === 'results' && searchResult && (
          <div
            className="results-screen"
            onClick={() => {
              if (furMode === 'speaking') interruptSpeaking()
            }}
          >
            {/* 작은 털공 + 요약 */}
            <section className="results-summary-bar">
              <FurBall
                mode={furMode}
                level={furLevel}
                size={52}
              />
              <div className="results-summary-text">
                <p className="results-summary-title">
                  {searchResult.center.label} 근처 추천 주차장{' '}
                  <span className="tabular">{searchResult.lots.length}</span>곳
                </p>
                <p className="results-summary-sub">
                  {furMode === 'speaking'
                    ? '음성 안내 중 · 화면을 누르면 멈춤'
                    : furMode === 'listening'
                      ? '듣고 있어요… 번호나 빈자리를 말씀해 주세요'
                      : `${searchResult.center.label} 기준 거리순 추천`}
                  {devMode && lastQuerySource && (
                    <span
                      className="query-source-badge"
                      style={{
                        display: 'inline-block',
                        marginLeft: 6,
                        padding: '1px 5px',
                        borderRadius: 4,
                        fontSize: 10,
                        fontWeight: 600,
                        verticalAlign: 'middle',
                        background: lastQuerySource === 'llm' ? '#2563EB' : '#64748B',
                        color: '#FFFFFF',
                        lineHeight: 1.3,
                      }}
                      title={lastQuerySource === 'llm' ? 'Gemma-3-270m 온디바이스 AI 모델로 해석됨' : '규칙 엔진으로 해석됨'}
                    >
                      {lastRuleReason === 'my_parking' ? (
                        <>내 주차장 · 규칙</>
                      ) : lastQuerySource === 'llm' ? (
                        <>AI{lastQueryLatencyMs !== null && ` · ${(lastQueryLatencyMs / 1000).toFixed(1)}초`}</>
                      ) : (
                        <>규칙 · {lastQueryLatencyMs !== null ? `${(lastQueryLatencyMs / 1000).toFixed(1)}초` : '0.0초'}{lastRuleReason ? ` · ${formatRuleReason(lastRuleReason)}` : ''}</>
                      )}
                    </span>
                  )}
                </p>
              </div>
              <button
                type="button"
                className="header-text-btn"
                onClick={(e) => {
                  e.stopPropagation()
                  handleSelectLotFromResults(0)
                }}
              >
                지도 보기
              </button>
            </section>

            {/* [3] 가게/건물 정보 카드 */}
            {searchResult.store && (
              <section className="store-action-card" aria-label="가게 정보">
                <div className="store-action-card__header">
                  <div className="store-action-card__info">
                    <h3 className="store-action-card__name">{searchResult.store.name}</h3>
                    {searchResult.store.address && (
                      <p className="store-action-card__addr">{searchResult.store.address}</p>
                    )}
                  </div>
                  {searchResult.store.hasOwnLot ? (
                    <span className="store-badge store-badge--own">자체 주차장 확인됨</span>
                  ) : (
                    <span className="store-badge store-badge--none">자체 주차장 미확인</span>
                  )}
                </div>
                <div className="store-action-card__actions">
                  {searchResult.store.phone ? (
                    <a
                      href={`tel:${searchResult.store.phone.replace(/[^0-9-]/g, '')}`}
                      className="btn-secondary store-action-card__btn"
                      onClick={(e) => {
                        e.stopPropagation()
                        markReloadOnReturn()   // 통화 뒤에도 마이크가 끊김 상태로 남는다
                      }}
                    >
                      <PhoneIcon size={16} />
                      <span>{searchResult.store.phone} 주차 문의</span>
                    </a>
                  ) : searchResult.store.id ? (
                    <a
                      href={`https://place.map.kakao.com/${searchResult.store.id}`}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="btn-secondary store-action-card__btn"
                      onClick={(e) => e.stopPropagation()}
                    >
                      <InfoIcon size={16} />
                      <span>카카오맵에서 가게 정보 보기</span>
                    </a>
                  ) : null}
                  {!searchResult.store.hasOwnLot && (
                    <div className="store-choice-touch-row">
                      <button
                        type="button"
                        className="btn-primary store-action-card__btn"
                        onClick={(e) => {
                          e.stopPropagation()
                          stopAllVoice()
                          setFurMode('idle')
                          startKakaoNavigationWithMode('auto', {
                            name: searchResult.store!.name,
                            lat: searchResult.store!.lat,
                            lng: searchResult.store!.lng,
                          })
                        }}
                      >
                        가게로 바로 안내
                      </button>
                      <button
                        type="button"
                        className="btn-secondary store-action-card__btn"
                        onClick={(e) => {
                          e.stopPropagation()
                          stopAllVoice()
                          setFurMode('idle')
                          const first = searchResult.lots[0]
                          if (first) {
                            const feeSummary =
                              searchResult.isOutsideSeoul || first.feeUnknown
                                ? ''
                                : `, ${feePerHourText(first.feePerHour, false, first.freeBaseMinutes)}`
                            const tail = feeSummary || formatDistanceSpoken(first.distanceM)
                            const lastCode = tail.charCodeAt(tail.length - 1) - 0xac00
                            const ending =
                              lastCode >= 0 && lastCode < 11172 && lastCode % 28 !== 0 ? '이에요' : '예요'
                            const speech = `근처 주차장 ${searchResult.lots.length}곳 찾았어요. 1번 ${first.name}, ${formatDistanceSpoken(first.distanceM)}${feeSummary}${ending}. 몇 번으로 갈까요?`
                            speakMessage(speech, () => listenAfterSpeech('followup'))
                          }
                        }}
                      >
                        근처 주차장 안내
                      </button>
                    </div>
                  )}
                </div>
              </section>
            )}

            {/* 카드 최대 3개 */}
            <div className="results-list" role="list" aria-label="추천 주차장 목록">
              {searchResult.lots.slice(0, 3).map((lot, idx) => {
                const isTop = idx === 0
                const fresh = lot.realtimeFresh && lot.realtime !== null
                const avail = lot.realtime?.available ?? 0
                const timeInfo = lot.realtime ? formatTimeHHMM(lot.realtime.updatedAt) : null

                return (
                  <button
                    key={lot.id}
                    type="button"
                    className={`lot-card ${isTop ? 'lot-card--top' : ''}`}
                    onClick={() => handleSelectLotFromResults(idx)}
                  >
                    <div className="lot-card__left">
                      <span
                        className={`lot-rank tabular ${
                          isTop ? 'lot-rank--top' : ''
                        }`}
                      >
                        {idx + 1}
                      </span>

                      <div className="lot-info">
                        <h2 className="lot-name">{lot.name}</h2>

                        <div className="lot-meta tabular">
                          <span className="lot-distance">
                            {formatDistance(lot.distanceM)}
                          </span>
                          {basicInfoOnly(lot) ? (
                            lot.address && (
                              <>
                                <span className="lot-dot">·</span>
                                <span className="lot-operator">{lot.address}</span>
                              </>
                            )
                          ) : (
                            <>
                              <span className="lot-dot">·</span>
                              <span className="lot-fee">
                                {feePerHourText(lot.feePerHour, lot.feeUnknown, lot.freeBaseMinutes)}
                              </span>
                              <span className="lot-dot">·</span>
                              <span className="lot-operator">
                                {formatOperatingStatus(lot)}
                              </span>
                            </>
                          )}
                        </div>

                        <div className="lot-badges">
                          {lot.favorite && (
                            <span className="chip chip--fav">
                              지난번 만족한 곳
                            </span>
                          )}


                          {fresh && timeInfo ? (
                            <span
                              className={`chip tabular ${
                                avail > 0 ? 'chip--avail' : 'chip--full'
                              }`}
                            >
                              <span className="status-dot" />
                              {avail > 0
                                ? `여유 ${avail}면 · ${timeInfo.hhmm} 기준`
                                : `만차 · ${timeInfo.hhmm} 기준`}
                            </span>
                          ) : (
                            !lot.feeUnknown && (
                              <span className="chip chip--muted">
                                실시간 정보 없음
                              </span>
                            )
                          )}
                        </div>
                      </div>
                    </div>

                    <span className="lot-arrow" aria-hidden="true">
                      <NavArrowIcon size={18} />
                    </span>
                  </button>
                )
              })}
            </div>

            {/* 하단 음성 안내 바 */}
            <section className="voice-prompt-bar">
              <p className="voice-prompt-bar__text">
                “<span className="voice-prompt-bar__highlight">1번으로 안내해줘</span>”라고 말해보세요
              </p>
              <button
                type="button"
                className={`voice-prompt-btn ${highlightMic ? 'pulse-highlight' : ''}`}
                onClick={(e) => {
                  e.stopPropagation()
                  handleMicTap('followup')
                }}
              >
                <MicIcon size={18} />
                <span>마이크</span>
              </button>
            </section>
          </div>
        )}

        {/* ④ 지도 화면 */}
        {screen === 'map' && currentLot && searchResult && (
          <div className="map-screen">
            <div className={`map-container ${isMapNavigating ? 'map-container--full' : ''}`}>
              {/* 바닥에는 항상 실제 카카오맵(MapCanvas)을 깔아두어 삼선(☰)으로 패널을 닫으면 즉시 전체화면 지도가 보이도록 함 */}
              <MapCanvas
                lots={searchResult.lots}
                selectedIndex={selectedLotIndex}
                onSelectIndex={(idx) => setSelectedLotIndex(idx)}
                origin={userLocation}
                center={searchResult.center}
                isNavigating={isMapNavigating}
              />

              {/* 길안내 중: PC/웹에서 실제 카카오맵 iframe이 있을 때만 좌측 상단 삼선(☰) 버튼 표시 (가짜 패널 절대 사용 안 함) */}
              {isMapNavigating && kakaoNaviIframeUrl && (
                <button
                  type="button"
                  className={`navi-hamburger-btn ${
                    naviPanelOpen ? 'navi-hamburger-btn--in-header' : 'navi-hamburger-btn--floating'
                  }`}
                  aria-label={naviPanelOpen ? '길찾기 패널 닫고 주행 지도 보기' : '길찾기 패널 열기'}
                  title={naviPanelOpen ? '길찾기 패널 닫고 주행 지도 보기' : '길찾기 패널 열기'}
                  onClick={() => setNaviPanelOpen((prev) => !prev)}
                >
                  <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.3" strokeLinecap="round">
                    <line x1="4" y1="6" x2="20" y2="6" />
                    <line x1="4" y1="12" x2="20" y2="12" />
                    <line x1="4" y1="18" x2="20" y2="18" />
                  </svg>
                  {!naviPanelOpen && <span className="navi-hamburger-btn__label">경로 목록</span>}
                </button>
              )}

              {/* 웹에서 실제 카카오맵 길찾기 패널이 열려 있을 때 하단에 '주행 시작 · 전체 지도 보기' 버튼 표시 */}
              {isMapNavigating && naviPanelOpen && kakaoNaviIframeUrl && (
                <div className="navi-start-drive-bar">
                  <button
                    type="button"
                    className="navi-start-drive-btn"
                    onClick={() => setNaviPanelOpen(false)}
                  >
                    <NavArrowIcon size={20} />
                    <span>주행 시작 · 전체 지도 보기</span>
                  </button>
                </div>
              )}

              {/* 전체화면 실제 카카오맵 주행 화면 (핸드폰에서는 '길안내 시작' 즉시 바로 이 실제 카카오맵 주행 화면이 뜨고, PC에서는 삼선 ☰ 또는 '주행 시작' 클릭 시 표시) */}
              {isMapNavigating && (!naviPanelOpen || !kakaoNaviIframeUrl) && (
                <>
                  <header
                    className={`navi-driving-hud-top ${
                      !kakaoNaviIframeUrl ? 'navi-driving-hud-top--fullwidth' : ''
                    }`}
                    role="status"
                    aria-label="실시간 주행 안내 배너"
                  >
                    <div className="navi-driving-hud-top__main">
                      <span className="navi-driving-hud-top__badge">주행 안내</span>
                      <strong className="navi-driving-hud-top__dist tabular">
                        {formatDistance(Math.min(250, Math.max(50, Math.round(currentLot.distanceM * 0.45))))}
                      </strong>
                      <span className="navi-driving-hud-top__dir">
                        {currentLot.name} 방면 진입
                      </span>
                    </div>
                  </header>

                  <footer className="navi-driving-hud-bottom" aria-label="주행 요약 및 도착 확인">
                    <div className="navi-driving-hud-bottom__info">
                      <strong className="navi-driving-hud-bottom__eta tabular">
                        약 {Math.max(1, Math.round(currentLot.distanceM / 220))}분 남음 · {formatDistance(currentLot.distanceM)}
                      </strong>
                      <span className="navi-driving-hud-bottom__dest">
                        목적지: {currentLot.name}
                      </span>
                    </div>
                    <button
                      type="button"
                      className="navi-driving-hud-bottom__done"
                      onClick={handleParkingComplete}
                    >
                      주차 완료
                    </button>
                  </footer>
                </>
              )}

              {/* 실제 카카오맵 iframe (가짜 패널은 완전히 삭제함) */}
              {isMapNavigating && naviPanelOpen && kakaoNaviIframeUrl && (
                <iframe
                  src={kakaoNaviIframeUrl}
                  title={`${currentLot.name} 카카오맵 길안내`}
                  className="kakao-navi-iframe"
                  allow="geolocation"
                />
              )}
            </div>

            {!isMapNavigating && (
            <section className="map-bottom-sheet">
              <div className="sheet-handle" />

              <div className="map-sheet-header">
                <div style={{ flex: 1, minWidth: 0 }}>
                  <h2 className="map-sheet-title">{currentLot.name}</h2>
                  <p className="map-sheet-address">{currentLot.address}</p>
                </div>

                {currentLot.realtimeFresh && currentLot.realtime ? (
                  <span
                    className={`chip tabular ${
                      currentLot.realtime.available > 0 ? 'chip--avail' : 'chip--full'
                    }`}
                  >
                    <span className="status-dot" />
                    {currentLot.realtime.available > 0
                      ? `여유 ${currentLot.realtime.available}면 · ${formatTimeHHMM(currentLot.realtime.updatedAt).hhmm} 기준`
                      : `만차 · ${formatTimeHHMM(currentLot.realtime.updatedAt).hhmm} 기준`}
                  </span>
                ) : basicInfoOnly(currentLot) ? null : (
                  <span className="chip chip--muted">실시간 정보 없음</span>
                )}
              </div>

              {/* 거리 / 요금 / 운영 3칸 */}
              <div className="spec-grid tabular">
                <div className="spec-cell">
                  <span className="spec-label">거리</span>
                  <span className="spec-value">
                    {formatDistance(currentLot.distanceM)}
                  </span>
                </div>
                {!basicInfoOnly(currentLot) && (
                  <>
                    <div className="spec-cell">
                      <span className="spec-label">시간당 요금</span>
                      <span className="spec-value spec-value--accent">
                        {formatFee(currentLot.feePerHour, currentLot.feeUnknown, currentLot.freeBaseMinutes)}
                      </span>
                    </div>
                    <div className="spec-cell">
                      <span className="spec-label">운영</span>
                      <span className="spec-value">
                        {currentLot.open24h ? '24시간' : currentLot.openNow ? '운영 중' : '종료'}
                      </span>
                    </div>
                  </>
                )}
              </div>

              <div className="map-sheet-actions">
                <div className="map-sheet-actions__row">
                  <button
                    type="button"
                    className={`btn-primary map-sheet-btn-nav ${highlightNaviBtn ? 'pulse-highlight' : ''}`}
                    onClick={() => {
                      setHighlightNaviBtn(false)
                      handleStartKakaoNavi()
                    }}
                  >
                    <NavArrowIcon size={20} />
                    <span>길안내 시작</span>
                  </button>
                  <button
                    type="button"
                    className={`map-mic-btn ${highlightMic ? 'pulse-highlight' : ''}`}
                    aria-label="마이크 누르고 말하기"
                    title="마이크 누르고 말하기"
                    onClick={(e) => {
                      e.stopPropagation()
                      handleMicTap('followup')
                    }}
                  >
                    <MicIcon size={22} />
                  </button>
                </div>
                {/* 주차 완료는 이 주차장으로 길안내를 시작한 뒤에만 보인다 (길안내 전에는 필요 없음) */}
                {readPendingRoute()?.lotId === currentLot.id && (
                  <button
                    type="button"
                    className="map-sheet-btn-done"
                    onClick={handleParkingComplete}
                  >
                    주차 완료
                  </button>
                )}
              </div>
            </section>
            )}
          </div>
        )}

        {/* ⑤ 만족도 화면 (정산요금·이용시간 표시 금지) */}
        {(screen === 'satisfaction' || screen === 'save_sheet') && (currentLot || feedbackOverrideLot) && (
          <div className="satisfaction-screen">
            <div className="satisfaction-top">
              <span className="done-badge">주차 완료</span>
              <h2 className="satisfaction-title">
                {isStoreFeedback && feedbackOverrideLot
                  ? `${feedbackOverrideLot.name}, 잘 다녀오셨나요? 만족하셨나요?`
                  : feedbackOverrideLot
                    ? `${feedbackOverrideLot.name}에 주차하셨나요? 만족하셨나요?`
                    : '이 주차장 만족하셨나요?'}
              </h2>
              <p className="satisfaction-lot-name">
                {feedbackOverrideLot?.name ?? currentLot?.name}
              </p>
            </div>

            <FurBall mode="idle" level={0} size={190} />

            <div className="satisfaction-actions">
              <button
                type="button"
                className="btn-primary"
                onClick={handleFeedbackGood}
              >
                좋았어요
              </button>
              <button
                type="button"
                className="btn-secondary"
                onClick={handleFeedbackBad}
              >
                아쉬워요
              </button>
            </div>
          </div>
        )}

        {/* ⑦ MY 화면 */}
        {screen === 'my' && (
          <div className="settings-screen my-screen">
            {/* 카카오 계정 카드 */}
            <section className="settings-section" aria-labelledby="my-account-heading">
              <div className="settings-section__header">
                <h2 id="my-account-heading" className="settings-section__title">
                  카카오 계정
                </h2>
              </div>
              <div className="settings-group">
                <div className="setting-block">
                  <div className="setting-block__row" style={{ alignItems: 'center' }}>
                    <div>
                      <span className="setting-block__label" style={{ display: 'block' }}>
                        카카오 계정
                      </span>
                      <span style={{ fontSize: 13, opacity: 0.75 }}>
                        {userSession.loggedIn
                          ? `${userSession.nickname}님으로 로그인됨`
                          : '로그인되지 않음'}
                      </span>
                    </div>
                    {userSession.loggedIn && (
                      <button
                        type="button"
                        className="btn-secondary"
                        style={{ minHeight: 40, width: 'auto', padding: '0 16px' }}
                        onClick={async () => {
                          await logoutUser()
                          setUserSession({ loggedIn: false })
                          const favs = await fetchFavoritesUnified(false)
                          setFavorites(favs)
                          showToast('로그아웃되었어요')
                        }}
                      >
                        로그아웃
                      </button>
                    )}
                  </div>
                  {!userSession.loggedIn && (
                    <p className="setting-block__hint" style={{ margin: '6px 0 0', fontSize: 13, color: 'var(--subtext)', lineHeight: 1.5 }}>
                      주차 후 '좋았어요'를 누르면 내 주차장에 저장할 수 있어요
                    </p>
                  )}
                </div>
              </div>
            </section>

            {/* 저장한 곳: 왼쪽 가게, 오른쪽 주차장 */}
            <section className="settings-section" aria-labelledby="my-fav-heading">
              <div className="settings-section__header">
                <h2 id="my-fav-heading" className="settings-section__title">
                  저장한 곳
                </h2>
                <span className="settings-section__count tabular">
                  {tabFavorites.length}곳
                </span>
              </div>

              <div className="segmented my-fav-tabs" role="tablist" aria-label="저장한 곳 종류">
                {([
                  ['store', '가게'],
                  ['lot', '주차장'],
                ] as const).map(([key, label]) => (
                  <button
                    key={key}
                    type="button"
                    role="tab"
                    aria-selected={myFavTab === key}
                    className={`segmented__btn ${myFavTab === key ? 'segmented__btn--active' : ''}`}
                    onClick={() => {
                      setMyFavTab(key)
                      setMyVisibleCount(5)
                    }}
                  >
                    {label}
                  </button>
                ))}
              </div>

              {tabFavorites.length === 0 ? (
                <div className="settings-group">
                  <div className="fav-empty" style={{ padding: '36px 16px', textAlign: 'center', lineHeight: 1.6, color: 'var(--subtext)', fontSize: 14 }}>
                    {myFavTab === 'store'
                      ? "아직 저장한 가게가 없어요. 가게로 길안내를 받은 뒤 '좋았어요'를 누르면 저장할 수 있어요."
                      : "아직 저장한 주차장이 없어요. 주차 후 '좋았어요'를 누르면 저장할 수 있어요."}
                  </div>
                </div>
              ) : (
                <>
                  <div className="settings-group">
                    {visibleFavorites.map((fav) => (
                      <div
                        key={`${fav.lotId}-${fav.destCell}`}
                        className="fav-item"
                        style={{ cursor: 'pointer' }}
                        onClick={() => handleSelectFavoriteForMap(fav)}
                      >
                        <div className="fav-item__info">
                          <p className="fav-item__name">{fav.name}</p>
                          <p className="fav-item__addr">{fav.address}</p>
                        </div>
                        <button
                          type="button"
                          className="fav-remove-btn"
                          aria-label={`${fav.name} 삭제`}
                          onClick={(e) => {
                            e.stopPropagation()
                            handleRemoveSingleFavorite(fav)
                          }}
                        >
                          <CloseIcon size={18} />
                        </button>
                      </div>
                    ))}
                  </div>

                  {hasMoreFavorites && (
                    <div style={{ marginTop: 12 }}>
                      <button
                        type="button"
                        className="btn-secondary"
                        onClick={() => setMyVisibleCount((prev) => prev + 5)}
                      >
                        더 보기 (남은 {tabFavorites.length - myVisibleCount}곳)
                      </button>
                    </div>
                  )}

                  <div style={{ marginTop: 12 }}>
                    <button
                      type="button"
                      className="btn-danger-outline"
                      onClick={() => setConfirmClearOpen(true)}
                    >
                      전체 삭제
                    </button>
                  </div>
                </>
              )}
            </section>
          </div>
        )}

        {/* ⑧ 설정 화면 */}
        {screen === 'settings' && (
          <div className="settings-screen">
            {/* ① AI 모델 */}
            <section className="settings-section" aria-labelledby="ai-model-heading">
              <div className="settings-section__header">
                <h2 id="ai-model-heading" className="settings-section__title">
                  AI 모델
                </h2>
                {devMode && llmStatus.ready && (
                  <span className="settings-section__count" style={{ fontSize: 13 }}>
                    {llmStatus.backend === 'webgpu' ? 'WebGPU' : 'CPU(WASM)'}
                  </span>
                )}
              </div>

              <div className="settings-group">
                {/* 모델 상태 및 다운로드 정보 */}
                <div className="setting-block">
                  <div className="setting-block__row">
                    <span className="setting-block__label">
                      {devMode ? 'Gemma-3-270m LoRA v2' : 'Spotty'}
                    </span>
                    <span className="setting-block__value" style={{ fontWeight: 600 }}>
                      {llmStatus.ready
                        ? '준비됨'
                        : llmStatus.loading
                          ? llmStatus.progress >= 100
                            ? '불러오는 중…'
                            : `받는 중 ${llmStatus.progress}%`
                          : '기본 모드'}
                    </span>
                  </div>

                  {devMode && (
                    <p className="setting-block__hint" style={{ margin: '4px 0 10px', fontSize: 12, opacity: 0.75 }}>
                      기기 내부 브라우저에서 직접 실행되는 경량 파인튜닝 모델(fp16 ONNX, 약 300MB)입니다.
                      {llmStats.downloadTimeMs && (
                        <> · 첫 다운로드: {(llmStats.downloadTimeMs / 1000).toFixed(1)}초</>
                      )}
                      {llmStats.loadTimeMs && (
                        <> · 불러오기: {(llmStats.loadTimeMs / 1000).toFixed(1)}초</>
                      )}
                      {llmStatus.backend && (
                        <> · 백엔드: {llmStatus.backend === 'webgpu' ? 'WebGPU' : 'CPU(WASM)'}</>
                      )}
                    </p>
                  )}

                  {devMode && llmStatus.selfCheckInfo && (
                    <p style={{ margin: '0 0 10px', fontSize: 11, opacity: 0.8, color: 'var(--blue)', wordBreak: 'break-all' }}>
                      검증: {llmStatus.selfCheckInfo}
                    </p>
                  )}

                  {/* 2회 연속 크래시로 자동 불러오기가 중단된 경우: 작은 회색 글씨 + 글자 버튼 "다시 받기" */}
                  {llmStatus.crashed && (() => {
                    const lastStage = llmStatus.lastStageInfo ?? getLlmLastStage()
                    const dev = getDeviceInfo()
                    return (
                      <div className="crashed-info-block" style={{ margin: '8px 0 4px' }}>
                        <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 8, flexWrap: 'wrap' }}>
                          <span style={{ fontSize: 13, color: 'var(--subtext)', lineHeight: 1.4 }}>
                            AI 모델을 불러오지 못해 기본 모드로 동작 중이에요
                          </span>
                          <button
                            type="button"
                            className="btn-text-action"
                            style={{ background: 'transparent', border: 'none', color: 'var(--primary)', fontWeight: 600, fontSize: 13, cursor: 'pointer', padding: '4px 0', textDecoration: 'underline' }}
                            onClick={() => {
                              retryLoadModel()
                            }}
                          >
                            다시 받기
                          </button>
                        </div>
                        {devMode && (
                          <div style={{ marginTop: 8, padding: '8px 10px', borderRadius: 8, backgroundColor: 'var(--recessed)', fontSize: 11, opacity: 0.85, lineHeight: 1.4 }}>
                            {lastStage && (
                              <div style={{ fontFamily: 'monospace', marginBottom: 2 }}>
                                마지막 단계: {lastStage.stage} · {lastStage.time} {lastStage.detail ? `(${lastStage.detail})` : ''}
                              </div>
                            )}
                            <div>
                              환경: WebGPU {dev.hasGpu ? '있음' : '없음'} · {dev.osVer} · JS힙: {dev.memStr}
                            </div>
                          </div>
                        )}
                      </div>
                    )
                  })()}

                  {!llmStats.hasDownloaded && !llmStatus.ready && !llmStatus.crashed && (
                    <button
                      type="button"
                      className="btn-primary"
                      disabled={llmStatus.loading}
                      onClick={() => {
                        startLoadModel()
                      }}
                    >
                      {llmStatus.loading
                        ? llmStatus.progress >= 100
                          ? 'AI 모델 불러오는 중…'
                          : `AI 모델 받는 중… (${llmStatus.progress}%)`
                        : 'AI 모델 받기 (약 300MB, 와이파이 권장)'}
                    </button>
                  )}

                  {(llmStatus.ready || llmStats.hasDownloaded) && (
                    <button
                      type="button"
                      className="btn-danger-outline"
                      style={{ marginTop: 8 }}
                      onClick={async () => {
                        await deleteModelCache()
                        disposeLlm()
                        setLlmStats(getLlmStats())
                        showToast('저장된 AI 모델을 삭제했어요')
                      }}
                    >
                      모델 삭제
                    </button>
                  )}
                </div>

                {/* AI 모델 켜기/끄기 토글 (개발자 모드 전용) */}
                {devMode && (
                  <div className="setting-block">
                    <div className="setting-block__row" style={{ alignItems: 'center' }}>
                      <div>
                        <span className="setting-block__label" style={{ display: 'block' }}>
                          AI 모델 사용
                        </span>
                        <span style={{ fontSize: 12, opacity: 0.65 }}>
                          끄면 정규식 규칙 추출기만 사용합니다 (비교 시연용)
                        </span>
                      </div>
                    </div>
                    <div className="segmented" role="group" aria-label="AI 모델 사용 여부" style={{ marginTop: 8 }}>
                      <button
                        type="button"
                        className={`segmented__btn ${!llmStats.disabled ? 'segmented__btn--active' : ''}`}
                        onClick={() => {
                          saveLlmStats({ disabled: false })
                          setLlmStats(getLlmStats())
                        }}
                      >
                        켜짐
                      </button>
                      <button
                        type="button"
                        className={`segmented__btn ${llmStats.disabled ? 'segmented__btn--active' : ''}`}
                        onClick={() => {
                          saveLlmStats({ disabled: true })
                          setLlmStats(getLlmStats())
                        }}
                      >
                        꺼짐
                      </button>
                    </div>
                  </div>
                )}
              </div>
            </section>

            {/* ② 알림 및 기본 설정 */}
            <section className="settings-section" aria-labelledby="pref-heading">
              <div className="settings-section__header">
                <h2 id="pref-heading" className="settings-section__title">
                  알림 및 기본 설정
                </h2>
              </div>

              <div className="settings-group">
                <div className="setting-block">
                  <div className="setting-block__row">
                    <span className="setting-block__label">길안내 알림</span>
                    <span className="setting-block__value">
                      {!notiStatus.supported
                        ? '사용 불가'
                        : notiStatus.permission === 'granted'
                          ? '켜짐'
                          : notiStatus.permission === 'denied'
                            ? '차단됨'
                            : '허용 전'}
                    </span>
                  </div>
                  <p className="setting-block__hint" style={{ margin: '4px 0 10px', fontSize: 13, opacity: 0.75 }}>
                    {!notiStatus.supported
                      ? notiStatus.standalone
                        ? '이 기기는 웹 알림을 지원하지 않아요. (아이폰은 iOS 16.4 이상 필요)'
                        : '아이폰은 사파리 공유 버튼 → "홈 화면에 추가" 후, 홈 화면 아이콘으로 열어야 알림을 쓸 수 있어요.'
                      : notiStatus.permission === 'denied'
                        ? '휴대폰 설정 > 알림에서 Spotty 알림을 허용해 주세요.'
                        : '길안내 중 알림을 누르면 앱으로 돌아와 다른 주차장을 찾아드려요.'}
                  </p>
                  {notiStatus.supported && notiStatus.permission !== 'granted' && (
                    <button
                      type="button"
                      className="btn-primary"
                      onClick={async () => {
                        await requestNotificationPermissionEarly()
                        setNotiStatus(getNotificationStatus())
                      }}
                    >
                      알림 허용
                    </button>
                  )}
                </div>

                <div className="setting-block">
                  <div className="setting-block__row">
                    <span className="setting-block__label">음성 안내 속도</span>
                    <span className="setting-block__value">
                      {settings.voiceRate === 'fast' ? '빠르게' : '보통'}
                    </span>
                  </div>
                  <div className="segmented" role="group" aria-label="음성 안내 속도">
                    {(['normal', 'fast'] as VoiceRate[]).map((rate) => (
                      <button
                        key={rate}
                        type="button"
                        className={`segmented__btn ${
                          settings.voiceRate === rate ? 'segmented__btn--active' : ''
                        }`}
                        onClick={() => updateSettings({ voiceRate: rate })}
                      >
                        {rate === 'normal' ? '보통' : '빠르게'}
                      </button>
                    ))}
                  </div>
                </div>

                <div className="setting-block">
                  <div className="setting-block__row">
                    <span className="setting-block__label">화면 테마</span>
                    <span className="setting-block__value">
                      {settings.theme === 'auto'
                        ? '자동 (18시~07시 야간)'
                        : settings.theme === 'light'
                          ? '주간 모드'
                          : '야간 모드'}
                    </span>
                  </div>
                  <div className="segmented segmented--3" role="group" aria-label="화면 테마">
                    {(
                      [
                        ['auto', '자동'],
                        ['light', '주간'],
                        ['dark', '야간'],
                      ] as [ThemeSetting, string][]
                    ).map(([t, label]) => (
                      <button
                        key={t}
                        type="button"
                        className={`segmented__btn ${
                          settings.theme === t ? 'segmented__btn--active' : ''
                        }`}
                        onClick={() => updateSettings({ theme: t })}
                      >
                        {label}
                      </button>
                    ))}
                  </div>
                </div>
              </div>
            </section>

            {/* ③ 개발자 모드 (?dev=1 주소로 활성화) */}
            {devMode && (
              <section className="settings-section" aria-labelledby="dev-mode-heading">
                <div className="settings-section__header">
                  <h2 id="dev-mode-heading" className="settings-section__title">
                    개발자 모드 (?dev=1)
                  </h2>
                </div>

                <div className="settings-group">
                  {/* AI 실행 방식 선택 (실험용: 자동 / WebGPU / CPU) */}
                  <div className="setting-block">
                    <div className="setting-block__row" style={{ alignItems: 'center' }}>
                      <div>
                        <span className="setting-block__label" style={{ display: 'block' }}>
                          AI 실행 방식 (실험용)
                        </span>
                        <span style={{ fontSize: 12, opacity: 0.65 }}>
                          자동은 CPU(WASM)로 바로 실행합니다. WebGPU 는 실험용이에요
                        </span>
                      </div>
                    </div>
                    <div
                      className="segmented"
                      role="group"
                      aria-label="AI 실행 방식 선택"
                      style={{ marginTop: 8 }}
                    >
                      {(['auto', 'webgpu', 'wasm'] as const).map((pref) => (
                        <button
                          key={pref}
                          type="button"
                          className={`segmented__btn ${llmBackendPref === pref ? 'segmented__btn--active' : ''}`}
                          onClick={() => {
                            setLlmBackendPrefState(pref)
                            changeBackendPref(pref)
                            if (llmStatus.ready) {
                              disposeLlm()
                            }
                          }}
                        >
                          {pref === 'auto' ? '자동' : pref === 'webgpu' ? 'WebGPU' : 'CPU'}
                        </button>
                      ))}
                    </div>
                  </div>

                  {/* 온디바이스 실측 도구 (고정 질문 10개 속도/정확도 벤치마크) */}
                  <div className="setting-block">
                    <div className="setting-block__row">
                      <span className="setting-block__label">온디바이스 실측 도구</span>
                      <span className="setting-block__value">
                        {benchRunning
                          ? `측정 중… (${benchProgress?.done ?? 0}/${benchProgress?.total ?? 10})`
                          : benchReport
                            ? `${benchReport.exactCount}/${benchReport.totalCount} 일치 (${benchReport.exactRate}%)`
                            : '미측정'}
                      </span>
                    </div>
                    <p className="setting-block__hint" style={{ margin: '4px 0 10px', fontSize: 12, opacity: 0.75 }}>
                      태그별 대표 질문 10개를 모델로 직접 돌려 추론 속도(ms)와 정답 일치 여부를 측정합니다.
                    </p>

                    <button
                      type="button"
                      className="btn-secondary"
                      disabled={!llmStatus.ready || benchRunning}
                      onClick={async () => {
                        setBenchRunning(true)
                        try {
                          const report = await runBenchmark((done, total) => {
                            setBenchProgress({ done, total })
                          })
                          setBenchReport(report)
                        } catch (e) {
                          console.error('벤치마크 실행 실패:', e)
                        } finally {
                          setBenchRunning(false)
                          setBenchProgress(null)
                        }
                      }}
                    >
                      {!llmStatus.ready
                        ? '모델 준비 후 측정 가능'
                        : benchRunning
                          ? `측정 진행 중 (${benchProgress?.done ?? 0}/${benchProgress?.total ?? 10})…`
                          : '속도 측정 (고정 10문항)'}
                    </button>

                    {benchReport && (
                      <div
                        style={{
                          marginTop: 12,
                          padding: '10px 12px',
                          background: 'rgba(0,0,0,0.04)',
                          borderRadius: 8,
                          fontSize: 12,
                          lineHeight: 1.5,
                        }}
                      >
                        <div style={{ display: 'flex', justifyContent: 'space-between', marginBottom: 6, fontWeight: 600 }}>
                          <span>백엔드: {benchReport.backend.toUpperCase()}</span>
                          <span>평균: {benchReport.avgLatencyMs}ms (최대 {benchReport.maxLatencyMs}ms)</span>
                        </div>
                        <div style={{ display: 'flex', flexDirection: 'column', gap: 4 }}>
                          {benchReport.items.map((it) => (
                            <div
                              key={it.id}
                              style={{
                                display: 'flex',
                                justifyContent: 'space-between',
                                alignItems: 'center',
                                padding: '2px 0',
                                borderBottom: '1px dashed rgba(0,0,0,0.08)',
                              }}
                            >
                              <span style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap', maxWidth: '65%' }}>
                                <b style={{ marginRight: 4 }}>[{it.tag}]</b> {it.query}
                              </span>
                              <span>
                                <span style={{ marginRight: 6 }}>{it.latencyMs}ms</span>
                                <span style={{ fontWeight: 700, color: it.isExact ? '#16A34A' : '#DC2626' }}>
                                  {it.isExact ? 'O' : 'X'}
                                </span>
                              </span>
                            </div>
                          ))}
                        </div>
                      </div>
                    )}
                  </div>

                  {/* 최근 질문 로그 (최대 5개, 실측 및 디버깅용) */}
                  <div className="setting-block">
                    <div className="setting-block__row">
                      <span className="setting-block__label">최근 질문 5개 진단 로그</span>
                      <span className="setting-block__value">
                        {recentLogs.length > 0 ? `${recentLogs.length}건 기록됨` : '기록 없음'}
                      </span>
                    </div>
                    <p className="setting-block__hint" style={{ margin: '4px 0 10px', fontSize: 12, opacity: 0.75 }}>
                      실제 발화 시 AI/규칙 엔진 선택 사유, 워커 상태, 앱 시작 시각(새로고침 여부)을 확인합니다.
                    </p>

                    {recentLogs.length === 0 ? (
                      <div style={{ fontSize: 12, opacity: 0.6, padding: '6px 0' }}>아직 음성 또는 텍스트 질문 기록이 없습니다.</div>
                    ) : (
                      <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
                        {recentLogs.map((log) => (
                          <div
                            key={log.id}
                            style={{
                              padding: '8px 10px',
                              background: 'rgba(0,0,0,0.04)',
                              borderRadius: 8,
                              fontSize: 12,
                              lineHeight: 1.4,
                            }}
                          >
                            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 4 }}>
                              <span style={{ fontWeight: 600, maxWidth: '65%', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                                &ldquo;{log.query}&rdquo;
                              </span>
                              <span
                                style={{
                                  padding: '1px 6px',
                                  borderRadius: 4,
                                  fontSize: 10,
                                  fontWeight: 700,
                                  background: log.source === 'llm' ? '#2563EB' : '#64748B',
                                  color: '#FFFFFF',
                                }}
                              >
                                {log.source === 'llm' ? 'AI' : `규칙 · ${formatRuleReason(log.ruleReason)}`}
                              </span>
                            </div>
                            <div style={{ display: 'flex', flexWrap: 'wrap', gap: '4px 10px', fontSize: 11, opacity: 0.8 }}>
                              <span>시간: {log.time}</span>
                              <span>소요: {(log.latencyMs / 1000).toFixed(2)}초</span>
                              <span>워커: {log.hasWorker ? (log.workerReady ? '준비됨' : log.workerLoading ? '로딩중' : '대기') : '없음'}</span>
                              <span>앱시작: {log.appStartedAt}</span>
                            </div>
                          </div>
                        ))}
                      </div>
                    )}
                  </div>

                  {/* 알림 테스트 (개발자 모드) */}
                  <div className="setting-block">
                    <div className="setting-block__row">
                      <span className="setting-block__label">알림 발송 테스트</span>
                    </div>
                    <button
                      type="button"
                      className="btn-secondary"
                      style={{ marginTop: 8 }}
                      onClick={() => {
                        void sendTestNotification().then(setNotiStatus)
                      }}
                    >
                      알림 테스트
                    </button>
                  </div>

                  {/* 개발자 모드 끄기 버튼 */}
                  <div style={{ marginTop: 8 }}>
                    <button
                      type="button"
                      className="btn-secondary"
                      onClick={() => {
                        setDevMode(false)
                        setDevModeState(false)
                        showToast('개발자 모드를 껐어요')
                      }}
                    >
                      개발자 모드 끄기
                    </button>
                  </div>
                </div>
              </section>
            )}

            {/* 공공데이터 안내 */}
            <footer className="settings-footer">
              <div>
                <strong>데이터 안내:</strong> 서울시 공공데이터 (기준일 2026.10.26) 기반입니다. 실시간 빈자리 수치는 갱신 후 20분 이내 정보만 표시합니다.
              </div>
            </footer>
          </div>
        )}
      </main>

      {/* 다시 찾기 기준 고르기 (말로 못 할 때 버튼) */}
      {searchBasePrompt && (
        <div className="sheet-backdrop" role="dialog" aria-modal="true" aria-labelledby="searchbase-title">
          <section className="modal-sheet">
            <div className="sheet-handle" />
            <h2 id="searchbase-title" className="modal-sheet__title">
              어디 근처로 찾을까요?
            </h2>
            <button type="button" className="btn-primary" onClick={() => void runSearchBase('last')}>
              {searchBasePrompt} 근처
            </button>
            <button type="button" className="btn-secondary" onClick={() => void runSearchBase('current')}>
              지금 위치 근처
            </button>
            <button
              type="button"
              className="btn-recessed"
              onClick={() => {
                stopAllVoice()
                setSearchBasePrompt(null)
              }}
            >
              닫기
            </button>
          </section>
        </div>
      )}

      {/* ⑥ 저장 시트 */}
      {screen === 'save_sheet' && saveCandidateLot && (
        <div
          className="sheet-backdrop"
          role="dialog"
          aria-modal="true"
          aria-labelledby="save-sheet-title"
        >
          <section className="modal-sheet">
            <div className="sheet-handle" />
            <h2 id="save-sheet-title" className="modal-sheet__title">
              다음에도 먼저 추천하도록
              <br />
              저장할까요?
            </h2>

            <div className="save-lot-card">
              <div className="save-lot-card__row">
                <h3 className="save-lot-card__name">{saveCandidateLot.name}</h3>
                {!isStoreFeedback && (
                  <span className="save-lot-card__fee tabular">
                    {feePerHourText(
                      saveCandidateLot.feePerHour,
                      saveCandidateLot.feeUnknown,
                      saveCandidateLot.freeBaseMinutes,
                    )}
                  </span>
                )}
              </div>
              <p className="save-lot-card__sub">
                {[saveCandidateLot.operator, saveCandidateLot.address].filter(Boolean).join(' · ')}
              </p>
            </div>

            <button
              type="button"
              className="btn-primary"
              onClick={handleKakaoSave}
            >
              {isStoreFeedback ? '가게 저장하기' : '주차장 저장하기'}
            </button>
            {!userSession.loggedIn && (
              <p className="save-sheet-hint">
                카카오 로그인 후 내 주차장에 저장돼요
              </p>
            )}

            <button
              type="button"
              className="btn-recessed"
              onClick={() => setScreen('results')}
            >
              괜찮아요
            </button>
          </section>
        </div>
      )}

      {/* 글자로 입력 시트 (음성 미지원 또는 수동 입력 시) */}
      {textSheetOpen && (
        <div
          className="sheet-backdrop"
          role="dialog"
          aria-modal="true"
          aria-labelledby="text-sheet-title"
          onClick={() => setTextSheetOpen(false)}
        >
          <section
            className="modal-sheet"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="sheet-handle" />
            <h2 id="text-sheet-title" className="modal-sheet__title">
              글자로 입력
            </h2>
            <p className="modal-sheet__desc">
              찾으시는 목적지나 조건을 입력하거나 아래 예시 문장을 눌러보세요. 서울 밖은 지역 이름과 같이 적어 주세요.
            </p>

            <div className="example-chips">
              {(textSheetContext === 'followup'
                ? EXAMPLE_CHIPS_FOLLOWUP
                : textSheetContext === 'retry'
                  ? EXAMPLE_CHIPS_RETRY
                  : EXAMPLE_CHIPS_INITIAL
              ).map((chip) => (
                <button
                  key={chip}
                  type="button"
                  className="example-chip"
                  onClick={() => handleTextSubmit(chip)}
                >
                  {chip}
                </button>
              ))}
            </div>

            <form
              className="text-input-form"
              onSubmit={(e) => {
                e.preventDefault()
                handleTextSubmit(textDraft)
              }}
            >
              <input
                type="text"
                className="text-input-field"
                placeholder={
                  textSheetContext === 'followup'
                    ? '예: 1번으로 안내해줘, 빈자리 알려줘'
                    : textSheetContext === 'retry'
                      ? '예: 응 다른 데 찾아줘, 아니 도착했어'
                      : '예: 강남역 근처 공영주차장 찾아줘'
                }
                value={textDraft}
                onChange={(e) => setTextDraft(e.target.value)}
                autoFocus
              />
              <button type="submit" className="btn-primary">
                질문하기
              </button>
              <button
                type="button"
                className="btn-recessed"
                onClick={() => setTextSheetOpen(false)}
              >
                닫기
              </button>
            </form>
          </section>
        </div>
      )}

      {/* 즐겨찾기 전체 삭제 확인 시트 (window.confirm 금지) */}
      {confirmClearOpen && (
        <div
          className="sheet-backdrop"
          role="alertdialog"
          aria-modal="true"
          aria-labelledby="confirm-clear-title"
          onClick={() => setConfirmClearOpen(false)}
        >
          <section
            className="modal-sheet"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="sheet-handle" />
            <h2 id="confirm-clear-title" className="modal-sheet__title">
              {myFavTab === 'store' ? '저장한 가게를 모두 삭제할까요?' : '저장된 내 주차장을 모두 삭제할까요?'}
            </h2>
            <p className="modal-sheet__desc">
              삭제한 목록은 복구할 수 없습니다.
            </p>
            <button
              type="button"
              className="btn-danger-solid"
              onClick={handleConfirmClearAllFavorites}
            >
              전체 삭제
            </button>
            <button
              type="button"
              className="btn-recessed"
              onClick={() => setConfirmClearOpen(false)}
            >
              취소
            </button>
          </section>
        </div>
      )}

      {/* PC 환경 GPS 미탑재 안내 및 출발 위치 확인 모달 시트 */}
      {pcLocationConfirmOpen && currentLot && (
        <div
          className="sheet-backdrop"
          role="dialog"
          aria-modal="true"
          aria-labelledby="pc-loc-confirm-title"
          onClick={() => setPcLocationConfirmOpen(false)}
        >
          <section
            className="modal-sheet"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="sheet-handle" />
            <h2 id="pc-loc-confirm-title" className="modal-sheet__title">
              출발 위치를 한 번 더 확인해 주세요
            </h2>
            <p className="modal-sheet__desc">
              컴퓨터에는 GPS가 없어 현재 위치가 실제와 다를 수 있어요. 주행을 시작하기 전에 지도에 표시된 위치가 맞는지 확인해 주세요.
            </p>
            <button
              type="button"
              className="btn-primary"
              onClick={() => startKakaoNavigationWithMode('auto')}
            >
              맞아요, 이 위치에서 출발
            </button>
            <button
              type="button"
              className="btn-secondary"
              onClick={() => startKakaoNavigationWithMode('manual')}
            >
              아니요, 출발지 직접 입력
            </button>
            <button
              type="button"
              className="btn-recessed"
              onClick={() => setPcLocationConfirmOpen(false)}
            >
              취소
            </button>
          </section>
        </div>
      )}

      {/* AI 모델 다운로드 업데이트 모달 */}
      {showModelUpdateModal && (
        <div
          className="sheet-backdrop"
          role="dialog"
          aria-modal="true"
          aria-labelledby="model-update-title"
          onClick={() => setShowModelUpdateModal(false)}
        >
          <section
            className="modal-sheet model-update-modal"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="sheet-handle" />
            <h2 id="model-update-title" className="modal-sheet__title">
              업데이트가 있어요
            </h2>

            {llmStatus.ready ? (
              <div className="model-update-content">
                <p className="model-update-done">준비됐어요</p>
              </div>
            ) : llmStatus.loading ? (
              <div className="model-update-content">
                <p className="model-update-progress tabular">
                  {llmStatus.progress >= 100 ? '불러오는 중…' : `받는 중 ${llmStatus.progress}%`}
                </p>
                <div className="progress-bar-wrap">
                  <div
                    className="progress-bar-fill"
                    style={{ width: `${Math.min(100, Math.max(0, llmStatus.progress))}%` }}
                  />
                </div>
              </div>
            ) : (
              <>
                <p className="modal-sheet__desc">
                  더 정확하게 알아듣는 AI 모델을 받아 주세요. 약 300MB, 와이파이 권장
                </p>
                <div className="model-update-actions">
                  <button
                    type="button"
                    className="btn-primary"
                    onClick={() => {
                      startLoadModel()
                    }}
                  >
                    지금 받기
                  </button>
                  <button
                    type="button"
                    className="btn-recessed"
                    onClick={() => {
                      try {
                        const today = localDateString()
                        setModelDismissedDate(today)
                      } catch {
                        /* ignore */
                      }
                      setShowModelUpdateModal(false)
                    }}
                  >
                    나중에
                  </button>
                </div>
              </>
            )}
          </section>
        </div>
      )}

      {/* 하단 탭 (음성 안내 / 주차장 / MY / 설정) */}
      {!hideBottomNav && (
        <nav className="bottom-nav" aria-label="주요 메뉴">
          <div className="bottom-nav__inner">
            <button
              type="button"
              className={`bottom-nav__tab ${
                screen === 'home' ? 'bottom-nav__tab--active' : ''
              }`}
              onClick={() => {
                stopAllVoice()
                setFurMode('idle')
                setScreen('home')
              }}
            >
              <MicIcon size={22} />
              <span>음성 안내</span>
            </button>

            <button
              type="button"
              className={`bottom-nav__tab ${
                screen === 'results' ? 'bottom-nav__tab--active' : ''
              }`}
              onClick={async () => {
                stopAllVoice()
                setFurMode('idle')
                await ensureSearchResultLoaded()
                setScreen('results')
              }}
            >
              <ParkingIcon size={22} />
              <span>주차장</span>
            </button>

            <button
              type="button"
              className={`bottom-nav__tab ${
                screen === 'my' ? 'bottom-nav__tab--active' : ''
              }`}
              onClick={() => {
                stopAllVoice()
                setFurMode('idle')
                setMyVisibleCount(5)
                void fetchFavoritesUnified(userSession.loggedIn).then(setFavorites)
                setScreen('my')
              }}
            >
              <UserIcon size={22} />
              <span>MY</span>
            </button>

            <button
              type="button"
              className={`bottom-nav__tab ${
                screen === 'settings' ? 'bottom-nav__tab--active' : ''
              }`}
              onClick={() => {
                stopAllVoice()
                setFurMode('idle')
                setRecentLogs(getRecentQueryLogs())
                setScreen('settings')
              }}
            >
              <SettingsIcon size={22} />
              <span>설정</span>
            </button>
          </div>
        </nav>
      )}

      {/* 빌드 시각 (개발자 모드 전용) */}
      {devMode && (
        <div
          style={{ position: 'fixed', left: 4, right: 4, bottom: 2, zIndex: 99999, fontSize: 10, lineHeight: 1.25, color: '#888', pointerEvents: 'none', textAlign: 'center', wordBreak: 'keep-all' }}
        >
          빌드 {__BUILD_TIME__.slice(5, 16).replace('T', ' ')}Z · {debugLine}
        </div>
      )}
      {devMode && voiceLogView.length > 0 && (
        <div
          style={{ position: 'fixed', left: 4, top: 4, zIndex: 99999, maxWidth: '70vw', fontSize: 10, lineHeight: 1.3, color: '#fff', background: 'rgba(0,0,0,0.6)', padding: '4px 6px', borderRadius: 6, pointerEvents: 'none', whiteSpace: 'pre-wrap' }}
        >
          {voiceLogView.join('\n')}
        </div>
      )}
      {toastMsg && (
        <div className="toast-banner" role="status" aria-live="polite">
          {toastMsg}
        </div>
      )}
    </div>
  )
}
