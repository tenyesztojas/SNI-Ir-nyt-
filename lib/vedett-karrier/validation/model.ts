/**
 * Védett Karrier – F9 szakértői validáció: tiszta (DB nélküli) logika.
 * Döntés-séma (Zod), szűrés/rendezés, előrehaladás, következő tétel, CSV-export és ellenőrzött visszaimport.
 * Az adatbázis-guard (vk_validation_decision_guard) a végső döntő; ez a réteg korai, érthető hibajelzést ad.
 * Nincs automatikus jóváhagyás: minden döntés egy bejelentkezett szakértő explicit művelete.
 */
import { z } from 'zod'

export const DECISIONS = ['JOVAHAGY', 'MODOSIT', 'ELUTASIT', 'NEM_MEGHATAROZHATO', 'TOVABBI_INFO', 'MAS_KOMPETENCIA'] as const
export type Decision = (typeof DECISIONS)[number]
/** Döntéstípusok: elfogadás, módosítás, elutasítás, ismeretlenként meghagyás (NEM_MEGHATAROZHATO),
 *  további vizsgálatra jelölés (TOVABBI_INFO; a MAS_KOMPETENCIA is további vizsgálatot jelent, más szakértővel). */
export const DECISION_LABEL_HU: Record<Decision, string> = {
  JOVAHAGY: 'Elfogadom', MODOSIT: 'Módosítom', ELUTASIT: 'Elutasítom', NEM_MEGHATAROZHATO: 'Nem meghatározható – ismeretlenként hagyom',
  TOVABBI_INFO: 'További vizsgálatra jelölöm', MAS_KOMPETENCIA: 'Más szakértői kompetenciát igényel',
}

export interface ValidationItem {
  id: string
  item_key: string
  item_type: 'environment' | 'skill'
  job_family_slug: string
  sub_dimension_code: string | null
  skill_code: string | null
  proposed_value: unknown
  data_status: 'value' | 'unknown'
  provenance_kind: string
  source_id: string | null
  source_element: string | null
  source_value: unknown
  transformation: string | null
  uncertainty: 'low' | 'medium' | 'high' | null
  method_category: number | null
  notes: string | null
  row_checksum: string
}
export interface CurrentDecision { item_id: string; expert_user_id: string; decision: Decision; version: number; created_at: string; proposed_value?: unknown; rationale?: string | null; source_note?: string | null }

export const DecisionInput = z.object({
  itemId: z.string().uuid(),
  decision: z.enum(DECISIONS),
  proposedValue: z.union([z.number().int(), z.string().min(1).max(40), z.boolean()]).optional(),
  rationale: z.string().trim().min(3).max(2000).optional(),
  sourceNote: z.string().trim().min(1).max(1000).optional(),
}).strict().superRefine((d, ctx) => {
  if (d.decision === 'MODOSIT' && d.proposedValue === undefined) ctx.addIssue({ code: 'custom', message: 'Módosításhoz add meg a javasolt értéket.', path: ['proposedValue'] })
  if (d.decision !== 'MODOSIT' && d.proposedValue !== undefined) ctx.addIssue({ code: 'custom', message: 'Javasolt érték csak módosításnál adható meg.', path: ['proposedValue'] })
  if (d.decision !== 'JOVAHAGY' && !d.rationale) ctx.addIssue({ code: 'custom', message: 'Ehhez a döntéshez rövid indoklás kell.', path: ['rationale'] })
})
export type DecisionInputT = z.infer<typeof DecisionInput>

/** Korai ellenőrzés a tétel adatai alapján (a DB-guard ugyanezt kikényszeríti). */
export function precheckDecision(item: Pick<ValidationItem, 'data_status' | 'uncertainty' | 'provenance_kind'>, d: DecisionInputT): string | null {
  if (d.decision === 'JOVAHAGY' && item.data_status === 'unknown') return 'Érték nélküli tételt nem lehet elfogadni. Válaszd a „Nem meghatározható” vagy a „Módosítom” lehetőséget.'
  if (d.decision === 'JOVAHAGY' && (item.uncertainty === 'high' || item.provenance_kind === 'professional_inference') && !d.sourceNote)
    return 'Magas bizonytalanságú vagy következtetett tétel elfogadásához forrásmegjegyzés kell.'
  return null
}

