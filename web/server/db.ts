/**
 * Supabase parking 스키마 데이터베이스 연동.
 * 서버 환경변수(SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY)로만 초기화되며,
 * RLS가 걸린 parking.favorites 테이블에 service_role 권한으로 안전하게 접근한다.
 */
import { createClient, type SupabaseClient } from '@supabase/supabase-js'
import { getServerEnv } from './env.js'

export interface ServerFavoriteRow {
  id: string
  lotId: string
  name: string
  address: string
  destCell: string
  savedAt: string
}

// eslint-disable-next-line @typescript-eslint/no-explicit-any
let supabaseClient: SupabaseClient<any, 'parking'> | null = null

export function isSupabaseConfigured(): boolean {
  const url = getServerEnv('SUPABASE_URL')
  const key = getServerEnv('SUPABASE_SERVICE_ROLE_KEY')
  return Boolean(url && key)
}

// eslint-disable-next-line @typescript-eslint/no-explicit-any
function getSupabase(): SupabaseClient<any, 'parking'> | null {
  if (supabaseClient) return supabaseClient
  const url = getServerEnv('SUPABASE_URL')
  const key = getServerEnv('SUPABASE_SERVICE_ROLE_KEY')
  if (!url || !key) return null

  try {
    supabaseClient = createClient(url, key, {
      db: {
        schema: 'parking',
      },
      auth: {
        persistSession: false,
        autoRefreshToken: false,
      },
    })
    return supabaseClient
  } catch (err) {
    console.error('[DB] Supabase 클라이언트 초기화 실패:', err)
    return null
  }
}

/**
 * 특정 사용자의 즐겨찾기 목록을 조회한다.
 */
export async function fetchUserFavorites(kakaoUserId: string): Promise<ServerFavoriteRow[]> {
  const db = getSupabase()
  if (!db) {
    throw new Error('Supabase가 설정되지 않았습니다.')
  }

  const { data, error } = await db
    .from('favorites')
    .select('id, lot_id, name, address, dest_cell, saved_at')
    .eq('kakao_user_id', kakaoUserId)
    .order('saved_at', { ascending: false })

  if (error) {
    console.error('[DB] fetchUserFavorites 에러:', error.message)
    throw new Error(`즐겨찾기 조회 실패: ${error.message}`)
  }

  return (data || []).map((row) => ({
    id: row.id,
    lotId: row.lot_id,
    name: row.name || '',
    address: row.address || '',
    destCell: row.dest_cell,
    savedAt: row.saved_at,
  }))
}

/**
 * 단일 즐겨찾기 저장 (unique 제약조건으로 중복 무시).
 */
export async function insertUserFavorite(
  kakaoUserId: string,
  fav: { lotId: string; name?: string; address?: string; destCell: string },
): Promise<{ ok: boolean }> {
  const db = getSupabase()
  if (!db) {
    throw new Error('Supabase가 설정되지 않았습니다.')
  }

  const { error } = await db.from('favorites').upsert(
    {
      kakao_user_id: kakaoUserId,
      lot_id: fav.lotId,
      name: fav.name || '',
      address: fav.address || '',
      dest_cell: fav.destCell,
    },
    {
      onConflict: 'kakao_user_id,lot_id,dest_cell',
      ignoreDuplicates: true,
    },
  )

  if (error) {
    console.error('[DB] insertUserFavorite 에러:', error.message)
    throw new Error(`즐겨찾기 저장 실패: ${error.message}`)
  }

  return { ok: true }
}

/**
 * 다중 즐겨찾기 일괄 저장 (로그인 시 로컬 즐겨찾기 서버 이관용).
 */
export async function insertUserFavoritesBatch(
  kakaoUserId: string,
  favs: Array<{ lotId: string; name?: string; address?: string; destCell: string }>,
): Promise<{ count: number }> {
  if (favs.length === 0) return { count: 0 }
  const db = getSupabase()
  if (!db) {
    throw new Error('Supabase가 설정되지 않았습니다.')
  }

  const rows = favs.map((f) => ({
    kakao_user_id: kakaoUserId,
    lot_id: f.lotId,
    name: f.name || '',
    address: f.address || '',
    dest_cell: f.destCell,
  }))

  const { error } = await db.from('favorites').upsert(rows, {
    onConflict: 'kakao_user_id,lot_id,dest_cell',
    ignoreDuplicates: true,
  })

  if (error) {
    console.error('[DB] insertUserFavoritesBatch 에러:', error.message)
    throw new Error(`즐겨찾기 일괄 저장 실패: ${error.message}`)
  }

  return { count: rows.length }
}

/**
 * 즐겨찾기 삭제 (특정 항목 또는 전체 삭제).
 */
export async function deleteUserFavorite(
  kakaoUserId: string,
  options: { lotId?: string; destCell?: string; all?: boolean },
): Promise<{ ok: boolean }> {
  const db = getSupabase()
  if (!db) {
    throw new Error('Supabase가 설정되지 않았습니다.')
  }

  let query = db.from('favorites').delete().eq('kakao_user_id', kakaoUserId)

  if (!options.all) {
    if (options.lotId) {
      query = query.eq('lot_id', options.lotId)
    }
    if (options.destCell) {
      query = query.eq('dest_cell', options.destCell)
    }
  }

  const { error } = await query
  if (error) {
    console.error('[DB] deleteUserFavorite 에러:', error.message)
    throw new Error(`즐겨찾기 삭제 실패: ${error.message}`)
  }

  return { ok: true }
}
