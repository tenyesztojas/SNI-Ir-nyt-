'use server'
/**
 * F9 – szakértői döntések szerveroldali műveletei. Jogosultság: szakértő (vk_is_validation_expert) – szerveroldalon
 * ellenőrizve; a DB-guard és az RLS a végső döntő (szerző = auth.uid(), append-only, értéktartomány).
 * Nincs automatikus jóváhagyás; a tömeges döntés csak homogén csoportra és explicit megerősítéssel.
 */
import { revalidatePath } from 'next/cache'
import { redirect } from 'next/navigation'
import { createClient } from '../../../lib/supabase/server'
import { getValidationAccess, listItems } from '../../../lib/vedett-karrier/validation/data'
import { DecisionInput, BulkInput, precheckDecision, checkReimport, isHomogeneous, type DecisionInputT } from '../../../lib/vedett-karrier/validation/model'

const PATH = '/vedett-karrier/szakertoi-validacio'
const DB_ERR = (m: string) => /vk_validation: (.*)/.exec(m)?.[1] ?? 'A döntést az adatbázis elutasította.'
const back = (batch: string, extra: Record<string, string>) => `${PATH}?${new URLSearchParams({ batch, ...extra }).toString()}`

async function insertDecision(d: DecisionInputT, userId: string, viaBulk = false): Promise<string | null> {
  const supabase = await createClient()
  const { error } = await supabase.from('vk_validation_decisions').insert({
    item_id: d.itemId, expert_user_id: userId, decision: d.decision, proposed_value: d.proposedValue ?? null,
    rationale: d.rationale ?? null, source_note: d.sourceNote ?? null, via_bulk: viaBulk,
  })
  return error ? DB_ERR(error.message) : null
}

export async function decideAction(form: FormData): Promise<void> {
  const batch = String(form.get('batch') ?? '')
  const acc = await getValidationAccess()
  if (!acc.userId || !acc.isExpert) redirect(back(batch, { err: 'Nincs szakértői jogosultság.' }))
  const pvRaw = String(form.get('proposedValue') ?? '').trim()
  const pv = pvRaw === '' ? undefined : /^\d+$/.test(pvRaw) ? Number(pvRaw) : pvRaw === 'true' ? true : pvRaw === 'false' ? false : pvRaw
  const parsed = DecisionInput.safeParse({
    itemId: String(form.get('itemId') ?? ''), decision: String(form.get('decision') ?? ''), proposedValue: pv,
    rationale: String(form.get('rationale') ?? '').trim() || undefined, sourceNote: String(form.get('sourceNote') ?? '').trim() || undefined,
  })
  const itemId = String(form.get('itemId') ?? '')
  if (!parsed.success) redirect(back(batch, { item: itemId, err: parsed.error.issues[0]?.message ?? 'Érvénytelen döntés.' }))
  const supabase = await createClient()
  const { data: item } = await supabase.from('vk_validation_items').select('data_status, uncertainty, provenance_kind').eq('id', parsed.data.itemId).maybeSingle()
  if (!item) redirect(back(batch, { err: 'A tétel nem található.' }))
  const pre = precheckDecision(item, parsed.data)
  if (pre) redirect(back(batch, { item: itemId, err: pre }))
  const err = await insertDecision(parsed.data, acc.userId)
  revalidatePath(PATH)
  redirect(err ? back(batch, { item: itemId, err }) : back(batch, { ok: 'Döntés mentve.', next: '1' }))
}

export async function bulkDecideAction(form: FormData): Promise<void> {
  const batch = String(form.get('batch') ?? '')
  const acc = await getValidationAccess()
  if (!acc.userId || !acc.isExpert) redirect(back(batch, { err: 'Nincs szakértői jogosultság.' }))
  const parsed = BulkInput.safeParse({
    itemIds: form.getAll('itemIds').map(String), decision: String(form.get('decision') ?? ''),
    rationale: String(form.get('rationale') ?? '').trim(), confirmHomogeneous: form.get('confirmHomogeneous') === 'on' ? true : undefined,
  })
  if (!parsed.success) redirect(back(batch, { err: 'Tömeges döntés: jelölj ki 2–200 tételt, válassz döntést, írj indoklást, és erősítsd meg a homogenitást.' }))
  const items = (await listItems(batch)).filter(i => parsed.data.itemIds.includes(i.id))
  if (items.length !== parsed.data.itemIds.length || !isHomogeneous(items)) redirect(back(batch, { err: 'A kijelölt tételek nem homogének (azonos aldimenzió, forráselem, transzformáció szükséges).' }))
  const supabase = await createClient()
  const { error } = await supabase.rpc('vk_validation_bulk_decide', { p_item_ids: parsed.data.itemIds, p_decision: parsed.data.decision, p_rationale: parsed.data.rationale })
  revalidatePath(PATH)
  redirect(error ? back(batch, { err: DB_ERR(error.message) }) : back(batch, { ok: `${items.length} tétel döntése mentve.` }))
}

/** Ellenőrzött CSV-visszaimport: előbb csak ellenőriz (mode=check), mentés csak hibátlan fájlnál és explicit kérésre. */
export async function reimportAction(form: FormData): Promise<void> {
  const batch = String(form.get('batch') ?? '')
  const acc = await getValidationAccess()
  if (!acc.userId || !acc.isExpert) redirect(back(batch, { err: 'Nincs szakértői jogosultság.' }))
  const file = form.get('csv')
  if (!(file instanceof File) || file.size === 0 || file.size > 2_000_000) redirect(back(batch, { err: 'Tölts fel egy legfeljebb 2 MB-os CSV-fájlt.' }))
  const res = checkReimport(await file.text(), await listItems(batch))
  if (res.errors.length) redirect(back(batch, { err: `Visszaimport: ${res.errors.length} hibás sor – semmi nem mentődött. Első: ${res.errors[0].line}. sor: ${res.errors[0].message}` }))
  if (form.get('mode') !== 'apply') redirect(back(batch, { ok: `Ellenőrzés rendben: ${res.valid.length} döntés menthető, ${res.skipped} sor döntés nélkül. Mentéshez válaszd a „Mentés” módot.` }))
  let saved = 0; const fails: string[] = []
  for (const r of res.valid) { const e = await insertDecision(r.input, acc.userId); if (e) fails.push(`${r.itemKey}: ${e}`); else saved++ }
  revalidatePath(PATH)
  redirect(back(batch, fails.length ? { err: `${saved} mentve, ${fails.length} elutasítva. Első: ${fails[0]}` } : { ok: `${saved} döntés mentve a fájlból.` }))
}
