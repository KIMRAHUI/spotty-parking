import { defineConfig, type Plugin } from 'vite'
import react from '@vitejs/plugin-react'
import type { IncomingMessage, ServerResponse } from 'node:http'
import realtimeHandler from './api/realtime'
import nearbyHandler from './api/nearby'
import kakaoLoginHandler from './api/auth/kakao/login'
import kakaoCallbackHandler from './api/auth/kakao/callback'
import logoutHandler from './api/auth/logout'
import meHandler from './api/me'
import favoritesHandler from './api/favorites'
import geocodeHandler from './api/geocode'

const tunnelHosts = ['.trycloudflare.com']

function apiMiddlewarePlugin(): Plugin {
  const handler = async (
    req: IncomingMessage,
    res: ServerResponse,
    next: () => void,
  ) => {
    const url = req.url || ''

    if (url.startsWith('/api/realtime')) {
      await realtimeHandler(req, res)
      return
    }

    if (url.startsWith('/api/nearby')) {
      await nearbyHandler(req, res)
      return
    }

    if (url.startsWith('/api/auth/kakao/login')) {
      await kakaoLoginHandler(req, res)
      return
    }

    if (url.startsWith('/api/auth/kakao/callback')) {
      await kakaoCallbackHandler(req, res)
      return
    }

    if (url.startsWith('/api/auth/logout')) {
      await logoutHandler(req, res)
      return
    }

    if (url.startsWith('/api/me')) {
      await meHandler(req, res)
      return
    }

    if (url.startsWith('/api/favorites')) {
      await favoritesHandler(req, res)
      return
    }

    if (url.startsWith('/api/geocode')) {
      await geocodeHandler(req, res)
      return
    }

    next()
  }

  return {
    name: 'api-middleware',
    configureServer(server) {
      server.middlewares.use(handler)
    },
    configurePreviewServer(server) {
      server.middlewares.use(handler)
    },
  }
}

export default defineConfig({
  base: './',
  define: { __BUILD_TIME__: JSON.stringify(new Date().toISOString()) },
  plugins: [react(), apiMiddlewarePlugin()],
  server: { host: true, allowedHosts: tunnelHosts },
  preview: { host: true, port: 5173, strictPort: true, allowedHosts: tunnelHosts },
})
