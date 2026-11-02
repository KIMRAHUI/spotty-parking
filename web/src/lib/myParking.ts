/**
 * 내 주차장(저장한 주차장) 음성 안내 규칙 라우터.
 * - 모델이 학습하지 않은 질문이므로 AI 호출 전에 규칙 라우터로 우선 처리
 * - 질문에 "내 주차장 / 내 주차 / 저장한 / 저장해둔 / 즐겨찾기 / 지난번 (만족한|간) / 자주 가는" 또는 저장된 주차장 명칭 탐지
 * - 4가지 흐름:
 *   1) "내 주차장 찾아줘" -> 현 위치 기준 거리순 최대 3곳 + 거리/실시간 음성 안내
 *   2) "내 주차장 중에 강남역 근처" -> 1.5km 반경 필터, 없으면 "근처 주차장을 찾아볼까요?" 제안
 *   3) "도곡초교 주차장으로 가줘" -> 저장 목록 자모 유사도 매칭 -> 즉시 지도/길안내 확인 (모호하면 후보 번호 제시)
 *   4) 저장 목록 비어 있음 -> 안내 멘트
 */
import {
  type GeoPoint,
  type ParkingLot,
  type RankedLot,
  type SearchResult,
  createDefaultParkingQuery,
} from './types'
import type { Favorite } from './store'
import {
  distanceM,
  isFresh,
  isOpenNow,
  loadStaticLots,
  loadPlaceDictionary,
  fetchRealtimeMap,
  DEFAULT_ORIGIN,
} from './parkingService'
import { findPlace, toJamo, similarity, PLACES } from './extract'

export const MY_PARKING_REGEX =
  /(내\s*주차장|내\s*주차|저장한|저장해둔|즐겨찾기|지난번\s*(만족한|간)|자주\s*가는)/

export function isMyParkingQuery(text: string): boolean {
  return MY_PARKING_REGEX.test(text)
}

export function cleanLotName(name: string): string {
  return name.replace(/(공영|민영)?\s*(주차장|노외|노상|부설)/g, '').trim()
}

export interface SavedLotNameMatch {
  fav: Favorite
  score: number
  coreName: string
}

/**
 * 저장 목록의 주차장 이름과 발화 텍스트의 유사도를 검사하여 매칭 후보 반환
 */
export function matchSavedLotsByName(
  text: string,
  favorites: Favorite[],
  threshold = 0.75,
): SavedLotNameMatch[] {
  const compactText = text.replace(/\s+/g, '')
  const results: SavedLotNameMatch[] = []

  for (const fav of favorites) {
    const coreName = cleanLotName(fav.name)
    const compactCore = coreName.replace(/\s+/g, '')
    const compactFull = fav.name.replace(/\s+/g, '')

    // 1. 단순 부분 일치 (예: "도곡초교 주차장으로 가줘"에 "도곡초교" 포함)
    if (compactCore.length >= 2 && compactText.includes(compactCore)) {
      results.push({ fav, score: 1.0, coreName })
      continue
    }
    if (compactFull.length >= 3 && compactText.includes(compactFull)) {
      results.push({ fav, score: 1.0, coreName })
      continue
    }

    // 2. 자모 슬라이딩 윈도우 유사도
    if (compactCore.length >= 2) {
      const targetJamo = toJamo(compactCore)
      let maxScore = 0
      for (let len = compactCore.length - 1; len <= compactCore.length + 1; len++) {
        if (len < 2) continue
        for (let i = 0; i + len <= compactText.length; i++) {
          const windowJamo = toJamo(compactText.slice(i, i + len))
          const score = similarity(windowJamo, targetJamo)
          if (score > maxScore) {
            maxScore = score
          }
        }
      }
      if (maxScore >= threshold) {
        results.push({ fav, score: maxScore, coreName })
      }
    }
  }

  results.sort((a, b) => b.score - a.score)
  return results
}

