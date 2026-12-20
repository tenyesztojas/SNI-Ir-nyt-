'use server'
/**
 * Védett Karrier – munkáltatói regisztráció (Server Actions)
 * F1 – önálló munkáltatói rendszer (vk_employers)
 *
 * Sorrend: 0. nyitottság (registration-gate, fail-closed)  1. auth  2. validáció (strict séma)
 * 3. DB-írás (RLS + trigger backstop).
 * A tulajdonos mindig a munkamenet felhasználója; kliens által küldött
 * owner/status mezőt a strict séma elutasít. Státuszt itt nem lehet állítani.
 * Clean-room: a régi VédettMunka regisztrációt és employers táblát nem használja.
 */

import { revalidatePath } from 'next/cache'
import { createClient } from '../../supabase/server'
import { getEmployerByUserId } from './data'
import { parseVkEmployerRegistration } from './registration'
import { mapEmployerRpcError } from './status'
import { EMPLOYER_REGISTRATION_CLOSED_MESSAGE, isEmployerRegistrationOpen } from './registration-gate'

type ActionResult = { ok: true } | { ok: false; error: string }

export async function registerVkEmployer(rawInput: unknown): Promise<ActionResult> {
  if (!isEmployerRegistrationOpen()) return { ok: false, error: EMPLOYER_REGISTRATION_CLOSED_MESSAGE }
  // F5: a feltételek (VK-ASZF aktuális verziója) kifejezett elfogadása szerveroldalon ellenőrizve és naplózva
  const { terms_accepted, ...raw } = (rawInput ?? {}) as Record<string, unknown>
  if (terms_accepted !== true) return { ok: false, error: 'A regisztrációhoz fogadd el a feltételeket.' }
  const supabase = await createClient()
  const { data: { user } } = await supabase.auth.getUser()
  if (!user) return { ok: false, error: 'Nincs bejelentkezett felhasználó.' }

  const parsed = parseVkEmployerRegistration(raw)
  if (!parsed.ok) return parsed

  const existing = await getEmployerByUserId(user.id).catch(() => null)
  if (existing) return { ok: false, error: 'Ehhez a fiókhoz már tartozik munkáltatói regisztráció.' }

  const { error: termsError } = await supabase.rpc('vk_record_legal_event', { p_event_type: 'employer_terms_accepted' })
  if (termsError) return { ok: false, error: 'A feltételek elfogadását nem sikerült rögzíteni. Próbáld újra.' }

  const { error } = await supabase.from('vk_employers').insert({
    owner_user_id: user.id,
    organization_name: parsed.data.organization_name,
    contact_email: parsed.data.contact_email,
    website_url: parsed.data.website_url ?? null,
  })
  if (error) {
    if (error.code === '23505') {
      return { ok: false, error: 'Ehhez a fiókhoz már tartozik munkáltatói regisztráció.' }
    }
    return { ok: false, error: 'A regisztráció nem sikerült. Próbáld újra később.' }
  }

  revalidatePath('/vedett-karrier/munkaltato')
  return { ok: true }
}

/** Elutasított regisztráció javítása és újrabeküldése (rejected → pending). */
export async function resubmitVkEmployer(raw: unknown): Promise<ActionResult> {
  if (!isEmployerRegistrationOpen()) return { ok: false, error: EMPLOYER_REGISTRATION_CLOSED_MESSAGE }
  const supabase = await createClient()
  const { data: { user } } = await supabase.auth.getUser()
  if (!user) return { ok: false, error: 'Nincs bejelentkezett felhasználó.' }

  const parsed = parseVkEmployerRegistration(raw)
  if (!parsed.ok) return parsed

  const { error } = await supabase.rpc('vk_employer_resubmit', {
    p_organization_name: parsed.data.organization_name,
    p_contact_email: parsed.data.contact_email,
    p_website_url: parsed.data.website_url ?? null,
  })
  if (error) return { ok: false, error: mapEmployerRpcError(error.message) }

  revalidatePath('/vedett-karrier/munkaltato')
  return { ok: true }
}
