// 임시 조건 추출기 (정규식 + 지명 보정).
// 5~6일차에 폰에서 도는 LLM(ONNX)으로 교체한다. 인터페이스는 extractQuery(text) 하나.
import type { ParkingQuery } from './types'

// 데모용 지명 좌표 (대략값). 2일차에 주차장 데이터에서 자동 생성한 사전으로 교체.
export const PLACES: Record<string, [number, number]> = {
  강남역: [37.4979, 127.0276],
  역삼역: [37.5006, 127.0364],
  선릉역: [37.5045, 127.049],
  삼성역: [37.5089, 127.0631],
  코엑스: [37.5116, 127.0595],
  신논현역: [37.5046, 127.0251],
  교대역: [37.4934, 127.0141],
  성수역: [37.5446, 127.0557],
  건대입구역: [37.5404, 127.0692],
  홍대입구역: [37.5572, 126.9245],
  합정역: [37.5495, 126.9139],
  신촌역: [37.5551, 126.9368],
  여의도: [37.5219, 126.9245],
  영등포역: [37.5156, 126.9073],
  잠실역: [37.5133, 127.1001],
  시청역: [37.5657, 126.9769],
  광화문: [37.5759, 126.9768],
  명동역: [37.5609, 126.9863],
  서울역: [37.5547, 126.9707],
  종로3가역: [37.5704, 126.9921],
  이태원역: [37.5345, 126.9946],
  용산역: [37.5298, 126.9648],
}

const CHO = 'ㄱㄲㄴㄷㄸㄹㅁㅂㅃㅅㅆㅇㅈㅉㅊㅋㅌㅍㅎ'
const JUNG = 'ㅏㅐㅑㅒㅓㅔㅕㅖㅗㅘㅙㅚㅛㅜㅝㅞㅟㅠㅡㅢㅣ'
const JONG = ' ㄱㄲㄳㄴㄵㄶㄷㄹㄺㄻㄼㄽㄾㄿㅀㅁㅂㅄㅅㅆㅇㅈㅊㅋㅌㅍㅎ'

export function toJamo(s: string): string {
  let out = ''
  for (const ch of s) {
    const c = ch.charCodeAt(0) - 0xac00
    if (c >= 0 && c < 11172) {
      out += CHO[Math.floor(c / 588)] + JUNG[Math.floor((c % 588) / 28)] + JONG[c % 28].trim()
    } else out += ch
  }
  return out
}

export function similarity(a: string, b: string): number {
  const m = a.length
  const n = b.length
  if (!m || !n) return 0
  const d: number[] = Array.from({ length: n + 1 }, (_, j) => j)
  for (let i = 1; i <= m; i++) {
    let prev = d[0]
    d[0] = i
    for (let j = 1; j <= n; j++) {
      const tmp = d[j]
      d[j] = Math.min(d[j] + 1, d[j - 1] + 1, prev + (a[i - 1] === b[j - 1] ? 0 : 1))
      prev = tmp
    }
  }
  return 1 - d[n] / Math.max(m, n)
}

/** STT 오인식에 관대한 지명 찾기: 자모 단위 편집거리. */
export function findPlace(text: string): string | null {
  const compact = text.replace(/\s+/g, '')
  for (const key of Object.keys(PLACES)) {
    const bare = key.replace(/역$/, '')
    if (compact.includes(key) || (bare.length >= 2 && compact.includes(bare))) return key
  }
  let best: string | null = null
  let bestScore = 0
  for (const key of Object.keys(PLACES)) {
    const bare = key.replace(/역$/, '')
    const target = toJamo(bare)
    for (let len = bare.length - 1; len <= bare.length + 1; len++) {
      if (len < 2) continue
      for (let i = 0; i + len <= compact.length; i++) {
        const score = similarity(toJamo(compact.slice(i, i + len)), target)
        if (score > bestScore) {
          bestScore = score
          best = key
        }
      }
    }
  }
  return bestScore >= 0.8 ? best : null
}

const EXCLUDED_AREAS = new Set([
  '위치',
  '현위치',
  '여기',
  '지금',
  '내',
  '우리',
  '현재',
  '이',
  '그',
  '저',
  '이곳',
  '그곳',
  '저곳',
  '근처',
  '주변',
  '부근',
])

