/**
 * 주차장 검색 서비스 (실제 서울시 정제 공공데이터 + 실시간 연계).
 * - public/data/parking_lots.json (정제 공공데이터) 기반 로컬 인메모리 검색
 * - public/data/place_dictionary.json 지명 사전 (미등록 시 PLACES 폴백)
 * - /api/realtime 실시간 빈자리 연동 (실패 시 정적 데이터 유지)
 * - 결과가 3곳 미만 시 /api/nearby (카카오 카테고리 검색) 폴백 ("요금 정보 없음" 배지)
 */
import { PLACES } from './extract'
import type { GeoPoint, ParkingLot, ParkingQuery, RankedLot, SearchResult, StoreInfo } from './types'
import { destCell, getFavorites } from './store'

export const DEFAULT_ORIGIN: GeoPoint & { label: string } = {
  lat: 37.4979,
  lng: 127.0276,
  label: '강남역',
}

export const FRESH_MINUTES = 20

interface RawParkingLotJson {
  id: string
  name: string
  address: string
  lat: number
  lng: number
  operator: '공영' | '민영'
  kind: '노외' | '노상' | '부설'
  fee_per_hour: number
  feePerHour?: number
  fee_known?: boolean
  free_base_minutes?: number
  open_24h: boolean
  open24h?: boolean
  weekday_open: string | null
  weekday_close: string | null
  weekend_open: string | null
  weekend_close: string | null
  holiday_open: string | null
  holiday_close: string | null
  total_spaces: number
  realtime_supported: boolean
}

let staticLotsCache: ParkingLot[] | null = null
let placeDictCache: Record<string, [number, number]> | null = null

function getDataUrl(fileName: string): string {
  const base = import.meta.env.BASE_URL || './'
  return `${base.replace(/\/$/, '')}/data/${fileName}`.replace('//', '/')
}

export async function loadStaticLots(): Promise<ParkingLot[]> {
  if (staticLotsCache) return staticLotsCache

  try {
    const res = await fetch(getDataUrl('parking_lots.json'))
    if (!res.ok) throw new Error(`HTTP ${res.status}`)
    const rawList = (await res.json()) as RawParkingLotJson[]

    const d = new Date()
    const day = d.getDay() // 0 = 일, 6 = 토, 1..5 = 평일

    staticLotsCache = rawList.map((r) => {
      const is24h = Boolean(r.open_24h || r.open24h)
      let oTime = '0000'
      let cTime = '2400'

      if (!is24h) {
        if (day === 0) {
          oTime = r.holiday_open || r.weekend_open || r.weekday_open || '0000'
          cTime = r.holiday_close || r.weekend_close || r.weekday_close || '0000'
        } else if (day === 6) {
          oTime = r.weekend_open || r.weekday_open || '0000'
          cTime = r.weekend_close || r.weekday_close || '0000'
        } else {
          oTime = r.weekday_open || '0000'
          cTime = r.weekday_close || '0000'
        }
      }

      return {
        id: String(r.id),
        name: r.name,
        address: r.address,
        lat: r.lat,
        lng: r.lng,
        operator: r.operator,
        kind: r.kind,
        feePerHour: r.fee_per_hour ?? r.feePerHour ?? 0,
        feeUnknown: r.fee_known === false,
        freeBaseMinutes: r.free_base_minutes ?? 0,
        open24h: is24h,
        openTime: oTime,
        closeTime: cTime,
        realtime: null,
      }
    })

    return staticLotsCache
  } catch (err) {
    console.warn('[parkingService] 정제 주차장 데이터 로드 실패:', err)
    return []
  }
}

export async function loadPlaceDictionary(): Promise<Record<string, [number, number]>> {
  if (placeDictCache) return placeDictCache

  try {
    const res = await fetch(getDataUrl('place_dictionary.json'))
    if (!res.ok) throw new Error(`HTTP ${res.status}`)
    const dict = (await res.json()) as Record<string, [number, number]>
    placeDictCache = dict
    return dict
  } catch (err) {
    console.warn('[parkingService] 지명 사전 로드 실패, PLACES 폴백 사용:', err)
    placeDictCache = PLACES
    return PLACES
  }
}

export function distanceM(a: GeoPoint, b: GeoPoint): number {
  const R = 6371000
  const dLat = ((b.lat - a.lat) * Math.PI) / 180
  const dLng = ((b.lng - a.lng) * Math.PI) / 180
  const s =
    Math.sin(dLat / 2) ** 2 +
    Math.cos((a.lat * Math.PI) / 180) *
      Math.cos((b.lat * Math.PI) / 180) *
      Math.sin(dLng / 2) ** 2
  return 2 * R * Math.asin(Math.sqrt(s))
}

