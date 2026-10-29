// 운전 중 화면 꺼짐 방지. 지원하지 않는 브라우저에서는 아무 일도 하지 않는다.
let sentinel: WakeLockSentinel | null = null
let wanted = false

export async function keepScreenOn() {
  wanted = true
  if (!('wakeLock' in navigator) || sentinel) return
  try {
    sentinel = await navigator.wakeLock.request('screen')
    sentinel.addEventListener('release', () => {
      sentinel = null
    })
  } catch {
    sentinel = null
  }
}

export async function allowScreenOff() {
  wanted = false
  await sentinel?.release().catch(() => {})
  sentinel = null
}

document.addEventListener('visibilitychange', () => {
  if (wanted && document.visibilityState === 'visible') keepScreenOn()
})
