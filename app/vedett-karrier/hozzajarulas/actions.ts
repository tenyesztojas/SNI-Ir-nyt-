'use server'
/** F5 – jogi események rögzítése (szerveroldali ellenőrzés; az idő és a verzió az adatbázisban képződik). */
import { redirect } from 'next/navigation'
import { createClient } from '@/lib/supabase/server'
import { isKarrierPersonalOpen } from '@/lib/vedett-karrier/legal/gate'
import { sanitizeReturnTo } from '@/lib/vedett-karrier/returnTo'

type State = { error: string } | null

async function record(supabase: Awaited<ReturnType<typeof createClient>>, type: string) {
  const { error } = await supabase.rpc('vk_record_legal_event', { p_event_type: type })
  if (error) throw new Error(error.message)
}

export async function acceptKarrierTerms(_prev: State, formData: FormData): Promise<State> {
  if (!isKarrierPersonalOpen()) return { error: 'A funkció még nem érhető el.' }
  if (formData.get('terms_18') !== 'on') return { error: 'A továbblépéshez jelöld be a nyilatkozatot.' }
  const supabase = await createClient()
  const { data: { user } } = await supabase.auth.getUser()
  if (!user) return { error: 'Bejelentkezés szükséges.' }
  try {
    await record(supabase, 'age_18_confirmed')
    await record(supabase, 'terms_accepted')
    await record(supabase, 'privacy_acknowledged')   // a tájékoztató linkje az űrlapon látható; ez nem hozzájárulás
  } catch { return { error: 'Nem sikerült rögzíteni. Próbáld újra.' } }
  redirect(`/vedett-karrier/hozzajarulas?next=${encodeURIComponent(sanitizeReturnTo(String(formData.get('next') ?? '')))}`)
}

export async function givePersonalizationConsent(_prev: State, formData: FormData): Promise<State> {
  if (!isKarrierPersonalOpen()) return { error: 'A funkció még nem érhető el.' }
  if (formData.get('personalization') !== 'on') return { error: 'A személyre szabáshoz jelöld be a hozzájárulást.' }
  const supabase = await createClient()
  const { data: { user } } = await supabase.auth.getUser()
  if (!user) return { error: 'Bejelentkezés szükséges.' }
  try { await record(supabase, 'personalization_consent_given') } catch { return { error: 'Nem sikerült rögzíteni. Próbáld újra.' } }
  redirect(sanitizeReturnTo(String(formData.get('next') ?? '')))
}

export async function withdrawPersonalizationConsent(_prev: State, formData: FormData): Promise<State> {
  // F29: végleges törlés → kifejezett megerősítés (szerveroldalon is ellenőrizve, nem csak a böngésző required-jére hagyatkozva)
  if (formData.get('confirm') !== '1') return { error: 'A törléshez jelöld be, hogy érted: a Karrier-adataid véglegesen törlődnek.' }
  const supabase = await createClient()
  const { data: { user } } = await supabase.auth.getUser()
  if (!user) return { error: 'Bejelentkezés szükséges.' }
  const { error } = await supabase.rpc('vk_withdraw_personalization')
  if (error) return { error: 'Nem sikerült visszavonni. Próbáld újra.' }
  redirect('/vedett-karrier/hozzajarulas?visszavonva=1')
}
