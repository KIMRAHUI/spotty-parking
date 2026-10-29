import { createFurBall, type FurBall } from './furBall'

export type FloatingBallTheme = 'light' | 'dark'
export type FloatingBallStatus = 'available' | 'full' | 'unknown'

declare global {
  interface Window {
    documentPictureInPicture?: {
      requestWindow: (options?: {
        width?: number
        height?: number
        disallowReturnToOpener?: boolean
      }) => Promise<Window>
      window?: Window | null
    }
  }
}

/**
 * false (1번 방법): 네모 배경·상단 바·상태 점 없이 100% 투명한 '진짜 털공만' 지도 위에 띄움 (언제든 true로 바꾸면 이전 브라우저 PIP 방식으로 즉시 복구됨)
 * true (이전 방법): 브라우저 외부 PIP 창(Document PIP · Video PIP 모두 유튜브 쇼츠 스타일 슬림 세로형 9:16, 180x320) 사용
 */
export const USE_BROWSER_PIP = true // 컴퓨터에서도 카카오맵 탭 위에 털공 창(Document PIP)을 띄운다

const OVERLAY_BALL_PX = 54
// 유튜브 쇼츠 스타일 초슬림 세로형 9:16 (면적 1/4: 90x160). 가로·세로 모두 절반으로 줄여 화면 가림 최소화.
const VIDEO_PIP_WIDTH = 90
const VIDEO_PIP_HEIGHT = 160
const WEBGL_SIZE = 512

const STATUS_COLORS: Record<FloatingBallStatus, string> = {
  available: '#16A34A',
  full: '#DC2626',
  unknown: '#94A3B8',
}

const BG_COLORS: Record<FloatingBallTheme, string> = {
  light: '#EDF4FC',
  dark: '#111A2B',
}

function isMobileBrowser(): boolean {
  if (typeof navigator === 'undefined') return false
  return /Android|iPhone|iPad|iPod|Mobile/i.test(navigator.userAgent)
}

let prepared = false
let currentTheme: FloatingBallTheme = 'light'
let currentStatus: FloatingBallStatus = 'unknown'
let statusInitialized = false

let canvas2d: HTMLCanvasElement | null = null
let ctx2d: CanvasRenderingContext2D | null = null
let webglCanvas: HTMLCanvasElement | null = null
let snapshotCanvas: HTMLCanvasElement | null = null
let snapshotCtx: CanvasRenderingContext2D | null = null
let videoEl: HTMLVideoElement | null = null
let stream: MediaStream | null = null
let fur: FurBall | null = null

// 1번 방법: 100% 투명 배경 인앱 플로팅 털공 전용 2D 캔버스 (WebGL 컨텍스트 중복 생성을 막아 모바일 검은 화면/컨텍스트 유실 원천 방지) + 책갈피(Stash) 핸들
let overlayCanvas: HTMLCanvasElement | null = null
let overlayCtx: CanvasRenderingContext2D | null = null
let overlayStashBtn: HTMLButtonElement | null = null
let overlayStashedSide: 'left' | 'right' | null = null
let overlayActive = false

// 이전 방법(복구용): Document PIP 창 참조
let docPipWin: Window | null = null
let docPipCanvas: HTMLCanvasElement | null = null
let docPipCtx: CanvasRenderingContext2D | null = null
let docPipRafId = 0

let rafId = 0
let bgIntervalId: number | null = null
let bounceLevel = 0
let lastTickTime = 0

function setupMediaSession() {
  if (typeof navigator === 'undefined' || !('mediaSession' in navigator)) return
  try {
    navigator.mediaSession.metadata = new MediaMetadata({
      title: 'Voice Copilot',
    })
    const returnOnPipControl = () => {
      if (document.pictureInPictureElement === videoEl) {
        returnToServiceFromPip()
      }
    }
    navigator.mediaSession.setActionHandler('play', returnOnPipControl)
    navigator.mediaSession.setActionHandler('pause', returnOnPipControl)
  } catch {
    /* 일부 브라우저에서 지원하지 않는 액션 무시 */
  }
}

