// 백엔드(조건 추출 모델, 검색 API)와 주고받을 형식.
// 파이썬 쪽 src/schema.py 의 ParkingQuery 와 같은 필드를 쓴다.

export type Intent = 'search_parking' | 'parking_rule' | 'out_of_scope'

export interface ParkingQuery {
  intent: Intent
  area: string | null // 목적지 지명 (예: 강남역)
  place_name: string | null // 가게·건물 이름 (예: OO고깃집)
  near_me: boolean
  radius_m: number | null
  max_fee_per_hour: number | null
  free_only: boolean
  operator_type: '공영' | '민영' | null
  open_now: boolean
  open_24h: boolean
  has_space_now: boolean // 지금 자리 있는 곳만
  exclude_current: boolean // 방금 간 곳(만차) 제외
  target_ref: string | null // 후속 질문 대상 ("첫 번째" 등)
}

export function createDefaultParkingQuery(partial?: Partial<ParkingQuery>): ParkingQuery {
  return {
    intent: 'search_parking',
    area: null,
    place_name: null,
    near_me: false,
    radius_m: null,
    max_fee_per_hour: null,
    free_only: false,
    operator_type: null,
    open_now: false,
    open_24h: false,
    has_space_now: false,
    exclude_current: false,
    target_ref: null,
    ...partial,
  }
}

export interface Realtime {
  total: number
  available: number
  updatedAt: string // ISO
}

export interface ParkingLot {
  id: string
  name: string
  address: string
  lat: number
  lng: number
  operator: '공영' | '민영'
  kind: '노외' | '노상' | '부설'
  feePerHour: number // 0 = 무료
  open24h: boolean
  openTime: string // HHMM
  closeTime: string // HHMM
  realtime: Realtime | null
  feeUnknown?: boolean // 요금 정보 없음 (카카오 주변 검색 등)
  freeBaseMinutes?: number // 0 보다 크면 '첫 N분만 무료'이고 이후는 유료
  isNearbyKakao?: boolean
}

export interface RankedLot extends ParkingLot {
  distanceM: number
  favorite: boolean
  realtimeFresh: boolean // 갱신 20분 이내
  openNow: boolean
}

export interface GeoPoint {
  lat: number
  lng: number
}

export interface StoreInfo {
  name: string
  lat: number
  lng: number
  address: string
  phone: string
  id: string
  categoryGroupCode?: string
  hasOwnLot: boolean
}

export interface SearchResult {
  lots: RankedLot[]
  center: GeoPoint & { label: string }
  query: ParkingQuery
  searchedAt: string
  demo: boolean
  isOutsideSeoul?: boolean
  /** 지명 사전에 없어 카카오 장소 검색으로 위치를 찾았는지 (어느 도시 기준인지 말해 줘야 함) */
  geocoded?: boolean
  notFoundArea?: string | null
  store?: StoreInfo
}
