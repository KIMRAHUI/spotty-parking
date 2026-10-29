/**
 * 즐겨찾기 클라이언트 통합 모듈.
 * 로그인 상태면 Supabase 서버 DB와 연동하고,
 * 비로그인 또는 서버 오류/환경변수 미설정 시 브라우저 localStorage로 자연스럽게 폴백한다.
 */
import {
  type Favorite,
  destCell,
  getFavorites,
  addFavorite,
  removeFavorite,
  clearFavorites,
} from './store'
import type { GeoPoint, ParkingLot } from './types'

export interface UserSession {
  loggedIn: boolean
  nickname?: string
  kakaoUserId?: string
}

/** 현재 세션 상태를 확인한다. */
export async function checkUserSession(): Promise<UserSession> {
  try {
    const res = await fetch('/api/me')
    if (!res.ok) return { loggedIn: false }
    const data = (await res.json()) as { loggedIn: boolean; user?: { kakaoUserId: string; nickname: string } }
    if (data.loggedIn && data.user) {
      return {
        loggedIn: true,
        kakaoUserId: data.user.kakaoUserId,
        nickname: data.user.nickname,
      }
    }
    return { loggedIn: false }
  } catch {
    return { loggedIn: false }
  }
}

/** 카카오 로그아웃을 수행한다. */
export async function logoutUser(): Promise<void> {
  try {
    await fetch('/api/auth/logout', { method: 'POST' })
  } catch {
    /* ignore */
  }
}

/** 즐겨찾기 목록을 조회한다 (로그인 시 서버 목록, 미로그인/서버실패 시 로컬 저장소). */
export async function fetchFavoritesUnified(isLoggedIn: boolean): Promise<Favorite[]> {
  if (isLoggedIn) {
    try {
      const res = await fetch('/api/favorites')
      if (res.ok) {
        const data = (await res.json()) as { favorites?: Array<{ lotId: string; name: string; address: string; destCell: string; savedAt: string }> }
        if (data.favorites && Array.isArray(data.favorites)) {
          return data.favorites.map((f) => ({
            lotId: f.lotId,
            name: f.name,
            address: f.address,
            destCell: f.destCell,
            savedAt: f.savedAt,
          }))
        }
      }
    } catch (err) {
      console.warn('[favoritesClient] 서버 즐겨찾기 조회 실패, 기기 저장소 사용:', err)
    }
  }
  return getFavorites()
}

/** 즐겨찾기를 저장한다. */
export async function saveFavoriteUnified(
  lot: ParkingLot,
  dest: GeoPoint,
  isLoggedIn: boolean,
): Promise<{ success: boolean; onServer: boolean }> {
  // 기기 저장소에는 항상 즉시 캐싱
  addFavorite(lot, dest)

  if (isLoggedIn) {
    try {
      const cell = destCell(dest)
      const res = await fetch('/api/favorites', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          lotId: lot.id,
          name: lot.name,
          address: lot.address,
          destCell: cell,
        }),
      })
      if (res.ok) {
        return { success: true, onServer: true }
      }
    } catch (err) {
      console.warn('[favoritesClient] 서버 저장 실패, 기기 저장만 완료됨:', err)
    }
  }

  return { success: true, onServer: false }
}

/** 로그인 직후 기기에 있던 기존 즐겨찾기들을 서버로 이전한다. */
export async function migrateLocalFavoritesToServer(): Promise<{ count: number }> {
  const locals = getFavorites()
  if (locals.length === 0) return { count: 0 }

  try {
    const payload = locals.map((f) => ({
      lotId: f.lotId,
      name: f.name,
      address: f.address,
      destCell: f.destCell,
    }))
    const res = await fetch('/api/favorites', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
    })
    if (res.ok) {
      const data = (await res.json()) as { count?: number }
      return { count: data.count || 0 }
    }
  } catch (err) {
    console.warn('[favoritesClient] 로컬 즐겨찾기 서버 이관 실패:', err)
  }
  return { count: 0 }
}

/** 특정 즐겨찾기를 삭제한다. */
export async function removeFavoriteUnified(
  lotId: string,
  destCellStr: string,
  isLoggedIn: boolean,
): Promise<void> {
  removeFavorite(lotId, destCellStr)
  if (isLoggedIn) {
    try {
      await fetch(`/api/favorites?lotId=${encodeURIComponent(lotId)}&destCell=${encodeURIComponent(destCellStr)}`, {
        method: 'DELETE',
      })
    } catch (err) {
      console.warn('[favoritesClient] 서버 즐겨찾기 삭제 실패:', err)
    }
  }
}

/** 모든 즐겨찾기를 삭제한다. */
export async function clearFavoritesUnified(isLoggedIn: boolean): Promise<void> {
  clearFavorites()
  if (isLoggedIn) {
    try {
      await fetch('/api/favorites?all=1', { method: 'DELETE' })
    } catch (err) {
      console.warn('[favoritesClient] 서버 즐겨찾기 전체 삭제 실패:', err)
    }
  }
}
