/**
 * Védett Karrier – F9 szakértői validáció: szerveroldali adatlekérés a felhasználói munkamenettel (RLS).
 * Nincs service_role: ha a hívó nem szakértő és nem admin, az RLS üres eredményt ad (fail-closed).
 */
import { createClient } from '../../supabase/server'
import { isKarrierCapabilityOpen } from '../gates/launch-gate.ts'
import type { ValidationItem, CurrentDecision, Decision, ImportRowJson, Filter, Progress } from './model'

export interface ValidationAccess { userId: string | null; isExpert: boolean; isAdmin: boolean }

export async function getValidationAccess(): Promise<ValidationAccess> {
  const supabase = await createClient()
  const { data: { user } } = await supabase.auth.getUser()
  if (!user) return { userId: null, isExpert: false, isAdmin: false }
  const [{ data: ex }, { data: prof }] = await Promise.all([
    supabase.rpc('vk_is_validation_expert'),
    supabase.from('profiles').select('role').eq('id', user.id).maybeSingle(),
  ])
  // F39: a szakértői felület vészhelyzeti módban zárt (központi kapu); az admin olvasása megmarad
  return { userId: user.id, isExpert: ex === true && isKarrierCapabilityOpen('expert_workspace'), isAdmin: prof?.role === 'admin' }
}

export interface BatchRow { id: string; code: string; title_hu: string; dataset_id: string; dataset_version: string; package_sha256: string; status: 'open' | 'closed'; created_at: string }

export async function listBatches(): Promise<BatchRow[]> {
  const supabase = await createClient()
  const { data, error } = await supabase.from('vk_validation_batches').select('id, code, title_hu, dataset_id, dataset_version, package_sha256, status, created_at').order('created_at', { ascending: false })
  return error ? [] : (data as BatchRow[])
}

const ITEM_COLS = 'id, item_key, item_type, job_family_slug, sub_dimension_code, skill_code, proposed_value, data_status, provenance_kind, source_id, source_element, source_value, transformation, uncertainty, method_category, notes, row_checksum'

export async function listItems(batchId: string): Promise<ValidationItem[]> {
  const supabase = await createClient()
  const out: ValidationItem[] = []
  for (let from = 0; ; from += 1000) {
    const { data, error } = await supabase.from('vk_validation_items').select(ITEM_COLS).eq('batch_id', batchId).order('item_key').range(from, from + 999)
    if (error || !data?.length) break
    out.push(...(data as ValidationItem[])); if (data.length < 1000) break
  }
  return out
}

/** A bejelentkezett szakértő aktuális (legutóbbi verziójú) döntései a csomagban. */
export async function myCurrentDecisions(batchId: string, userId: string): Promise<Map<string, CurrentDecision>> {
  const supabase = await createClient()
  const m = new Map<string, CurrentDecision>()
  for (let from = 0; ; from += 1000) {
    const { data, error } = await supabase.from('vk_validation_current_decisions')
      .select('item_id, expert_user_id, decision, version, created_at, proposed_value, rationale, source_note, vk_validation_items!inner(batch_id)')
      .eq('expert_user_id', userId).eq('vk_validation_items.batch_id', batchId).order('item_id').range(from, from + 999)
    if (error || !data?.length) break
    for (const d of data as unknown as CurrentDecision[]) m.set(d.item_id, d)
    if (data.length < 1000) break
  }
  return m
}

export interface DecisionHistoryRow { id: number; decision: string; version: number; rationale: string | null; source_note: string | null; proposed_value: unknown; via_bulk: boolean; created_at: string; expert_user_id: string }

export async function itemHistory(itemId: string): Promise<DecisionHistoryRow[]> {
  const supabase = await createClient()
  const { data } = await supabase.from('vk_validation_decisions')
    .select('id, decision, version, rationale, source_note, proposed_value, via_bulk, created_at, expert_user_id')
    .eq('item_id', itemId).order('created_at', { ascending: false }).order('id', { ascending: false }).limit(1000)
  return (data ?? []) as DecisionHistoryRow[]
}

