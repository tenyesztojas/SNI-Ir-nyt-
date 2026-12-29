/**
 * Védett Karrier – F12: jóváhagyott munkáltató szervezeti profiljának szerkesztése (tiszta modul, DB nélkül).
 *
 * Szabály (a DB – vk_employer_update_profile() – ugyanezt kényszeríti ki, ez a réteg korai, érthető jelzést ad):
 *  • szerkeszthető: szervezet neve, kapcsolattartó e-mail, weboldal (a meglévő oszlopok; más mezőt a strict séma elutasít);
 *  • a kapcsolattartó e-mail (nem nyilvános) azonnal módosul, naplózva;
 *  • a szervezet neve és a weboldal az adminisztrátori jóváhagyás alapja → jelentős módosítás: adminisztrátori ellenőrzési
 *    kérelem lesz belőle, addig a korábbi adatok maradnak érvényben;
 *  • csak jóváhagyott munkáltató szerkeszthet így; felfüggesztett nem.
 * A státusz, az indoklás, a tulajdonos és az időbélyegek soha nem kliens által írhatók.
 */

import { parseVkEmployerRegistration, type VkEmployerRegistrationInput } from './registration.ts'

export type ProfileFields = { organization_name: string; contact_email: string; website_url: string | null }
export const PROFILE_REVIEW_FIELDS = ['organization_name', 'website_url'] as const
export const PROFILE_DIRECT_FIELDS = ['contact_email'] as const
export type ProfileField = (typeof PROFILE_REVIEW_FIELDS)[number] | (typeof PROFILE_DIRECT_FIELDS)[number]

export const PROFILE_FIELD_LABEL_HU: Record<ProfileField, string> = {
  organization_name: 'Szervezet neve',
  contact_email: 'Kapcsolattartó e-mail-cím',
  website_url: 'Weboldal',
}

export type ProfileParseResult = { ok: true; data: ProfileFields } | { ok: false; error: string }

/** Ugyanaz a strict séma és normalizálás, mint a regisztrációnál (pl. status / owner_user_id mező → elutasítva). */
export function parseEmployerProfile(raw: unknown): ProfileParseResult {
  const r = parseVkEmployerRegistration(raw)
  if (!r.ok) return r
  const d: VkEmployerRegistrationInput = r.data
  return { ok: true, data: { organization_name: d.organization_name, contact_email: d.contact_email, website_url: d.website_url ?? null } }
}

export type ProfileEditBlock = 'suspended' | 'pending' | 'rejected' | 'unknown'
/** Szerkesztheti-e a munkáltató a profilt ezen a felületen (jóváhagyott állapotban). */
export function profileEditBlock(status: unknown): ProfileEditBlock | null {
  if (status === 'approved') return null
  if (status === 'suspended' || status === 'pending' || status === 'rejected') return status
  return 'unknown'
}

export interface ProfileChangePlan {
  contactChanged: boolean
  /** a jelentős (adminisztrátori ellenőrzést igénylő) mezők, amelyek eltérnek a jelenlegi, jóváhagyott adatoktól */
  reviewFields: ProfileField[]
  /** a javaslat azonos a már függő kérelemmel → nem keletkezik új kérelem */
  samePendingProposal: boolean
  /** a javaslat visszaállt a jelenlegi adatokra, és van függő kérelem → az visszavonódik */
  withdrawsPending: boolean
  noChanges: boolean
}

/** Mi történik a beküldéskor (a DB-függvény logikájának tükörképe – az előnézethez és a tesztekhez). */
export function planProfileChange(
  current: ProfileFields,
  proposed: ProfileFields,
  pending: Pick<ProfileFields, 'organization_name' | 'website_url'> | null,
): ProfileChangePlan {
  const contactChanged = proposed.contact_email !== current.contact_email
  const reviewFields: ProfileField[] = PROFILE_REVIEW_FIELDS.filter(f => (proposed[f] ?? null) !== (current[f] ?? null))
  const samePendingProposal = reviewFields.length > 0 && !!pending
    && pending.organization_name === proposed.organization_name && (pending.website_url ?? null) === (proposed.website_url ?? null)
  const withdrawsPending = reviewFields.length === 0 && !!pending
  const effectiveReview = samePendingProposal ? [] : reviewFields
  return {
    contactChanged,
    reviewFields: effectiveReview,
    samePendingProposal,
    withdrawsPending,
    noChanges: !contactChanged && effectiveReview.length === 0 && !withdrawsPending,
  }
}

const RPC_ERROR_HU: Record<string, string> = {
  not_authenticated: 'Nincs bejelentkezett felhasználó.',
  employer_not_found: 'A munkáltatói fiók nem található.',
  employer_suspended: 'A munkáltatói fiók fel van függesztve: a szervezeti adatok a felfüggesztés idején nem módosíthatók.',
  profile_edit_requires_approved: 'A szervezeti adatokat itt csak jóváhagyott munkáltatói fiók módosíthatja.',
  invalid_organization_name: 'A szervezet neve 2–200 karakter legyen.',
  invalid_contact_email: 'Adj meg érvényes kapcsolattartó e-mail-címet.',
  invalid_website_url: 'A weboldal címe https:// kezdetű, érvényes cím legyen.',
  no_changes: 'Nem változtattál az adatokon.',
  too_many_profile_requests: 'Túl sok ellenőrzési kérelem 24 órán belül. Próbáld újra később.',
  profile_request_not_found: 'Nincs függő ellenőrzési kérelem.',
  not_admin: 'Ehhez adminisztrátori jogosultság szükséges.',
  self_review_forbidden: 'Saját munkáltatói fiók kérelméről nem dönthetsz.',
  invalid_transition: 'A kérelemről már döntöttek, vagy visszavonták.',
  employer_not_approved: 'Csak jóváhagyott munkáltató kérelme hagyható jóvá.',
  reason_required: 'Az elutasításhoz legalább 10 karakteres indoklás szükséges.',
  reason_too_long: 'Az indoklás túl hosszú.',
}

export function mapProfileRpcError(message: string | null | undefined): string {
  const m = message ?? ''
  for (const key of Object.keys(RPC_ERROR_HU)) if (m.includes(key)) return RPC_ERROR_HU[key]
  return 'A módosítás nem sikerült. Próbáld újra később.'
}

export const PROFILE_EVENT_LABEL_HU: Record<string, string> = {
  contact_updated: 'Kapcsolattartó e-mail-cím módosítva',
  review_requested: 'Ellenőrzési kérelem beküldve',
  review_withdrawn: 'Ellenőrzési kérelem visszavonva',
  review_approved: 'Ellenőrzési kérelem jóváhagyva – az új adatok érvényesek',
  review_rejected: 'Ellenőrzési kérelem elutasítva – a korábbi adatok maradtak',
}

export const PROFILE_WITHDRAW_REASON_HU: Record<string, string> = {
  superseded: 'új javaslat váltotta',
  reverted: 'a javaslat visszaállt a jelenlegi adatokra',
  withdrawn_by_owner: 'a munkáltató visszavonta',
}

export const PROFILE_MIN_REJECT_REASON = 10
