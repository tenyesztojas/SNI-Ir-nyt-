'use server'
/**
 * Védett Karrier – Preferencialap Server Actions
 * Sprint 6
 *
 * KRITIKUS:
 * - Csak a user saját dokumentumait kezeli
 * - Employer NEM fér hozzá (RLS backstop: nincs employer policy)
 * - Determinisztikus szöveg: nincs AI hívás
 * - User explicit dönt a megosztásról
 * - service_role key soha nem kerül kliensre
 */

import { createClient } from '../../supabase/server'
import { loadSavedDimensions } from '../profile/data'
import { VKMM_SUB_DIMENSIONS } from '../seed/vkmm-seed'
import {
  generatePreferenceDimensionBlocks,
  buildPreferenceDocumentText,
} from './template'
import {
  upsertPreferenceDocument,
  sharePreferenceDocument,
  unsharePreferenceDocument,
  deletePreferenceDocument as dbDelete,
} from './data'
import type {
  PreferenceDocumentActionResult,
  GeneratePreferenceDocumentInput,
  SavePreferenceDocumentInput,
  SavePreferenceSheetInput,
} from '../types/preferencialap'
import { revalidatePath } from 'next/cache'
import { assembleSheet, buildTopicPreviews, SHEET_TEMPLATE_VERSION } from './sheet'
import { getKarrierConsentStatus } from '../legal/consent'
import { parseShareDays } from './share'

/** A nyers adatbázis-hibaüzenet nem jut ki a felületre (F19/F21): rövid, érthető magyar szöveg. */
function friendlyShareError(e: unknown): string {
  const m = e instanceof Error ? e.message : ''
  if (/personalization_consent_required/.test(m)) return 'A megosztáshoz be kell kapcsolnod a személyre szabást a Hozzájárulás oldalon.'
  if (/not_found/.test(m)) return 'Ez az összefoglaló nem található, vagy üres.'
  if (/invalid_share_expiry/.test(m)) return 'A link legfeljebb 7 napig lehet érvényes.'
  return 'A művelet nem sikerült. Próbáld újra.'
}

// ─────────────────────────────────────────────────────────────────────────────
// F19 – Preferencialap 2.0 mentése (témák + saját szöveg; a szerver újraszámol)
// ─────────────────────────────────────────────────────────────────────────────

export async function savePreferenceSheet(
  input: SavePreferenceSheetInput,
): Promise<PreferenceDocumentActionResult & { shareRevoked?: boolean }> {
  const supabase = await createClient()
  const { data: { user } } = await supabase.auth.getUser()
  if (!user) return { ok: false, error: 'Bejelentkezés szükséges.' }
  const consent = await getKarrierConsentStatus(user.id)
  if (!consent.personalization) return { ok: false, error: 'Ehhez be kell kapcsolnod a személyre szabást a Hozzájárulás oldalon.' }

  const { data: profile } = await supabase
    .from('career_profiles').select('id').eq('user_id', user.id).eq('is_active', true).maybeSingle()
  if (!profile) return { ok: false, error: 'Előbb töltsd ki a Munkaprofilodat.' }

  let savedRows
  try { savedRows = await loadSavedDimensions(profile.id) } catch { return { ok: false, error: 'A Munkaprofil betöltése nem sikerült. Próbáld újra.' } }

  const previews = buildTopicPreviews(savedRows, VKMM_SUB_DIMENSIONS.filter(s => s.is_active))
  const sheet = assembleSheet({ title: input?.title, intro: input?.intro, topics: input?.topics, ownTexts: input?.ownTexts }, previews)
  if (sheet.sections.length === 0) return { ok: false, error: 'Válassz legalább egy témát, amelyhez van adat vagy saját szöveg.' }

  let wasShared = false
  if (input.id) {
    const { data: prev } = await supabase.from('work_preference_documents').select('is_shared, generated_text_hu')
      .eq('id', input.id).eq('user_id', user.id).maybeSingle()
    if (!prev) return { ok: false, error: 'Ez az összefoglaló nem található.' }
    wasShared = !!prev.is_shared && prev.generated_text_hu !== sheet.text
  }
  try {
    const data = await upsertPreferenceDocument({
      id: input.id,
      userId: user.id,
      careerProfileId: profile.id,
      titleHu: sheet.title,
      selectedDimensionCodes: sheet.selectedDimensionCodes,
      generatedTextHu: sheet.text,
      shareItems: sheet.shareItems,
      ownTexts: sheet.intro ? { ...sheet.ownTexts, intro: sheet.intro } : sheet.ownTexts,
      templateVersion: SHEET_TEMPLATE_VERSION,
    })
    revalidatePath('/vedett-karrier/preferencialap')
    return { ok: true, data, shareRevoked: wasShared }
  } catch {
    return { ok: false, error: 'A mentés nem sikerült. A szöveged ezen az oldalon megmaradt, próbáld újra.' }
  }
}

