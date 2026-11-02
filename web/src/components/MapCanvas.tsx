import { useEffect, useRef, useState } from 'react'
import type { GeoPoint, RankedLot } from '../lib/types'

export interface MapCanvasProps {
  lots: RankedLot[]
  selectedIndex: number
  onSelectIndex: (idx: number) => void
  origin: GeoPoint | null
  center: GeoPoint & { label: string }
  isNavigating?: boolean
}

/* eslint-disable @typescript-eslint/no-explicit-any */
declare global {
  interface Window {
    kakao?: any
  }
}

/** 지도 핀용 짧은 요금 문구. 요금 정보 없음을 '무료'로 보이지 않게 한다. */
function formatFeeShort(lot: {
  name?: string
  feePerHour: number
  feeUnknown?: boolean
  freeBaseMinutes?: number
}): string {
  // 요금을 모르는 곳(카카오 검색 결과)은 "미확인" 대신 이름을 짧게 보여 준다 (오류처럼 보이지 않게)
  if (lot.feeUnknown) {
    const name = lot.name ?? ''
    return name.length > 8 ? `${name.slice(0, 8)}…` : name
  }
  if (lot.feePerHour === 0) return (lot.freeBaseMinutes ?? 0) > 0 ? '일부무료' : '무료'
  return `${lot.feePerHour.toLocaleString('ko-KR')}원`
}

/** innerHTML 에 넣는 외부 글자(카카오 장소 이름)는 태그로 해석되지 않게 바꾼다 */
function escapeHtml(text: string): string {
  return text.replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c] ?? c)
}

const routeGeomCache = new Map<string, Array<{ lat: number; lng: number }>>()

async function fetchRealDrivingGeometry(
  start: GeoPoint,
  end: GeoPoint,
): Promise<Array<{ lat: number; lng: number }>> {
  const key = `${start.lat.toFixed(5)},${start.lng.toFixed(5)}->${end.lat.toFixed(5)},${end.lng.toFixed(5)}`
  const cached = routeGeomCache.get(key)
  if (cached && cached.length >= 2) return cached

  try {
    const ctrl = new AbortController()
    const timer = window.setTimeout(() => ctrl.abort(), 3500)
    const url = `https://router.project-osrm.org/route/v1/driving/${start.lng},${start.lat};${end.lng},${end.lat}?overview=full&geometries=geojson`
    const res = await fetch(url, { signal: ctrl.signal })
    window.clearTimeout(timer)
    if (res.ok) {
      const data = await res.json()
      const coords: Array<[number, number]> | undefined =
        data?.routes?.[0]?.geometry?.coordinates
      if (Array.isArray(coords) && coords.length >= 2) {
        const pts = coords.map(([lng, lat]) => ({ lat, lng }))
        routeGeomCache.set(key, pts)
        return pts
      }
    }
  } catch {
    /* 오프라인이거나 응답 지연 시 도로 격자 경로로 폴백 */
  }

  // 폴백: 건물을 대각선으로 관통하지 않도록 도로 격자(직각 회전) 형태로 생성
  const cornerLat = end.lat
  const cornerLng = start.lng
  return [
    { lat: start.lat, lng: start.lng },
    { lat: cornerLat, lng: cornerLng },
    { lat: end.lat, lng: end.lng },
  ]
}

// 카카오맵 SDK를 앱 전체에서 한 번만 동적으로 로드 (5초 타임아웃)
let kakaoSdkPromise: Promise<boolean> | null = null

function loadKakaoSdkOnce(appKey: string): Promise<boolean> {
  if (typeof window === 'undefined') return Promise.resolve(false)
  if (window.kakao && window.kakao.maps && window.kakao.maps.LatLng) {
    return Promise.resolve(true)
  }
  if (kakaoSdkPromise) return kakaoSdkPromise

  kakaoSdkPromise = new Promise<boolean>((resolve) => {
    let settled = false
    const finish = (ok: boolean) => {
      if (settled) return
      settled = true
      if (!ok) kakaoSdkPromise = null
      resolve(ok)
    }

    const timer = window.setTimeout(() => {
      finish(false)
    }, 5000)

    const initMaps = () => {
      if (window.kakao && window.kakao.maps && typeof window.kakao.maps.load === 'function') {
        try {
          window.kakao.maps.load(() => {
            window.clearTimeout(timer)
            finish(true)
          })
        } catch {
          window.clearTimeout(timer)
          finish(false)
        }
      } else {
        window.clearTimeout(timer)
        finish(false)
      }
    }

    const existing = document.getElementById('kakao-maps-sdk') as HTMLScriptElement | null
    if (existing) {
      if (window.kakao && window.kakao.maps) {
        initMaps()
      } else {
        existing.addEventListener('load', initMaps, { once: true })
        existing.addEventListener(
          'error',
          () => {
            window.clearTimeout(timer)
            finish(false)
          },
          { once: true },
        )
      }
      return
    }

    const script = document.createElement('script')
    script.id = 'kakao-maps-sdk'
    script.src = `https://dapi.kakao.com/v2/maps/sdk.js?appkey=${appKey.trim()}&autoload=false`
    script.async = true
    script.onload = initMaps
    script.onerror = () => {
      window.clearTimeout(timer)
      finish(false)
    }
    document.head.appendChild(script)
  })

  return kakaoSdkPromise
}

