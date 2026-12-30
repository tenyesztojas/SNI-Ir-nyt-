/**
 * Védett Karrier – Employer Data Access
 * Sprint 4
 *
 * Server-only. Minden függvény server component-ből vagy server action-ből hívható.
 * Soha ne kerüljön kliensoldalra.
 *
 * Authorization réteg:
 * 1. auth check (caller felelőssége)
 * 2. employer ownership (ez a réteg ellenőrzi)
 * 3. RLS backstop (Supabase policy szinten is)
 */

import { createClient } from '../../supabase/server'
import { isEmployerApproved } from './status'
import type {
  EmployerRow,
  WorkplaceRow,
  JobRoleRow,
  JobRoleEnvValueRow,
  CreateWorkplaceInput,
  CreateJobRoleInput,
  UpdateJobRoleBasicsInput,
} from '../types/employer'

// ─────────────────────────────────────────────────────────────────────────────
// Employer lookup
// ─────────────────────────────────────────────────────────────────────────────

/**
 * Visszaadja a felhasználó saját Védett Karrier munkáltatói fiókját (vk_employers).
 * RLS: a tulajdonos csak a saját rekordját látja. A régi employers táblát nem olvassa.
 */
export async function getEmployerByUserId(userId: string): Promise<EmployerRow | null> {
  const supabase = await createClient()
  const { data, error } = await supabase
    .from('vk_employers')
    .select('id, owner_user_id, organization_name, contact_email, website_url, status, status_reason, status_changed_at, created_at, updated_at')
    .eq('owner_user_id', userId)
    .maybeSingle()
  if (error) throw new Error(`getEmployerByUserId: ${error.message}`)
  return data as EmployerRow | null
}

/** Fail-closed jóváhagyás-ellenőrzés (lásd ./status.ts). */
export { isEmployerApproved }

// ─────────────────────────────────────────────────────────────────────────────
// Workplace locations
// ─────────────────────────────────────────────────────────────────────────────

export async function getWorkplacesByEmployerId(employerId: string): Promise<WorkplaceRow[]> {
  const supabase = await createClient()
  const { data, error } = await supabase
    .from('vk_employer_workplaces')
    .select('*')
    .eq('vk_employer_id', employerId)
    .eq('is_active', true)
    .order('created_at', { ascending: true })
  if (error) throw new Error(`getWorkplacesByEmployerId: ${error.message}`)
  return (data ?? []) as WorkplaceRow[]
}

export async function createWorkplace(
  employerId: string,
  input: CreateWorkplaceInput
): Promise<WorkplaceRow> {
  const supabase = await createClient()
  const { data, error } = await supabase
    .from('vk_employer_workplaces')
    .insert({
      vk_employer_id: employerId,
      name_hu: input.name_hu,
      city: input.city ?? null,
      address_line: input.address_line ?? null,
      district: input.district ?? null,
      workplace_type: input.workplace_type ?? null,
    })
    .select()
    .single()
  if (error) throw new Error(`createWorkplace: ${error.message}`)
  return data as WorkplaceRow
}

// ─────────────────────────────────────────────────────────────────────────────
// Job Roles
// ─────────────────────────────────────────────────────────────────────────────

export async function getJobRolesByEmployerId(employerId: string): Promise<JobRoleRow[]> {
  const supabase = await createClient()
  const { data, error } = await supabase
    .from('vk_job_roles')
    .select('*')
    .eq('vk_employer_id', employerId)
    .order('created_at', { ascending: false })
  if (error) throw new Error(`getJobRolesByEmployerId: ${error.message}`)
  return (data ?? []) as JobRoleRow[]
}

// F21: URL-ből érkező, nem UUID formátumú azonosító → „nincs ilyen” (404), nem adatbázishiba (500).
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

export async function getJobRoleById(roleId: string): Promise<JobRoleRow | null> {
  if (!UUID_RE.test(roleId)) return null
  const supabase = await createClient()
  const { data, error } = await supabase
    .from('vk_job_roles')
    .select('*')
    .eq('id', roleId)
    .maybeSingle()
  if (error) throw new Error(`getJobRoleById: ${error.message}`)
  return data as JobRoleRow | null
}

