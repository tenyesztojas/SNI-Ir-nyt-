'use server'
/**
 * Védett Karrier – F17 fejlődési terv és F18 mentett lehetőségek szerveroldali műveletei.
 *
 * Rétegek: (1) bejelentkezés (auth.getUser), (2) személyre szabási hozzájárulás (fail-closed, ugyanaz a kapu, mint az
 * oldalakon), (3) RLS-tulajdonosi policy + RESTRICTIVE hozzájárulási kapu az adatbázisban. Service role nincs.
 * A Next.js szerverműveletek beépített eredet-ellenőrzése (Origin/Host) véd a CSRF ellen.
 * Az űrlapok JavaScript nélkül is működnek (progresszív kiegészítés): minden művelet visszairányít.
 * Szabad szöveg (cím, megjegyzés) nem kerül naplóba.
 */
import { redirect } from 'next/navigation'
import { revalidatePath } from 'next/cache'
import { createClient } from '@/lib/supabase/server'
import { isKarrierPersonalizationActive } from '@/lib/vedett-karrier/legal/consent'
import { sanitizeReturnTo } from '@/lib/vedett-karrier/returnTo'
import { parsePlanStep, parsePlanFilter, PLAN_STATUSES, UUID_RE, swapTarget, type PlanStatus } from './plan'
import { loadOpportunitiesByIds } from './opportunity-data'

const PLAN_PATH = '/vedett-karrier/karrieriranytu/fejlodesi-terv'
const SAVED_PATH = '/vedett-karrier/karrieriranytu/mentett-lehetosegek'

async function requireOwner(next: string) {
  const supabase = await createClient()
  const { data: { user } } = await supabase.auth.getUser()
  if (!user) redirect(`/belepes?next=${encodeURIComponent(next)}`)
  if (!(await isKarrierPersonalizationActive(user.id))) redirect(`/vedett-karrier/hozzajarulas?next=${encodeURIComponent(next)}`)
  return { supabase, user }
}

const str = (fd: FormData, k: string) => { const v = fd.get(k); return typeof v === 'string' ? v : '' }
const back = (path: string, params: Record<string, string>) => `${path}?${new URLSearchParams(params).toString()}`
/** F30: a terv állapotszűrője (`allapot`) megmarad a művelet utáni visszairányításkor. */
const planBack = (fd: FormData, params: Record<string, string>) => {
  const f = parsePlanFilter(str(fd, 'allapot'))
  return back(PLAN_PATH, f === 'osszes' ? params : { ...params, allapot: f })
}

// ─── Fejlődési terv ───────────────────────────────────────────────────────────────────────────────────────────────────

export async function addPlanStep(fd: FormData): Promise<void> {
  const { supabase, user } = await requireOwner(PLAN_PATH)
  const parsed = parsePlanStep(fd)
  if (!parsed.ok) redirect(back(PLAN_PATH, { hiba: parsed.error }))
  const { data: last } = await supabase.from('vk_development_steps').select('position').eq('user_id', user.id)
    .order('position', { ascending: false }).limit(1).maybeSingle()
  const { error } = await supabase.from('vk_development_steps').insert({
    user_id: user.id, title_hu: parsed.data.title, note_hu: parsed.data.note ?? null,
    job_family_slug: parsed.data.family ?? null, skill_code: parsed.data.skill ?? null,
    position: Math.min(10000, ((last as { position: number } | null)?.position ?? -1) + 1),
  })
  if (error) redirect(back(PLAN_PATH, { hiba: /legfeljebb 30/.test(error.message) ? 'Legfeljebb 30 lépést menthetsz. Törölj egy korábbit, ha újat szeretnél.' : 'A lépést nem sikerült menteni.' }))
  revalidatePath(PLAN_PATH)
  redirect(back(PLAN_PATH, { ok: 'hozzaadva' }))
}

