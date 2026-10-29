import type { IncomingMessage, ServerResponse } from 'node:http'
import { getSessionFromCookie } from '../server/auth.js'
import {
  isSupabaseConfigured,
  fetchUserFavorites,
  insertUserFavorite,
  insertUserFavoritesBatch,
  deleteUserFavorite,
} from '../server/db.js'
import { checkRateLimit, getClientIp } from '../server/rateLimit.js'

function readBodyJson(req: IncomingMessage): Promise<unknown> {
  return new Promise((resolve) => {
    let body = ''
    req.on('data', (chunk) => {
      body += chunk
      // 1MB 이상 방어
      if (body.length > 1e6) {
        req.destroy()
        resolve(null)
      }
    })
    req.on('end', () => {
      try {
        resolve(body ? JSON.parse(body) : {})
      } catch {
        resolve(null)
      }
    })
  })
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

  res.setHeader('Content-Type', 'application/json; charset=utf-8')
  res.setHeader('Cache-Control', 'no-store, max-age=0')

  // 1. 세션 검증
  const session = getSessionFromCookie(req.headers.cookie)
  if (!session) {
    res.statusCode = 401
    res.end(JSON.stringify({ error: 'Unauthorized', loggedIn: false }))
    return
  }

  // 2. DB 설정 여부 확인
  if (!isSupabaseConfigured()) {
    res.statusCode = 503
    res.end(JSON.stringify({ error: 'Database service is not configured' }))
    return
  }

  const method = req.method?.toUpperCase() || 'GET'
  const host = (req.headers['x-forwarded-host'] as string) || (req.headers.host as string) || 'localhost:5173'
  const proto = (req.headers['x-forwarded-proto'] as string) || 'http'
  const url = new URL(req.url || '/', `${proto}://${host}`)

  try {
    if (method === 'GET') {
      const favorites = await fetchUserFavorites(session.kakaoUserId)
      res.statusCode = 200
      res.end(JSON.stringify({ favorites }))
      return
    }

    if (method === 'POST') {
      const body = await readBodyJson(req)
      if (!body) {
        res.statusCode = 400
        res.end(JSON.stringify({ error: 'Invalid JSON body' }))
        return
      }

      // 일괄 저장 (배열) vs 단일 저장 (객체)
      if (Array.isArray(body)) {
        // 폰에 있던 즐겨찾기를 옮기는 용도: 개수 제한 + 항목 검사
        const MAX_BATCH = 100
        const valid = body
          .slice(0, MAX_BATCH)
          .filter(
            (f): f is { lotId: string; name?: string; address?: string; destCell: string } =>
              !!f && typeof f === 'object' &&
              typeof (f as { lotId?: unknown }).lotId === 'string' &&
              typeof (f as { destCell?: unknown }).destCell === 'string',
          )
          .map((f) => ({
            lotId: f.lotId.slice(0, 64),
            name: typeof f.name === 'string' ? f.name.slice(0, 200) : undefined,
            address: typeof f.address === 'string' ? f.address.slice(0, 300) : undefined,
            destCell: f.destCell.slice(0, 64),
          }))
        const result = await insertUserFavoritesBatch(session.kakaoUserId, valid)
        res.statusCode = 200
        res.end(JSON.stringify({ ok: true, count: result.count }))
        return
      }

      const item = body as { lotId?: string; name?: string; address?: string; destCell?: string }
      if (!item.lotId || !item.destCell) {
        res.statusCode = 400
        res.end(JSON.stringify({ error: 'lotId and destCell are required' }))
        return
      }

      await insertUserFavorite(session.kakaoUserId, {
        lotId: item.lotId,
        name: item.name,
        address: item.address,
        destCell: item.destCell,
      })
      res.statusCode = 200
      res.end(JSON.stringify({ ok: true }))
      return
    }

    if (method === 'DELETE') {
      const all = url.searchParams.get('all') === '1'
      const lotId = url.searchParams.get('lotId') || undefined
      const destCell = url.searchParams.get('destCell') || undefined
      // 하나를 지울 때는 lotId 와 destCell 이 둘 다 있어야 함 (빠지면 전부 지워지는 사고 방지)
      if (!all && (!lotId || !destCell)) {
        res.statusCode = 400
        res.end(JSON.stringify({ error: 'lotId and destCell are required (or all=1)' }))
        return
      }

      await deleteUserFavorite(session.kakaoUserId, { lotId, destCell, all })
      res.statusCode = 200
      res.end(JSON.stringify({ ok: true }))
      return
    }

    res.statusCode = 405
    res.end(JSON.stringify({ error: 'Method Not Allowed' }))
  } catch (err) {
    console.error('[FavoritesAPI] 에러:', err)
    res.statusCode = 500
    res.end(JSON.stringify({ error: 'Internal server error' }))
  }
}