/** 사전에 없는 지명도 "OO 근처/주변/부근/쪽/가는데/앞" 패턴에서 추출 (1~10자, 조사 제거). */
export function extractAreaPattern(text: string): string | null {
  // 앞에 시·도 이름이 있으면 같이 붙인다 ("대구 동성로 근처" → "대구 동성로"). 같은 이름의 지명이 여러 도시에 있을 때 구분용
  const m = text.match(
    /(?:^|[\s,.]|\b)(?:(서울|부산|대구|인천|광주|대전|울산|세종|경기|강원|충북|충남|전북|전남|경북|경남|제주)(?:특별시|광역시|특별자치시|특별자치도|도|시)?\s+)?([가-힣A-Za-z0-9]{1,10})\s*(?:근처|주변|부근|쪽|가는데|앞)/,
  )
  if (!m) return null
  const region = m[1] ?? null
  let candidate = m[2].trim()
  candidate = candidate.replace(/(?:에서|으로)$/, '')
  if (candidate.length > 2) {
    candidate = candidate.replace(/(?:에|은|는|이|가|을|를)$/, '')
  }
  if (!candidate || candidate.length > 10) return null
  if (EXCLUDED_AREAS.has(candidate)) return null
  return region ? `${region} ${candidate}` : candidate
}

const KOR_NUM: [string, number][] = [
  ['오천', 5000], ['사천', 4000], ['삼천', 3000], ['이천', 2000], ['천오백', 1500],
  ['천', 1000], ['오백', 500], ['만', 10000],
]

function parseAmount(s: string): number | null {
  const m = s.match(/(\d[\d,]*)\s*(천|만)?\s*원/)
  if (m) {
    const base = parseInt(m[1].replace(/,/g, ''), 10)
    return m[2] === '천' ? base * 1000 : m[2] === '만' ? base * 10000 : base
  }
  const c = s.replace(/\s+/g, '')
  for (const [k, v] of KOR_NUM) if (c.includes(k + '원')) return v
  return null
}

function parseFeePerHour(text: string): number | null {
  const per = text.match(/(\d+|십|이십|삼십|반)\s*분에?\s*([^,.]*?원)/)
  if (per) {
    const minutes: Record<string, number> = { 십: 10, 이십: 20, 삼십: 30, 반: 30 }
    const unit = minutes[per[1]] ?? parseInt(per[1], 10)
    const amt = parseAmount(per[2])
    if (amt && unit) return Math.round((amt * 60) / unit)
  }
  return parseAmount(text)
}

const PLACE_SUFFIX = /([가-힣A-Za-z0-9]{1,12}(?:고깃집|고기집|식당|카페|맛집|갈비|치킨|국밥|병원|마트|백화점|호텔|문고|서점|빌딩|타워|센터|아울렛|몰|극장|영화관|베이커리))/

export function extractQuery(text: string): ParkingQuery {
  const t = text.replace(/\s+/g, ' ').trim()
  const c = t.replace(/\s+/g, '')
  const detectedArea = findPlace(t) ?? extractAreaPattern(t)
  let place = t.match(PLACE_SUFFIX)?.[1] ?? null
  if (!place && detectedArea) {
    const afterArea = t.split(detectedArea)[1]?.trim()
    const mPlace = afterArea?.match(/^([가-힣A-Za-z0-9]{2,12})\s*(?:주차장|주차|근처|주변)/)
    // "강남역 근처주차장", "강남역 저렴한 주차장", "강남역 24시간 주차장" 같은 조건어는 가게 이름이 아니다
    if (
      mPlace &&
      !/공영|민영|사설|무료|유료|지하|노상|노외|기계식|타워|근처|주변|부근|가까|저렴|싼|싸|시간|자리|빈|넓|큰|작은|실내|야외|지상|공공|시영|구영|앞|뒤|옆|쪽|다른|딴|좋은|괜찮|제일|가장/.test(mPlace[1]) &&
      !/[한운은는던을를]$/.test(mPlace[1]) &&
      !/^[0-9]+$/.test(mPlace[1])
    ) {
      place = mPlace[1]
    }
  }
  // 지명도 접미사도 없는 가게 이름: "미남장어 수성점 주차장 찾아줘" → "미남장어 수성점" (11/04)
  // 문장 맨 앞부터 "주차장/주차" 앞까지를 가게 이름 후보로 보고, 조건어·앱 명령이면 버린다.
  if (!place && !detectedArea) {
    const mHead = t.match(/^(.{2,24}?)\s*(?:의\s*)?(?:전용\s*)?(?:주차장|주차)/)
    const cand = mHead?.[1]?.trim().replace(/\s*(근처|주변|부근|앞|옆|쪽|에|에서)$/, '').trim()
    if (
      cand &&
      cand.replace(/\s+/g, '').length >= 2 &&
      !/공영|민영|사설|무료|유료|지하|노상|노외|기계식|근처|주변|부근|가까|저렴|싼|싸|시간|자리|빈|넓|큰|작은|실내|야외|지상|공공|시영|구영|다른|딴|다시|좋은|괜찮|제일|가장|^내\s|^내$|우리|저장|여기|거기|지금|현\s*위치|아까|이\s*근처|모든|아무|[0-9천만]\s*원|[0-9]\s*분|[0-9일이삼]\s*번|번째|^집$|회사/.test(cand) &&
      !/[한운은는던을를]$/.test(cand) &&
      !/^[0-9\s]+$/.test(cand)
    ) {
      place = cand
    }
  }
  const fee = parseFeePerHour(t)

  let intent: ParkingQuery['intent'] = 'out_of_scope'
  if (/과태료|단속|위반|견인|조례|규정|벌금|감면|할인|혜택/.test(c)) intent = 'parking_rule'
  else if (
    /주차|댈(곳|데|만한)|세우|세울|둘(곳|데)|파킹/.test(c) ||
    place ||
    detectedArea ||
    fee !== null
  ) {
    intent = 'search_parking'
  }

  let radius: number | null = null
  const rm = t.match(/(\d+)\s*(미터|m)/)
  if (rm) radius = parseInt(rm[1], 10)
  const rk = t.match(/(\d+)\s*(키로|킬로|km)/)
  if (rk) radius = parseInt(rk[1], 10) * 1000
  if (/반\s*(키로|킬로)/.test(t)) radius = 500

  const refM = t.match(/(첫\s*번째|1\s*번|일\s*번|두\s*번째|2\s*번|이\s*번|세\s*번째|3\s*번|삼\s*번)/)
  const targetRef = refM ? refM[1] : null

  return {
    intent,
    area: intent === 'search_parking' ? detectedArea : null,
    place_name: place,
    near_me: /근처|주변|여기|가까운|다른\s*(데|곳)/.test(t),
    radius_m: radius,
    max_fee_per_hour: intent === 'search_parking' ? fee : null,
    free_only: /무료|공짜|돈\s*안/.test(t),
    operator_type: /민영\s*말고|사설\s*말고/.test(t)
      ? '공영'
      : /공영|공용|시영|구립/.test(t)
        ? '공영'
        : /민영|사설/.test(t)
          ? '민영'
          : null,
    open_now: /지금\s*(열|하는|운영|되)/.test(t),
    open_24h: /24\s*시간|이십사\s*시간|밤새/.test(t),
    has_space_now: /자리\s*있는|빈\s*자리|여유\s*있는|만차\s*아닌/.test(t),
    exclude_current: /다른\s*(데|곳)|만차|꽉\s*차/.test(t),
    target_ref: targetRef,
  }
}