export async function updatePlanStep(fd: FormData): Promise<void> {
  const { supabase, user } = await requireOwner(PLAN_PATH)
  const id = str(fd, 'id')
  if (!UUID_RE.test(id)) redirect(back(PLAN_PATH, { hiba: 'Ismeretlen lépés.' }))
  const parsed = parsePlanStep(fd)
  if (!parsed.ok) redirect(back(PLAN_PATH, { hiba: parsed.error }))
  const patch: Record<string, unknown> = { title_hu: parsed.data.title, note_hu: parsed.data.note ?? null }
  if (parsed.data.status) patch.status = parsed.data.status
  // F30: a kapcsolódó munkatípus is szerkeszthető – csak ha az űrlap küldi a mezőt (különben változatlan marad)
  if (fd.has('family')) patch.job_family_slug = parsed.data.family ?? null
  const { data, error } = await supabase.from('vk_development_steps').update(patch).eq('id', id).eq('user_id', user.id).select('id')
  if (error || !data?.length) redirect(back(PLAN_PATH, { hiba: 'A lépést nem sikerült módosítani.' }))
  revalidatePath(PLAN_PATH)
  redirect(planBack(fd, { ok: 'modositva' }))
}

export async function setPlanStepStatus(fd: FormData): Promise<void> {
  const { supabase, user } = await requireOwner(PLAN_PATH)
  const id = str(fd, 'id'), status = str(fd, 'status') as PlanStatus
  if (!UUID_RE.test(id) || !PLAN_STATUSES.includes(status)) redirect(back(PLAN_PATH, { hiba: 'Érvénytelen kérés.' }))
  const { data, error } = await supabase.from('vk_development_steps').update({ status }).eq('id', id).eq('user_id', user.id).select('id')
  if (error || !data?.length) redirect(back(PLAN_PATH, { hiba: 'Az állapotot nem sikerült menteni.' }))
  revalidatePath(PLAN_PATH)
  redirect(planBack(fd, { ok: status === 'done' ? 'kesz' : 'allapot' }))
}

export async function movePlanStep(fd: FormData): Promise<void> {
  const { supabase, user } = await requireOwner(PLAN_PATH)
  const id = str(fd, 'id'), dir = str(fd, 'dir')
  if (!UUID_RE.test(id) || (dir !== 'up' && dir !== 'down')) redirect(back(PLAN_PATH, { hiba: 'Érvénytelen kérés.' }))
  const { data } = await supabase.from('vk_development_steps').select('id, position').eq('user_id', user.id)
  const pair = swapTarget((data ?? []) as { id: string; position: number }[], id, dir as 'up' | 'down')
  if (pair) {
    const [a, b] = pair
    let pa = b.position, pb = a.position
    if (pa === pb) { pa = Math.max(0, Math.min(10000, b.position + (dir === 'up' ? -1 : 1))) }
    await supabase.from('vk_development_steps').update({ position: pa }).eq('id', a.id).eq('user_id', user.id)
    await supabase.from('vk_development_steps').update({ position: pb }).eq('id', b.id).eq('user_id', user.id)
  }
  revalidatePath(PLAN_PATH)
  redirect(planBack(fd, { ok: 'sorrend' }))
}

export async function deletePlanStep(fd: FormData): Promise<void> {
  const { supabase, user } = await requireOwner(PLAN_PATH)
  const id = str(fd, 'id')
  if (!UUID_RE.test(id)) redirect(back(PLAN_PATH, { hiba: 'Ismeretlen lépés.' }))
  await supabase.from('vk_development_steps').delete().eq('id', id).eq('user_id', user.id)
  revalidatePath(PLAN_PATH)
  redirect(planBack(fd, { ok: 'torolve' }))
}

export async function clearPlan(fd: FormData): Promise<void> {
  const { supabase, user } = await requireOwner(PLAN_PATH)
  if (str(fd, 'confirm') !== '1') redirect(back(PLAN_PATH, { hiba: 'A teljes terv törléséhez jelöld be a megerősítést.' }))
  await supabase.from('vk_development_steps').delete().eq('user_id', user.id)
  revalidatePath(PLAN_PATH)
  redirect(back(PLAN_PATH, { ok: 'mind-torolve' }))
}