export function isFresh(lot: ParkingLot, now = Date.now()): boolean {
  return (
    !!lot.realtime &&
    now - Date.parse(lot.realtime.updatedAt) <= FRESH_MINUTES * 60000
  )
}

function parseHHMM(s: string): number | null {
  if (!s || s.length < 4) return null
  const hh = parseInt(s.slice(0, 2), 10)
  const mm = parseInt(s.slice(2, 4), 10)
  if (isNaN(hh) || isNaN(mm)) return null
  return hh * 60 + mm
}

export function isOpenNow(lot: ParkingLot, d = new Date()): boolean {
  if (lot.open24h) return true

  // 운영시간 정보 없음(0000~0000 등)은 "운영 중"으로 판정하지 않음
  if (!lot.openTime || !lot.closeTime) return false
  if (lot.openTime === '0000' && (lot.closeTime === '0000' || lot.closeTime === '')) {
    return false
  }

  const openM = parseHHMM(lot.openTime)
  const closeM = parseHHMM(lot.closeTime)
  if (openM === null || closeM === null) return false

  const currentM = d.getHours() * 60 + d.getMinutes()

  // 자정을 넘기는 운영 (예: 0500~0100, openM=300, closeM=60)
  if (closeM < openM) {
    return currentM >= openM || currentM < closeM
  }

  // 일반 당일 운영 (예: 0900~1900)
  if (closeM > openM) {
    return currentM >= openM && currentM < closeM
  }

  return false
}

function nearestPlace(p: GeoPoint, dict: Record<string, [number, number]>): string {
  let best = '현위치'
  let bestD = Infinity
  for (const [name, [lat, lng]] of Object.entries(dict)) {
    const d = distanceM(p, { lat, lng })
    if (d < bestD) {
      bestD = d
      best = name
    }
  }
  return bestD < 1500 ? best : '현위치'
}

export async function fetchRealtimeMap(): Promise<
  Record<string, { total: number; available: number; updatedAt: string }>
> {
  try {
    const res = await fetch('/api/realtime')
    if (!res.ok) return {}
    return (await res.json()) as Record<
      string,
      { total: number; available: number; updatedAt: string }
    >
  } catch {
    return {}
  }
}

export interface GeocodeData {
  name: string
  lat: number
  lng: number
  address: string
  isSeoul: boolean
  id?: string
  phone?: string
  categoryGroupCode?: string
}

export async function fetchGeocode(query: string, near?: GeoPoint): Promise<GeocodeData | null> {
  try {
    const nearParam = near ? `&lat=${near.lat}&lng=${near.lng}` : ''
    const res = await fetch(`/api/geocode?q=${encodeURIComponent(query)}${nearParam}`)
    if (!res.ok) return null
    const data = await res.json()
    if (!data || typeof data.lat !== 'number' || typeof data.lng !== 'number') {
      return null
    }
    return data as GeocodeData
  } catch {
    return null
  }
}

/** "주차장", "공영주차장", "주차장 입구"처럼 장소를 알 수 없는 이름 */
export function isGenericLotName(name: string): boolean {
  const n = (name || '').replace(/[\s()·-]/g, '')
  return n.length === 0 || /^(공영|민영|유료|무료|임시|노상|노외|부설|사설|지하|지상|옥외|옥상|타워|기계식)?(주차장|주차)(입구|출구|[0-9]+)?$/.test(n)
}

async function fetchNearbyLots(
  lat: number,
  lng: number,
  radius: number,
): Promise<ParkingLot[]> {
  try {
    const res = await fetch(`/api/nearby?lat=${lat}&lng=${lng}&radius=${radius}`)
    if (!res.ok) return []
    return (await res.json()) as ParkingLot[]
  } catch {
    return []
  }
}

