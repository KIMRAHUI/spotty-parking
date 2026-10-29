import type { IncomingMessage, ServerResponse } from 'node:http'
import {
  getOAuthStateFromCookie,
  buildClearOAuthStateCookie,
  signSessionToken,
  buildSessionCookie,
} from '../../../server/auth.js'
import { getServerEnv } from '../../../server/env.js'
import { checkRateLimit, getClientIp } from '../../../server/rateLimit.js'

interface KakaoTokenResponse {
  access_token?: string
  token_type?: string
  refresh_token?: string
  error?: string
  error_description?: string
}

interface KakaoUserResponse {
  id: number
  properties?: {
    nickname?: string
  }
  kakao_account?: {
    profile?: {
      nickname?: string
    }
  }
}

export default async function handler(
  req: IncomingMessage,
  res: ServerResponse,
): Promise<void> {
  const clientIp = getClientIp(req.headers)
  const rl = checkRateLimit(clientIp)
  if (!rl.allowed) {
    res.statusCode = 429
    res.setHeader('Content-Type', 'application/json; charset=utf-8')
    res.end(JSON.stringify({ error: 'Too Many Requests' }))
    return
  }

  const host = (req.headers['x-forwarded-host'] as string) || (req.headers.host as string) || 'localhost:5173'
  const proto = (req.headers['x-forwarded-proto'] as string) || (host.startsWith('localhost') ? 'http' : 'https')
  const origin = `${proto}://${host}`
  const redirectUri = `${origin}/api/auth/kakao/callback`
  const isSecure = proto === 'https'

  const url = new URL(req.url || '/', origin)
  const code = url.searchParams.get('code')
  const state = url.searchParams.get('state')
  const error = url.searchParams.get('error')

  if (error || !code) {
    console.warn('[KakaoAuth] 카카오 인증 실패 또는 거부:', error)
    res.statusCode = 302
    res.setHeader('Location', '/?auth=error&reason=rejected')
    res.end()
    return
  }

  // State 일치 검증 (CSRF 방어)
  const savedState = getOAuthStateFromCookie(req.headers.cookie)
  if (!savedState || !state || savedState !== state) {
    console.warn('[KakaoAuth] State 검증 불일치')
    res.statusCode = 400
    res.setHeader('Content-Type', 'application/json; charset=utf-8')
    res.end(JSON.stringify({ error: 'Invalid OAuth state' }))
    return
  }

  const restKey = getServerEnv('KAKAO_LOGIN_REST_KEY')
  const clientSecret = getServerEnv('KAKAO_LOGIN_CLIENT_SECRET')

  if (!restKey) {
    res.statusCode = 500
    res.setHeader('Content-Type', 'application/json; charset=utf-8')
    res.end(JSON.stringify({ error: 'Server configuration error: missing KAKAO_LOGIN_REST_KEY' }))
    return
  }

  try {
    // 1. 인가 코드로 카카오 액세스 토큰 교환
    const tokenParams = new URLSearchParams({
      grant_type: 'authorization_code',
      client_id: restKey,
      redirect_uri: redirectUri,
      code,
    })
    if (clientSecret) {
      tokenParams.append('client_secret', clientSecret)
    }

    const tokenRes = await fetch('https://kauth.kakao.com/oauth/token', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/x-www-form-urlencoded;charset=utf-8',
      },
      body: tokenParams.toString(),
    })

    const tokenData = (await tokenRes.json()) as KakaoTokenResponse
    if (!tokenRes.ok || !tokenData.access_token) {
      console.error('[KakaoAuth] 토큰 발급 실패:', tokenData.error_description || tokenData.error)
      res.statusCode = 302
      res.setHeader('Location', '/?auth=error&reason=token_failed')
      res.end()
      return
    }

    // 2. 카카오 사용자 정보 조회 (/v2/user/me)
    const userRes = await fetch('https://kapi.kakao.com/v2/user/me', {
      headers: {
        Authorization: `Bearer ${tokenData.access_token}`,
        'Content-Type': 'application/x-www-form-urlencoded;charset=utf-8',
      },
    })

    const userData = (await userRes.json()) as KakaoUserResponse
    if (!userRes.ok || !userData.id) {
      console.error('[KakaoAuth] 사용자 정보 조회 실패')
      res.statusCode = 302
      res.setHeader('Location', '/?auth=error&reason=user_failed')
      res.end()
      return
    }

    const kakaoUserId = String(userData.id)
    const nickname =
      userData.properties?.nickname ||
      userData.kakao_account?.profile?.nickname ||
      '카카오 사용자'

    // 3. 우리 서버 세션 토큰 서명 발급 (카카오 액세스 토큰은 보관하지 않음)
    const sessionToken = signSessionToken({ kakaoUserId, nickname })
    const sessionCookie = buildSessionCookie(sessionToken, isSecure)
    const clearStateCookie = buildClearOAuthStateCookie()

    // 4. 세션 쿠키 설정 및 앱 홈으로 리다이렉트
    res.statusCode = 302
    res.setHeader('Set-Cookie', [sessionCookie, clearStateCookie])
    res.setHeader('Location', '/?auth=callback')
    res.end()
  } catch (err) {
    console.error('[KakaoAuth] 예외 발생:', err)
    res.statusCode = 302
    res.setHeader('Location', '/?auth=error&reason=exception')
    res.end()
  }
}
