'use server'
/**
 * Védett Karrier – Opportunity Server Actions
 * Sprint 6
 *
 * Authorization sorrend minden write action-ben:
 * 1. auth check
 * 2. employer record + ownership (approved státusz ellenőrzése)
 * 3. Zod validation
 * 4. DB write (RLS backstop)
 *
 * TILOS:
 * - service_role key kliensoldalon
 * - RLS kikapcsolás
 * - user career profile adatok olvasása employer action-ből
 * - Jelöltrangsor, pontszám, alkalmassági értékelés
 */

import { z } from 'zod'
import { createClient } from '../../supabase/server'
import { getEmployerByUserId, isEmployerApproved, getJobRoleByIdForEmployer } from '../employer/data'
import {
  createOpportunity as dbCreate,
  updateOpportunity as dbUpdate,
  activateOpportunity as dbActivate,
  closeOpportunity as dbClose,
  getOpportunityByIdForEmployer,
} from './data'
import { contactDetailMissing } from '../employer/opportunity-lifecycle'
import type {
  OpportunityActionResult,
  CreateOpportunityInput,
  UpdateOpportunityInput,
} from '../types/opportunity'

// ─────────────────────────────────────────────────────────────────────────────
// Zod schemas
// ─────────────────────────────────────────────────────────────────────────────

const ApplicationMethodSchema = z.enum(['EXTERNAL_URL', 'EMAIL', 'CONTACT_INSTRUCTIONS'])

const CreateOpportunitySchema = z.object({
  job_role_id:                 z.string().guid(),
  title_override_hu:           z.string().max(300, { message: 'A cím legfeljebb 300 karakter lehet.' }).nullish(),
  description_hu:              z.string().trim().min(10, { message: 'A leírás legalább 10 karakter legyen.' }).max(5000, { message: 'A leírás legfeljebb 5000 karakter lehet.' }),
  requirements_hu:             z.string().max(3000, { message: 'Az elvárások legfeljebb 3000 karakter lehetnek.' }).nullish(),
  application_method:          ApplicationMethodSchema,
  application_url:             z.string().url({ message: 'A jelentkezési oldal címe nem érvényes webcím (például https://pelda.hu/allas).' }).max(2000, { message: 'A webcím túl hosszú.' })
                                 .refine(
                                   u => u.startsWith('https://') || u.startsWith('http://'),
                                   { message: 'Az alkalmazási URL csak http:// vagy https:// protokollal kezdődhet.' }
                                 ).nullish(),
  application_email:           z.string().email({ message: 'Az e-mail-cím formátuma nem megfelelő (például allas@pelda.hu).' }).max(300).nullish(),
  application_instructions_hu: z.string().max(2000).nullish(),
  contact_person_name:         z.string().max(200).nullish(),
  contact_person_title:        z.string().max(200).nullish(),
  valid_from:                  z.string().regex(/^\d{4}-\d{2}-\d{2}$/, { message: 'A dátum formátuma: ÉÉÉÉ-HH-NN.' }).nullish(),
  valid_until:                 z.string().regex(/^\d{4}-\d{2}-\d{2}$/, { message: 'A dátum formátuma: ÉÉÉÉ-HH-NN.' }).nullish(),
})

const UpdateOpportunitySchema = CreateOpportunitySchema
  .omit({ job_role_id: true })
  .partial()



// ─────────────────────────────────────────────────────────────────────────────
// Helpers
// ─────────────────────────────────────────────────────────────────────────────

async function resolveApprovedEmployer(userId: string) {
  const employer = await getEmployerByUserId(userId)
  if (!employer) return { employer: null, error: 'Munkáltatói profil nem található.' }
  if (!isEmployerApproved(employer)) return { employer: null, error: 'A munkáltatói profil még nem jóváhagyott.' }
  return { employer, error: null }
}

// ─────────────────────────────────────────────────────────────────────────────
// createJobOpportunity
// ─────────────────────────────────────────────────────────────────────────────

export async function createJobOpportunity(
  rawInput: CreateOpportunityInput,
): Promise<OpportunityActionResult> {
  const supabase = await createClient()
  const { data: { user } } = await supabase.auth.getUser()
  if (!user) return { ok: false, error: 'Bejelentkezés szükséges.' }

  const { employer, error: empErr } = await resolveApprovedEmployer(user.id)
  if (empErr || !employer) return { ok: false, error: empErr ?? 'Ismeretlen hiba.' }

  const parsed = CreateOpportunitySchema.safeParse(rawInput)
  if (!parsed.success) {
    const msg = parsed.error.issues.map(e => e.message).join('; ')
    return { ok: false, error: `Érvénytelen adat: ${msg}` }
  }

  const missingContact = contactDetailMissing(parsed.data)
  if (missingContact) return { ok: false, error: `Érvénytelen adat: ${missingContact}` }

  // Ownership: a job role az employer-hez tartozik-e?
  const role = await getJobRoleByIdForEmployer(parsed.data.job_role_id, employer.id)
  if (!role) return { ok: false, error: 'A munkakör nem található vagy nincs jogosultság.' }
  if (role.status !== 'active') return { ok: false, error: 'Lehetőség csak aktív munkakörre hozható létre.' }

  try {
    const data = await dbCreate(employer.id, parsed.data as CreateOpportunityInput)
    return { ok: true, data }
  } catch (e) {
    return { ok: false, error: e instanceof Error ? e.message : 'Adatbázis hiba.' }
  }
}

