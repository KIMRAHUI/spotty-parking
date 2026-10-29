import type { IncomingMessage, ServerResponse } from 'node:http'
import { fetchNearbyKakaoParking } from '../server/nearby.js'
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
    const latStr = fullUrl.searchParams.get('lat')
    const lngStr = fullUrl.searchParams.get('lng')
    const radiusStr = fullUrl.searchParams.get('radius')

    const lat = latStr ? parseFloat(latStr) : NaN
    const lng = lngStr ? parseFloat(lngStr) : NaN
    const radius = radiusStr ? parseInt(radiusStr, 10) : 1000

    if (isNaN(lat) || isNaN(lng)) {
      res.statusCode = 400
      res.setHeader('Content-Type', 'application/json; charset=utf-8')
      res.end(JSON.stringify({ error: 'lat and lng parameters are required' }))
      return
    }

    const lots = await fetchNearbyKakaoParking(lat, lng, radius)
    res.setHeader('Content-Type', 'application/json; charset=utf-8')
    res.statusCode = 200
    res.end(JSON.stringify(lots))
  } catch {
    res.statusCode = 500
    res.setHeader('Content-Type', 'application/json; charset=utf-8')
    res.end(JSON.stringify({ error: 'Failed to fetch nearby parking' }))
  }
}
