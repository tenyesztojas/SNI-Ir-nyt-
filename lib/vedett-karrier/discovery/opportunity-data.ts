/**
 * Védett Karrier – F18 lehetőség-katalógus adatbetöltése (szerveroldali, RLS alatt; service role nincs).
 *
 * Két körben, köteg-lekérdezésekkel (nincs N+1): (1) aktív lehetőségek; (2) párhuzamosan a munkakörök, a
 * nyilvános környezeti értékek (ENV_VALUE_PUBLIC_COLUMNS – employer_note NÉLKÜL), a munkáltatói „nem tudjuk /
 * helyzettől függ” jelölések (csak bejelentkezve olvashatók, RLS) és a munkakörcsalád-nevek.
 * A munkáltató semmit nem lát abból, hogy ki nézte vagy mentette a lehetőséget.
 */
import { cache } from 'react'
import { createClient } from '@/lib/supabase/server'
import { ENV_VALUE_PUBLIC_COLUMNS } from '../employer/data'
import { isKarrierPersonalizationActive } from '../legal/consent'
import { getCurrentUser } from './session'
import type { OpportunityCatalogItem, PublicEnvValue, EmployerUnknownReason } from './opportunity-search'

const OPP_COLUMNS = 'id, job_role_id, title_override_hu, description_hu, requirements_hu, application_method, valid_from, valid_until, created_at, updated_at'

interface OppRow { id: string; job_role_id: string; title_override_hu: string | null; description_hu: string; requirements_hu: string | null; application_method: string; valid_from: string | null; valid_until: string | null; created_at: string; updated_at: string }
interface RoleRow { id: string; title_hu: string; job_family_slug: string | null; employment_type: string | null; summary_hu: string | null; updated_at: string; published_at: string | null }

async function loadCatalog(idsKey: string): Promise<OpportunityCatalogItem[]> {
  const supabase = await createClient()
  const ids = idsKey ? idsKey.split(',') : null
  let q = supabase.from('vk_opportunities').select(OPP_COLUMNS).eq('status', 'active').order('created_at', { ascending: false }).limit(500)
  if (ids) q = q.in('id', ids)
  const { data: opps, error } = await q
  if (error || !opps?.length) return []
  const roleIds = [...new Set((opps as OppRow[]).map(o => o.job_role_id))]
  const [rolesRes, envRes, unkRes, famRes] = await Promise.all([
    supabase.from('vk_job_roles').select('id, title_hu, job_family_slug, employment_type, summary_hu, updated_at, published_at').in('id', roleIds),
    supabase.from('job_role_env_values').select(ENV_VALUE_PUBLIC_COLUMNS).in('job_role_id', roleIds),
    supabase.from('vk_job_role_env_unknowns').select('job_role_id, sub_dimension_code, reason').in('job_role_id', roleIds),
    supabase.from('job_families').select('slug, name_hu').eq('is_active', true),
  ])
  const famName = new Map(((famRes.data ?? []) as { slug: string; name_hu: string }[]).map(f => [f.slug, f.name_hu]))
  const roleById = new Map(((rolesRes.data ?? []) as RoleRow[]).map(r => [r.id, r]))
  const envByRole = new Map<string, Record<string, PublicEnvValue>>()
  for (const v of (envRes.data ?? []) as unknown as (PublicEnvValue & { job_role_id: string })[]) {
    const m = envByRole.get(v.job_role_id) ?? {}
    m[v.sub_dimension_code] = {
      sub_dimension_code: v.sub_dimension_code, ordinal_value: v.ordinal_value, categorical_value: v.categorical_value,
      boolean_value: v.boolean_value, frequency_value: v.frequency_value, data_source: v.data_source,
      public_context_note: v.public_context_note, last_reviewed_at: v.last_reviewed_at, updated_at: v.updated_at,
    }
    envByRole.set(v.job_role_id, m)
  }
  const unkByRole = new Map<string, Record<string, EmployerUnknownReason>>()
  for (const u of (unkRes.error ? [] : unkRes.data ?? []) as { job_role_id: string; sub_dimension_code: string; reason: EmployerUnknownReason }[]) {
    const m = unkByRole.get(u.job_role_id) ?? {}
    m[u.sub_dimension_code] = u.reason
    unkByRole.set(u.job_role_id, m)
  }
  return (opps as OppRow[]).map(o => {
    const r = roleById.get(o.job_role_id)
    return {
      id: o.id, title: o.title_override_hu ?? r?.title_hu ?? 'Munkalehetőség', description: o.description_hu, requirements: o.requirements_hu,
      applicationMethod: o.application_method, validFrom: o.valid_from, validUntil: o.valid_until, createdAt: o.created_at, updatedAt: o.updated_at,
      role: r ? { id: r.id, title: r.title_hu, familySlug: r.job_family_slug, familyName: r.job_family_slug ? famName.get(r.job_family_slug) ?? null : null,
        employmentType: r.employment_type, summary: r.summary_hu, updatedAt: r.updated_at, publishedAt: r.published_at } : null,
      // munkakör nélkül (pl. lejárt munkakör) nincs nyilvános környezeti adat → „nincs adat”, nem negatív
      env: r ? envByRole.get(r.id) ?? {} : {},
      unknowns: r ? unkByRole.get(r.id) ?? {} : {},
    }
  })
}

const loadCatalogCached = cache(loadCatalog)

/** Minden aktív, nyilvános lehetőség (legfeljebb 500). */
export function loadOpportunityCatalog(): Promise<OpportunityCatalogItem[]> {
  return loadCatalogCached('')
}

/** Adott lehetőségek (összehasonlítás, mentettek). Csak aktív, a hívó számára látható lehetőségek jönnek vissza. */
export function loadOpportunitiesByIds(ids: string[]): Promise<OpportunityCatalogItem[]> {
  if (ids.length === 0) return Promise.resolve([])
  return loadCatalogCached([...ids].sort().join(','))
}

export interface SavedOpportunityRow { opportunity_id: string; note_hu: string | null; created_at: string }

/** A felhasználó mentett lehetőségei (tulajdonosi RLS + hozzájárulási kapu). */
export const loadSavedOpportunities = cache(async (userId: string): Promise<SavedOpportunityRow[]> => {
  const supabase = await createClient()
  const { data, error } = await supabase.from('vk_saved_opportunities').select('opportunity_id, note_hu, created_at')
    .eq('user_id', userId).order('created_at', { ascending: false })
  if (error) return []
  return (data ?? []) as SavedOpportunityRow[]
})

export interface OpportunityViewer { loggedIn: boolean; canSave: boolean; savedIds: Set<string> }

/**
 * A nyilvános lehetőség-oldalak nézője: anonim látogatónál semmilyen személyes lekérdezés nem fut; bejelentkezve
 * csak érvényes hozzájárulással töltődnek be a saját mentések (a kapu ugyanaz, mint a személyes oldalakon).
 */
export async function loadOpportunityViewer(): Promise<OpportunityViewer> {
  const user = await getCurrentUser()
  if (!user) return { loggedIn: false, canSave: false, savedIds: new Set() }
  if (!(await isKarrierPersonalizationActive(user.id))) return { loggedIn: true, canSave: false, savedIds: new Set() }
  const saved = await loadSavedOpportunities(user.id)
  return { loggedIn: true, canSave: true, savedIds: new Set(saved.map(s => s.opportunity_id)) }
}