// ─────────────────────────────────────────────────────────────────────────────
// updateJobOpportunity
// ─────────────────────────────────────────────────────────────────────────────

export async function updateJobOpportunity(
  opportunityId: string,
  rawInput: UpdateOpportunityInput,
): Promise<OpportunityActionResult> {
  const supabase = await createClient()
  const { data: { user } } = await supabase.auth.getUser()
  if (!user) return { ok: false, error: 'Bejelentkezés szükséges.' }

  const { employer, error: empErr } = await resolveApprovedEmployer(user.id)
  if (empErr || !employer) return { ok: false, error: empErr ?? 'Ismeretlen hiba.' }

  const parsed = UpdateOpportunitySchema.safeParse(rawInput)
  if (!parsed.success) {
    const msg = parsed.error.issues.map(e => e.message).join('; ')
    return { ok: false, error: `Érvénytelen adat: ${msg}` }
  }

  // Ownership check
  const existing = await getOpportunityByIdForEmployer(opportunityId, employer.id)
  if (!existing) return { ok: false, error: 'A lehetőség nem található vagy nincs jogosultság.' }
  if (existing.status === 'closed') return { ok: false, error: 'Lezárt lehetőség nem szerkeszthető.' }

  try {
    const data = await dbUpdate(opportunityId, employer.id, parsed.data as UpdateOpportunityInput)
    return { ok: true, data }
  } catch (e) {
    return { ok: false, error: e instanceof Error ? e.message : 'Adatbázis hiba.' }
  }
}

// ─────────────────────────────────────────────────────────────────────────────
// activateJobOpportunity
// ─────────────────────────────────────────────────────────────────────────────

export async function activateJobOpportunity(
  opportunityId: string,
): Promise<OpportunityActionResult> {
  const supabase = await createClient()
  const { data: { user } } = await supabase.auth.getUser()
  if (!user) return { ok: false, error: 'Bejelentkezés szükséges.' }

  const { employer, error: empErr } = await resolveApprovedEmployer(user.id)
  if (empErr || !employer) return { ok: false, error: empErr ?? 'Ismeretlen hiba.' }

  const existing = await getOpportunityByIdForEmployer(opportunityId, employer.id)
  if (!existing) return { ok: false, error: 'A lehetőség nem található vagy nincs jogosultság.' }
  if (existing.status !== 'draft') return { ok: false, error: 'Csak piszkozat státuszú lehetőség aktiválható.' }
  // F12: szüneteltetett vagy archivált munkakör lehetősége nem tehető nyilvánossá (a nyilvános oldal nem létező munkakörre mutatna)
  const role = await getJobRoleByIdForEmployer(existing.job_role_id, employer.id)
  if (!role || role.status !== 'active') return { ok: false, error: 'A lehetőség csak aktív munkakörhöz aktiválható. Előbb aktiváld újra a munkakört.' }

  // Aktiválás előtt: description_hu és application_method kötelező
  if (!existing.description_hu?.trim()) return { ok: false, error: 'A leírás kitöltése kötelező az aktiváláshoz.' }
  if (!existing.application_method) return { ok: false, error: 'A kapcsolatfelvétel módjának megadása kötelező az aktiváláshoz.' }
  const missingContact = contactDetailMissing(existing)
  if (missingContact) return { ok: false, error: missingContact }

  try {
    const data = await dbActivate(opportunityId, employer.id)
    return { ok: true, data }
  } catch (e) {
    return { ok: false, error: e instanceof Error ? e.message : 'Adatbázis hiba.' }
  }
}

// ─────────────────────────────────────────────────────────────────────────────
// closeJobOpportunity
// ─────────────────────────────────────────────────────────────────────────────

export async function closeJobOpportunity(
  opportunityId: string,
): Promise<OpportunityActionResult> {
  const supabase = await createClient()
  const { data: { user } } = await supabase.auth.getUser()
  if (!user) return { ok: false, error: 'Bejelentkezés szükséges.' }

  const { employer, error: empErr } = await resolveApprovedEmployer(user.id)
  if (empErr || !employer) return { ok: false, error: empErr ?? 'Ismeretlen hiba.' }

  const existing = await getOpportunityByIdForEmployer(opportunityId, employer.id)
  if (!existing) return { ok: false, error: 'A lehetőség nem található vagy nincs jogosultság.' }
  if (existing.status === 'closed') return { ok: false, error: 'A lehetőség már archivált.' }

  try {
    const data = await dbClose(opportunityId, employer.id)
    return { ok: true, data }
  } catch (e) {
    return { ok: false, error: e instanceof Error ? e.message : 'Adatbázis hiba.' }
  }
}
