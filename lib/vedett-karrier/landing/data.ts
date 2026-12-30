/**
 * W2 / F28 – a kezdőlap „Friss munkalehetőségek” blokkja: a legutóbbi aktív, NYILVÁNOS lehetőségek (anon RLS alatt
 * is látható sorok; service role nincs). Ha nincs ilyen, üres lista → a kezdőlap üres állapotot mutat
 * (soha nem kitalált munkáltatót, állást vagy statisztikát).
 */
import { createClient } from '@/lib/supabase/server'

export interface LandingOpportunity { id: string; title: string; familyName: string | null; createdAt: string }

export async function loadLatestPublicOpportunities(limit = 3): Promise<LandingOpportunity[]> {
  const supabase = await createClient()
  const { data: opps, error } = await supabase.from('vk_opportunities').select('id, job_role_id, title_override_hu, created_at')
    .eq('status', 'active').order('created_at', { ascending: false }).limit(Math.max(1, Math.min(6, limit)))
  if (error || !opps?.length) return []
  const rows = opps as { id: string; job_role_id: string; title_override_hu: string | null; created_at: string }[]
  const { data: roles } = await supabase.from('vk_job_roles').select('id, title_hu, job_family_slug').in('id', [...new Set(rows.map(o => o.job_role_id))])
  const roleById = new Map(((roles ?? []) as { id: string; title_hu: string; job_family_slug: string | null }[]).map(r => [r.id, r]))
  const slugs = [...new Set([...roleById.values()].map(r => r.job_family_slug).filter((s): s is string => !!s))]
  const { data: fams } = slugs.length ? await supabase.from('job_families').select('slug, name_hu').in('slug', slugs) : { data: [] }
  const famName = new Map(((fams ?? []) as { slug: string; name_hu: string }[]).map(f => [f.slug, f.name_hu]))
  return rows.map(o => {
    const r = roleById.get(o.job_role_id)
    return { id: o.id, title: o.title_override_hu ?? r?.title_hu ?? 'Munkalehetőség', familyName: r?.job_family_slug ? famName.get(r.job_family_slug) ?? null : null, createdAt: o.created_at }
  })
}