export const BULK_DECISIONS = ['JOVAHAGY', 'ELUTASIT', 'NEM_MEGHATAROZHATO', 'TOVABBI_INFO'] as const
/** A „további vizsgálat” nem állít értéket: tömegesen heterogén (de egy csomagon belüli) kijelölésre is adható, konkrét indoklással. */
export const BULK_REVIEW_MIN_RATIONALE = 10
export const bulkNeedsHomogeneity = (decision: string | undefined) => decision !== 'TOVABBI_INFO'
export const BulkInput = z.object({
  itemIds: z.array(z.string().uuid()).min(2).max(200),
  decision: z.enum(BULK_DECISIONS),
  rationale: z.string().trim().min(3).max(2000),
  confirmHomogeneous: z.literal(true),
}).strict().superRefine((d, ctx) => {
  if (new Set(d.itemIds).size !== d.itemIds.length) ctx.addIssue({ code: 'custom', message: 'Ugyanaz a tétel többször szerepel.', path: ['itemIds'] })
  if (d.decision === 'TOVABBI_INFO' && d.rationale.length < BULK_REVIEW_MIN_RATIONALE)
    ctx.addIssue({ code: 'custom', message: `További vizsgálatra jelöléshez legalább ${BULK_REVIEW_MIN_RATIONALE} karakteres indoklás kell (mit kell megvizsgálni).`, path: ['rationale'] })
})

/** Tömeges döntés csak homogén csoportra (azonos aldimenzió/képesség, forráselem, transzformáció, adatállapot). */
export const homogeneityKey = (i: ValidationItem) => [i.item_type, i.sub_dimension_code ?? i.skill_code, i.source_element ?? '∅', i.transformation ?? '∅', i.data_status].join('|')
export function isHomogeneous(items: ValidationItem[]): boolean { return items.length >= 2 && new Set(items.map(homogeneityKey)).size === 1 }

// ─── szűrés, keresés, csoportosítás, lapozás, előrehaladás (szerveroldalon fut, URL-paraméterekből) ─────────────
/** Tételállapot a bejelentkezett szakértő legutóbbi döntése alapján. */
export const ITEM_STATES = ['pending', 'accepted', 'modified', 'rejected', 'unknown_kept', 'review'] as const
export type ItemState = (typeof ITEM_STATES)[number]
export const STATE_LABEL_HU: Record<ItemState, string> = {
  pending: 'Feldolgozatlan', accepted: 'Elfogadva', modified: 'Módosítva', rejected: 'Elutasítva',
  unknown_kept: 'Ismeretlenként hagyva', review: 'További vizsgálat',
}
export function itemState(d: Pick<CurrentDecision, 'decision'> | undefined): ItemState {
  if (!d) return 'pending'
  switch (d.decision) {
    case 'JOVAHAGY': return 'accepted'
    case 'MODOSIT': return 'modified'
    case 'ELUTASIT': return 'rejected'
    case 'NEM_MEGHATAROZHATO': return 'unknown_kept'
    default: return 'review'                       // TOVABBI_INFO, MAS_KOMPETENCIA
  }
}

const opt = (max: number) => z.string().trim().max(max).optional().catch(undefined).transform(v => v || undefined)
/** Mezőnként hibatűrő: egy érvénytelen paraméter csak a saját mezőjét állítja alapértékre. */
export const FilterInput = z.object({
  q: opt(80),
  family: opt(80),
  sub: opt(40),
  dimension: opt(40),
  source: opt(80),
  status: z.enum(['all', ...ITEM_STATES]).default('pending').catch('pending'),
  unc: z.enum(['all', 'low', 'medium', 'high', 'none']).default('all').catch('all'),
  sort: z.enum(['uncertainty', 'family', 'dimension']).default('uncertainty').catch('uncertainty'),
  group: z.enum(['none', 'family', 'subdimension', 'dimension', 'source']).default('none').catch('none'),
  p: z.coerce.number().int().min(0).max(100000).default(0).catch(0),
})
export type Filter = z.infer<typeof FilterInput>
export const NO_SOURCE = '__nincs'
export const sourceOf = (i: ValidationItem) => i.source_id ?? NO_SOURCE

