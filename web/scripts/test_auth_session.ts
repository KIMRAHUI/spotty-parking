import assert from 'node:assert'
import {
  signSessionToken,
  verifySessionToken,
  parseCookies,
  buildSessionCookie,
} from '../server/auth'

// 테스트 전용 비밀키 (실제 키 아님). 비밀키가 없을 때 로그인이 꺼지는지는 맨 아래에서 확인
process.env.SESSION_SECRET = 'test-only-session-secret-0123456789abcdef'

console.log('=== [테스트] 세션 서명 및 변조 검증 ===')

// 1. 유효한 토큰 생성 및 검증
const user = { kakaoUserId: '123456789', nickname: '스팟티운전자' }
const token = signSessionToken(user)
assert(token && token.includes('.'), '토큰은 dot으로 구분된 두 부분이어야 함')

const verified = verifySessionToken(token)
assert(verified !== null, '유효한 토큰은 검증되어야 함')
assert.strictEqual(verified.kakaoUserId, user.kakaoUserId)
assert.strictEqual(verified.nickname, user.nickname)
console.log('  -> 1. 서명 및 정상 복원 통과 (OK)')

// 2. 토큰 위조 (페이로드 변조)
const [payloadPart, sigPart] = token.split('.')
const tamperedPayload = Buffer.from(JSON.stringify({ kakaoUserId: '999999999', nickname: '해커' })).toString('base64url')
const tamperedToken = `${tamperedPayload}.${sigPart}`
const tamperedResult = verifySessionToken(tamperedToken)
assert.strictEqual(tamperedResult, null, '변조된 페이로드는 거부되어야 함')
console.log('  -> 2. 변조된 페이로드 검증 실패/거부 통과 (OK)')

// 3. 서명 위조
const badSigToken = `${payloadPart}.invalid_signature_value`
const badSigResult = verifySessionToken(badSigToken)
assert.strictEqual(badSigResult, null, '잘못된 서명은 거부되어야 함')
console.log('  -> 3. 잘못된 서명 거부 통과 (OK)')

// 4. 쿠키 헤더 파싱 및 포맷
const cookieStr = buildSessionCookie(token, false)
assert(cookieStr.includes('spotty_session='), '세션 쿠키 이름 포함 확인')
assert(cookieStr.includes('HttpOnly'), 'HttpOnly 포함 확인')

const cookies = parseCookies(`foo=bar; spotty_session=${token}; abc=123`)
assert.strictEqual(cookies['spotty_session'], token)
console.log('  -> 4. 쿠키 파싱 및 포맷 통과 (OK)')

console.log('=== 세션 인증 모든 단위 테스트 통과! ===')

// 비밀키가 없거나 짧으면: 서명은 실패하고 검증은 항상 거부 (기본값으로 대신 쓰지 않음)
{
  const goodToken = signSessionToken({ kakaoUserId: '1', nickname: 'a' })
  process.env.SESSION_SECRET = 'short'
  assert.throws(() => signSessionToken({ kakaoUserId: '1', nickname: 'a' }))
  assert.strictEqual(verifySessionToken(goodToken), null)
  console.log('  -> 비밀키 미설정 시 로그인 차단 통과 (OK)')
}