/** Csak saját role visszaadása (ownership check). */
export async function getJobRoleByIdForEmployer(
  roleId: string,
  employerId: string
): Promise<JobRoleRow | null> {
  if (!UUID_RE.test(roleId)) return null
  const supabase = await createClient()
  const { data, error } = await supabase
    .from('vk_job_roles')
    .select('*')
    .eq('id', roleId)
    .eq('vk_employer_id', employerId)
    .maybeSingle()
  if (error) throw new Error(`getJobRoleByIdForEmployer: ${error.message}`)
  return data as JobRoleRow | null
}

export async function createJobRole(
  employerId: string,
  input: CreateJobRoleInput
): Promise<JobRoleRow> {
  const supabase = await createClient()
  const { data, error } = await supabase
    .from('vk_job_roles')
    .insert({
      vk_employer_id: employerId,
      title_hu: input.title_hu,
      workplace_id: input.workplace_id ?? null,
      job_family_slug: input.job_family_slug ?? null,
      industry_slug: input.industry_slug ?? null,
      summary_hu: input.summary_hu ?? null,
      main_tasks_json: input.main_tasks_json ?? [],
      employment_type: input.employment_type ?? null,
      status: 'draft',
    })
    .select()
    .single()
  if (error) throw new Error(`createJobRole: ${error.message}`)
  return data as JobRoleRow
}

export async function updateJobRoleBasics(
  roleId: string,
  employerId: string,
  input: UpdateJobRoleBasicsInput
): Promise<JobRoleRow> {
  const supabase = await createClient()
  const { data, error } = await supabase
    .from('vk_job_roles')
    .update({
      ...(input.title_hu !== undefined && { title_hu: input.title_hu }),
      ...(input.workplace_id !== undefined && { workplace_id: input.workplace_id }),
      ...(input.job_family_slug !== undefined && { job_family_slug: input.job_family_slug }),
      ...(input.industry_slug !== undefined && { industry_slug: input.industry_slug }),
      ...(input.summary_hu !== undefined && { summary_hu: input.summary_hu }),
      ...(input.main_tasks_json !== undefined && { main_tasks_json: input.main_tasks_json }),
      ...(input.employment_type !== undefined && { employment_type: input.employment_type }),
      ...(input.last_saved_step !== undefined && { last_saved_step: input.last_saved_step }),
    })
    .eq('id', roleId)
    .eq('vk_employer_id', employerId)   // ownership check
    .select()
    .single()
  if (error) throw new Error(`updateJobRoleBasics: ${error.message}`)
  return data as JobRoleRow
}

export async function updateJobRoleCompletionAndHash(
  roleId: string,
  employerId: string,
  completionPct: number,
  versionHash: string
): Promise<void> {
  const supabase = await createClient()
  const { error } = await supabase
    .from('vk_job_roles')
    .update({ profile_completion_pct: completionPct, profile_version_hash: versionHash })
    .eq('id', roleId)
    .eq('vk_employer_id', employerId)
  if (error) throw new Error(`updateJobRoleCompletionAndHash: ${error.message}`)
}

export async function activateJobRole(roleId: string, employerId: string): Promise<JobRoleRow> {
  const supabase = await createClient()
  const { data, error } = await supabase
    .from('vk_job_roles')
    .update({ status: 'active', published_at: new Date().toISOString() })
    .eq('id', roleId)
    .eq('vk_employer_id', employerId)
    .eq('status', 'draft')           // csak draft → active
    .select()
    .single()
  if (error) throw new Error(`activateJobRole: ${error.message}`)
  return data as JobRoleRow
}

/**
 * F12 életciklus: szüneteltetés (active → draft, a published_at megmarad – ebből tudható, hogy szüneteltetett).
 * A munkakör aktív lehetőségei is nem nyilvánossá válnak (draft), különben a nyilvános lehetőség-oldal
 * egy nem nyilvános munkakörre mutatna. Újraaktiváláskor a lehetőségeket a munkáltató egyenként aktiválja.
 */
