'use server'
/**
 * Védett Karrier – Employer Server Actions
 * Sprint 4
 *
 * Authorization sorrend minden write action-ben:
 * 1. auth check
 * 2. employer record + ownership
 * 3. employer approval (ahol szükséges)
 * 4. Zod validation
 * 5. DB write (RLS backstop)
 * 6. completion + hash újraszámítás
 *
 * TILOS: service_role key kliensoldalon, RLS kikapcsolás,
 * user career profile adatok olvasása employer action-ből.
 */

import { z } from 'zod'
import { createClient } from '../../supabase/server'
import {
  getEmployerByUserId,
  isEmployerApproved,
  getJobRoleByIdForEmployer,
  getEnvValuesByJobRoleId,
  createJobRole as dbCreateJobRole,
  updateJobRoleBasics as dbUpdateJobRoleBasics,
  upsertEnvValue as dbUpsertEnvValue,
  activateJobRole as dbActivateJobRole,
  updateJobRoleCompletionAndHash,
  createWorkplace as dbCreateWorkplace,
} from './data'
import { computeProfileCompletionPct } from './completion'
import { computeRoleProfileHash } from './hash'
import type {
  CreateJobRoleInput,
  UpdateJobRoleBasicsInput,
  EmployerDimensionValue,
} from '../types/employer'
import { checkActivationGate } from './activation'

// ─────────────────────────────────────────────────────────────────────────────
// Zod schemas
// ─────────────────────────────────────────────────────────────────────────────

const CreateJobRoleSchema = z.object({
  title_hu: z.string().min(2).max(200),
  workplace_id: z.string().guid().optional(),
  job_family_slug: z.string().max(100).optional(),
  industry_slug: z.string().max(100).optional(),
  summary_hu: z.string().max(1000).optional(),
  main_tasks_json: z.array(z.string().max(300)).max(20).optional(),
  employment_type: z.string().max(50).optional(),
})

const UpdateBasicsSchema = z.object({
  roleId: z.string().guid(),
  title_hu: z.string().min(2).max(200).optional(),
  workplace_id: z.string().guid().nullable().optional(),
  job_family_slug: z.string().max(100).nullable().optional(),
  industry_slug: z.string().max(100).nullable().optional(),
  summary_hu: z.string().max(1000).nullable().optional(),
  main_tasks_json: z.array(z.string().max(300)).max(20).optional(),
  employment_type: z.string().max(50).nullable().optional(),
  last_saved_step: z.number().int().min(0).max(7).optional(),
})

// Ordinal: 1–5 (seed range; DB trigger validates exact range)
const OrdinalValueSchema = z.object({ type: z.literal('ordinal'), value: z.number().int().min(1).max(5), dataSource: z.enum(['SELF_REPORTED','CONFIRMED']) })
const CategoricalValueSchema = z.object({ type: z.literal('categorical'), value: z.string().min(1).max(100), dataSource: z.enum(['SELF_REPORTED','CONFIRMED']) })
const BooleanValueSchema = z.object({ type: z.literal('boolean'), value: z.boolean(), dataSource: z.enum(['SELF_REPORTED','CONFIRMED']) })
const FrequencyValueSchema = z.object({ type: z.literal('frequency'), value: z.string().min(1).max(100), dataSource: z.enum(['SELF_REPORTED','CONFIRMED']) })
const EmployerDimensionValueSchema = z.union([OrdinalValueSchema, CategoricalValueSchema, BooleanValueSchema, FrequencyValueSchema])

const SaveDimensionSchema = z.object({
  roleId: z.string().guid(),
  subDimensionCode: z.string().min(2).max(100),
  value: EmployerDimensionValueSchema,
  employerNote: z.string().max(500).optional(),
  publicContextNote: z.string().max(500).optional(),
})

const CreateWorkplaceSchema = z.object({
  name_hu: z.string().min(2).max(200),
  city: z.string().max(100).optional(),
  address_line: z.string().max(200).optional(),
  district: z.string().max(100).optional(),
  workplace_type: z.string().max(50).optional(),
})

// ─────────────────────────────────────────────────────────────────────────────
// Helpers
// ─────────────────────────────────────────────────────────────────────────────

type ActionResult<T = void> = { ok: true; data: T } | { ok: false; error: string }

async function getAuthAndEmployer(): Promise<
  { ok: true; userId: string; employerId: string; approved: boolean } |
  { ok: false; error: string }