function drawFurBallScene(
  targetCtx: CanvasRenderingContext2D,
  width: number,
  height: number,
  dpr: number,
  now: number,
  showStatusDot: boolean,
) {
  const bg = BG_COLORS[currentTheme]
  targetCtx.fillStyle = bg
  targetCtx.fillRect(0, 0, width, height)

  const minDim = Math.min(width, height)
  const isSlimVertical = height > width * 1.3

  const sourceCanvas = snapshotCanvas ?? webglCanvas
  if (sourceCanvas) {
    const isHidden = typeof document !== 'undefined' && document.visibilityState !== 'visible'
    const t = now / 1000
    const extraScale = isHidden
      ? 1 + Math.sin(t * 1.6) * 0.025 + bounceLevel * 0.14
      : 1
    const isWide = width > height * 1.3
    const drawSize = Math.round(minDim * (isSlimVertical ? 1.08 : isWide ? 1.15 : 1.22) * extraScale)
    const offsetX = Math.round((width - drawSize) / 2)
    const offsetY = Math.round((height - drawSize) / 2)
    targetCtx.imageSmoothingEnabled = true
    targetCtx.imageSmoothingQuality = 'high'
    targetCtx.drawImage(sourceCanvas, offsetX, offsetY, drawSize, drawSize)
  }

  if (showStatusDot) {
    const dotRadius = 5 * dpr
    const centerX = width / 2
    const centerY = height / 2
    const ballVisualRadius = minDim * 0.45
    const dotOffset = ballVisualRadius * 0.68
    const dotX = Math.round(centerX + dotOffset)
    const dotY = Math.round(centerY + dotOffset)

    targetCtx.beginPath()
    targetCtx.arc(dotX, dotY, dotRadius, 0, Math.PI * 2)
    targetCtx.fillStyle = STATUS_COLORS[currentStatus]
    targetCtx.fill()
  }
}

function renderComposite(captureWebgl: boolean, now: number) {
  if (!ctx2d || !canvas2d) return

  const dt = lastTickTime > 0 ? Math.min(0.1, (now - lastTickTime) / 1000) : 0.016
  lastTickTime = now

  if (bounceLevel > 0) {
    bounceLevel = Math.max(0, bounceLevel - dt * 2.2)
    fur?.setMode('listening')
    fur?.setLevel(bounceLevel)
    if (bounceLevel <= 0.001) {
      bounceLevel = 0
      fur?.setMode('idle')
      fur?.setLevel(0)
    }
  }

  if (captureWebgl && webglCanvas && snapshotCtx) {
    try {
      snapshotCtx.clearRect(0, 0, WEBGL_SIZE, WEBGL_SIZE)
      snapshotCtx.drawImage(webglCanvas, 0, 0, WEBGL_SIZE, WEBGL_SIZE)
    } catch {
      /* WebGL 컨텍스트 손실 시 이전 스냅샷 유지 */
    }
  }

  // 인앱 100% 투명 털공 캔버스(2D)에도 동일한 고해상도 털공 스냅샷 복사 (WebGL 중복 생성 없이 투명하게 표시)
  if (overlayActive && overlayCtx && overlayCanvas) {
    const src = snapshotCanvas ?? webglCanvas
    if (src) {
      const targetSize = OVERLAY_BALL_PX * 2
      if (overlayCanvas.width !== targetSize || overlayCanvas.height !== targetSize) {
        overlayCanvas.width = targetSize
        overlayCanvas.height = targetSize
      }
      overlayCtx.clearRect(0, 0, targetSize, targetSize)
      overlayCtx.imageSmoothingEnabled = true
      overlayCtx.imageSmoothingQuality = 'high'
      overlayCtx.drawImage(src, 0, 0, targetSize, targetSize)
    }
  }

  drawFurBallScene(ctx2d, VIDEO_PIP_WIDTH, VIDEO_PIP_HEIGHT, 1, now, false)

  if (docPipCtx && docPipCanvas && docPipWin && !docPipWin.closed) {
    const targetW = VIDEO_PIP_WIDTH * 2
    const targetH = VIDEO_PIP_HEIGHT * 2
    if (docPipCanvas.width !== targetW || docPipCanvas.height !== targetH) {
      docPipCanvas.width = targetW
      docPipCanvas.height = targetH
    }
    docPipWin.document.body.style.backgroundColor = BG_COLORS[currentTheme]
    drawFurBallScene(docPipCtx, targetW, targetH, 2, now, false)
  }
}