export async function pauseJobRole(roleId: string, employerId: string): Promise<void> {
  const supabase = await createClient()
  const { data, error } = await supabase
    .from('vk_job_roles')
    .update({ status: 'draft' })
    .eq('id', roleId)
    .eq('vk_employer_id', employerId)
    .eq('status', 'active')
    .select('id')
  if (error) throw new Error(`pauseJobRole: ${error.message}`)
  if (!data || data.length !== 1) throw new Error('pauseJobRole: a munkakör nem aktív')
  const opp = await supabase
    .from('vk_opportunities')
    .update({ status: 'draft' })
    .eq('job_role_id', roleId)
    .eq('vk_employer_id', employerId)
    .eq('status', 'active')
  if (opp.error) throw new Error(`pauseJobRole (lehetőségek): ${opp.error.message}`)
}

/** F12 életciklus: archiválás (draft|active → archived, végleges). A munkakör nem lezárt lehetőségei lezárulnak. */
export async function archiveJobRole(roleId: string, employerId: string): Promise<void> {
  const supabase = await createClient()
  const opp = await supabase
    .from('vk_opportunities')
    .update({ status: 'closed' })
    .eq('job_role_id', roleId)
    .eq('vk_employer_id', employerId)
    .in('status', ['draft', 'active'])
  if (opp.error) throw new Error(`archiveJobRole (lehetőségek): ${opp.error.message}`)
  const { data, error } = await supabase
    .from('vk_job_roles')
    .update({ status: 'archived' })
    .eq('id', roleId)
    .eq('vk_employer_id', employerId)
    .in('status', ['draft', 'active'])
    .select('id')
  if (error) throw new Error(`archiveJobRole: ${error.message}`)
  if (!data || data.length !== 1) throw new Error('archiveJobRole: a munkakör már archivált')
}

/** F12: lehetőség szüneteltetése (active → draft). Újra aktiválható a meglévő aktiválással. */
export async function pauseOpportunity(opportunityId: string, employerId: string): Promise<void> {
  const supabase = await createClient()
  const { data, error } = await supabase
    .from('vk_opportunities')
    .update({ status: 'draft' })
    .eq('id', opportunityId)
    .eq('vk_employer_id', employerId)
    .eq('status', 'active')
    .select('id')
  if (error) throw new Error(`pauseOpportunity: ${error.message}`)
  if (!data || data.length !== 1) throw new Error('pauseOpportunity: a lehetőség nem aktív')
}

/** A munkáltató saját lehetőségei egy munkakörhöz (bármely státusz; RLS: vk_opp_vk_owner_select). */
export async function getOpportunitiesForOwnerRole(roleId: string, employerId: string): Promise<{ id: string; status: string; title_override_hu: string | null; updated_at: string; first_published_at: string | null }[]> {
  const supabase = await createClient()
  const { data, error } = await supabase
    .from('vk_opportunities')
    .select('id, status, title_override_hu, updated_at, first_published_at')
    .eq('job_role_id', roleId)
    .eq('vk_employer_id', employerId)
    .order('created_at', { ascending: false })
  if (error) throw new Error(`getOpportunitiesForOwnerRole: ${error.message}`)
  return (data ?? []) as { id: string; status: string; title_override_hu: string | null; updated_at: string; first_published_at: string | null }[]
}

/** W4/F35: a munkáltató összes lehetősége a kezdőlap áttekintéséhez (minden állapot; RLS + vk_employer_id). */
export async function getOpportunitiesOverviewForEmployer(employerId: string, limit = 50): Promise<{ id: string; job_role_id: string; status: string; title_override_hu: string | null; updated_at: string; first_published_at: string | null }[]> {
  const supabase = await createClient()
  const { data, error } = await supabase
    .from('vk_opportunities')
    .select('id, job_role_id, status, title_override_hu, updated_at, first_published_at')
    .eq('vk_employer_id', employerId)
    .order('updated_at', { ascending: false })
    .limit(limit)
  if (error) throw new Error(`getOpportunitiesOverviewForEmployer: ${error.message}`)
  return (data ?? []) as { id: string; job_role_id: string; status: string; title_override_hu: string | null; updated_at: string; first_published_at: string | null }[]
}

// ─────────────────────────────────────────────────────────────────────────────
// VKMM Env Values
// ─────────────────────────────────────────────────────────────────────────────

