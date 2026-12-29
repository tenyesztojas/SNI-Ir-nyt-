/**
 * F9 – szakértői döntések közös szerveroldali logikája (a szerverművelet ÉS a POST route handler is ezt használja).
 * Visszatérési érték: az átirányítás célja (a hívó dönt: redirect() vagy 303-as válasz).
 * Jogosultság: szakértő (vk_is_validation_expert) – szerveroldalon ellenőrizve; a DB-guard és az RLS a végső döntő.
 * Nincs automatikus jóváhagyás; a tömeges döntés csak homogén csoportra és explicit megerősítéssel.
 */
import { createHash } from 'node:crypto'
import { revalidatePath } from 'next/cache'
import { createClient } from '../../supabase/server'
import { getValidationAccess, listItems, myCurrentDecisions, appliedImportWithHash, itemsByIds } from './data'
import { DecisionInput, BulkInput, precheckDecision, checkReimport, isHomogeneous, bulkNeedsHomogeneity, toImportRows, type DecisionInputT } from './model'

export const PATH = '/vedett-karrier/szakertoi-validacio'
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

export async function decideCore(form: FormData): Promise<string> {
  const batch = String(form.get('batch') ?? '')
  const acc = await getValidationAccess()
  if (!acc.userId || !acc.isExpert) return (back(batch, { err: 'Nincs szakértői jogosultság.' }))
  const pvRaw = String(form.get('proposedValue') ?? '').trim()
  const pv = pvRaw === '' ? undefined : /^\d+$/.test(pvRaw) ? Number(pvRaw) : pvRaw === 'true' ? true : pvRaw === 'false' ? false : pvRaw
  const parsed = DecisionInput.safeParse({
    itemId: String(form.get('itemId') ?? ''), decision: String(form.get('decision') ?? ''), proposedValue: pv,
    rationale: String(form.get('rationale') ?? '').trim() || undefined, sourceNote: String(form.get('sourceNote') ?? '').trim() || undefined,
  })
  const itemId = String(form.get('itemId') ?? '')
  if (!parsed.success) return (back(batch, { item: itemId, err: parsed.error.issues[0]?.message ?? 'Érvénytelen döntés.' }))
  const supabase = await createClient()
  const { data: item } = await supabase.from('vk_validation_items').select('data_status, uncertainty, provenance_kind').eq('id', parsed.data.itemId).maybeSingle()
  if (!item) return (back(batch, { err: 'A tétel nem található.' }))
  const pre = precheckDecision(item, parsed.data)
  if (pre) return (back(batch, { item: itemId, err: pre }))
  const err = await insertDecision(parsed.data, acc.userId)
  revalidatePath(PATH)
  return (err ? back(batch, { item: itemId, err }) : back(batch, { ok: 'Döntés mentve.', next: '1' }))
}

export async function bulkDecideCore(form: FormData): Promise<string> {
  const batch = String(form.get('batch') ?? '')
  const acc = await getValidationAccess()
  if (!acc.userId || !acc.isExpert) return (back(batch, { err: 'Nincs szakértői jogosultság.' }))
  const parsed = BulkInput.safeParse({
    itemIds: form.getAll('itemIds').map(String), decision: String(form.get('decision') ?? ''),
    rationale: String(form.get('rationale') ?? '').trim(), confirmHomogeneous: form.get('confirmHomogeneous') === 'on' ? true : undefined,
  })
  if (!parsed.success) {
    const review = form.get('decision') === 'TOVABBI_INFO'
    return (back(batch, { err: review && parsed.error.issues.some(i => i.path[0] === 'rationale')
      ? parsed.error.issues.find(i => i.path[0] === 'rationale')!.message
      : 'Tömeges döntés: jelölj ki 2–200 tételt, válassz döntést, írj indoklást, és erősítsd meg az előnézetet.' }))
  }
  const items = await itemsByIds(batch, parsed.data.itemIds)
  if (items.length !== parsed.data.itemIds.length) return (back(batch, { err: 'A kijelölt tételek nem mind ebből a csomagból valók.' }))
  if (bulkNeedsHomogeneity(parsed.data.decision) && !isHomogeneous(items)) return (back(batch, { err: 'A kijelölt tételek nem homogének (azonos aldimenzió, forráselem, transzformáció szükséges).' }))
  const supabase = await createClient()
  const { error } = await supabase.rpc('vk_validation_bulk_decide', { p_item_ids: parsed.data.itemIds, p_decision: parsed.data.decision, p_rationale: parsed.data.rationale })
  revalidatePath(PATH)
  return (error ? back(batch, { err: DB_ERR(error.message) }) : back(batch, { ok: parsed.data.decision === 'TOVABBI_INFO' ? `${items.length} tétel további vizsgálatra jelölve.` : `${items.length} tétel döntése mentve.` }))
}