function setOverlayStashed(side: 'left' | 'right' | null, topPx?: number) {
  overlayStashedSide = side
  if (!overlayCanvas || !overlayStashBtn) return

  if (side === null) {
    overlayStashBtn.style.display = 'none'
    if (overlayActive) {
      overlayCanvas.style.display = 'block'
      // 화면 안쪽으로 자연스럽게 복귀
      const currentTop = overlayCanvas.style.top || `${window.innerHeight - OVERLAY_BALL_PX - 28}px`
      overlayCanvas.style.top = currentTop
      if (overlayCanvas.style.left === 'auto' || !overlayCanvas.style.left) {
        overlayCanvas.style.right = '18px'
      } else {
        const parsedLeft = parseFloat(overlayCanvas.style.left)
        const clampedLeft = Math.min(
          Math.max(14, parsedLeft),
          Math.max(14, window.innerWidth - OVERLAY_BALL_PX - 14),
        )
        overlayCanvas.style.left = `${Math.round(clampedLeft)}px`
      }
    }
    return
  }

  // 책갈피 상태로 접기: 털공 캔버스는 숨기고 화면 가장자리에 반투명 책갈피 탭(< 또는 >) 표시
  overlayCanvas.style.display = 'none'
  const tabTop =
    typeof topPx === 'number'
      ? Math.min(Math.max(72, topPx), Math.max(72, window.innerHeight - 96))
      : Math.max(72, window.innerHeight - 130)

  overlayStashBtn.style.top = `${Math.round(tabTop)}px`
  if (side === 'right') {
    overlayStashBtn.style.right = '0px'
    overlayStashBtn.style.left = 'auto'
    overlayStashBtn.style.borderRadius = '14px 0 0 14px'
    overlayStashBtn.innerHTML = `
      <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.6" stroke-linecap="round" stroke-linejoin="round">
        <polyline points="15 18 9 12 15 6"></polyline>
      </svg>
    `
  } else {
    overlayStashBtn.style.left = '0px'
    overlayStashBtn.style.right = 'auto'
    overlayStashBtn.style.borderRadius = '0 14px 14px 0'
    overlayStashBtn.innerHTML = `
      <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.6" stroke-linecap="round" stroke-linejoin="round">
        <polyline points="9 18 15 12 9 6"></polyline>
      </svg>
    `
  }
  overlayStashBtn.style.display = 'flex'
}

