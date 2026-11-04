/**
 * 카카오 키워드 검색 기반 지명 지오코딩 모듈.
 * 사전에 등록되지 않은 지역/지명의 좌표와 서울 여부를 조회한다.
 * 카카오 API 결과는 파일/DB에 절대 저장하지 않는다.
 */
import { getServerEnv } from './env.js'

export interface GeocodeResult {
  name: string
  lat: number
  lng: number
  address: string
  isSeoul: boolean
  id: string
  phone: string
  categoryGroupCode: string
}

/**
 * 카카오 키워드 검색 첫 결과.
 * near 를 주면 그 위치에서 가까운 순으로 찾는다 ("스타벅스"처럼 지점 없이 말한 상호 → 가장 가까운 지점, 반경 20km).
 * 가까운 결과 중 이름에 검색어가 들어간 곳을 먼저 고르고, 20km 안에 없으면 위치 없이 다시 찾는다.
 */
export async function geocodeKeyword(
  query: string,
  near?: { lat: number; lng: number },
): Promise<GeocodeResult | null> {
  const restKey = getServerEnv('KAKAO_REST_KEY')
  if (!restKey) {
    console.warn('[server:geocode] KAKAO_REST_KEY 환경변수가 설정되지 않았습니다.')
    return null
  }

  const trimmed = query.trim()
  if (!trimmed) return null

  try {
    const url = new URL('https://dapi.kakao.com/v2/local/search/keyword.json')
    url.searchParams.set('query', trimmed)
    url.searchParams.set('size', near ? '5' : '1')
    if (near) {
      url.searchParams.set('x', String(near.lng))
      url.searchParams.set('y', String(near.lat))
      url.searchParams.set('radius', '20000')
      url.searchParams.set('sort', 'distance')
    }

    const res = await fetch(url.toString(), {
      headers: {
        Authorization: `KakaoAK ${restKey}`,
        Accept: 'application/json',
      },
    })

    if (!res.ok) {
      const errText = await res.text()
      console.warn(`[server:geocode] 카카오 API 응답 오류 (${res.status}): ${errText}`)
      return null
    }

    const data = (await res.json()) as {
      documents?: Array<{
        id?: string
        place_name: string
        phone?: string
        category_group_code?: string
        address_name?: string
        road_address_name?: string
        x: string
        y: string
      }>
    }

    const docs = data.documents ?? []
    const key = trimmed.replace(/\s+/g, '')
    const doc = near ? (docs.find((d) => d.place_name.replace(/\s+/g, '').includes(key)) ?? docs[0]) : docs[0]
    if (!doc) return near ? geocodeKeyword(query) : null

    const lat = parseFloat(doc.y)
    const lng = parseFloat(doc.x)
    if (isNaN(lat) || isNaN(lng)) return null

    const address = doc.address_name || doc.road_address_name || ''
    const isSeoul = address.startsWith('서울')

    return {
      name: doc.place_name,
      lat,
      lng,
      address,
      isSeoul,
      id: doc.id || '',
      phone: doc.phone || '',
      categoryGroupCode: doc.category_group_code || '',
    }
  } catch (err) {
    console.warn('[server:geocode] geocodeKeyword 실패:', err)
    return null
  }
}