export interface FilterContext {
  /** aldimenzió → fődimenzió kód */
  dimOf?: (code: string | null) => string
  /** aldimenzió / képesség megjelenített neve (a szabad szöveges kereséshez) */
  nameOf?: (i: ValidationItem) => string
}
const UNC_ORDER: Record<string, number> = { high: 0, medium: 1, low: 2 }
const norm = (s: string) => s.toLocaleLowerCase('hu').normalize('NFD').replace(/[\u0300-\u036f]/g, '')
export function applyFilter(items: ValidationItem[], mine: Map<string, CurrentDecision>, f: Partial<Filter>, ctx: FilterContext | ((code: string | null) => string) = {}): ValidationItem[] {
  const c: FilterContext = typeof ctx === 'function' ? { dimOf: ctx } : ctx
  const dimOf = c.dimOf ?? (() => ''), nameOf = c.nameOf ?? (() => '')
  const q = f.q ? norm(f.q) : undefined
  const status = f.status ?? 'pending', unc = f.unc ?? 'all', sort = f.sort ?? 'uncertainty'
  const out = items.filter(i =>
    (status === 'all' || itemState(mine.get(i.id)) === status)
    && (unc === 'all' || (unc === 'none' ? i.uncertainty === null : i.uncertainty === unc))
    && (!f.family || i.job_family_slug === f.family)
    && (!f.sub || (i.sub_dimension_code ?? i.skill_code) === f.sub)
    && (!f.dimension || dimOf(i.sub_dimension_code) === f.dimension)
    && (!f.source || sourceOf(i) === f.source)
    && (!q || [i.item_key, i.job_family_slug, i.sub_dimension_code, i.skill_code, nameOf(i), i.source_id, i.source_element, i.transformation, i.notes]
      .some(x => !!x && norm(x).includes(q))))
  const cmp: Record<Filter['sort'], (a: ValidationItem, b: ValidationItem) => number> = {
    uncertainty: (a, b) => (UNC_ORDER[a.uncertainty ?? ''] ?? 3) - (UNC_ORDER[b.uncertainty ?? ''] ?? 3) || a.item_key.localeCompare(b.item_key),
    family: (a, b) => a.job_family_slug.localeCompare(b.job_family_slug) || a.item_key.localeCompare(b.item_key),
    dimension: (a, b) => (a.sub_dimension_code ?? a.skill_code ?? '').localeCompare(b.sub_dimension_code ?? b.skill_code ?? '') || a.item_key.localeCompare(b.item_key),
  }
  return out.sort(cmp[sort])
}

/** Csoportosítás munkakörcsalád / aldimenzió / fődimenzió / forrás szerint; a csoportok címkéje szerint rendezve, a sorrend a csoporton belül megmarad. */
export function groupItems(items: ValidationItem[], by: Filter['group'], label: (kind: Exclude<Filter['group'], 'none'>, key: string) => string = (_k, key) => key, ctx: FilterContext = {}): { key: string; title: string; items: ValidationItem[] }[] {
  if (by === 'none') return [{ key: '', title: '', items }]
  const keyOf = (i: ValidationItem) => by === 'family' ? i.job_family_slug : by === 'subdimension' ? (i.sub_dimension_code ?? i.skill_code ?? '') : by === 'source' ? sourceOf(i) : ((ctx.dimOf ?? (() => ''))(i.sub_dimension_code) || 'skill')
  const m = new Map<string, ValidationItem[]>()
  for (const i of items) { const k = keyOf(i); const arr = m.get(k); if (arr) arr.push(i); else m.set(k, [i]) }
  return [...m.entries()].map(([key, list]) => ({ key, title: label(by, key), items: list })).sort((a, b) => a.title.localeCompare(b.title, 'hu'))
}