export interface RecentDecisionRow { id: number; item_id: string; decision: Decision; version: number; via_bulk: boolean; created_at: string; expert_user_id: string
  vk_validation_items: { item_key: string; job_family_slug: string; sub_dimension_code: string | null; skill_code: string | null } }

/** A csomag legutóbbi döntései (minden szakértőé; a felület a többi szakértőt nem azonosítja). */
export async function recentDecisions(batchId: string, limit = 10): Promise<RecentDecisionRow[]> {
  const supabase = await createClient()
  const { data } = await supabase.from('vk_validation_decisions')
    .select('id, item_id, decision, version, via_bulk, created_at, expert_user_id, vk_validation_items!inner(item_key, job_family_slug, sub_dimension_code, skill_code, batch_id)')
    .eq('vk_validation_items.batch_id', batchId).order('created_at', { ascending: false }).order('id', { ascending: false }).limit(limit)
  return (data ?? []) as unknown as RecentDecisionRow[]
}

export interface BatchOverviewRow { batch: BatchRow; total: number; decided: number }
/** Csomagonkénti áttekintés: tételszám és a bejelentkezett szakértő eldöntött tételei (DB-oldali összesítés). */
export async function batchOverview(batches: BatchRow[]): Promise<BatchOverviewRow[]> {
  const prog = await batchProgress(batches.map(b => b.id))
  return batches.map(b => ({ batch: b, total: prog.get(b.id)?.total ?? 0, decided: prog.get(b.id)?.decided ?? 0 }))
}

export interface ImportRow { id: string; batch_id: string; expert_user_id: string; file_sha256: string; file_name: string | null; status: 'preview' | 'applied' | 'cancelled'
  rows: ImportRowJson[]; errors: { line: number; itemKey: string; message: string }[]; error_count: number; skipped_count: number; unchanged_count: number
  applied_count: number | null; created_at: string; applied_at: string | null }

/** Saját importelőnézet (RLS: csak a feltöltő vagy admin látja). */
export async function getImport(id: string): Promise<ImportRow | null> {
  if (!/^[0-9a-f-]{36}$/i.test(id)) return null
  const supabase = await createClient()
  const { data } = await supabase.from('vk_validation_imports').select('*').eq('id', id).maybeSingle()
  return (data as ImportRow | null) ?? null
}

export async function appliedImportWithHash(batchId: string, userId: string, sha: string): Promise<boolean> {
  const supabase = await createClient()
  const { data } = await supabase.from('vk_validation_imports').select('id').eq('batch_id', batchId).eq('expert_user_id', userId).eq('file_sha256', sha).eq('status', 'applied').limit(1)
  return (data ?? []).length > 0
}

// ─── W2: adatbázis-oldali szűrés, lapozás és összesítések (RLS a hívó munkamenetével; lásd 20261230000001) ───────────
export interface SearchResult { total: number; offset: number; limit: number; items: ValidationItem[]; mine: Map<string, CurrentDecision> }
type SearchRow = ValidationItem & { state: string; mine: CurrentDecision | null }

/** Szűrt, rendezett, lapozott tétellista a DB-ből (vk_validation_search_items). A túl nagy oldalszámot a DB az utolsó oldalra igazítja. */
export async function searchItems(batchId: string, f: Partial<Filter>, limit: number, offset: number): Promise<SearchResult> {
  const supabase = await createClient()
  const { data, error } = await supabase.rpc('vk_validation_search_items', {
    p_batch_id: batchId, p_q: f.q ?? null, p_family: f.family ?? null, p_sub: f.sub ?? null, p_dimension: f.dimension ?? null,
    p_source: f.source ?? null, p_status: f.status ?? 'pending', p_unc: f.unc ?? 'all', p_sort: f.sort ?? 'uncertainty',
    p_limit: limit, p_offset: offset,
  })
  if (error || !data) return { total: 0, offset: 0, limit, items: [], mine: new Map() }
  const res = data as { total: number; offset: number; limit: number; items: SearchRow[] }
  const mine = new Map<string, CurrentDecision>()
  const items = res.items.map(({ state: _s, mine: m, ...it }) => { if (m) mine.set(it.id, m); return it as ValidationItem })
  return { total: Number(res.total), offset: Number(res.offset), limit: Number(res.limit), items, mine }
}