/**
 * Ellenőrzött CSV-import, 1. lépés – ELŐNÉZET: sémaellenőrzés, soronkénti ellenőrzés, duplikációk (a jelenlegi döntéssel azonos sor),
 * ismételt import elleni védelem (fájl-sha256). Semmilyen döntés nem mentődik; az eredmény egy saját, nem módosítható előnézet-rekord.
 */
export async function importPreviewCore(form: FormData): Promise<string> {
  const batch = String(form.get('batch') ?? '')
  const acc = await getValidationAccess()
  if (!acc.userId || !acc.isExpert) return back(batch, { err: 'Nincs szakértői jogosultság.' })
  const file = form.get('csv')
  if (!(file instanceof File) || file.size === 0 || file.size > 2_000_000) return back(batch, { err: 'Tölts fel egy legfeljebb 2 MB-os CSV-fájlt.' })
  const buf = Buffer.from(await file.arrayBuffer())
  const sha = createHash('sha256').update(buf).digest('hex')
  if (await appliedImportWithHash(batch, acc.userId, sha)) return back(batch, { err: 'Ezt a fájlt (azonos tartalommal) már betöltötted ebbe a csomagba – ismételt import elutasítva.' })
  const items = await listItems(batch)
  if (!items.length) return back(batch, { err: 'A csomag nem található vagy üres.' })
  const res = checkReimport(buf.toString('utf8'), items, 2000, await myCurrentDecisions(batch, acc.userId))
  const name = (file.name || 'import.csv').split(/[\\/]/).pop()!.replace(/[^\p{L}\p{N}._ -]/gu, '_').slice(0, 200)
  const supabase = await createClient()
  const { data, error } = await supabase.from('vk_validation_imports').insert({
    batch_id: batch, expert_user_id: acc.userId, file_sha256: sha, file_name: name, rows: toImportRows(res.valid),
    errors: res.errors.slice(0, 500), error_count: res.errors.length, skipped_count: res.skipped, unchanged_count: res.unchanged,
  }).select('id').single()
  if (error || !data) return back(batch, { err: DB_ERR(error?.message ?? '') })
  return back(batch, { import: data.id })
}

/** 2. lépés – ALKALMAZÁS megerősítés után: egyetlen DB-tranzakció (vk_validation_apply_import); bármely hiba → semmi nem mentődik. */
export async function importApplyCore(form: FormData): Promise<string> {
  const batch = String(form.get('batch') ?? ''), id = String(form.get('importId') ?? '')
  const acc = await getValidationAccess()
  if (!acc.userId || !acc.isExpert) return back(batch, { err: 'Nincs szakértői jogosultság.' })
  if (form.get('confirmImport') !== 'on') return back(batch, { import: id, err: 'Az alkalmazáshoz erősítsd meg, hogy az előnézetet átnézted.' })
  const supabase = await createClient()
  const { data, error } = await supabase.rpc('vk_validation_apply_import', { p_import_id: id })
  revalidatePath(PATH)
  if (error) return back(batch, { import: id, err: `Az import nem alkalmazható, semmi nem mentődött: ${DB_ERR(error.message)}` })
  return back(batch, { ok: `Import alkalmazva: ${Number(data ?? 0)} döntés mentve.` })
}

export async function importCancelCore(form: FormData): Promise<string> {
  const batch = String(form.get('batch') ?? ''), id = String(form.get('importId') ?? '')
  const acc = await getValidationAccess()
  if (!acc.userId) return back(batch, { err: 'Bejelentkezés szükséges.' })
  const supabase = await createClient()
  const { data, error } = await supabase.rpc('vk_validation_cancel_import', { p_import_id: id })
  return back(batch, error || data !== true ? { err: 'Az előnézet nem vethető el (már lezárva vagy nem a tiéd).' } : { ok: 'Az importelőnézet elvetve, semmi nem mentődött.' })
}

/** Régi űrlapmező-kompatibilitás: a korábbi „reimport” művelet mostantól mindig csak előnézetet készít. */
export const reimportCore = importPreviewCore
