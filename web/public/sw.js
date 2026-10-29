const CACHE_NAME = 'voice-copilot-v4'
// 개발 서버에서는 ?dev=1 로 등록 → 캐시하지 않음 (코드 수정이 바로 보이게)
const DEV = new URL(self.location.href).searchParams.has('dev')
const PRECACHE_URLS = [
  './',
  './index.html',
  './manifest.webmanifest',
  './icon-192.png',
  './icon-512.png',
  './apple-touch-icon.png',
  './badge-96.png',
  './furball-512.png',
]

self.addEventListener('install', (event) => {
  event.waitUntil(
    caches.open(CACHE_NAME).then((cache) => cache.addAll(PRECACHE_URLS)).then(() => self.skipWaiting())
  )
})

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches.keys().then((keys) =>
      Promise.all(keys.filter((k) => k !== CACHE_NAME).map((k) => caches.delete(k)))
    ).then(() => self.clients.claim())
  )
})

// 캐시 방식
// - 다른 사이트(카카오 지도 등)와 /api/ (실시간 빈자리·주변 검색)는 캐시하지 않고 그대로 네트워크로 보낸다.
// - /assets/ 의 빌드 파일은 내용이 바뀌면 이름도 바뀌므로 캐시를 먼저 쓴다.
// - 화면(index.html)·데이터(json)·아이콘은 항상 새것을 먼저 받고, 오프라인일 때만 저장본을 쓴다.
//   (예전에는 전부 캐시 우선이라, 다시 빌드한 뒤 낡은 화면이 새 파일을 못 찾아 하얗게 되거나 데이터·실시간이 갱신되지 않았다)
async function cacheFirst(req) {
  const cached = await caches.match(req)
  if (cached) return cached
  const res = await fetch(req)
  if (res && res.status === 200 && res.type === 'basic') {
    const clone = res.clone()
    caches.open(CACHE_NAME).then((cache) => cache.put(req, clone))
  }
  return res
}

async function networkFirst(req) {
  try {
    const res = await fetch(req, { cache: 'no-cache' })
    if (res && res.status === 200 && res.type === 'basic') {
      const clone = res.clone()
      caches.open(CACHE_NAME).then((cache) => cache.put(req, clone))
    }
    return res
  } catch {
    return (await caches.match(req)) || (await caches.match('./index.html')) || Response.error()
  }
}

self.addEventListener('fetch', (event) => {
  const req = event.request
  if (DEV || req.method !== 'GET') return
  const url = new URL(req.url)
  // huggingface.co 모델 다운로드는 origin 이 다르므로 sw.js 가 캐시하지 않고 transformers.js 자체 캐시를 쓴다.
  if (url.origin !== self.location.origin || url.pathname.includes('/api/')) return
  event.respondWith(url.pathname.includes('/assets/') ? cacheFirst(req) : networkFirst(req))
})

// 길안내 알림 클릭 → 우리 앱으로 복귀
// - 알림 본문 / "다른 주차장 찾기" → 다른 주차장 찾기 흐름 (아이폰은 버튼이 없어 본문 클릭만 있음)
// - "도착했어요"(안드로이드) → 만족도 화면
self.addEventListener('notificationclick', (event) => {
  const action = event.action === 'arrived' ? 'arrived' : 'retry'
  event.notification.close()
  event.waitUntil(
    (async () => {
      const wins = await self.clients.matchAll({ type: 'window', includeUncontrolled: true })
      const win = wins.find((w) => new URL(w.url).origin === self.location.origin)
      if (win) {
        await win.focus()
        win.postMessage({ type: action === 'arrived' ? 'nav-arrived' : 'nav-retry' })
        return
      }
      await self.clients.openWindow(new URL(`./?action=${action}`, self.registration.scope).href)
    })(),
  )
})