function ensureTransparentOverlayBall(): void {
  if (typeof document === 'undefined') return
  if (overlayCanvas && document.body.contains(overlayCanvas)) return

  const c = document.createElement('canvas')
  c.id = 'vc-transparent-furball'
  c.setAttribute('role', 'button')
  c.setAttribute('tabindex', '0')
  c.setAttribute('aria-label', '털공 눌러서 음성 안내로 돌아가기 (옆으로 밀면 책갈피로 숨김)')
  c.title = '클릭: 음성 안내로 복귀 / 화면 끝으로 밀기: 책갈피로 접기'
  c.style.cssText = [
    'position:fixed',
    'right:18px',
    'bottom:28px',
    `width:${OVERLAY_BALL_PX}px`,
    `height:${OVERLAY_BALL_PX}px`,
    'background:transparent',
    'border:none',
    'outline:none',
    'padding:0',
    'margin:0',
    'z-index:9999',
    'cursor:pointer',
    'touch-action:none',
    'user-select:none',
    '-webkit-tap-highlight-color:transparent',
    'display:none',
  ].join(';')

  document.body.appendChild(c)
  overlayCanvas = c

  // 옆으로 밀었을 때 나타나는 아이폰/유튜브 스타일 책갈피(<) 핸들 버튼
  const stashBtn = document.createElement('button')
  stashBtn.type = 'button'
  stashBtn.id = 'vc-furball-stash-tab'
  stashBtn.setAttribute('aria-label', '접혀 있는 털공 다시 펼치기')
  stashBtn.title = '털공 다시 펼치기'
  stashBtn.style.cssText = [
    'position:fixed',
    'right:0px',
    'bottom:90px',
    'width:30px',
    'height:64px',
    'background:rgba(30, 41, 59, 0.72)',
    'backdrop-filter:blur(8px)',
    '-webkit-backdrop-filter:blur(8px)',
    'color:#FFFFFF',
    'border:none',
    'border-radius:14px 0 0 14px',
    'box-shadow:0 4px 14px rgba(15, 23, 42, 0.25)',
    'display:none',
    'align-items:center',
    'justify-content:center',
    'z-index:9999',
    'cursor:pointer',
    'padding:0',
  ].join(';')
  stashBtn.addEventListener('click', () => {
    setOverlayStashed(null)
  })
  document.body.appendChild(stashBtn)
  overlayStashBtn = stashBtn

  c.width = OVERLAY_BALL_PX * 2
  c.height = OVERLAY_BALL_PX * 2
  overlayCtx = c.getContext('2d')

  // 드래그 이동 + 화면 좌/우 끝으로 밀면 책갈피(<)로 접기 + 원클릭 복귀 처리
  let dragging = false
  let moved = false
  let startX = 0
  let startY = 0
  let origLeft = 0
  let origTop = 0

  c.addEventListener('pointerdown', (e: PointerEvent) => {
    dragging = true
    moved = false
    startX = e.clientX
    startY = e.clientY
    const rect = c.getBoundingClientRect()
    origLeft = rect.left
    origTop = rect.top
    c.setPointerCapture(e.pointerId)
  })

  c.addEventListener('pointermove', (e: PointerEvent) => {
    if (!dragging) return
    const dx = e.clientX - startX
    const dy = e.clientY - startY
    if (Math.hypot(dx, dy) > 6) {
      moved = true
    }
    if (moved) {
      const nextLeft = origLeft + dx
      const nextTop = Math.min(
        Math.max(0, window.innerHeight - OVERLAY_BALL_PX),
        Math.max(0, origTop + dy),
      )
      c.style.right = 'auto'
      c.style.bottom = 'auto'
      c.style.left = `${Math.round(nextLeft)}px`
      c.style.top = `${Math.round(nextTop)}px`
    }
  })

  c.addEventListener('pointerup', (e: PointerEvent) => {
    if (!dragging) return
    dragging = false
    try {
      c.releasePointerCapture(e.pointerId)
    } catch {
      /* ignore */
    }
    if (!moved) {
      returnToServiceFromPip()
      return
    }
    // 화면 왼쪽/오른쪽 가장자리 근처로 밀었거나 빠르게 옆으로 스와이프하면 책갈피(<) 모양으로 쏙 접힘!
    const rect = c.getBoundingClientRect()
    const dx = e.clientX - startX
    const centerX = rect.left + rect.width / 2
    if (rect.right >= window.innerWidth - 28 || (dx > 42 && centerX > window.innerWidth * 0.58)) {
      setOverlayStashed('right', rect.top + 20)
    } else if (rect.left <= 28 || (dx < -42 && centerX < window.innerWidth * 0.42)) {
      setOverlayStashed('left', rect.top + 20)
    } else {
      const maxLeft = Math.max(0, window.innerWidth - OVERLAY_BALL_PX)
      const clampedLeft = Math.min(maxLeft, Math.max(0, rect.left))
      c.style.left = `${Math.round(clampedLeft)}px`
    }
  })

  c.addEventListener('keydown', (e: KeyboardEvent) => {
    if (e.key === 'Enter' || e.key === ' ') {
      e.preventDefault()
      returnToServiceFromPip()
    }
  })
}

