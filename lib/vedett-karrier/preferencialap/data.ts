/**
 * Védett Karrier – Preferencialap DB Data Access
 * Sprint 6
 *
 * Server-only. Minden függvény server component-ből vagy server action-ből hívható.
 * User csak saját dokumentumait érheti el (RLS backstop).
 * Employer NEM fér hozzá – nincs employer policy a work_preference_documents táblán.
 */

import { createClient } from '../../supabase/server'
import type { PreferenceDocumentRow } from '../types/preferencialap'
import { SHARE_TOKEN_RE, SHARE_EXPIRY_DAYS, type SharedLinkStatus } from './share.ts'

// ─────────────────────────────────────────────────────────────────────────────
// Olvasás
// ─────────────────────────────────────────────────────────────────────────────

export async function getPreferenceDocumentsByUser(
  userId: string,
): Promise<PreferenceDocumentRow[]> {
  const supabase = await createClient()
  const { data, error } = await supabase
    .from('work_preference_documents')
    .select('*')
    .eq('user_id', userId)
    .order('updated_at', { ascending: false })
  if (error) throw new Error(`getPreferenceDocumentsByUser: ${error.message}`)
  return (data ?? []).map(row => ({
    ...row,
    selected_dimension_codes: (row.selected_dimension_codes as string[]) ?? [],
  })) as PreferenceDocumentRow[]
}

export async function getPreferenceDocumentById(
  id: string,
  userId: string,
): Promise<PreferenceDocumentRow | null> {
  const supabase = await createClient()
  const { data, error } = await supabase
    .from('work_preference_documents')
    .select('*')
    .eq('id', id)
    .eq('user_id', userId)     // ownership check
    .maybeSingle()
  if (error) throw new Error(`getPreferenceDocumentById: ${error.message}`)
  if (!data) return null
  return {
    ...data,
    selected_dimension_codes: (data.selected_dimension_codes as string[]) ?? [],
  } as PreferenceDocumentRow
}

/**
 * Megosztott dokumentum token alapján (anon is). F5: csak érvényes, nem lejárt token és a tulajdonos
 * élő hozzájárulása mellett ad eredményt (vk_get_shared_preference_document); érvénytelen tokenre null.
 */
export interface SharedPreferenceDocument {
  title_hu: string
  generated_text_hu: string
  selected_dimension_codes: string[]
  updated_at: string
  share_expires_at: string
}
export async function getSharedPreferenceDocument(
  shareToken: string,
): Promise<SharedPreferenceDocument | null> {
  if (!SHARE_TOKEN_RE.test(shareToken)) return null
  const supabase = await createClient()
  const { data: rows, error } = await supabase.rpc('vk_get_shared_preference_document', { p_token: shareToken })
  if (error) throw new Error('getSharedPreferenceDocument: lekérdezési hiba')
  const data = Array.isArray(rows) ? rows[0] : null
  if (!data) return null
  return { ...data, selected_dimension_codes: (data.selected_dimension_codes as string[]) ?? [] } as SharedPreferenceDocument
}

// ─────────────────────────────────────────────────────────────────────────────
// Írás
// ─────────────────────────────────────────────────────────────────────────────

export async function upsertPreferenceDocument(input: {
  id?:                       string
  userId:                    string
  careerProfileId:           string
  titleHu:                   string
  selectedDimensionCodes:    string[]
  generatedTextHu:           string
  shareItems?:               string[]
  ownTexts?:                 Record<string, string>
  templateVersion?:          number
}): Promise<PreferenceDocumentRow> {
  const supabase = await createClient()

  const payload = {
    user_id:                  input.userId,
    career_profile_id:        input.careerProfileId,
    title_hu:                 input.titleHu,
    selected_dimension_codes: input.selectedDimensionCodes,
    generated_text_hu:        input.generatedTextHu,
    ...(input.templateVersion ? { share_items: input.shareItems ?? [], own_texts: input.ownTexts ?? {}, template_version: input.templateVersion } : {}),
  }

  if (input.id) {
    // Update: ownership enforced via RLS (user_id = auth.uid())
    const { data, error } = await supabase
      .from('work_preference_documents')
      .update(payload)
      .eq('id', input.id)
      .eq('user_id', input.userId)
      .select()
      .single()
    if (error) throw new Error(`upsertPreferenceDocument (update): ${error.message}`)
    return {
      ...data,
      selected_dimension_codes: (data.selected_dimension_codes as string[]) ?? [],
    } as PreferenceDocumentRow
  } else {
    // Insert
    const { data, error } = await supabase
      .from('work_preference_documents')
      .insert(payload)
      .select()
      .single()
    if (error) throw new Error(`upsertPreferenceDocument (insert): ${error.message}`)
    return {
      ...data,
      selected_dimension_codes: (data.selected_dimension_codes as string[]) ?? [],
    } as PreferenceDocumentRow
  }
}

/**
 * W3/F34 – a link állapota: 'active' | 'gone' (létezett, de lejárt vagy visszavonták) | 'unknown'.
 * Tartalmat nem ad vissza; a 410-es (megszűnt) és a 404-es (ismeretlen) válasz megkülönböztetésére szolgál.
 */
export async function getSharedPreferenceStatus(shareToken: string): Promise<SharedLinkStatus> {
  if (!SHARE_TOKEN_RE.test(shareToken)) return 'unknown'
  const supabase = await createClient()
  const { data, error } = await supabase.rpc('vk_shared_preference_status', { p_token: shareToken })
  if (error) throw new Error('getSharedPreferenceStatus: lekérdezési hiba')
  return data === 'active' || data === 'gone' ? data : 'unknown'
}

/**
 * F5 – megosztás: csak érvényes személyre szabási hozzájárulással; minden megosztás új tokent és 7 napos
 * szerveroldali lejáratot kap (W3: 1–7 nap, alapértelmezés 7; a token csak lenyomatként tárolódik), és külön naplózott hozzájárulási esemény (vk_share_preference_document).
 */
export async function sharePreferenceDocument(
  id: string,
  _userId: string,
  days: number = SHARE_EXPIRY_DAYS.default,
): Promise<{ shareToken: string; shareExpiresAt: string }> {
  const supabase = await createClient()
  const { data, error } = await supabase.rpc('vk_share_preference_document', { p_document_id: id, p_days: days })
  if (error || !data) throw new Error(`sharePreferenceDocument: ${error?.message ?? 'nincs válasz'}`)
  return { shareToken: data.share_token, shareExpiresAt: data.share_expires_at }
}

/** User visszavonja a megosztást (token törlése, naplózott esemény). */
export async function unsharePreferenceDocument(
  id: string,
  _userId: string,
): Promise<void> {
  const supabase = await createClient()
  const { error } = await supabase.rpc('vk_revoke_preference_share', { p_document_id: id })
  if (error) throw new Error(`unsharePreferenceDocument: ${error.message}`)
}

/** Törlés (user saját dokumentuma). */
export async function deletePreferenceDocument(
  id: string,
  userId: string,
): Promise<void> {
  const supabase = await createClient()
  const { error } = await supabase
    .from('work_preference_documents')
    .delete()
    .eq('id', id)
    .eq('user_id', userId)   // ownership check
  if (error) throw new Error(`deletePreferenceDocument: ${error.message}`)
}
