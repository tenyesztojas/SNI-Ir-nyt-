/**
 * Admin – pilot-összesítés exportja (F13). Csak admin (oldalszintű + DB is_admin), adatminimalizált
 * (kis elemszámú csoport rejtve, személyazonosító és szabad szöveg nélkül), és az export naplózásra kerül.
 */
import { NextResponse } from 'next/server'
import { createClient } from '../../../../../../lib/supabase/server'
import { isCurrentUserAdmin } from '../../../../../../lib/vedett-karrier/admin/employers'
import { pilotDefaults } from '../../../../../../lib/vedett-karrier/pilot/config'

export const dynamic = 'force-dynamic'

export async function GET(_req: Request, { params }: { params: Promise<{ id: string }> }) {
  const { userId, isAdmin } = await isCurrentUserAdmin()
  if (!userId || !isAdmin) return NextResponse.json({ error: 'Nincs jogosultság.' }, { status: 403 })
  const { id } = await params
  if (!/^[0-9a-f-]{36}$/i.test(id)) return NextResponse.json({ error: 'Érvénytelen azonosító.' }, { status: 400 })
  const supabase = await createClient()
  const { data, error } = await supabase.rpc('vk_pilot_admin_export', { p_program: id, p_min_cell: pilotDefaults().minCell })
  if (error) return NextResponse.json({ error: 'Az export nem sikerült.' }, { status: /ismeretlen/.test(error.message) ? 404 : 500 })
  const code = String((data as { program?: { code?: string } })?.program?.code ?? 'pilot').replace(/[^a-z0-9-]/g, '')
  return new NextResponse(JSON.stringify(data, null, 2) + '\n', {
    headers: {
      'Content-Type': 'application/json; charset=utf-8',
      'Content-Disposition': `attachment; filename="vk-pilot-${code}-osszesites.json"`,
      'Cache-Control': 'private, no-store',
    },
  })
}