export function prepare(theme: FloatingBallTheme = 'light'): void {
  currentTheme = theme
  if (typeof document === 'undefined') return

  ensureTransparentOverlayBall()

  if (prepared && canvas2d && videoEl) {
    renderComposite(true, performance.now())
    if (videoEl.paused) {
      videoEl.play().catch(() => {})
    }
    setupMediaSession()
    return
  }

  // 모바일 폴백용 9:16(180x320) 2D 캔버스 — 유튜브 쇼츠처럼 슬림 세로형
  canvas2d = document.createElement('canvas')
  canvas2d.width = VIDEO_PIP_WIDTH
  canvas2d.height = VIDEO_PIP_HEIGHT
  ctx2d = canvas2d.getContext('2d')

  // createFurBall 용 고해상도 WebGL 캔버스 (512x512)
  webglCanvas = document.createElement('canvas')
  webglCanvas.width = WEBGL_SIZE
  webglCanvas.height = WEBGL_SIZE

  // 백그라운드 유지용 고해상도 스냅샷 캔버스
  snapshotCanvas = document.createElement('canvas')
  snapshotCanvas.width = WEBGL_SIZE
  snapshotCanvas.height = WEBGL_SIZE
  snapshotCtx = snapshotCanvas.getContext('2d')

  try {
    fur = createFurBall(webglCanvas, { reducedMotion: false })
    fur.resize(WEBGL_SIZE)
    fur.setMode('idle')
    fur.setLevel(0)
  } catch {
    fur = null
  }

  // 모바일 폴백용 슬림 세로형 9:16 video(muted, playsInline, autoplay)
  // iOS Safari 는 너무 작은 크기(1px)나 display:none 인 video 의 PIP 요청을 거부하므로 실제 180x320 규격 유지
  videoEl = document.createElement('video')
  videoEl.muted = true
  videoEl.playsInline = true
  videoEl.autoplay = true
  videoEl.width = VIDEO_PIP_WIDTH
  videoEl.height = VIDEO_PIP_HEIGHT
  videoEl.setAttribute('muted', '')
  videoEl.setAttribute('playsinline', '')
  videoEl.setAttribute('autoplay', '')
  videoEl.style.position = 'fixed'
  videoEl.style.width = `${VIDEO_PIP_WIDTH}px`
  videoEl.style.height = `${VIDEO_PIP_HEIGHT}px`
  videoEl.style.opacity = '0.01'
  videoEl.style.pointerEvents = 'none'
  videoEl.style.bottom = '0'
  videoEl.style.right = '0'
  videoEl.style.zIndex = '-1'
  document.body.appendChild(videoEl)

  // 모바일에서 Video PIP 영상 영역의 일시정지 버튼이나 복귀/닫기 버튼을 터치했을 때 즉시 PIP를 닫고 우리 서비스로 복귀
  videoEl.addEventListener('pause', () => {
    if (prepared && videoEl && document.pictureInPictureElement === videoEl) {
      document.exitPictureInPicture().catch(() => {})
      returnToServiceFromPip()
    }
  })

  videoEl.addEventListener('enterpictureinpicture', () => {
    setupMediaSession()
  })

  // 모바일에서 Video PIP 창을 닫거나 복귀 버튼을 눌렀을 때 즉시 우리 서비스로 복귀 이벤트 발생
  videoEl.addEventListener('leavepictureinpicture', () => {
    returnToServiceFromPip()
  })

  lastTickTime = performance.now()
  renderComposite(true, lastTickTime)

  const frameLoop = (now: number) => {
    if (!prepared) return
    renderComposite(true, now)
    rafId = requestAnimationFrame(frameLoop)
  }
  rafId = requestAnimationFrame(frameLoop)

  bgIntervalId = window.setInterval(() => {
    if (!prepared) return
    if (document.visibilityState !== 'visible') {
      renderComposite(false, performance.now())
    }
  }, 66)

  if (typeof canvas2d.captureStream === 'function') {
    stream = canvas2d.captureStream(30)
    videoEl.srcObject = stream
    videoEl.play().catch(() => {})
  }

  setupMediaSession()
  prepared = true
}

// PIP 가 안 뜬 이유(화면에 짧게 보여주기 위한 진단용). 성공하면 빈 문자열.
let lastPipError = ''
export function getLastPipError(): string {
  return lastPipError
}