export async function search(
  query: ParkingQuery,
  origin: GeoPoint,
  opts: { excludeId?: string | null; originOverride?: GeoPoint } = {},
): Promise<SearchResult> {
  const [staticLots, placeDict, realtimeMap] = await Promise.all([
    loadStaticLots(),
    loadPlaceDictionary(),
    fetchRealtimeMap(),
  ])

  // 가게 이름 끝의 "주차장/주차"는 뺀다: "미남장어 수성점 주차장" 으로 찾으면 가게가 아니라 주차장 자체가 나와
  // 가게 전화번호를 못 받는다 (11/04). 주차장은 아래에서 주변 검색으로 따로 찾는다.
  const byPlace = query.place_name ? query.place_name.trim().replace(/\s*(전용\s*)?(주차장|주차)$/, '').trim() || null : null
  const byArea = query.area ? query.area.trim() : null
  let center: (GeoPoint & { label: string }) | null = null
  let isOutsideSeoul = false
  let geocoded = false
  let store: StoreInfo | undefined = undefined

  if (byPlace) {
    const geocodeQuery = byArea ? `${byArea} ${byPlace}` : byPlace
    // 지역도 지점("○○점")도 없이 상호만 말하면 ("스타벅스") 지금 위치에서 가장 가까운 지점을 찾는다
    const brandOnly = !byArea && !/(점|지점|본점)$/.test(byPlace.replace(/\s+/g, ''))
    const geo = await fetchGeocode(geocodeQuery, brandOnly ? (opts.originOverride ?? origin) : undefined)
    if (geo) {
      const storeName = geo.name || byPlace
      const region = geo.address.split(/\s+/).slice(0, 2).join(' ')
      const label = region ? `${storeName}(${region})` : storeName
      center = { lat: geo.lat, lng: geo.lng, label }
      isOutsideSeoul = !geo.isSeoul
      geocoded = true
      store = {
        name: geo.name || byPlace,
        lat: geo.lat,
        lng: geo.lng,
        address: geo.address,
        phone: geo.phone || '',
        id: geo.id || '',
        categoryGroupCode: geo.categoryGroupCode || '',
        hasOwnLot: false,
      }
    } else {
      center = null
    }
  } else if (byArea) {
    const coords = placeDict[byArea] || PLACES[byArea]
    if (coords) {
      center = { lat: coords[0], lng: coords[1], label: byArea }
      isOutsideSeoul = false
    } else {
      // 사전에 없는 지명이면 /api/geocode 로 카카오 검색 시도
      const geo = await fetchGeocode(byArea)
      if (geo) {
        // 같은 이름이 여러 도시에 있을 수 있으므로 주소 앞 두 단어(시·도, 시·군·구)를 붙여 말한다
        // 예: "동성로" → "부산 부산진구 동성로" (대구 동성로가 아니면 운전자가 바로 알아챔)
        const region = geo.address.split(/\s+/).slice(0, 2).join(' ')
        const label = region && !byArea.startsWith(region.split(' ')[0]) ? `${region} ${byArea}` : byArea
        center = { lat: geo.lat, lng: geo.lng, label }
        isOutsideSeoul = !geo.isSeoul
        geocoded = true
      } else {
        // 못 찾으면 null
        center = null
      }
    }
  } else {
    // place_name 과 area 가 없을 때만 내 위치(또는 originOverride) 사용
    const baseOrigin = opts.originOverride ?? origin
    center = { ...baseOrigin, label: nearestPlace(baseOrigin, placeDict) }
  }

  const now = new Date()
  const nowMs = now.getTime()

  // 사전에 없고 지오코딩도 실패한 경우: 내 위치로 바꾸지 않고 "찾지 못함" 반환
  if ((byPlace || byArea) && !center) {
    const failedTarget = byPlace
      ? (byArea ? `${byArea} ${byPlace}` : byPlace)
      : byArea!
    return {
      lots: [],
      center: { ...(opts.originOverride ?? origin), label: failedTarget },
      query,
      searchedAt: now.toISOString(),
      demo: false,
      notFoundArea: failedTarget,
    }
  }

  const validCenter = center!
  const favs = getFavorites()
  const cell = destCell(validCenter)
  const maxRadius = query.radius_m ?? 1000

  // 1. 공공데이터 정제 주차장 필터링 및 랭킹 (서울 내부일 때만 유효 매칭 발생)
  let lots: RankedLot[] = isOutsideSeoul
    ? []
    : staticLots.map((baseLot) => {
        // 실시간 잔여석 덮어쓰기 (단일 코드 또는 복수 병합 클러스터 id 매칭)
        const baseCode = baseLot.id.split('-')[0]
        const rt = realtimeMap[baseLot.id] || realtimeMap[baseCode] || null

        const lot: ParkingLot = {
          ...baseLot,
          realtime: rt ?? baseLot.realtime,
        }

        const dist = Math.round(distanceM(validCenter, lot))
        return {
          ...lot,
          distanceM: dist,
          favorite: favs.some((f) => f.lotId === lot.id && f.destCell === cell),
          realtimeFresh: isFresh(lot, nowMs),
          openNow: isOpenNow(lot, now),
        }
      })

  // 필터 조건 적용
  lots = lots.filter((l) => l.distanceM <= maxRadius)
  if (opts.excludeId && query.exclude_current) {
    lots = lots.filter((l) => l.id !== opts.excludeId)
  }
  if (query.max_fee_per_hour != null) {
    lots = lots.filter((l) => !l.feeUnknown && l.feePerHour <= query.max_fee_per_hour!)
  }
  if (query.free_only) {
    lots = lots.filter(
      (l) => !l.feeUnknown && l.feePerHour === 0 && !((l.freeBaseMinutes ?? 0) > 0),
    )
  }
  if (query.operator_type) {
    lots = lots.filter((l) => l.operator === query.operator_type)
  }
  if (query.open_24h) {
    lots = lots.filter((l) => l.open24h)
  }
  if (query.open_now || query.exclude_current) {
    lots = lots.filter((l) => l.openNow)
  }
  if (query.has_space_now) {
    lots = lots.filter((l) => l.realtimeFresh && (l.realtime?.available ?? 0) > 0)
  }

  // 2. 카카오 주변 주차장(/api/nearby) 추가
  // (서울 밖이거나, 가게 검색(byPlace)이거나, 결과가 3곳 미만일 때)
  if (isOutsideSeoul || byPlace || lots.length < 3) {
    const nearby = await fetchNearbyLots(validCenter.lat, validCenter.lng, maxRadius)
    for (const nLot of nearby) {
      if (opts.excludeId && query.exclude_current && nLot.id === opts.excludeId) continue
      // 이름이 "주차장"뿐인 카카오 결과는 어디인지 알 수 없어 뺀다 (11/04: 목록에 "주차장"만 보임)
      if (isGenericLotName(nLot.name)) continue
      // 이미 결과에 포함된 곳 제외
      if (lots.some((l) => l.id === nLot.id || distanceM(l, nLot) <= 50)) continue

      const dist = Math.round(distanceM(validCenter, nLot))
      lots.push({
        ...nLot,
        distanceM: dist,
        favorite: favs.some((f) => f.lotId === nLot.id && f.destCell === cell),
        realtimeFresh: false,
        openNow: false, // 카카오 결과는 운영시간 미상으로 취급
      })
    }
  }

  // 3. 자체 주차장 판별 및 정렬
  // 이름에 place_name(공백 제거 비교)이 들어간 주차장을 맨 앞으로. 이것을 "자체 주차장"으로 본다.
  const cleanPlace = byPlace ? byPlace.replace(/\s+/g, '') : ''
  const isOwnLot = (l: RankedLot) =>
    cleanPlace ? l.name.replace(/\s+/g, '').includes(cleanPlace) : false

  const hasOwn = cleanPlace ? lots.some(isOwnLot) : false
  if (store) {
    store.hasOwnLot = hasOwn
  }

  lots.sort((a, b) => {
    if (cleanPlace) {
      const aOwn = isOwnLot(a) ? 1 : 0
      const bOwn = isOwnLot(b) ? 1 : 0
      if (aOwn !== bOwn) return bOwn - aOwn
    }
    const full = (l: RankedLot) => (l.realtimeFresh && l.realtime!.available === 0 ? 1 : 0)
    return (
      full(a) - full(b) ||
      Number(b.favorite) - Number(a.favorite) ||
      a.distanceM - b.distanceM
    )
  })

  // 가게 기준 검색: 순서는 "가게에서 가까운 순"(위에서 정렬)으로 두고, 화면·음성의 거리는 "지금 위치에서" 거리로 바꾼다.
  // (11/04: 가게 바로 옆 자체 주차장이 "0m"로 나와 어색함. 운전자에게는 지금 여기서 얼마나 가야 하는지가 필요)
  const top = lots.slice(0, 3)
  const userPoint = opts.originOverride ?? origin
  const finalLots = byPlace
    ? top.map((l) => ({ ...l, distanceM: Math.round(distanceM(userPoint, l)) }))
    : top

  return {
    lots: finalLots,
    center: validCenter,
    query,
    searchedAt: now.toISOString(),
    demo: false, // 서울시 공공데이터 기반
    isOutsideSeoul,
    geocoded,
    store,
  }
}