// ─────────────────────────────────────────────────────────────────────────────
// generateAndSavePreferenceDocument
// ─────────────────────────────────────────────────────────────────────────────

export async function generateAndSavePreferenceDocument(
  input: SavePreferenceDocumentInput,
): Promise<PreferenceDocumentActionResult> {
  const supabase = await createClient()
  const { data: { user } } = await supabase.auth.getUser()
  if (!user) return { ok: false, error: 'Bejelentkezés szükséges.' }

  // Karrierprofil ownership check
  const { data: profile, error: profErr } = await supabase
    .from('career_profiles')
    .select('id')
    .eq('id', input.careerProfileId)
    .eq('user_id', user.id)
    .maybeSingle()
  if (profErr || !profile) {
    return { ok: false, error: 'A karrierprofil nem található vagy nincs jogosultság.' }
  }

  if (input.selectedDimensionCodes.length === 0) {
    return { ok: false, error: 'Legalább egy dimenziót ki kell választani.' }
  }
  if (input.selectedDimensionCodes.length > 40) {
    return { ok: false, error: 'Legfeljebb 40 dimenzió választható.' }
  }

  // Betöltjük a user dimenzióit – NEM kerül munkáltatóhoz
  let savedRows
  try {
    savedRows = await loadSavedDimensions(input.careerProfileId)
  } catch {
    return { ok: false, error: 'A dimenziók betöltése sikertelen.' }
  }

  const activeSubs = VKMM_SUB_DIMENSIONS.filter(s => s.is_active)

  // Determinisztikus szöveggenerálás (NEM AI)
  const blocks = generatePreferenceDimensionBlocks(
    input.selectedDimensionCodes,
    savedRows,
    activeSubs,
  )

  const title  = input.title_hu?.trim() || 'Munkapreferencia-lapom'
  const textHu = buildPreferenceDocumentText(title, blocks)

  try {
    const data = await upsertPreferenceDocument({
      id:                     input.id,
      userId:                 user.id,
      careerProfileId:        input.careerProfileId,
      titleHu:                title,
      selectedDimensionCodes: input.selectedDimensionCodes,
      generatedTextHu:        textHu,
    })
    return { ok: true, data }
  } catch (e) {
    return { ok: false, error: e instanceof Error ? e.message : 'Mentési hiba.' }
  }
}

// ─────────────────────────────────────────────────────────────────────────────
// shareDocument / unshareDocument
// ─────────────────────────────────────────────────────────────────────────────

export async function shareDocument(
  documentId: string,
  shareConsent: boolean,
  expiryDays?: number,
): Promise<{ ok: boolean; shareToken?: string; shareExpiresAt?: string; error?: string }> {
  // F5: minden új linkhez külön, kifejezett hozzájárulás (szerveroldalon is ellenőrizve)
  if (shareConsent !== true) return { ok: false, error: 'A megosztáshoz jelöld be a hozzájárulást.' }
  // W3/F34: lejárat kötelező, alapértelmezés 7 nap, legfeljebb 7 nap (a DB is kikényszeríti)
  const days = parseShareDays(expiryDays)
  if (days === null) return { ok: false, error: 'A link legfeljebb 7 napig lehet érvényes.' }
  const supabase = await createClient()
  const { data: { user } } = await supabase.auth.getUser()
  if (!user) return { ok: false, error: 'Bejelentkezés szükséges.' }

  try {
    const { shareToken, shareExpiresAt } = await sharePreferenceDocument(documentId, user.id, days)
    revalidatePath('/vedett-karrier/preferencialap')
    return { ok: true, shareToken, shareExpiresAt }
  } catch (e) {
    return { ok: false, error: friendlyShareError(e) }
  }
}

export async function unshareDocument(
  documentId: string,
): Promise<{ ok: boolean; error?: string }> {
  const supabase = await createClient()
  const { data: { user } } = await supabase.auth.getUser()
  if (!user) return { ok: false, error: 'Bejelentkezés szükséges.' }

  try {
    await unsharePreferenceDocument(documentId, user.id)
    revalidatePath('/vedett-karrier/preferencialap')
    return { ok: true }
  } catch (e) {
    return { ok: false, error: friendlyShareError(e) }
  }
}

// ─────────────────────────────────────────────────────────────────────────────
// deletePreferenceDocument
// ─────────────────────────────────────────────────────────────────────────────

export async function deletePreferenceDocument(
  documentId: string,
): Promise<{ ok: boolean; error?: string }> {
  const supabase = await createClient()
  const { data: { user } } = await supabase.auth.getUser()
  if (!user) return { ok: false, error: 'Bejelentkezés szükséges.' }

  try {
    await dbDelete(documentId, user.id)
    revalidatePath('/vedett-karrier/preferencialap')
    return { ok: true }
  } catch {
    return { ok: false, error: 'A törlés nem sikerült. Próbáld újra.' }
  }
}