export function enrichFavoriteToRankedLot(
  fav: Favorite,
  staticLots: ParkingLot[],
  origin: GeoPoint,
  realtimeMap: Record<string, { total: number; available: number; updatedAt: string }> = {},
  nowMs: number = Date.now(),
): RankedLot {
  const matched = staticLots.find((l) => l.id === fav.lotId)
  if (matched) {
    const baseCode = matched.id.split('-')[0]
    const rt = realtimeMap[matched.id] || realtimeMap[baseCode] || matched.realtime
    const lotWithRt: ParkingLot = {
      ...matched,
      realtime: rt ?? matched.realtime,
    }
    const dist = Math.round(distanceM(origin, lotWithRt))
    return {
      ...lotWithRt,
      distanceM: dist,
      favorite: true,
      realtimeFresh: isFresh(lotWithRt, nowMs),
      openNow: isOpenNow(lotWithRt, new Date(nowMs)),
    }
  }

  // 정제 데이터에 없는 경우 폴백: destCell 또는 DEFAULT_ORIGIN 좌표 사용
  let fallbackLat = DEFAULT_ORIGIN.lat
  let fallbackLng = DEFAULT_ORIGIN.lng
  if (fav.destCell && fav.destCell.includes(':')) {
    const [cLat, cLng] = fav.destCell.split(':').map(Number)
    if (!isNaN(cLat) && !isNaN(cLng) && cLat > 30 && cLng > 120) {
      fallbackLat = cLat
      fallbackLng = cLng
    }
  }

  const dist = Math.round(distanceM(origin, { lat: fallbackLat, lng: fallbackLng }))

  return {
    id: fav.lotId,
    name: fav.name,
    address: fav.address,
    lat: fallbackLat,
    lng: fallbackLng,
    operator: '공영',
    kind: '노외',
    feePerHour: 0,
    feeUnknown: true,
    freeBaseMinutes: 0,
    open24h: true,
    openTime: '0000',
    closeTime: '2400',
    realtime: null,
    distanceM: dist,
    favorite: true,
    realtimeFresh: false,
    openNow: true,
  }
}

export type MyParkingRouteResult =
  | {
      type: 'empty'
      spokenText: string
      message: string
    }
  | {
      type: 'area_empty'
      place: string
      spokenText: string
      message: string
    }
  | {
      type: 'results'
      place?: string
      spokenText: string
      message: string
      searchResult: SearchResult
    }
  | {
      type: 'direct_nav'
      lot: RankedLot
      searchResult: SearchResult
      spokenText: string
      message: string
    }

/**
 * 내 주차장 발화 처리 메인 디스패처.
 */
