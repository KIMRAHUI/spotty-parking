/**
 * 카카오 로그인 세션 서명 및 쿠키 관리.
 * 브라우저에 카카오 토큰을 노출하지 않고, 우리 서버의 HMAC-SHA256 세션 쿠키만 발급한다.
 */
import crypto from 'node:crypto'
import { getServerEnv } from './env.js'

export interface SessionPayload {
  kakaoUserId: string
  nickname: string
  exp: number
}

const SESSION_COOKIE_NAME = 'spotty_session'
const OAUTH_STATE_COOKIE_NAME = 'spotty_oauth_state'
const SESSION_TTL_SEC = 30 * 24 * 60 * 60 // 30일
const OAUTH_STATE_TTL_SEC = 600 // 10분

/**
 * 세션 서명 비밀키. 없거나 너무 짧으면 null → 로그인 기능을 끈다 (기본값으로 대신 쓰지 않음).
 * 공개 저장소에 적힌 기본값을 쓰면 누구나 남의 세션을 위조할 수 있으므로 반드시 실패해야 한다.
 */
function getSecret(): string | null {
  const secret = getServerEnv('SESSION_SECRET')
  if (!secret || secret.length < 32) return null
  return secret
}

/** 로그인 기능을 쓸 수 있는지 (세션 비밀키가 제대로 설정됐는지). */
export function isSessionConfigured(): boolean {
  return getSecret() !== null
}

function base64UrlEncode(str: string): string {
  return Buffer.from(str, 'utf-8').toString('base64url')
}

function base64UrlDecode(str: string): string {
  return Buffer.from(str, 'base64url').toString('utf-8')
}

/**
 * 사용자 정보로부터 서명된 세션 토큰 문자열을 생성한다.
 */
export function signSessionToken(data: { kakaoUserId: string; nickname: string }): string {
  const payload: SessionPayload = {
    kakaoUserId: String(data.kakaoUserId),
    nickname: data.nickname || '사용자',
    exp: Date.now() + SESSION_TTL_SEC * 1000,
  }
  const secret = getSecret()
  if (!secret) throw new Error('SESSION_SECRET is not configured')
  const payloadStr = JSON.stringify(payload)
  const encodedPayload = base64UrlEncode(payloadStr)
  const hmac = crypto.createHmac('sha256', secret)
  hmac.update(encodedPayload)
  const signature = hmac.digest('base64url')
  return `${encodedPayload}.${signature}`
}

/**
 * 서명된 세션 토큰을 검증하고 페이로드를 반환한다. 위조되거나 만료된 경우 null.
 */
export function verifySessionToken(token: string): SessionPayload | null {
  if (!token || typeof token !== 'string') return null
  const parts = token.split('.')
  if (parts.length !== 2) return null
  const [encodedPayload, signature] = parts

  const secret = getSecret()
  if (!secret) return null

  try {
    const hmac = crypto.createHmac('sha256', secret)
    hmac.update(encodedPayload)
    const expectedSig = hmac.digest('base64url')

    const sigBuf = Buffer.from(signature)
    const expBuf = Buffer.from(expectedSig)
    if (sigBuf.length !== expBuf.length || !crypto.timingSafeEqual(sigBuf, expBuf)) {
      return null
    }

    const jsonStr = base64UrlDecode(encodedPayload)
    const payload = JSON.parse(jsonStr) as SessionPayload
    if (!payload.kakaoUserId || typeof payload.exp !== 'number') {
      return null
    }
    if (Date.now() > payload.exp) {
      return null
    }
    return payload
  } catch {
    return null
  }
}

/**
 * HTTP 헤더에서 쿠키 파싱
 */
export function parseCookies(cookieHeader?: string | string[]): Record<string, string> {
  const result: Record<string, string> = {}
  if (!cookieHeader) return result
  const raw = Array.isArray(cookieHeader) ? cookieHeader.join('; ') : cookieHeader
  for (const part of raw.split(';')) {
    const trimmed = part.trim()
    if (!trimmed) continue
    const eqIdx = trimmed.indexOf('=')
    if (eqIdx > 0) {
      const k = trimmed.slice(0, eqIdx).trim()
      const v = trimmed.slice(eqIdx + 1).trim()
      result[k] = decodeURIComponent(v)
    }
  }
  return result
}

export function getSessionFromCookie(cookieHeader?: string | string[]): SessionPayload | null {
  const cookies = parseCookies(cookieHeader)
  const token = cookies[SESSION_COOKIE_NAME]
  if (!token) return null
  return verifySessionToken(token)
}

export function buildSessionCookie(token: string, isSecure = false): string {
  const secureFlag = isSecure ? '; Secure' : ''
  return `${SESSION_COOKIE_NAME}=${encodeURIComponent(token)}; Path=/; HttpOnly; SameSite=Lax; Max-Age=${SESSION_TTL_SEC}${secureFlag}`
}

export function buildClearSessionCookie(): string {
  return `${SESSION_COOKIE_NAME}=; Path=/; HttpOnly; SameSite=Lax; Max-Age=0`
}

export function generateOAuthState(): string {
  return crypto.randomBytes(24).toString('hex')
}

export function buildOAuthStateCookie(state: string, isSecure = false): string {
  const secureFlag = isSecure ? '; Secure' : ''
  return `${OAUTH_STATE_COOKIE_NAME}=${encodeURIComponent(state)}; Path=/api/auth/kakao; HttpOnly; SameSite=Lax; Max-Age=${OAUTH_STATE_TTL_SEC}${secureFlag}`
}

export function getOAuthStateFromCookie(cookieHeader?: string | string[]): string | null {
  const cookies = parseCookies(cookieHeader)
  return cookies[OAUTH_STATE_COOKIE_NAME] || null
}

export function buildClearOAuthStateCookie(): string {
  return `${OAUTH_STATE_COOKIE_NAME}=; Path=/api/auth/kakao; HttpOnly; SameSite=Lax; Max-Age=0`
}
