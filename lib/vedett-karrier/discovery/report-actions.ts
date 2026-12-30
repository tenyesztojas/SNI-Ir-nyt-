'use server'
/**
 * Védett Karrier – W3/F32: munkalehetőség bejelentése (szerverművelet, JavaScript nélkül is működik).
 * Rétegek: (1) bejelentkezés, (2) szigorú validáció, (3) SECURITY DEFINER RPC: aktív lehetőség, duplikáció-védelem,
 * napi korlát, naplózott admin-döntés. Service role nincs. A szabad szöveg nem kerül naplóba.
 */
import { redirect } from 'next/navigation'
import { createClient } from '@/lib/supabase/server'
import { parseReport, reportOutcomeOf } from './report'

const str = (fd: FormData, k: string) => { const v = fd.get(k); return typeof v === 'string' ? v : '' }

export async function reportOpportunity(fd: FormData): Promise<void> {
  const id = str(fd, 'opportunityId')
  const back = /^[0-9a-f-]{36}$/i.test(id) ? `/vedett-karrier/lehetosegek/${id}` : '/vedett-karrier/lehetosegek'
  const supabase = await createClient()
  const { data: { user } } = await supabase.auth.getUser()
  if (!user) redirect(`/belepes?next=${encodeURIComponent(back)}`)
  const parsed = parseReport({ opportunityId: id, reason: str(fd, 'reason'), details: str(fd, 'details') })
  if (!parsed.ok) redirect(`${back}?bejelentes-hiba=${encodeURIComponent(parsed.error)}#bejelentes`)
  const { data, error } = await supabase.rpc('vk_report_opportunity', {
    p_opportunity: parsed.data.opportunityId, p_reason: parsed.data.reason, p_details: parsed.data.details,
  })
  redirect(`${back}?bejelentes=${reportOutcomeOf(data, error?.message)}#bejelentes`)
}