export async function processMyParkingRequest(
  text: string,
  favorites: Favorite[],
  userOrigin: GeoPoint = DEFAULT_ORIGIN,
  providedStaticLots?: ParkingLot[],
  providedPlaceDict?: Record<string, [number, number]>,
  providedRealtimeMap?: Record<string, { total: number; available: number; updatedAt: string }>,
): Promise<MyParkingRouteResult> {
  // [4] 저장 목록이 비어 있는 경우
  if (!favorites || favorites.length === 0) {
    const emptyMsg = '아직 저장한 주차장이 없어요. 주차 후 "좋았어요"를 누르면 저장할 수 있어요.'
    return {
      type: 'empty',
      spokenText: emptyMsg,
      message: emptyMsg,
    }
  }

  // 데이터 로드
  const [staticLots, placeDict, realtimeMap] = await Promise.all([
    providedStaticLots ? Promise.resolve(providedStaticLots) : loadStaticLots(),
    providedPlaceDict ? Promise.resolve(providedPlaceDict) : loadPlaceDictionary(),
    providedRealtimeMap ? Promise.resolve(providedRealtimeMap) : fetchRealtimeMap(),
  ])

  // [3] "도곡초교 주차장으로 가줘" 등 저장 목록 내 특정 주차장 이름 매칭
  const nameMatches = matchSavedLotsByName(text, favorites)
  if (nameMatches.length > 0 && nameMatches[0].score >= 0.78) {
    const top = nameMatches[0]
    const second = nameMatches[1]
    const isSingleClearMatch =
      nameMatches.length === 1 ||
      (second && top.score - second.score >= 0.2) ||
      (top.score === 1.0 && (!second || second.score < 1.0))

    if (isSingleClearMatch) {
      const rankedLot = enrichFavoriteToRankedLot(
        top.fav,
        staticLots,
        userOrigin,
        realtimeMap,
      )
      const center = { lat: rankedLot.lat, lng: rankedLot.lng, label: rankedLot.name }
      const searchResult: SearchResult = {
        query: createDefaultParkingQuery({ intent: 'search_parking', area: rankedLot.name }),
        center,
        lots: [rankedLot],
        searchedAt: new Date().toISOString(),
        demo: false,
      }
      const prompt = `${rankedLot.name}으로 길안내를 시작해 드릴까요?`
      return {
        type: 'direct_nav',
        lot: rankedLot,
        searchResult,
        spokenText: prompt,
        message: prompt,
      }
    }

    // 이름이 여러 개 매칭되어 모호한 경우 번호로 제시
    const topCandidates = nameMatches.slice(0, 3).map((m) =>
      enrichFavoriteToRankedLot(m.fav, staticLots, userOrigin, realtimeMap),
    )
    const center = {
      lat: topCandidates[0].lat,
      lng: topCandidates[0].lng,
      label: '저장한 주차장',
    }
    const searchResult: SearchResult = {
      query: createDefaultParkingQuery({ intent: 'search_parking', near_me: true }),
      center,
      lots: topCandidates,
      searchedAt: new Date().toISOString(),
      demo: false,
    }
    const candParts = topCandidates.map((c, i) => `${i + 1}번 ${c.name}`).join(', ')
    const spokenText = `저장한 주차장 중 ${candParts}이 있어요. 몇 번으로 안내할까요?`
    return {
      type: 'results',
      spokenText,
      message: spokenText,
      searchResult,
    }
  }

  // [2] "내 주차장 중에 강남역 근처" -> 지명 좌표 찾아 1.5km 안 저장 주차장 필터
  const detectedPlace = findPlace(text)
  if (detectedPlace) {
    const coords = placeDict[detectedPlace] || PLACES[detectedPlace]
    const placeCenter: GeoPoint & { label: string } = coords
      ? { lat: coords[0], lng: coords[1], label: detectedPlace }
      : { ...userOrigin, label: detectedPlace }

    // 1.5km 반경 내 저장된 주차장 필터
    const enrichedLots = favorites.map((fav) =>
      enrichFavoriteToRankedLot(fav, staticLots, placeCenter, realtimeMap),
    )
    const nearLots = enrichedLots.filter((lot) => lot.distanceM <= 1500)
    nearLots.sort((a, b) => a.distanceM - b.distanceM)

    if (nearLots.length === 0) {
      const noPlaceMsg = `${detectedPlace} 근처에 저장한 주차장은 없어요. 근처 주차장을 찾아볼까요?`
      return {
        type: 'area_empty',
        place: detectedPlace,
        spokenText: noPlaceMsg,
        message: noPlaceMsg,
      }
    }

    const topLots = nearLots.slice(0, 3)
    const first = topLots[0]
    const distKm = (first.distanceM / 1000).toFixed(1)
    const rtStr =
      first.realtimeFresh && first.realtime && first.realtime.available != null
        ? `, 빈자리 ${first.realtime.available}면 있어요`
        : ''
    const spokenText = `${detectedPlace} 근처에 저장한 주차장이 ${nearLots.length}곳 있어요. 가장 가까운 곳은 1번 ${first.name}, ${distKm}킬로미터예요${rtStr}. 몇 번으로 안내할까요?`

    const searchResult: SearchResult = {
      query: createDefaultParkingQuery({ intent: 'search_parking', area: detectedPlace }),
      center: placeCenter,
      lots: topLots,
      searchedAt: new Date().toISOString(),
      demo: false,
    }

    return {
      type: 'results',
      place: detectedPlace,
      spokenText,
      message: spokenText,
      searchResult,
    }
  }

  // [1] "내 주차장 찾아줘" -> 현 위치 기준 거리순 최대 3곳
  const allRanked = favorites.map((fav) =>
    enrichFavoriteToRankedLot(fav, staticLots, userOrigin, realtimeMap),
  )
  allRanked.sort((a, b) => a.distanceM - b.distanceM)

  const topLots = allRanked.slice(0, 3)
  const first = topLots[0]
  const distKm = (first.distanceM / 1000).toFixed(1)
  const rtStr =
    first.realtimeFresh && first.realtime && first.realtime.available != null
      ? `, 빈자리 ${first.realtime.available}면 있어요`
      : ''
  const spokenText = `저장한 주차장이 ${favorites.length}곳 있어요. 가장 가까운 곳은 1번 ${first.name}, ${distKm}킬로미터예요${rtStr}. 몇 번으로 안내할까요?`

  const centerPoint: GeoPoint & { label: string } = {
    ...userOrigin,
    label: '내 위치',
  }

  const searchResult: SearchResult = {
    query: createDefaultParkingQuery({ intent: 'search_parking', near_me: true }),
    center: centerPoint,
    lots: topLots,
    searchedAt: new Date().toISOString(),
    demo: false,
  }

  return {
    type: 'results',
    spokenText,
    message: spokenText,
    searchResult,
  }
}
