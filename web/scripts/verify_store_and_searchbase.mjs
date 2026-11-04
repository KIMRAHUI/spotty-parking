import assert from 'node:assert/strict'
import { extractQuery } from '../src/lib/extract.ts'

console.log('--- 1. extractQuery 장소명/지역명 추출 테스트 ---')
const t1 = extractQuery('대구백화점 주차장 찾아줘')
console.log('대구백화점 주차장 찾아줘 ->', t1)
assert.equal(t1.place_name, '대구백화점')
assert.equal(t1.area, null)

const t2 = extractQuery('강남역 교보문고 주차장')
console.log('강남역 교보문고 주차장 ->', t2)
assert.equal(t2.area, '강남역')
assert.equal(t2.place_name, '교보문고')

const t3 = extractQuery('교보문고 주차장')
console.log('교보문고 주차장 ->', t3)
assert.equal(t3.place_name, '교보문고')

const t4 = extractQuery('코엑스몰 주차장 찾아줘')
console.log('코엑스몰 주차장 찾아줘 ->', t4)
assert.equal(t4.place_name, '코엑스몰')

console.log('--- 2. storechoice 선택 정규식 검증 ---')
const storeDirectRe = /가게|거기로|바로|매장|첫\s*번째|1\s*번/
const storeNearbyRe = /근처|주차장|두\s*번째|2\s*번|찾아/

assert.ok(storeDirectRe.test('가게로 가줘'))
assert.ok(storeDirectRe.test('거기로 가자'))
assert.ok(storeDirectRe.test('바로 갈래'))
assert.ok(storeDirectRe.test('매장으로 갈게'))
assert.ok(storeDirectRe.test('첫 번째'))
assert.ok(storeDirectRe.test('1번'))

assert.ok(storeNearbyRe.test('근처 주차장 찾아줘'))
assert.ok(storeNearbyRe.test('주차장으로 안내해줘'))
assert.ok(storeNearbyRe.test('두 번째'))
assert.ok(storeNearbyRe.test('2번'))
assert.ok(storeNearbyRe.test('근처로 찾아'))

console.log('--- 3. "주차장 다시 찾아줘" 및 searchbase 정규식 검증 ---')
const searchAgainRe = /다시\s*찾|주차장\s*다시|다른\s*주차장/
assert.ok(searchAgainRe.test('주차장 다시 찾아줘'))
assert.ok(searchAgainRe.test('다시 찾아줘'))
assert.ok(searchAgainRe.test('다른 주차장 찾아줘'))
assert.ok(searchAgainRe.test('다른 주차장'))

const searchbaseLastRe = /거기|아까|그\s*근처|그쪽|마지막|첫\s*번째|1\s*번/
const searchbaseCurrentRe = /지금|여기|현\s*위치|내\s*위치|두\s*번째|2\s*번/

assert.ok(searchbaseLastRe.test('아까 거기'))
assert.ok(searchbaseLastRe.test('마지막으로 간 곳'))
assert.ok(searchbaseLastRe.test('그 근처'))
assert.ok(searchbaseLastRe.test('그쪽으로 찾아줘'))
assert.ok(searchbaseLastRe.test('첫 번째'))
assert.ok(searchbaseLastRe.test('1번'))

assert.ok(searchbaseCurrentRe.test('지금 위치'))
assert.ok(searchbaseCurrentRe.test('여기'))
assert.ok(searchbaseCurrentRe.test('현위치 근처'))
assert.ok(searchbaseCurrentRe.test('내 위치'))
assert.ok(searchbaseCurrentRe.test('두 번째'))
assert.ok(searchbaseCurrentRe.test('2번'))

console.log('모든 단위 검증 통과 완료!')
