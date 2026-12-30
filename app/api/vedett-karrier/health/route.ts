/**
 * F43 – Védett Karrier health endpoint (csak olvas; titkot, személyes adatot, hibaszöveget NEM ad vissza).
 *   GET /api/vedett-karrier/health →
 *   { ok, commit, mode, server_mode, db: 'ok'|'error', checked_at }   (Cache-Control: no-store)
 * • mode: az adatbázis-üzemmód (public.vk_launch_mode(), anon kulccsal); DB-hiba vagy ismeretlen érték → 'CLOSED' (fail-closed)
 * • server_mode: az alkalmazás-szintű üzemmód (VK_LAUNCH_MODE / régi kapcsolók; productionben plafonnal)
 * A release-orchestrator ezzel ellenőrzi, hogy a telepített commit az RC-vel egyezik.
 */
import { NextResponse } from 'next/server'
import { createClient } from '@supabase/supabase-js'
import { parseLaunchMode, resolveServerLaunchMode } from '@/lib/vedett-karrier/gates/launch-gate'

export const dynamic = 'force-dynamic'
export const revalidate = 0

const TIMEOUT_MS = 4000

async function readDbMode(): Promise<{ db: 'ok' | 'error'; mode: string }> {
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL, key = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY
  if (!url || !key) return { db: 'error', mode: 'CLOSED' }
  try {
    const sb = createClient(url, key, { auth: { persistSession: false, autoRefreshToken: false } })
    const { data, error } = await sb.rpc('vk_launch_mode').abortSignal(AbortSignal.timeout(TIMEOUT_MS))
    if (error) return { db: 'error', mode: 'CLOSED' }
    return { db: 'ok', mode: parseLaunchMode(data) }
  } catch {
    return { db: 'error', mode: 'CLOSED' }
  }
}

export async function GET() {
  const { db, mode } = await readDbMode()
  const body = {
    ok: db === 'ok',
    commit: process.env.VERCEL_GIT_COMMIT_SHA ?? null,
    mode,
    server_mode: resolveServerLaunchMode().mode,
    db,
    checked_at: new Date().toISOString(),
  }
  return NextResponse.json(body, { status: db === 'ok' ? 200 : 503, headers: { 'Cache-Control': 'no-store' } })
}
