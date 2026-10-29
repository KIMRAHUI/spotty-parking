import type { IncomingMessage, ServerResponse } from 'node:http'
import { generateOAuthState, buildOAuthStateCookie, isSessionConfigured } from '../../../server/auth.js'
import { getServerEnv } from '../../../server/env.js'
import { checkRateLimit, getClientIp } from '../../../server/rateLimit.js'

export default async function handler(
  req: IncomingMessage,
  res: ServerResponse,
): Promise<void> {
  const clientIp = getClientIp(req.headers)
  const rl = checkRateLimit(clientIp)
  res.setHeader('X-RateLimit-Remaining', String(rl.remaining))
  if (!rl.allowed) {
    res.statusCode = 429
    res.setHeader('Content-Type', 'application/json; charset=utf-8')
    res.end(JSON.stringify({ error: 'Too Many Requests' }))
    return
  }

  const restKey = getServerEnv('KAKAO_LOGIN_REST_KEY')
  // 세션 비밀키가 없으면 로그인 자체를 막는다 (앱은 폰 저장으로 대신함)
  if (!restKey || !isSessionConfigured()) {
    res.statusCode = 302
    res.setHeader('Location', '/?auth=error&reason=not_configured')
    res.end()
    return
  }
  if (!restKey) {
    res.statusCode = 500
    res.setHeader('Content-Type', 'application/json; charset=utf-8')
    res.end(JSON.stringify({ error: 'KAKAO_LOGIN_REST_KEY is not configured on the server' }))
    return
  }

  // 요청의 Host / Protocol 파악하여 redirect_uri 구성
  const host = (req.headers['x-forwarded-host'] as string) || (req.headers.host as string) || 'localhost:5173'
  const proto = (req.headers['x-forwarded-proto'] as string) || (host.startsWith('localhost') ? 'http' : 'https')
  const origin = `${proto}://${host}`
  const redirectUri = `${origin}/api/auth/kakao/callback`

  const state = generateOAuthState()
  const isSecure = proto === 'https'

  const authUrl =
    `https://kauth.kakao.com/oauth/authorize?client_id=${encodeURIComponent(restKey)}` +
    `&redirect_uri=${encodeURIComponent(redirectUri)}` +
    `&response_type=code` +
    `&state=${encodeURIComponent(state)}` +
    `&scope=profile_nickname`

  res.statusCode = 302
  res.setHeader('Set-Cookie', buildOAuthStateCookie(state, isSecure))
  res.setHeader('Location', authUrl)
  res.end()
}