> {
  const supabase = await createClient()
  const { data: { user } } = await supabase.auth.getUser()
  if (!user) return { ok: false, error: 'Nincs bejelentkezett felhasználó.' }

  const employer = await getEmployerByUserId(user.id)
  if (!employer) return { ok: false, error: 'Nem találtunk munkáltatói fiókot.' }

  return { ok: true, userId: user.id, employerId: employer.id, approved: isEmployerApproved(employer) }
}

async function refreshCompletionAndHash(roleId: string, employerId: string): Promise<void> {
  const role = await getJobRoleByIdForEmployer(roleId, employerId)
  if (!role) return
  const envValues = await getEnvValuesByJobRoleId(roleId)
  const pct = computeProfileCompletionPct(envValues)
  const hash = await computeRoleProfileHash({
    title_hu: role.title_hu,
    job_family_slug: role.job_family_slug,
    industry_slug: role.industry_slug,
    employment_type: role.employment_type,
    envValues,
  })
  await updateJobRoleCompletionAndHash(roleId, employerId, pct, hash)
}

// ─────────────────────────────────────────────────────────────────────────────
// Workplace actions
// ─────────────────────────────────────────────────────────────────────────────

export async function createWorkplace(
  raw: unknown
): Promise<ActionResult<{ id: string; name_hu: string }>> {
  const auth = await getAuthAndEmployer()
  if (!auth.ok) return { ok: false, error: auth.error }
  if (!auth.approved) return { ok: false, error: 'A munkáltatói fiók még nincs jóváhagyva.' }

  const parsed = CreateWorkplaceSchema.safeParse(raw)
  if (!parsed.success) return { ok: false, error: parsed.error.issues[0]?.message ?? 'Érvénytelen adat.' }

  try {
    const wp = await dbCreateWorkplace(auth.employerId, parsed.data)
    return { ok: true, data: { id: wp.id, name_hu: wp.name_hu } }
  } catch (e) {
    return { ok: false, error: 'Telephely létrehozása sikertelen.' }
  }
}

// ─────────────────────────────────────────────────────────────────────────────
// Job Role actions
// ─────────────────────────────────────────────────────────────────────────────

export async function createJobRole(
  raw: unknown
): Promise<ActionResult<{ id: string }>> {
  const auth = await getAuthAndEmployer()
  if (!auth.ok) return { ok: false, error: auth.error }
  if (!auth.approved) return { ok: false, error: 'A munkáltatói fiók még nincs jóváhagyva.' }

  const parsed = CreateJobRoleSchema.safeParse(raw)
  if (!parsed.success) return { ok: false, error: parsed.error.issues[0]?.message ?? 'Érvénytelen adat.' }

  try {
    const role = await dbCreateJobRole(auth.employerId, parsed.data as CreateJobRoleInput)
    return { ok: true, data: { id: role.id } }
  } catch (e) {
    return { ok: false, error: 'Munkakör létrehozása sikertelen.' }
  }
}

export async function updateJobRoleBasics(
  raw: unknown
): Promise<ActionResult<void>> {
  const auth = await getAuthAndEmployer()
  if (!auth.ok) return { ok: false, error: auth.error }
  if (!auth.approved) return { ok: false, error: 'A munkáltatói fiók még nincs jóváhagyva.' }

  const parsed = UpdateBasicsSchema.safeParse(raw)
  if (!parsed.success) return { ok: false, error: parsed.error.issues[0]?.message ?? 'Érvénytelen adat.' }

  const { roleId, ...update } = parsed.data

  try {
    await dbUpdateJobRoleBasics(roleId, auth.employerId, update as UpdateJobRoleBasicsInput)
    // refresh hash after basics change
    await refreshCompletionAndHash(roleId, auth.employerId)
    return { ok: true, data: undefined }
  } catch (e) {
    return { ok: false, error: 'Mentés sikertelen.' }
  }
}