export default function MapCanvas({
  lots,
  selectedIndex,
  onSelectIndex,
  origin,
  center,
  isNavigating = false,
}: MapCanvasProps) {
  const rawKey = import.meta.env.VITE_KAKAO_JS_KEY as string | undefined
  const kakaoKey = rawKey?.trim()

  const mapContainerRef = useRef<HTMLDivElement | null>(null)
  const mapInstanceRef = useRef<any>(null)
  const overlaysRef = useRef<any[]>([])
  const originOverlayRef = useRef<any>(null)
  const routePolylineCaseRef = useRef<any>(null)
  const routePolylineMainRef = useRef<any>(null)
  const boundsAppliedKeyRef = useRef<string>('')

  const [sdkReady, setSdkReady] = useState<boolean>(false)
  const [sdkFailed, setSdkFailed] = useState<boolean>(() => !kakaoKey)

  const onSelectIndexRef = useRef(onSelectIndex)
  onSelectIndexRef.current = onSelectIndex

  // 1. 카카오맵 SDK 불러오기 (5초 타임아웃)
  useEffect(() => {
    if (!kakaoKey) {
      setSdkFailed(true)
      return
    }
    let cancelled = false
    loadKakaoSdkOnce(kakaoKey).then((ok) => {
      if (cancelled) return
      if (ok) {
        setSdkReady(true)
      } else {
        setSdkFailed(true)
      }
    })
    return () => {
      cancelled = true
    }
  }, [kakaoKey])

  // 2. 지도 인스턴스 생성 및 초기 setBounds
  useEffect(() => {
    if (!sdkReady || sdkFailed || !mapContainerRef.current) return
    try {
      const kakao = window.kakao
      if (!mapInstanceRef.current) {
        const initCenter = new kakao.maps.LatLng(center.lat, center.lng)
        mapInstanceRef.current = new kakao.maps.Map(mapContainerRef.current, {
          center: initCenter,
          level: 4,
        })
      }

      const map = mapInstanceRef.current
      const lotsKey = `${lots.map((l) => l.id).join(',')}|${origin ? `${origin.lat.toFixed(4)},${origin.lng.toFixed(4)}` : 'no-origin'}`

      if (boundsAppliedKeyRef.current !== lotsKey && lots.length > 0) {
        const bounds = new kakao.maps.LatLngBounds()
        lots.slice(0, 3).forEach((lot) => {
          bounds.extend(new kakao.maps.LatLng(lot.lat, lot.lng))
        })
        if (origin) {
          bounds.extend(new kakao.maps.LatLng(origin.lat, origin.lng))
        }
        map.setBounds(bounds, 56, 44, 56, 44)
        boundsAppliedKeyRef.current = lotsKey
      }
    } catch {
      setSdkFailed(true)
    }
  }, [sdkReady, sdkFailed, lots, origin, center])

  // 컨테이너 크기 변화(길안내 전체화면 전환 등) 시 relayout 및 중심 유지 처리
  useEffect(() => {
    if (!sdkReady || sdkFailed || !mapContainerRef.current) return
    const el = mapContainerRef.current
    if (typeof ResizeObserver === 'undefined') return
    const ro = new ResizeObserver(() => {
      try {
        const map = mapInstanceRef.current
        if (!map || !window.kakao?.maps) return
        const centerLatLng = map.getCenter()
        map.relayout()
        if (centerLatLng) {
          map.setCenter(centerLatLng)
        }
      } catch {
        /* ignore */
      }
    })
    ro.observe(el)
    return () => ro.disconnect()
  }, [sdkReady, sdkFailed])

  // 3. 내 위치 파란 점(#2563EB) 및 결과 주차장 3곳 CustomOverlay 핀 렌더링
  useEffect(() => {
    if (!sdkReady || sdkFailed || !mapInstanceRef.current) return
    try {
      const kakao = window.kakao
      const map = mapInstanceRef.current

      // 기존 오버레이 정리
      if (originOverlayRef.current) {
        originOverlayRef.current.setMap(null)
        originOverlayRef.current = null
      }
      overlaysRef.current.forEach((ov) => ov.setMap(null))
      overlaysRef.current = []

      // 내 위치 파란 점 (#2563EB). 위치를 못 받으면(origin === null) 표시하지 않음
      if (origin) {
        const originPos = new kakao.maps.LatLng(origin.lat, origin.lng)
        const originEl = document.createElement('div')
        originEl.className = 'kakao-gps-marker'
        originEl.setAttribute('aria-label', '내 위치')
        originEl.innerHTML = `
          <span class="map-gps-pulse"></span>
          <span class="map-gps-ring"><span class="map-gps-core"></span></span>
        `
        const originOv = new kakao.maps.CustomOverlay({
          position: originPos,
          content: originEl,
          xAnchor: 0.5,
          yAnchor: 0.5,
          zIndex: 4,
        })
        originOv.setMap(map)
        originOverlayRef.current = originOv
      }

      // 주차장 3곳 CustomOverlay 둥근 라벨 핀 ("1 2,400원", 선택 시 #EA580C, 나머지 흰색)
      lots.slice(0, 3).forEach((lot, idx) => {
        const pos = new kakao.maps.LatLng(lot.lat, lot.lng)
        const isSelected = idx === selectedIndex

        const btn = document.createElement('button')
        btn.type = 'button'
        btn.className = `kakao-pin-btn ${isSelected ? 'kakao-pin-btn--selected' : ''}`
        btn.setAttribute('data-pin-index', String(idx + 1))
        btn.setAttribute('aria-label', `${idx + 1}번 ${lot.name}`)
        btn.innerHTML = `
          <div class="kakao-pin-bubble">
            <span class="kakao-pin-num tabular">${idx + 1}</span>
            <span class="kakao-pin-fee tabular">${escapeHtml(formatFeeShort(lot))}</span>
          </div>
          <div class="kakao-pin-tail"></div>
        `
        btn.addEventListener('click', (e) => {
          e.stopPropagation()
          onSelectIndexRef.current(idx)
        })

        const ov = new kakao.maps.CustomOverlay({
          position: pos,
          content: btn,
          xAnchor: 0.5,
          yAnchor: 1.0,
          zIndex: isSelected ? 20 : 10 + (3 - idx),
          clickable: true,
        })
        ov.setMap(map)
        overlaysRef.current.push(ov)
      })

      // 기존 주행 경로선(Polyline) 정리
      if (routePolylineCaseRef.current) {
        routePolylineCaseRef.current.setMap(null)
        routePolylineCaseRef.current = null
      }
      if (routePolylineMainRef.current) {
        routePolylineMainRef.current.setMap(null)
        routePolylineMainRef.current = null
      }
    } catch {
      setSdkFailed(true)
    }
  }, [sdkReady, sdkFailed, lots, selectedIndex, origin, center, isNavigating])

  // 4. 길안내(주행) 중일 때: 건물을 가로지르는 직선이 아니라 '실제 도로망(교차로·회전·차도)'을 그대로 따라가는 주행 경로선 렌더링
  useEffect(() => {
    if (!sdkReady || sdkFailed || !mapInstanceRef.current) return
    const kakao = window.kakao
    const map = mapInstanceRef.current

    if (routePolylineCaseRef.current) {
      routePolylineCaseRef.current.setMap(null)
      routePolylineCaseRef.current = null
    }
    if (routePolylineMainRef.current) {
      routePolylineMainRef.current.setMap(null)
      routePolylineMainRef.current = null
    }

    const targetLot = lots[selectedIndex] ?? lots[0]
    const startPt = origin ?? center
    if (!isNavigating || !targetLot || !startPt) return

    let cancelled = false

    fetchRealDrivingGeometry(startPt, targetLot).then((pts) => {
      if (cancelled || !mapInstanceRef.current) return
      try {
        const path = pts.map((p) => new kakao.maps.LatLng(p.lat, p.lng))

        const polyCase = new kakao.maps.Polyline({
          path,
          strokeWeight: 10,
          strokeColor: '#1D4ED8',
          strokeOpacity: 0.95,
          strokeStyle: 'solid',
          zIndex: 2,
        })
        const polyMain = new kakao.maps.Polyline({
          path,
          strokeWeight: 6,
          strokeColor: '#3B82F6',
          strokeOpacity: 1,
          strokeStyle: 'solid',
          zIndex: 3,
        })
        polyCase.setMap(map)
        polyMain.setMap(map)
        routePolylineCaseRef.current = polyCase
        routePolylineMainRef.current = polyMain

        // 출발지~실제 도로 경로~도착지가 한눈에 보이도록 지도 범위 맞춤
        const routeBounds = new kakao.maps.LatLngBounds()
        path.forEach((latlng: any) => routeBounds.extend(latlng))
        map.setBounds(routeBounds, 96, 54, 110, 54)
      } catch {
        /* ignore */
      }
    })

    return () => {
      cancelled = true
    }
  }, [sdkReady, sdkFailed, lots, selectedIndex, origin, center, isNavigating])

  if (kakaoKey && !sdkFailed) {
    return (
      <div
        ref={mapContainerRef}
        className="map-canvas map-canvas--kakao"
        aria-label="카카오맵 주차장 지도"
      />
    )
  }

  // 키가 없거나 로드에 실패했을 때 SVG 데모 지도 (경로선 없음)
  const pinPositions: { top: string; left: string }[] = [
    { top: '34%', left: '38%' },
    { top: '24%', left: '72%' },
    { top: '62%', left: '74%' },
  ]

  return (
    <div className="map-canvas map-canvas--svg" aria-label="주차장 주변 약도">
      <svg
        className="map-svg"
        viewBox="0 0 390 480"
        fill="none"
        xmlns="http://www.w3.org/2000/svg"
        preserveAspectRatio="xMidYMid slice"
      >
        <rect className="map-svg__bg" width="390" height="480" />
        <path className="map-svg__block" d="M0 0H135V115H0V0Z" />
        <path className="map-svg__block" d="M155 0H390V90H155V0Z" />
        <path className="map-svg__block" d="M0 135H110V265H0V135Z" />
        <path className="map-svg__block-alt" d="M130 110H275V250H130V110Z" />
        <path className="map-svg__block" d="M295 110H390V275H295V110Z" />
        <path className="map-svg__block" d="M0 285H120V480H0V285Z" />
        <path className="map-svg__block-alt" d="M140 270H310V430H140V270Z" />
        <path className="map-svg__block" d="M330 295H390V480H330V295Z" />

        <path className="map-svg__road-case" d="M0 72H390" strokeWidth="14" />
        <path className="map-svg__road-case" d="M0 205H390" strokeWidth="20" />
        <path className="map-svg__road-case" d="M0 360H390" strokeWidth="14" />
        <path className="map-svg__road-case" d="M72 0V480" strokeWidth="12" />
        <path className="map-svg__road-case" d="M215 0V480" strokeWidth="24" />
        <path className="map-svg__road-case" d="M328 0V480" strokeWidth="14" />

        <path className="map-svg__road" d="M0 72H390" strokeWidth="10" />
        <path className="map-svg__road" d="M0 205H390" strokeWidth="16" />
        <path className="map-svg__road" d="M0 360H390" strokeWidth="10" />
        <path className="map-svg__road" d="M72 0V480" strokeWidth="9" />
        <path className="map-svg__road-main" d="M215 0V480" strokeWidth="18" />
        <path className="map-svg__road" d="M328 0V480" strokeWidth="10" />
      </svg>

      <div className="map-label" style={{ top: '16%', left: '16px' }}>
        {center.label} 인근
      </div>
      <div className="map-label" style={{ top: '44%', right: '16px' }}>
        중심 도로
      </div>

      {origin && (
        <div
          className="map-gps-marker"
          style={{ top: '76%', left: '55%' }}
          title="현재 위치"
          aria-label="현재 위치"
        >
          <span className="map-gps-pulse" />
          <span className="map-gps-ring">
            <span className="map-gps-core" />
          </span>
        </div>
      )}

      {lots.slice(0, 3).map((lot, idx) => {
        const pos = pinPositions[idx] ?? { top: `${30 + idx * 18}%`, left: `${45 + idx * 12}%` }
        const isSelected = idx === selectedIndex
        return (
          <button
            key={lot.id}
            type="button"
            data-pin-index={idx + 1}
            className={`map-pin-btn ${isSelected ? 'map-pin-btn--selected' : ''}`}
            style={{ top: pos.top, left: pos.left }}
            onClick={() => onSelectIndex(idx)}
            aria-label={`${idx + 1}번 ${lot.name}`}
          >
            <div className="map-pin-bubble">
              <span className="map-pin-num">{idx + 1}</span>
              <span className="map-pin-fee tabular">{formatFeeShort(lot)}</span>
            </div>
            <div className="map-pin-tail" />
          </button>
        )
      })}
    </div>
  )
}