/** A teljes szűrt találati lista (CSV-export) – 1000-es lapokban a DB-ből. */
export async function searchAllItems(batchId: string, f: Partial<Filter>): Promise<{ items: ValidationItem[]; mine: Map<string, CurrentDecision> }> {
  const items: ValidationItem[] = []; const mine = new Map<string, CurrentDecision>()
  for (let off = 0; ; off += 1000) {
    const r = await searchItems(batchId, f, 1000, off)
    if (r.offset !== off) break                     // a DB az utolsó oldalra igazított: nincs több
    items.push(...r.items); for (const [k, v] of r.mine) mine.set(k, v)
    if (r.items.length < 1000 || items.length >= r.total) break
  }
  return { items, mine }
}

export interface Facets { families: string[]; subs: string[]; sources: string[] }
export async function batchFacets(batchId: string): Promise<Facets> {
  const supabase = await createClient()
  const { data, error } = await supabase.rpc('vk_validation_facets', { p_batch_id: batchId })
  return error || !data ? { families: [], subs: [], sources: [] } : (data as Facets)
}

/** Saját előrehaladás csomagonként (vk_validation_progress) – a tételek memóriába töltése nélkül. */
export async function batchProgress(batchIds: string[]): Promise<Map<string, Progress>> {
  const out = new Map<string, Progress>()
  if (!batchIds.length) return out
  const supabase = await createClient()
  const { data, error } = await supabase.rpc('vk_validation_progress', { p_batch_ids: batchIds })
  const raw = (error || !data ? {} : data) as Record<string, Omit<Progress, 'decided'>>
  for (const id of batchIds) {
    const c = raw[id] ?? { total: 0, pending: 0, accepted: 0, modified: 0, rejected: 0, unknown_kept: 0, review: 0 }
    const n = (k: keyof typeof c) => Number(c[k] ?? 0)
    const p = { total: n('total'), pending: n('pending'), accepted: n('accepted'), modified: n('modified'), rejected: n('rejected'), unknown_kept: n('unknown_kept'), review: n('review') }
    out.set(id, { ...p, decided: p.total - p.pending })
  }
  return out
}

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i
/** A megadott azonosítójú tételek a csomagból (tétel-részletek, tömeges előnézet, importelőnézet). Idegen/érvénytelen azonosító kimarad. */
export async function itemsByIds(batchId: string, ids: string[]): Promise<ValidationItem[]> {
  const uniq = [...new Set(ids.filter(id => UUID_RE.test(id)))].slice(0, 2000)
  if (!uniq.length) return []
  const supabase = await createClient()
  const out: ValidationItem[] = []
  for (let k = 0; k < uniq.length; k += 200) {
    const { data, error } = await supabase.from('vk_validation_items').select(ITEM_COLS).eq('batch_id', batchId).in('id', uniq.slice(k, k + 200))
    if (error) return []
    out.push(...(data as ValidationItem[]))
  }
  return out
}

/** A bejelentkezett szakértő aktuális döntései a megadott tételekre. */
export async function myDecisionsFor(itemIds: string[], userId: string): Promise<Map<string, CurrentDecision>> {
  const m = new Map<string, CurrentDecision>()
  const uniq = [...new Set(itemIds.filter(id => UUID_RE.test(id)))]
  const supabase = await createClient()
  for (let k = 0; k < uniq.length; k += 200) {
    const { data, error } = await supabase.from('vk_validation_current_decisions')
      .select('item_id, expert_user_id, decision, version, created_at, proposed_value, rationale, source_note')
      .eq('expert_user_id', userId).in('item_id', uniq.slice(k, k + 200))
    if (error) break
    for (const d of data as CurrentDecision[]) m.set(d.item_id, d)
  }
  return m
}
