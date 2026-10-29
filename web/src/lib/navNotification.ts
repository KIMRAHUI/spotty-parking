// 길안내 중 알림. 카카오맵으로 넘어간 뒤 알림을 한 번 누르면 우리 앱으로 돌아온다.
// - 아이폰: 홈 화면에 추가한 앱 + 알림 허용(iOS 16.4+)에서만 동작. 알림 안 버튼은 없고, 알림 자체를 누르면 복귀.
// - 안드로이드: 브라우저에서 바로 동작. "다른 주차장 찾기"/"도착했어요" 버튼도 보인다.
// - 둘 다 https(또는 localhost)에서만 동작한다.
import { isFresh } from './parkingService'
import type { RankedLot } from './types'

export const NAV_TAG = 'navigating'

function statusText(lot: RankedLot): string {
  if (lot.realtime && isFresh(lot)) {
    const d = new Date(lot.realtime.updatedAt)
    const hh = String(d.getHours()).padStart(2, '0')
    const mm = String(d.getMinutes()).padStart(2, '0')
    return lot.realtime.available > 0
      ? `여유 ${lot.realtime.available}면 · ${hh}:${mm} 기준`
      : `지금 만차 · ${hh}:${mm} 기준`
  }
  return '실시간 빈자리 정보 없음'
}

export function notificationsSupported(): boolean {
  return typeof window !== 'undefined' && 'Notification' in window && 'serviceWorker' in navigator
}

/**
 * 알림 권한을 길안내가 아닌 첫 마이크 탭 또는 설정 화면에서 미리 요청한다.
 * (길안내 순간에 권한 창이 뜨면 사용자 터치 제스처가 소비되어 카카오맵 딥링크가 차단되는 문제 방지)
 */
export async function requestNotificationPermissionEarly(): Promise<NotificationPermission> {
  try {
    if (!notificationsSupported()) return 'denied'
    if (Notification.permission === 'default') {
      return await Notification.requestPermission()
    }
    return Notification.permission
  } catch {
    return 'denied'
  }
}

/** 길안내 중 알림 띄우기 (이미 권한이 있을 때만 즉시 실행, 없으면 조용히 통과). */
export async function showNavNotification(lot: RankedLot): Promise<boolean> {
  try {
    if (!notificationsSupported()) return false
    // 이미 권한이 있을 때만 알림 띄움 (권한 요청 팝업으로 터치 흐름을 끊지 않음)
    if (Notification.permission !== 'granted') return false
    const reg = await Promise.race([
      navigator.serviceWorker.ready,
      new Promise<null>((resolve) => setTimeout(() => resolve(null), 2000)),
    ])
    if (!reg) return false
    const options: NotificationOptions & {
      actions?: { action: string; title: string }[]
      image?: string
      renotify?: boolean
    } = {
      body: `${statusText(lot)}\n누르면 다른 주차장을 찾아드려요`,
      tag: NAV_TAG,
      renotify: true,
      requireInteraction: true,
      icon: './icon-192.png',
      badge: './badge-96.png',
      image: './furball-512.png',
      data: { lotId: lot.id },
      actions: [
        { action: 'retry', title: '다른 주차장 찾기' },
        { action: 'arrived', title: '도착했어요' },
      ],
    }
    await reg.showNotification(`${lot.name}으로 안내 중`, options)
    return true
  } catch {
    return false
  }
}

/** 길안내 중 "다른 주차장 찾아줘"를 들었을 때: 앞에 있는 앱 위로 알림을 띄워 한 번 눌러 돌아오게 한다. */
export async function showReturnNotification(kind: 'alt' | 'arrived', lotName: string): Promise<void> {
  try {
    if (!notificationsSupported() || Notification.permission !== 'granted') return
    const reg = await Promise.race([
      navigator.serviceWorker.ready,
      new Promise<null>((resolve) => setTimeout(() => resolve(null), 3000)),
    ])
    if (!reg) return
    const options: NotificationOptions & { renotify?: boolean } = {
      body: '눌러서 돌아오기',
      tag: NAV_TAG,
      renotify: true,
      requireInteraction: true,
      icon: './icon-192.png',
      badge: './badge-96.png',
    }
    await reg.showNotification(
      kind === 'alt' ? '다른 주차장을 찾을 준비가 됐어요' : `${lotName || '목적지'}에 도착하셨나요?`,
      options,
    )
  } catch {
    /* 무시 */
  }
}

export async function closeNavNotification(): Promise<void> {
  try {
    if (!notificationsSupported()) return
    const reg = await navigator.serviceWorker.getRegistration()
    const list = (await reg?.getNotifications({ tag: NAV_TAG })) ?? []
    list.forEach((n) => n.close())
  } catch {
    /* 무시 */
  }
}

export interface NotificationStatus {
  supported: boolean // 이 환경에서 알림 기능이 있는가 (아이폰 사파리 탭이면 false)
  standalone: boolean // 홈 화면에 추가한 앱으로 열었는가
  permission: NotificationPermission | 'unsupported'
}

export function getNotificationStatus(): NotificationStatus {
  const standalone =
    window.matchMedia?.('(display-mode: standalone)').matches ||
    (navigator as Navigator & { standalone?: boolean }).standalone === true
  const supported = notificationsSupported()
  return { supported, standalone, permission: supported ? Notification.permission : 'unsupported' }
}

/** 설정 화면의 "알림 테스트" 버튼용. 권한을 요청하고 털공 알림을 한 번 띄운다. */
export async function sendTestNotification(): Promise<NotificationStatus> {
  try {
    if (notificationsSupported()) {
      let permission = Notification.permission
      if (permission === 'default') permission = await Notification.requestPermission()
      if (permission === 'granted') {
        const reg = await navigator.serviceWorker.ready
        await reg.showNotification('Spotty 알림 테스트', {
          body: '이 알림을 누르면 앱으로 돌아와요',
          tag: 'test',
          icon: './icon-192.png',
          badge: './badge-96.png',
        })
      }
    }
  } catch {
    /* 상태로만 알려준다 */
  }
  return getNotificationStatus()
}