async function requestVideoPip(): Promise<boolean> {
  lastPipError = ''
  if (!videoEl) {
    lastPipError = 'video 없음'
    return false
  }

  const isStandalone = Boolean(
    (typeof window !== 'undefined' && (window.navigator as unknown as { standalone?: boolean })?.standalone) ||
      (typeof window !== 'undefined' && window.matchMedia?.('(display-mode: standalone)').matches),
  )
  const modeStr = isStandalone ? '홈화면PWA' : '사파리탭'

  try {
    if (videoEl.paused) {
      await videoEl.play().catch(() => {})
    }
  } catch {
    /* ignore */
  }

  // 1. 표준 Picture-in-Picture API 시도
  const pipEnabled =
    Boolean(document.pictureInPictureEnabled) &&
    typeof videoEl.requestPictureInPicture === 'function'

  if (pipEnabled) {
    if (document.pictureInPictureElement === videoEl) {
      return true
    }
    try {
      await videoEl.requestPictureInPicture()
      setupMediaSession()
      return true
    } catch (e: unknown) {
      const errName = e instanceof Error ? e.name : String(e)
      lastPipError = `표준PIP 실패: ${errName} (모드=${modeStr}, 재생=${!videoEl.paused}, 준비=${videoEl.readyState})`
    }
  }

  // 2. 아이폰(iOS Safari / WebKit) 전용 webkitSetPresentationMode 시도
  const webkitVideo = videoEl as HTMLVideoElement & {
    webkitSupportsPresentationMode?: (mode: string) => boolean
    webkitSetPresentationMode?: (mode: string) => void
    webkitPresentationMode?: string
  }
  if (
    typeof webkitVideo.webkitSupportsPresentationMode === 'function' &&
    webkitVideo.webkitSupportsPresentationMode('picture-in-picture') &&
    typeof webkitVideo.webkitSetPresentationMode === 'function'
  ) {
    try {
      webkitVideo.webkitSetPresentationMode('picture-in-picture')
      setupMediaSession()
      return true
    } catch (e: unknown) {
      const errName = e instanceof Error ? e.name : String(e)
      lastPipError = `${lastPipError ? lastPipError + ' | ' : ''}webkitPIP 예외: ${errName}`
      return false
    }
  }

  if (!lastPipError) {
    lastPipError = `PIP 미지원 (모드=${modeStr}, 표준=${Boolean(document.pictureInPictureEnabled)}, webkit=${typeof webkitVideo.webkitSupportsPresentationMode === 'function'})`
  }
  return false
}

function returnToServiceFromPip() {
  try {
    window.focus()
  } catch {
    /* ignore */
  }
  stop()
  try {
    window.dispatchEvent(new CustomEvent('floatingball:return'))
  } catch {
    /* ignore */
  }
}

// 이전 방법(브라우저 외부 PIP) 실행 함수 — USE_BROWSER_PIP = true 이거나 모바일에서 호출 시 동작함
function startBrowserPip(): Promise<boolean> {
  if (
    window.documentPictureInPicture &&
    typeof window.documentPictureInPicture.requestWindow === 'function'
  ) {
    if (docPipWin && !docPipWin.closed) {
      return Promise.resolve(true)
    }
    try {
      return window.documentPictureInPicture
        .requestWindow({
          width: VIDEO_PIP_WIDTH,
          height: VIDEO_PIP_HEIGHT,
        })
        .then((pipWin) => {
          docPipWin = pipWin
          const doc = pipWin.document
          doc.title = 'Voice Copilot'
          doc.documentElement.style.cssText =
            'margin:0;padding:0;width:100%;height:100%;overflow:hidden;user-select:none;'
          doc.body.style.cssText = `margin:0;padding:0;width:100%;height:100%;overflow:hidden;display:flex;align-items:center;justify-content:center;background:${BG_COLORS[currentTheme]};cursor:pointer;`
          doc.body.title = '눌러서 음성 안내 화면으로 돌아가기'

          const targetW = VIDEO_PIP_WIDTH * 2
          const targetH = VIDEO_PIP_HEIGHT * 2

          const c = doc.createElement('canvas')
          c.width = targetW
          c.height = targetH
          c.style.cssText = 'width:100%;height:100%;display:block;cursor:pointer;'
          doc.body.innerHTML = ''
          doc.body.appendChild(c)

          docPipCanvas = c
          docPipCtx = c.getContext('2d')
          drawFurBallScene(docPipCtx!, targetW, targetH, 2, performance.now(), false)

          // 영상/창 영역 어디든 터치·클릭하면 재생 멈춤 없이 즉시 우리 서비스로 복귀!
          const onTapReturn = (e: Event) => {
            e.preventDefault()
            returnToServiceFromPip()
          }
          doc.body.addEventListener('pointerup', onTapReturn)
          doc.body.addEventListener('click', onTapReturn)

          const pipLoop = (now: number) => {
            if (!docPipWin || docPipWin.closed) return
            renderComposite(document.visibilityState === 'visible', now)
            docPipRafId = docPipWin.requestAnimationFrame(pipLoop)
          }
          docPipRafId = pipWin.requestAnimationFrame(pipLoop)

          pipWin.addEventListener('pagehide', () => {
            if (docPipWin) {
              docPipWin.cancelAnimationFrame(docPipRafId)
            }
            docPipWin = null
            docPipCanvas = null
            docPipCtx = null
            try {
              window.dispatchEvent(new CustomEvent('floatingball:return'))
            } catch {
              /* ignore */
            }
          })

          setupMediaSession()
          return true
        })
        .catch(() => requestVideoPip())
    } catch {
      return requestVideoPip()
    }
  }

  return requestVideoPip()
}

