/**
 * IP별 분당 호출 제한 (메모리 슬라이딩 윈도우).
 * 기본값: IP당 1분에 최대 60회 허용 (초과 시 429 Too Many Requests 반환).
 */

interface RateLimitRecord {
  count: number
  resetTime: number
}

const ipMap = new Map<string, RateLimitRecord>()
const WINDOW_MS = 60 * 1000 // 1분
const MAX_REQUESTS_PER_MINUTE = 60 // 분당 최대 60회

/**
 * 주어진 IP의 요청이 허용되는지 검사하고 잔여 호출 횟수를 반환한다.
 */
export function checkRateLimit(
  ip: string,
  maxRequests = MAX_REQUESTS_PER_MINUTE,
): {
  allowed: boolean
  remaining: number
  resetSeconds: number
} {
  const now = Date.now()
  let record = ipMap.get(ip)

  if (!record || now >= record.resetTime) {
    record = { count: 1, resetTime: now + WINDOW_MS }
    ipMap.set(ip, record)
    return {
      allowed: true,
      remaining: maxRequests - 1,
      resetSeconds: Math.ceil(WINDOW_MS / 1000),
    }
  }

  record.count += 1
  const remaining = Math.max(0, maxRequests - record.count)
  const resetSeconds = Math.ceil((record.resetTime - now) / 1000)

  if (record.count > maxRequests) {
    return { allowed: false, remaining: 0, resetSeconds }
  }

  return { allowed: true, remaining, resetSeconds }
}

/** 요청 헤더에서 클라이언트 IP 주소를 추출한다. */
export function getClientIp(headers: Record<string, string | string[] | undefined>): string {
  const xForwardedFor = headers['x-forwarded-for']
  if (typeof xForwardedFor === 'string' && xForwardedFor.trim()) {
    return xForwardedFor.split(',')[0].trim()
  }
  if (Array.isArray(xForwardedFor) && xForwardedFor.length > 0) {
    return xForwardedFor[0].trim()
  }
  const xRealIp = headers['x-real-ip']
  if (typeof xRealIp === 'string' && xRealIp.trim()) {
    return xRealIp.trim()
  }
  const cfConnectingIp = headers['cf-connecting-ip']
  if (typeof cfConnectingIp === 'string' && cfConnectingIp.trim()) {
    return cfConnectingIp.trim()
  }
  return '127.0.0.1'
}