export async function saveJobRoleDimension(
  raw: unknown
): Promise<ActionResult<{ completionPct: number }>> {
  const auth = await getAuthAndEmployer()
  if (!auth.ok) return { ok: false, error: auth.error }
  if (!auth.approved) return { ok: false, error: 'A munkáltatói fiók még nincs jóváhagyva.' }

  const parsed = SaveDimensionSchema.safeParse(raw)
  if (!parsed.success) return { ok: false, error: parsed.error.issues[0]?.message ?? 'Érvénytelen adat.' }

  const { roleId, subDimensionCode, value, employerNote, publicContextNote } = parsed.data

  // Typed null routing
  let ordinalValue: number | null = null
  let categoricalValue: string | null = null
  let booleanValue: boolean | null = null
  let frequencyValue: string | null = null

  if (value.type === 'ordinal')      ordinalValue = value.value
  if (value.type === 'categorical')  categoricalValue = value.value
  if (value.type === 'boolean')      booleanValue = value.value  // false IS valid
  if (value.type === 'frequency')    frequencyValue = value.value

  try {
    await dbUpsertEnvValue(
      roleId, auth.employerId, subDimensionCode,
      ordinalValue, categoricalValue, booleanValue, frequencyValue,
      value.dataSource,
      employerNote ?? null,
      publicContextNote ?? null
    )
    // Recompute completion + hash
    await refreshCompletionAndHash(roleId, auth.employerId)
    const envValues = await getEnvValuesByJobRoleId(roleId)
    return { ok: true, data: { completionPct: computeProfileCompletionPct(envValues) } }
  } catch (e) {
    const msg = e instanceof Error ? e.message : ''
    // surface DB trigger error if it's about validation
    if (msg.includes('job_role_env_values:')) {
      return { ok: false, error: `Érvénytelen érték: ${msg.split(':').pop()?.trim() ?? 'ismeretlen hiba'}` }
    }
    return { ok: false, error: 'Mentés sikertelen.' }
  }
}

// F11: „Nem tudjuk / helyzettől függ” – nem érték, hanem tudatos jelzés. Nem számít kitöltöttnek, az álláskereső
// „érdemes rákérdezni” jelzést lát. Érték mentésekor az adatbázis-trigger automatikusan törli a jelzést.
const MarkUnknownSchema = z.object({
  roleId: z.string().uuid(),
  subDimensionCode: z.string().min(1).max(64),
  reason: z.enum(['dont_know', 'varies']).nullable(),
  publicNote: z.string().trim().max(300).nullable().optional(),
})

export async function markJobRoleDimensionUnknown(raw: unknown): Promise<ActionResult<{ completionPct: number }>> {
  const auth = await getAuthAndEmployer()
  if (!auth.ok) return { ok: false, error: auth.error }
  if (!auth.approved) return { ok: false, error: 'A munkáltatói fiók még nincs jóváhagyva.' }
  const parsed = MarkUnknownSchema.safeParse(raw)
  if (!parsed.success) return { ok: false, error: parsed.error.issues[0]?.message ?? 'Érvénytelen adat.' }
  const { roleId, subDimensionCode, reason, publicNote } = parsed.data
  const role = await getJobRoleByIdForEmployer(roleId, auth.employerId)
  if (!role) return { ok: false, error: 'A munkakör nem található.' }
  const supabase = await createClient()
  try {
    if (reason === null) {
      const { error } = await supabase.from('vk_job_role_env_unknowns').delete().eq('job_role_id', roleId).eq('sub_dimension_code', subDimensionCode)
      if (error) throw error
    } else {
      // a korábban megadott értéket a munkáltató kifejezett választására töröljük (a jelzés és az érték kizárja egymást)
      const del = await supabase.from('job_role_env_values').delete().eq('job_role_id', roleId).eq('sub_dimension_code', subDimensionCode)
      if (del.error) throw del.error
      const { error } = await supabase.from('vk_job_role_env_unknowns')
        .upsert({ job_role_id: roleId, sub_dimension_code: subDimensionCode, reason, public_note: publicNote ?? null }, { onConflict: 'job_role_id,sub_dimension_code' })
      if (error) throw error
    }
    await refreshCompletionAndHash(roleId, auth.employerId)
    const envValues = await getEnvValuesByJobRoleId(roleId)
    return { ok: true, data: { completionPct: computeProfileCompletionPct(envValues) } }
  } catch {
    return { ok: false, error: 'Mentés sikertelen.' }
  }
}

export async function activateJobRole(
  roleId: string
): Promise<ActionResult<void>> {
  const auth = await getAuthAndEmployer()
  if (!auth.ok) return { ok: false, error: auth.error }
  if (!auth.approved) return { ok: false, error: 'A munkáltatói fiók még nincs jóváhagyva.' }

  const role = await getJobRoleByIdForEmployer(roleId, auth.employerId)
  if (!role) return { ok: false, error: 'Munkakör nem található.' }

  const gate = checkActivationGate(role)
  if (!gate.canActivate) {
    return { ok: false, error: `Még hiányzik: ${gate.missingItems.join(', ')}` }
  }

  try {
    await dbActivateJobRole(roleId, auth.employerId)
    return { ok: true, data: undefined }
  } catch (e) {
    return { ok: false, error: 'Aktiválás sikertelen.' }
  }
}

// checkActivationGate → lib/vedett-karrier/employer/activation.ts