export function start(): Promise<boolean> {
  if (typeof document === 'undefined' || typeof window === 'undefined') {
    return Promise.resolve(false)
  }
  if (!prepared || !videoEl) {
    prepare(currentTheme)
  }

  renderComposite(true, performance.now())

  // 핸드폰(모바일)에서는:
  // 1) 슬림 세로형(9:16) PIP 창(startBrowserPip)을 띄워 진짜 카카오내비/카카오맵 앱 위로 털공이 따라붙게 하고
  // 2) 인앱 100% 투명 털공(옆으로 밀면 < 책갈피 접기)도 함께 켜두어 어디서든 터치 시 우리 서비스로 즉시 복귀되게 함
  // *주의: startBrowserPip() 결과를 그대로 반환해야 외부 PIP 성공/실패 여부를 호출부(App.tsx 토스트 등)에서 정확히 알 수 있음
  if (isMobileBrowser()) {
    ensureTransparentOverlayBall()
    overlayActive = true
    setOverlayStashed(null)
    if (overlayCanvas) {
      overlayCanvas.style.display = 'block'
    }
    return startBrowserPip()
  }

  // PC/웹(1번 방법): 배경·테두리·재생 버튼·주소바가 전혀 없는 100% 투명 3D 털공(옆으로 밀면 < 책갈피 접기)
  if (!USE_BROWSER_PIP) {
    ensureTransparentOverlayBall()
    overlayActive = true
    setOverlayStashed(null)
    if (overlayCanvas) {
      overlayCanvas.style.display = 'block'
      return Promise.resolve(true)
    }
    return Promise.resolve(false)
  }

  return startBrowserPip()
}

export function setStatus(status: FloatingBallStatus): void {
  const changed = statusInitialized && currentStatus !== status
  currentStatus = status
  statusInitialized = true

  if (changed) {
    bounceLevel = 1
    fur?.setMode('listening')
    fur?.setLevel(1)
  }

  if (prepared) {
    renderComposite(document.visibilityState === 'visible', performance.now())
  }
}

export function setTheme(theme: FloatingBallTheme): void {
  currentTheme = theme
  if (prepared) {
    renderComposite(document.visibilityState === 'visible', performance.now())
  }
}

export function getCanvas(): HTMLCanvasElement | null {
  return canvas2d
}

export function isActive(): boolean {
  if (typeof document === 'undefined') return false
  return Boolean(
    overlayActive ||
      overlayStashedSide !== null ||
      (docPipWin && !docPipWin.closed) ||
      document.pictureInPictureElement,
  )
}

export function stop(): void {
  if (typeof document === 'undefined') return
  overlayActive = false
  overlayStashedSide = null
  if (overlayCanvas) {
    overlayCanvas.style.display = 'none'
  }
  if (overlayStashBtn) {
    overlayStashBtn.style.display = 'none'
  }

  if (docPipWin && !docPipWin.closed) {
    try {
      docPipWin.cancelAnimationFrame(docPipRafId)
      docPipWin.close()
    } catch {
      /* ignore */
    }
  }
  docPipWin = null
  docPipCanvas = null
  docPipCtx = null

  if (document.pictureInPictureElement) {
    document.exitPictureInPicture().catch(() => {})
  }
}

export function dispose(): void {
  stop()
  prepared = false
  statusInitialized = false
  bounceLevel = 0

  cancelAnimationFrame(rafId)
  if (bgIntervalId !== null) {
    window.clearInterval(bgIntervalId)
    bgIntervalId = null
  }

  fur?.dispose()
  fur = null

  overlayCtx = null
  if (overlayCanvas) {
    overlayCanvas.remove()
    overlayCanvas = null
  }
  if (overlayStashBtn) {
    overlayStashBtn.remove()
    overlayStashBtn = null
  }

  if (stream) {
    stream.getTracks().forEach((t) => t.stop())
    stream = null
  }

  if (videoEl) {
    videoEl.srcObject = null
    videoEl.remove()
    videoEl = null
  }

  canvas2d = null
  ctx2d = null
  webglCanvas = null
  snapshotCanvas = null
  snapshotCtx = null
}
