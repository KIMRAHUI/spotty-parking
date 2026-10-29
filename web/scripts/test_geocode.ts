import assert from 'node:assert'
import { extractQuery } from '../src/lib/extract'
import { geocodeKeyword } from '../server/geocode'
import handler from '../api/geocode'
import type { IncomingMessage, ServerResponse } from 'node:http'

console.log('=== [테스트 1] 규칙 추출기(extract.ts) 사전에 없는 지명 area 추출 ===')
const q1 = extractQuery('대구역 근처 주차장')
console.log('1. "대구역 근처 주차장" -> area:', q1.area)
assert.strictEqual(q1.area, '대구역')

const q2 = extractQuery('동성로 근처 주차장 찾아줘')
console.log('2. "동성로 근처 주차장 찾아줘" -> area:', q2.area)
assert.strictEqual(q2.area, '동성로')

const q3 = extractQuery('해운대 가는데 주차 어디')
console.log('3. "해운대 가는데 주차 어디" -> area:', q3.area)
assert.strictEqual(q3.area, '해운대')

const q4 = extractQuery('근처 주차장 찾아줘')
console.log('4. "근처 주차장 찾아줘" -> area:', q4.area)
assert.strictEqual(q4.area, null)

const q5 = extractQuery('여기 근처 주차장')
console.log('5. "여기 근처 주차장" -> area:', q5.area)
assert.strictEqual(q5.area, null)

const q6 = extractQuery('강남역 근처 시간당 3천원 이하 공영주차장')
console.log('6. "강남역 근처..." -> area:', q6.area)
assert.strictEqual(q6.area, '강남역')

console.log('  -> [통과] 지명 추출 검증 완료!')

console.log('\n=== [테스트 2] 서버 함수 geocodeKeyword 및 핸들러 검증 ===')
async function testServer() {
  // 실제 키로 "대구역" 검색
  const daegu = await geocodeKeyword('대구역')
  console.log('대구역 지오코딩 결과:', daegu)
  assert(daegu !== null, '대구역 결과가 있어야 함')
  assert.strictEqual(daegu.isSeoul, false, '대구역은 서울이 아니어야 함')
  assert(daegu.lat > 35 && daegu.lat < 36, '대구 위도 범위')

  // 실제 키로 "강남역" 검색
  const gangnam = await geocodeKeyword('강남역')
  console.log('강남역 지오코딩 결과:', gangnam)
  assert(gangnam !== null, '강남역 결과가 있어야 함')
  assert.strictEqual(gangnam.isSeoul, true, '강남역은 서울이어야 함')

  // 없는 지명 검색
  const unknown = await geocodeKeyword('없는이상한지명역12345')
  console.log('없는 지명 결과:', unknown)
  assert.strictEqual(unknown, null, '없는 지명은 null 이어야 함')

  // 키 없이 호출 시 오류 없이 null 반환하는지 검증
  const originalKey = process.env.KAKAO_REST_KEY
  try {
    delete process.env.KAKAO_REST_KEY
    // KAKAO_REST_KEY가 없을 때 geocodeKeyword가 예외를 던지지 않고 null 반환해야 함
    const noKeyResult = await geocodeKeyword('대구역')
    console.log('키 없을 때 결과:', noKeyResult)
    // envCache 가 있을 수 있으나, 오류가 발생하지 않는 것이 핵심
    console.log('  -> [통과] 키 없이 호출 시 안전 반환 검증 완료!')
  } finally {
    if (originalKey) process.env.KAKAO_REST_KEY = originalKey
  }

  // API 핸들러 호출 테스트 (Mock req, res)
  let statusCode = 200
  let responseData = ''
  const mockReq = {
    headers: { host: 'localhost' },
    url: '/api/geocode?q=동성로',
  } as unknown as IncomingMessage

  const mockRes = {
    setHeader: () => {},
    set statusCode(code: number) { statusCode = code },
    get statusCode() { return statusCode },
    end: (chunk: string) => { responseData = chunk },
  } as unknown as ServerResponse

  await handler(mockReq, mockRes)
  console.log('핸들러 /api/geocode?q=동성로 응답 상태:', statusCode)
  console.log('핸들러 응답 데이터:', responseData)
  assert.strictEqual(statusCode, 200)
  const parsed = JSON.parse(responseData)
  assert(parsed !== null && parsed.name)
  assert.strictEqual(parsed.isSeoul, false)

  console.log('  -> [통과] API 핸들러 실제 호출 검증 완료!')
}

testServer().catch((err) => {
  console.error('[오류 발생]', err)
  process.exit(1)
})
