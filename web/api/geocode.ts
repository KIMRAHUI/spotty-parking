import type { IncomingMessage, ServerResponse } from 'node:http'
import { geocodeKeyword } from '../server/geocode.js'
import { checkRateLimit, getClientIp } from '../server/rateLimit.js'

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
    res.setHeader('Retry-After', String(rl.resetSeconds))
    res.end(JSON.stringify({ error: 'Too Many Requests', retryAfterSeconds: rl.resetSeconds }))
    return
  }

  try {
    const host = req.headers.host || 'localhost'
    const fullUrl = new URL(req.url || '', `http://${host}`)
    const q = fullUrl.searchParams.get('q') || fullUrl.searchParams.get('query') || ''

    if (!q.trim()) {
      res.statusCode = 400
      res.setHeader('Content-Type', 'application/json; charset=utf-8')
      res.end(JSON.stringify({ error: 'q parameter is required' }))
      return
    }

    const lat = parseFloat(fullUrl.searchParams.get('lat') || '')
    const lng = parseFloat(fullUrl.searchParams.get('lng') || '')
    const near = Number.isFinite(lat) && Number.isFinite(lng) ? { lat, lng } : undefined
    const result = await geocodeKeyword(q, near)
    res.setHeader('Content-Type', 'application/json; charset=utf-8')
    res.statusCode = 200
    res.end(JSON.stringify(result))
  } catch {
    res.statusCode = 500
    res.setHeader('Content-Type', 'application/json; charset=utf-8')
    res.end(JSON.stringify({ error: 'Failed to geocode' }))
  }
}