export function paginate<T>(list: T[], page: number, per = 50): { items: T[]; page: number; pages: number; total: number; from: number; to: number } {
  const pages = Math.max(1, Math.ceil(list.length / per))
  const p = Math.min(Math.max(0, Math.trunc(page) || 0), pages - 1)
  const items = list.slice(p * per, p * per + per)
  return { items, page: p, pages, total: list.length, from: list.length ? p * per + 1 : 0, to: p * per + items.length }
}

export type Progress = Record<ItemState, number> & { total: number; decided: number }
export function progress(items: ValidationItem[], mine: Map<string, CurrentDecision>): Progress {
  const c = { total: items.length, pending: 0, accepted: 0, modified: 0, rejected: 0, unknown_kept: 0, review: 0 }
  for (const i of items) c[itemState(mine.get(i.id))]++
  return { ...c, decided: c.total - c.pending }
}
/** Egész százalék (0–100), lefelé kerekítve – a 100% csak akkor jelenik meg, ha minden tétel el van döntve. */
export const ratio = (n: number, total: number) => (total > 0 ? Math.floor((n / total) * 100) : 0)

/** Következő ellenőrizendő tétel: a legbizonytalanabb, még el nem döntött tétel (determinisztikus). */
export function nextItem(items: ValidationItem[], mine: Map<string, CurrentDecision>): ValidationItem | null {
  return applyFilter(items, mine, { status: 'pending', sort: 'uncertainty' })[0] ?? null
}

// ─── tömeges döntés előnézete ──────────────────────────────────────────────────────────────────────────────────
export interface BulkPreview { items: ValidationItem[]; missing: number; homogeneous: boolean; decisionOk: boolean; countOk: boolean; blockers: string[]; unknownIds: string[]; needsHomogeneity: boolean }
/** A kijelölt tételek előnézete mentés előtt: mi érintett, és miért nem menthető (ha nem). */
export function bulkPreview(all: ValidationItem[], ids: string[], decision: string | undefined): BulkPreview {
  const uniq = [...new Set(ids)]
  const byId = new Map(all.map(i => [i.id, i]))
  const items = uniq.map(id => byId.get(id)).filter((x): x is ValidationItem => !!x)
  const missing = uniq.length - items.length
  const homogeneous = isHomogeneous(items)
  const decisionOk = (BULK_DECISIONS as readonly string[]).includes(decision ?? '')
  const needsHomogeneity = bulkNeedsHomogeneity(decision)
  const countOk = items.length >= 2 && items.length <= 200
  const blockers: string[] = []
  if (missing) blockers.push(`${missing} kijelölt tétel nem ebből a csomagból való.`)
  if (!countOk) blockers.push('Tömeges döntéshez 2–200 tételt jelölj ki.')
  if (items.length >= 2 && !homogeneous && needsHomogeneity) blockers.push('A kijelölt tételek nem homogének (azonos aldimenzió, forráselem, transzformáció és adatállapot szükséges).')
  if (!decisionOk) blockers.push('Tömegesen csak elfogadás, elutasítás, „nem meghatározható – ismeretlenként hagyom” vagy „további vizsgálatra jelölöm” adható; a módosítás soronként történik.')
  const unknownIds = items.filter(i => i.data_status === 'unknown').map(i => i.id)
  if (decision === 'JOVAHAGY' && unknownIds.length) blockers.push('Érték nélküli (ismeretlen) tétel nem fogadható el.')
  if (decision === 'JOVAHAGY' && items.some(i => i.uncertainty === 'high' || i.provenance_kind === 'professional_inference'))
    blockers.push('Magas bizonytalanságú vagy következtetett tétel tömegesen nem fogadható el (forrásmegjegyzés kell, soronként).')
  return { items, missing, homogeneous, decisionOk, countOk, blockers, unknownIds, needsHomogeneity }
}