/**
 * A job_role_env_values publikusan olvasható oszlopai. Az employer_note SZÁNDÉKOSAN
 * hiányzik: anon/authenticated szerepkör nem olvashatja (oszlopjog: hotfix 20261211000050, F1 20261212000100).
 * `select('*')` ezért tilos ezen a táblán.
 */
export const ENV_VALUE_PUBLIC_COLUMNS =
  'id, job_role_id, sub_dimension_code, ordinal_value, categorical_value, boolean_value, frequency_value, data_source, public_context_note, last_reviewed_at, created_at, updated_at'

type PublicEnvValueRow = Omit<JobRoleEnvValueRow, 'employer_note'>

function withoutNote(rows: PublicEnvValueRow[]): JobRoleEnvValueRow[] {
  return rows.map(r => ({ ...r, employer_note: null }))
}

/** Publikus-biztos értékek (employer_note mindig null). Bárki hívhatja, RLS szerint. */
export async function getEnvValuesByJobRoleId(roleId: string): Promise<JobRoleEnvValueRow[]> {
  const supabase = await createClient()
  const { data, error } = await supabase
    .from('job_role_env_values')
    .select(ENV_VALUE_PUBLIC_COLUMNS)
    .eq('job_role_id', roleId)
    .order('sub_dimension_code', { ascending: true })
  if (error) throw new Error(`getEnvValuesByJobRoleId: ${error.message}`)
  return withoutNote((data ?? []) as unknown as PublicEnvValueRow[])
}

/** F11: a munkáltató „nem tudjuk / helyzettől függ” jelzései egy munkakörhöz (nyilvános jellegű adat, belső megjegyzés nélkül). */
export async function getEnvUnknownsByJobRoleId(roleId: string): Promise<{ sub_dimension_code: string; reason: 'dont_know' | 'varies'; public_note: string | null }[]> {
  const supabase = await createClient()
  const { data, error } = await supabase
    .from('vk_job_role_env_unknowns')
    .select('sub_dimension_code, reason, public_note')
    .eq('job_role_id', roleId)
  // a tábla hiánya (régebbi séma) nem akadályozza a kompatibilitás megjelenítését → üres lista
  if (error) return []
  return (data ?? []) as { sub_dimension_code: string; reason: 'dont_know' | 'varies'; public_note: string | null }[]
}

/**
 * A tulajdonos nézete: a publikus értékek + a saját belső megjegyzések
 * (vk_get_own_job_role_env_notes RPC – csak a saját munkakörre ad vissza sort).
 */
export async function getEnvValuesForOwner(roleId: string): Promise<JobRoleEnvValueRow[]> {
  const supabase = await createClient()
  const [values, notes] = await Promise.all([
    getEnvValuesByJobRoleId(roleId),
    supabase.rpc('vk_get_own_job_role_env_notes', { p_job_role_id: roleId }),
  ])
  if (notes.error) throw new Error(`getEnvValuesForOwner: ${notes.error.message}`)
  const noteByCode = new Map<string, string | null>(
    ((notes.data ?? []) as { sub_dimension_code: string; employer_note: string | null }[])
      .map(n => [n.sub_dimension_code, n.employer_note])
  )
  return values.map(v => ({ ...v, employer_note: noteByCode.get(v.sub_dimension_code) ?? null }))
}

