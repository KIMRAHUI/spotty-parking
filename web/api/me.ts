import type { IncomingMessage, ServerResponse } from 'node:http'
import { getSessionFromCookie } from '../server/auth.js'

export default async function handler(
  req: IncomingMessage,
  res: ServerResponse,
): Promise<void> {
  const session = getSessionFromCookie(req.headers.cookie)

  res.statusCode = 200
  res.setHeader('Content-Type', 'application/json; charset=utf-8')
  res.setHeader('Cache-Control', 'no-store, max-age=0')

  if (!session) {
    res.end(JSON.stringify({ loggedIn: false }))
    return
  }

  res.end(
    JSON.stringify({
      loggedIn: true,
      user: {
        kakaoUserId: session.kakaoUserId,
        nickname: session.nickname,
      },
    }),
  )
}
