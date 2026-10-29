/**
 * 카카오 카테고리 검색(PK6, 주차장) 기반 주변 민영 주차장 조회 모듈.
 * 우리 정제 데이터와 50m 이내인 주차장은 중복으로 간주해 제외하고, 나머지를 "요금 정보 없음"으로 반환.
 * 카카오 API 결과는 파일/DB에 절대 저장하지 않는다.
 */
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { getServerEnv } from './env.js'
import type { ParkingLot } from '../src/lib/types.js'

interface StaticLotCoord {
  lat: number
  lng: number
}

let staticCoordsCache: StaticLotCoord[] | null = null

function loadStaticLotCoords(): StaticLotCoord[] {
  if (staticCoordsCache) return staticCoordsCache

  // ESM(Vercel)에는 __dirname 이 없다 → 쓰면 ReferenceError 로 카카오 주변 검색 전체가 멈춘다.
  const candidates = [
    path.resolve(process.cwd(), 'public/data/parking_lots.json'),
    path.resolve(process.cwd(), 'web/public/data/parking_lots.json'),
  ]
  try {
    candidates.push(fileURLToPath(new URL('../public/data/parking_lots.json', import.meta.url)))
  } catch {
    // import.meta.url 을 쓸 수 없는 환경이면 건너뜀
  }

  for (const p of candidates) {
    try {
      if (fs.existsSync(p)) {
        const raw = fs.readFileSync(p, 'utf-8')
        const lots = JSON.parse(raw) as Array<{ lat: number; lng: number }>
        staticCoordsCache = lots.map((l) => ({ lat: l.lat, lng: l.lng }))
        return staticCoordsCache
      }
    } catch {
      // 다음 경로 탐색
    }
  }

  return []
}

function haversineM(lat1: number, lng1: number, lat2: number, lng2: number): number {
  const R = 6371000
  const dLat = ((lat2 - lat1) * Math.PI) / 180
  const dLng = ((lng2 - lng1) * Math.PI) / 180
  const s =
    Math.sin(dLat / 2) ** 2 +
    Math.cos((lat1 * Math.PI) / 180) *
      Math.cos((lat2 * Math.PI) / 180) *
      Math.sin(dLng / 2) ** 2
  return 2 * R * Math.asin(Math.sqrt(s))
}

export async function fetchNearbyKakaoParking(
  lat: number,
  lng: number,
  radius = 1000,
): Promise<ParkingLot[]> {
  const restKey = getServerEnv('KAKAO_REST_KEY')
  if (!restKey) {
    console.warn('[server:nearby] KAKAO_REST_KEY 환경변수가 설정되지 않았습니다.')
    return []
  }

  // 중복 제거용 좌표는 없어도 된다 (화면 쪽에서도 50m 중복을 한 번 더 거른다)
  let staticCoords: StaticLotCoord[] = []
  try {
    staticCoords = loadStaticLotCoords()
  } catch (err) {
    console.warn('[server:nearby] 정적 좌표 로드 실패, 중복 제거 없이 진행:', err)
  }

  try {
    const url = new URL('https://dapi.kakao.com/v2/local/search/category.json')
    url.searchParams.set('category_group_code', 'PK6')
    url.searchParams.set('x', String(lng))
    url.searchParams.set('y', String(lat))
    url.searchParams.set('radius', String(radius))
    url.searchParams.set('size', '15')

    const res = await fetch(url.toString(), {
      headers: {
        Authorization: `KakaoAK ${restKey}`,
        Accept: 'application/json',
      },
    })

    if (!res.ok) {
      const errText = await res.text()
      console.warn(`[server:nearby] 카카오 API 응답 오류 (${res.status}): ${errText}`)
      return []
    }

    const data = (await res.json()) as {
      documents?: Array<{
        id: string
        place_name: string
        address_name?: string
        road_address_name?: string
        x: string
        y: string
      }>
    }

    const docs = data.documents ?? []
    const nearbyLots: ParkingLot[] = []

    for (const doc of docs) {
      const kLat = parseFloat(doc.y)
      const kLng = parseFloat(doc.x)
      if (isNaN(kLat) || isNaN(kLng)) continue

      // 우리 데이터와 50m 이내이면 제외
      const isDuplicate = staticCoords.some(
        (sc) => haversineM(kLat, kLng, sc.lat, sc.lng) <= 50,
      )
      if (isDuplicate) continue

      const address =
        doc.road_address_name?.trim() || doc.address_name?.trim() || '주소 정보 없음'

      nearbyLots.push({
        id: `kakao-${doc.id}`,
        name: doc.place_name,
        address,
        lat: kLat,
        lng: kLng,
        operator: '민영',
        kind: '노외',
        feePerHour: 0,
        feeUnknown: true, // "요금 정보 없음" 플래그
        open24h: false,
        openTime: '0000',
        closeTime: '2400',
        realtime: null,
        isNearbyKakao: true,
      })
    }

    return nearbyLots
  } catch (err) {
    console.warn('[server:nearby] 카카오 주변 주차장 조회 실패:', err)
    return []
  }
}