/** Upsert egy sub_dimension értéket. Ellenőrzi az ownership-et a join-on keresztül. */
export async function upsertEnvValue(
  jobRoleId: string,
  employerId: string,
  subDimensionCode: string,
  ordinalValue: number | null,
  categoricalValue: string | null,
  booleanValue: boolean | null,
  frequencyValue: string | null,
  dataSource: 'SELF_REPORTED' | 'CONFIRMED',
  /** undefined = a meglévő belső megjegyzés változatlan marad (értékmódosítás nem törli) */
  employerNote: string | null | undefined,
  /** undefined = a meglévő nyilvános magyarázat változatlan marad */
  publicContextNote: string | null | undefined
): Promise<JobRoleEnvValueRow> {
  // Ownership check: verify job role belongs to employer before upsert
  const role = await getJobRoleByIdForEmployer(jobRoleId, employerId)
  if (!role) throw new Error('upsertEnvValue: job role nem található vagy nincs jogosultság')

  const supabase = await createClient()
  const { error } = await supabase
    .from('job_role_env_values')
    .upsert(
      {
        job_role_id: jobRoleId,
        sub_dimension_code: subDimensionCode,
        ordinal_value: ordinalValue,
        categorical_value: categoricalValue,
        boolean_value: booleanValue,
        frequency_value: frequencyValue,
        data_source: dataSource,
        // F12 gyökérok-javítás: korábban minden értékmentés NULL-ra írta a nyilvános magyarázatot és a belső megjegyzést.
        ...(publicContextNote !== undefined && { public_context_note: publicContextNote }),
        last_reviewed_at: new Date().toISOString(),
      },
      {
        onConflict: 'job_role_id,sub_dimension_code',
      }
    )
  // Nincs RETURNING *: az employer_note oszlopot a hívó szerepkör nem olvashatja.
  // Ugyanezért az employer_note nem kerülhet az upsertbe (ON CONFLICT … = EXCLUDED.employer_note
  // SELECT-jogot igényelne); külön UPDATE írja, amely csak UPDATE-jogot kér.
  if (error) throw new Error(`upsertEnvValue: ${error.message}`)

  if (employerNote !== undefined) {
    const { error: noteError } = await supabase
      .from('job_role_env_values')
      .update({ employer_note: employerNote })
      .eq('job_role_id', jobRoleId)
      .eq('sub_dimension_code', subDimensionCode)
    if (noteError) throw new Error(`upsertEnvValue (employer_note): ${noteError.message}`)
  }

  const { data, error: readError } = await supabase
    .from('job_role_env_values')
    .select(ENV_VALUE_PUBLIC_COLUMNS)
    .eq('job_role_id', jobRoleId)
    .eq('sub_dimension_code', subDimensionCode)
    .single()
  if (readError) throw new Error(`upsertEnvValue: ${readError.message}`)
  return { ...(data as unknown as PublicEnvValueRow), employer_note: employerNote ?? null }
}

/**
 * F12: egy már megadott érték kiegészítő adatai (adatforrás, nyilvános magyarázat, belső megjegyzés).
 * Csak a megadott mezőket írja; érték nélküli körülményhez nem hoz létre sort (a megjegyzés az értékhez tartozik).
 * A belső megjegyzés külön UPDATE-tel íródik és nem kérjük vissza (oszlopjog: anon/authenticated nem olvashatja).
 */
export async function updateEnvValueDetails(
  jobRoleId: string,
  employerId: string,
  subDimensionCode: string,
  details: { dataSource?: 'SELF_REPORTED' | 'CONFIRMED'; publicContextNote?: string | null; employerNote?: string | null }
): Promise<boolean> {
  const role = await getJobRoleByIdForEmployer(jobRoleId, employerId)
  if (!role) throw new Error('updateEnvValueDetails: job role nem található vagy nincs jogosultság')
  const supabase = await createClient()
  const { data: existing, error: readError } = await supabase
    .from('job_role_env_values')
    .select('id')
    .eq('job_role_id', jobRoleId)
    .eq('sub_dimension_code', subDimensionCode)
    .maybeSingle()
  if (readError) throw new Error(`updateEnvValueDetails: ${readError.message}`)
  if (!existing) return false
  const pub = {
    ...(details.dataSource !== undefined && { data_source: details.dataSource }),
    ...(details.publicContextNote !== undefined && { public_context_note: details.publicContextNote }),
  }
  if (Object.keys(pub).length) {
    const { error } = await supabase.from('job_role_env_values').update(pub).eq('job_role_id', jobRoleId).eq('sub_dimension_code', subDimensionCode)
    if (error) throw new Error(`updateEnvValueDetails: ${error.message}`)
  }
  if (details.employerNote !== undefined) {
    const { error } = await supabase
      .from('job_role_env_values')
      .update({ employer_note: details.employerNote })
      .eq('job_role_id', jobRoleId)
      .eq('sub_dimension_code', subDimensionCode)
    if (error) throw new Error(`updateEnvValueDetails (employer_note): ${error.message}`)
  }
  return true
}