// ─── CSV export és ellenőrzött visszaimport (az offline csomaggal azonos sor_id / sor_ellenorzo) ─────────────
/** CSV-injekció elleni védelem: =, +, -, @, tabulátor vagy kocsivissza kezdetű cella elé aposztróf kerül (táblázatkezelő nem értékeli képletként). */
export const neutralizeCell = (s: string) => (/^[=+\-@\t\r]/.test(s) ? `'${s}` : s)
/** Visszaimportnál az exportkor betett semlegesítő aposztróf eltávolítása. */
export const unneutralizeCell = (s: string) => (/^'[=+\-@\t\r]/.test(s) ? s.slice(1) : s)
const cell = (v: unknown) => {
  const raw = v === undefined || v === null ? '' : typeof v === 'object' ? JSON.stringify(v) : String(v)
  const s = neutralizeCell(raw)
  return /[";\n\r]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s
}
export const EXPORT_HEAD = ['sor_id', 'tipus', 'munkakorcsalad', 'aldimenzio', 'ertek', 'adat_statusz', 'eredet', 'bizonytalansag', 'forras_azonosito', 'forras_elem',
  'eredeti_forrasertek', 'transzformacio', 'v06_kategoria', 'megjegyzes', 'allapot', 'sajat_dontes', 'dontes', 'javasolt_ertek', 'indoklas', 'forras_megjegyzes', 'sor_ellenorzo'] as const
/** Export a megadott (szűrt) tétellistából; a sorrend sor_id szerinti, determinisztikus. */
export function exportCsv(items: ValidationItem[], mine: Map<string, CurrentDecision>): string {
  const rows = [...items].sort((a, b) => a.item_key.localeCompare(b.item_key)).map(i => [i.item_key, i.item_type === 'environment' ? 'kornyezet' : 'kepesseg', i.job_family_slug,
    i.sub_dimension_code ?? i.skill_code, i.proposed_value, i.data_status, i.provenance_kind, i.uncertainty, i.source_id, i.source_element, i.source_value, i.transformation,
    i.method_category, i.notes, STATE_LABEL_HU[itemState(mine.get(i.id))], mine.get(i.id)?.decision ?? '', '', '', '', '', i.row_checksum])
  return '\uFEFF' + [EXPORT_HEAD as readonly string[], ...rows].map(r => r.map(cell).join(';')).join('\r\n') + '\r\n'
}
export function parseCsv(text: string): string[][] {
  const rows: string[][] = []; let row: string[] = [], f = '', q = false
  const s = text.replace(/^\uFEFF/, '')
  for (let i = 0; i < s.length; i++) {
    const ch = s[i]
    if (q) { if (ch === '"' && s[i + 1] === '"') { f += '"'; i++ } else if (ch === '"') q = false; else f += ch }
    else if (ch === '"') q = true
    else if (ch === ';') { row.push(f); f = '' }
    else if (ch === '\n' || ch === '\r') { if (ch === '\r' && s[i + 1] === '\n') i++; row.push(f); f = ''; if (row.some(x => x !== '')) rows.push(row); row = [] }
    else f += ch
  }
  if (f !== '' || row.length) { row.push(f); if (row.some(x => x !== '')) rows.push(row) }
  return rows
}
export interface ReimportRow { itemId: string; itemKey: string; input: DecisionInputT }
export interface ReimportResult { valid: ReimportRow[]; errors: { line: number; itemKey: string; message: string }[]; skipped: number; unchanged: number; total: number }
export const REQUIRED_IMPORT_COLUMNS = ['sor_id', 'dontes', 'javasolt_ertek', 'indoklas', 'forras_megjegyzes', 'sor_ellenorzo'] as const
const sameJson = (a: unknown, b: unknown) => JSON.stringify(a ?? null) === JSON.stringify(b ?? null)
/** Ugyanaz-e a döntés, mint a szakértő jelenlegi döntése (duplikáció: nem keletkezik új verzió). */
export function sameAsCurrent(d: DecisionInputT, cur: CurrentDecision | undefined): boolean {
  if (!cur || cur.decision !== d.decision) return false
  return sameJson(d.proposedValue, cur.proposed_value) && (d.rationale ?? null) === (cur.rationale ?? null) && (d.sourceNote ?? null) === (cur.source_note ?? null)
}
/**
 * Ellenőrzött visszaimport (sémaellenőrzés + soronkénti ellenőrzés). Hibák: hiányzó/ismétlődő oszlop, eltérő oszlopszám, ismeretlen
 * sor, módosított (nem szerkeszthető) sor, többször szereplő sor, érvénytelen döntés. Üres döntés → kihagyva; a jelenlegi döntéssel
 * azonos sor → „változatlan” (duplikáció, nem keletkezik új verzió).
 */
export function checkReimport(text: string, items: ValidationItem[], maxRows = 2000, mine: Map<string, CurrentDecision> = new Map()): ReimportResult {
  const rows = parseCsv(text); const res: ReimportResult = { valid: [], errors: [], skipped: 0, unchanged: 0, total: Math.max(0, rows.length - 1) }
  if (!rows.length) { res.errors.push({ line: 0, itemKey: '', message: 'Üres fájl.' }); return res }
  const head = rows[0].map(h => h.trim())
  const dupCol = head.find((h, i) => h && head.indexOf(h) !== i)
  if (dupCol) { res.errors.push({ line: 1, itemKey: '', message: `Ismétlődő oszlop: ${dupCol}` }); return res }
  const ix = Object.fromEntries(head.map((h, i) => [h, i]))
  for (const c of REQUIRED_IMPORT_COLUMNS) if (ix[c] === undefined) { res.errors.push({ line: 1, itemKey: '', message: `Hiányzó oszlop: ${c}` }); return res }
  if (rows.length - 1 > maxRows) { res.errors.push({ line: 0, itemKey: '', message: `Legfeljebb ${maxRows} sor tölthető vissza egyszerre.` }); return res }
  const byKey = new Map(items.map(i => [i.item_key, i])); const seen = new Set<string>()
  rows.slice(1).forEach((raw, n) => {
    const r = raw.map(unneutralizeCell)
    const line = n + 2, key = (r[ix.sor_id] ?? '').trim(), dec = (r[ix.dontes] ?? '').trim()
    if (raw.length !== head.length) { res.errors.push({ line, itemKey: key, message: `Az oszlopok száma (${raw.length}) eltér a fejlécétől (${head.length}).` }); return }
    const it = byKey.get(key)
    if (!it) { res.errors.push({ line, itemKey: key, message: 'Ismeretlen sorazonosító (nem ebből a csomagból való).' }); return }
    if ((r[ix.sor_ellenorzo] ?? '').trim() !== it.row_checksum) { res.errors.push({ line, itemKey: key, message: 'A sor ellenőrzőösszege eltér: a nem szerkeszthető oszlopok megváltoztak.' }); return }
    if (seen.has(key)) { res.errors.push({ line, itemKey: key, message: 'Ugyanaz a sor többször szerepel.' }); return }
    seen.add(key)
    if (!dec) { res.skipped++; return }
    const pvRaw = (r[ix.javasolt_ertek] ?? '').trim()
    const pv = pvRaw === '' ? undefined : /^\d+$/.test(pvRaw) ? Number(pvRaw) : pvRaw === 'true' ? true : pvRaw === 'false' ? false : pvRaw
    const parsed = DecisionInput.safeParse({ itemId: it.id, decision: dec, proposedValue: pv, rationale: (r[ix.indoklas] ?? '').trim() || undefined, sourceNote: (r[ix.forras_megjegyzes] ?? '').trim() || undefined })
    if (!parsed.success) { res.errors.push({ line, itemKey: key, message: parsed.error.issues[0]?.message ?? 'Érvénytelen döntés.' }); return }
    const pre = precheckDecision(it, parsed.data)
    if (pre) { res.errors.push({ line, itemKey: key, message: pre }); return }
    if (sameAsCurrent(parsed.data, mine.get(it.id))) { res.unchanged++; return }
    res.valid.push({ itemId: it.id, itemKey: key, input: parsed.data })
  })
  return res
}
/** Az előnézetben tárolt, alkalmazásra váró sor (a DB-függvény ezt olvassa). */
export interface ImportRowJson { item_id: string; item_key: string; decision: Decision; proposed_value: unknown; rationale: string | null; source_note: string | null }
export const toImportRows = (valid: ReimportRow[]): ImportRowJson[] => valid.map(v => ({
  item_id: v.itemId, item_key: v.itemKey, decision: v.input.decision, proposed_value: v.input.proposedValue ?? null,
  rationale: v.input.rationale ?? null, source_note: v.input.sourceNote ?? null,
}))
