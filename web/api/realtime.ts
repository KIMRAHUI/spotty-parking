import type { IncomingMessage, ServerResponse } from 'node:http'
import { fetchRealtimeParking } from '../server/realtime.js'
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
    const data = await fetchRealtimeParking()
    res.setHeader('Content-Type', 'application/json; charset=utf-8')
    res.setHeader('Cache-Control', 'public, max-age=60, s-maxage=60')
    res.statusCode = 200
    res.end(JSON.stringify(data))
  } catch {
    res.statusCode = 500
    res.setHeader('Content-Type', 'application/json; charset=utf-8')
    res.end(JSON.stringify({ error: 'Failed to fetch realtime parking data' }))
  }
}