export type FollowUp =
  | { kind: 'navigate'; index: number }
  | { kind: 'availability'; index: number | null }
  | { kind: 'decline' }

export const ORDINALS: [RegExp, number][] = [
  // '1번으로'를 아이폰이 '일본어로/일본으로'로 잘못 듣는 경우가 있어 1번으로 본다 (11/03 실측)
  [/첫\s*번째|1\s*번|일\s*번|일본(?:어)?으?로/, 0],
  [/두\s*번째|2\s*번|이\s*번(?!에)/, 1],
  [/세\s*번째|3\s*번|삼\s*번/, 2],
]

/**
 * "미남장어 수성점 안내해줘", "스타벅스로 가줘" 처럼 주차라는 말 없이 가고 싶은 곳만 말한 경우의 장소 이름.
 * 앱 명령(번호, 거기, 길안내 시작, 다른 곳, 내 주차장, 집·회사)은 장소로 보지 않는다. 없으면 null.
 */
export function extractDestinationPlace(text: string): string | null {
  const t = text.replace(/\s+/g, ' ').trim()
  const m = t.match(/^(.{2,24}?)\s*(?:으로|로|에)?\s*(?:안내|가\s*줘|가자|갈래|가고\s*싶|길\s*찾|데려다|가는\s*길)/)
  const cand = m?.[1]?.trim().replace(/으$/, '')   // "집으로" → "집으" 로 잘리는 것 보정
  if (!cand || cand.replace(/\s+/g, '').length < 1) return null
  if (
    /번|번째|거기|여기|저기|그쪽|이쪽|그\s*곳|이\s*곳|길\s*안내|시작|다른|딴|다시|내\s*주차장|우리\s*집|^집$|집으로|회사|주차장|지도|목록|처음|홈|아까|지금|현\s*위치|근처|주변/.test(cand)
  )
    return null
  if (/[한운은는던을를]$/.test(cand)) return null
  return cand
}

/** 결과를 보여준 뒤의 짧은 대답("응", "첫 번째로 안내해줘")을 해석한다. */
export function parseFollowUp(text: string): FollowUp | null {
  const t = text.trim()
  let index: number | null = null
  for (const [re, i] of ORDINALS) if (re.test(t)) index = i
  if (/^(아니|괜찮아|됐어|아냐|노)/.test(t)) return { kind: 'decline' }
  if (/안내|가자|가줘|길\s*찾|출발|여기로|거기로/.test(t)) return { kind: 'navigate', index: index ?? 0 }
  if (/몇\s*(대|자리|면)|빈\s*자리|자리\s*있|^(응|네|어|그래|좋아|알려\s*줘|부탁)/.test(t) || index !== null)
    return { kind: 'availability', index }
  return null
}
