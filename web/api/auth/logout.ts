import type { IncomingMessage, ServerResponse } from 'node:http'
import { buildClearSessionCookie } from '../../server/auth.js'

export default async function handler(
  _req: IncomingMessage,
  res: ServerResponse,
): Promise<void> {
  res.statusCode = 200
  res.setHeader('Set-Cookie', buildClearSessionCookie())
  res.setHeader('Content-Type', 'application/json; charset=utf-8')
  res.end(JSON.stringify({ ok: true, loggedIn: false }))
}