// ─── Mentett lehetőségek ──────────────────────────────────────────────────────────────────────────────────────────────

function returnTarget(fd: FormData): string {
  const r = sanitizeReturnTo(str(fd, 'returnTo'))
  return r.startsWith('/vedett-karrier/lehetosegek') || r.startsWith('/vedett-karrier/karrieriranytu') ? r : '/vedett-karrier/lehetosegek'
}
const withParam = (path: string, k: string, v: string) => `${path}${path.includes('?') ? '&' : '?'}${k}=${encodeURIComponent(v)}`

export async function saveOpportunity(fd: FormData): Promise<void> {
  const target = returnTarget(fd)
  const { supabase, user } = await requireOwner(target)
  const id = str(fd, 'opportunityId')
  if (!UUID_RE.test(id)) redirect(withParam(target, 'hiba', 'Ismeretlen lehetőség.'))
  const { error } = await supabase.from('vk_saved_opportunities').insert({ user_id: user.id, opportunity_id: id })
  // 23505: már mentve – nem hiba
  if (error && error.code !== '23505') redirect(withParam(target, 'hiba', /legfeljebb 100/.test(error.message) ? 'Legfeljebb 100 lehetőséget menthetsz.' : 'A lehetőséget nem sikerült menteni.'))
  revalidatePath(SAVED_PATH)
  redirect(withParam(target, 'ok', 'mentve'))
}

export async function unsaveOpportunity(fd: FormData): Promise<void> {
  const target = returnTarget(fd)
  const { supabase, user } = await requireOwner(target)
  const id = str(fd, 'opportunityId')
  if (!UUID_RE.test(id)) redirect(withParam(target, 'hiba', 'Ismeretlen lehetőség.'))
  await supabase.from('vk_saved_opportunities').delete().eq('opportunity_id', id).eq('user_id', user.id)
  revalidatePath(SAVED_PATH)
  redirect(withParam(target, 'ok', 'eltavolitva'))
}

export async function updateSavedNote(fd: FormData): Promise<void> {
  const { supabase, user } = await requireOwner(SAVED_PATH)
  const id = str(fd, 'opportunityId'), note = str(fd, 'note').trim()
  if (!UUID_RE.test(id) || note.length > 500) redirect(back(SAVED_PATH, { hiba: 'A megjegyzés legfeljebb 500 karakter lehet.' }))
  await supabase.from('vk_saved_opportunities').update({ note_hu: note || null }).eq('opportunity_id', id).eq('user_id', user.id)
  revalidatePath(SAVED_PATH)
  redirect(back(SAVED_PATH, { ok: 'megjegyzes' }))
}

/**
 * F30: a már nem elérhető (lezárt / visszavont) lehetőségek eltávolítása a mentettek közül egy lépésben.
 * Csak a hívó saját mentéseit érinti (RLS + user_id szűrés); az elérhetőséget ugyanaz a nyilvános katalógus dönti el,
 * amelyből a lista is épül – ami ott nem látszik, az kerül törlésre.
 */
export async function removeUnavailableSaved(fd: FormData): Promise<void> {
  const { supabase, user } = await requireOwner(SAVED_PATH)
  if (str(fd, 'confirm') !== '1') redirect(back(SAVED_PATH, { hiba: 'Az eltávolításhoz jelöld be a megerősítést.' }))
  const { data } = await supabase.from('vk_saved_opportunities').select('opportunity_id').eq('user_id', user.id)
  const ids = ((data ?? []) as { opportunity_id: string }[]).map(r => r.opportunity_id)
  const visible = new Set((await loadOpportunitiesByIds(ids)).map(i => i.id))
  const gone = ids.filter(id => !visible.has(id))
  if (gone.length) await supabase.from('vk_saved_opportunities').delete().eq('user_id', user.id).in('opportunity_id', gone)
  revalidatePath(SAVED_PATH)
  redirect(back(SAVED_PATH, { ok: 'nem-elerhetok-torolve' }))
}
