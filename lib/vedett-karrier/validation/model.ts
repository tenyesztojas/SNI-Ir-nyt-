/**
 * Védett Karrier – F9 szakértői validáció: tiszta (DB nélküli) logika.
 * Döntés-séma (Zod), szűrés/rendezés, előrehaladás, következő tétel, CSV-export és ellenőrzött visszaimport.
 * Az adatbázis-guard (vk_validation_decision_guard) a végső döntő; ez a réteg korai, érthető hibajelzést ad.
 * Nincs automatikus jóváhagyás: minden döntés egy bejelentkezett szakértő explicit művelete.
 */
import { z } from 'zod'

export const DECISIONS = ['JOVAHAGY', 'MODOSIT', 'ELUTASIT', 'NEM_MEGHATAROZHATO', 'TOVABBI_INFO', 'MAS_KOMPETENCIA'] as const
export type Decision = (typeof DECISIONS)[number]
export const DECISION_LABEL_HU: Record<Decision, string> = {
  JOVAHAGY: 'Elfogadom', MODOSIT: 'Módosítom', ELUTASIT: 'Elutasítom', NEM_MEGHATAROZHATO: 'Nem meghatározható',
  TOVABBI_INFO: 'További információ szükséges', MAS_KOMPETENCIA: 'Más szakértői kompetenciát igényel',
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
export interface CurrentDecision { item_id: string; expert_user_id: string; decision: Decision; version: number; created_at: string }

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

export const BulkInput = z.object({
  itemIds: z.array(z.string().uuid()).min(2).max(200),
  decision: z.enum(['JOVAHAGY', 'ELUTASIT', 'NEM_MEGHATAROZHATO']),
  rationale: z.string().trim().min(3).max(2000),
  confirmHomogeneous: z.literal(true),
}).strict()

/** Tömeges döntés csak homogén csoportra (azonos aldimenzió/képesség, forráselem, transzformáció, adatállapot). */
export const homogeneityKey = (i: ValidationItem) => [i.item_type, i.sub_dimension_code ?? i.skill_code, i.source_element ?? '∅', i.transformation ?? '∅', i.data_status].join('|')
export function isHomogeneous(items: ValidationItem[]): boolean { return items.length >= 2 && new Set(items.map(homogeneityKey)).size === 1 }

// ─── szűrés, rendezés, előrehaladás ───────────────────────────────────────────────────────────────────────────
export const FilterInput = z.object({
  q: z.string().trim().max(80).optional(),
  family: z.string().trim().max(80).optional(),
  dimension: z.string().trim().max(40).optional(),
  status: z.enum(['all', 'pending', 'accepted', 'rejected', 'other']).default('pending'),
  sort: z.enum(['uncertainty', 'family', 'dimension']).default('uncertainty'),
  group: z.enum(['none', 'family', 'dimension']).default('none'),
}).catch({ status: 'pending', sort: 'uncertainty', group: 'none' })
export type Filter = z.infer<typeof FilterInput>

export type ItemState = 'pending' | 'accepted' | 'rejected' | 'other'
export function itemState(d: CurrentDecision | undefined): ItemState {
  if (!d) return 'pending'
  if (d.decision === 'JOVAHAGY' || d.decision === 'MODOSIT') return 'accepted'
  if (d.decision === 'ELUTASIT') return 'rejected'
  return 'other'
}
const UNC_ORDER: Record<string, number> = { high: 0, medium: 1, low: 2 }
export function applyFilter(items: ValidationItem[], mine: Map<string, CurrentDecision>, f: Filter, dimOf: (code: string | null) => string = () => ''): ValidationItem[] {
  const q = f.q?.toLowerCase()
  const out = items.filter(i =>
    (f.status === 'all' || itemState(mine.get(i.id)) === f.status)
    && (!f.family || i.job_family_slug === f.family)
    && (!f.dimension || dimOf(i.sub_dimension_code) === f.dimension)
    && (!q || [i.job_family_slug, i.sub_dimension_code, i.skill_code, i.source_element, i.notes].some(x => x?.toLowerCase().includes(q))))
  const cmp: Record<Filter['sort'], (a: ValidationItem, b: ValidationItem) => number> = {
    uncertainty: (a, b) => (UNC_ORDER[a.uncertainty ?? ''] ?? 3) - (UNC_ORDER[b.uncertainty ?? ''] ?? 3) || a.item_key.localeCompare(b.item_key),
    family: (a, b) => a.job_family_slug.localeCompare(b.job_family_slug) || a.item_key.localeCompare(b.item_key),
    dimension: (a, b) => (a.sub_dimension_code ?? a.skill_code ?? '').localeCompare(b.sub_dimension_code ?? b.skill_code ?? '') || a.item_key.localeCompare(b.item_key),
  }
  return out.sort(cmp[f.sort])
}
export function progress(items: ValidationItem[], mine: Map<string, CurrentDecision>) {
  const c = { total: items.length, pending: 0, accepted: 0, rejected: 0, other: 0 }
  for (const i of items) c[itemState(mine.get(i.id))]++
  return { ...c, decided: c.total - c.pending }
}
/** Következő ellenőrizendő tétel: a legbizonytalanabb, még el nem döntött tétel (determinisztikus). */
export function nextItem(items: ValidationItem[], mine: Map<string, CurrentDecision>): ValidationItem | null {
  return applyFilter(items, mine, { status: 'pending', sort: 'uncertainty', group: 'none' })[0] ?? null
}

// ─── CSV export és ellenőrzött visszaimport (az offline csomaggal azonos sor_id / sor_ellenorzo) ─────────────
const cell = (v: unknown) => { const s = v === undefined || v === null ? '' : typeof v === 'object' ? JSON.stringify(v) : String(v); return /[";\n\r]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s }
export const EXPORT_HEAD = ['sor_id', 'tipus', 'munkakorcsalad', 'aldimenzio', 'ertek', 'adat_statusz', 'eredet', 'bizonytalansag', 'forras_elem', 'transzformacio', 'v06_kategoria',
  'sajat_dontes', 'dontes', 'javasolt_ertek', 'indoklas', 'forras_megjegyzes', 'sor_ellenorzo'] as const
export function exportCsv(items: ValidationItem[], mine: Map<string, CurrentDecision>): string {
  const rows = [...items].sort((a, b) => a.item_key.localeCompare(b.item_key)).map(i => [i.item_key, i.item_type === 'environment' ? 'kornyezet' : 'kepesseg', i.job_family_slug,
    i.sub_dimension_code ?? i.skill_code, i.proposed_value, i.data_status, i.provenance_kind, i.uncertainty, i.source_element, i.transformation, i.method_category,
    mine.get(i.id)?.decision ?? '', '', '', '', '', i.row_checksum])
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
export interface ReimportResult { valid: ReimportRow[]; errors: { line: number; itemKey: string; message: string }[]; skipped: number }
/** Ellenőrzött visszaimport: ismeretlen sor, módosított (nem szerkeszthető) sor, érvénytelen döntés → hiba; üres döntés → kihagyva. */
export function checkReimport(text: string, items: ValidationItem[], maxRows = 2000): ReimportResult {
  const rows = parseCsv(text); const res: ReimportResult = { valid: [], errors: [], skipped: 0 }
  if (!rows.length) { res.errors.push({ line: 0, itemKey: '', message: 'Üres fájl.' }); return res }
  const head = rows[0]; const ix = Object.fromEntries(head.map((h, i) => [h.trim(), i]))
  for (const c of ['sor_id', 'dontes', 'javasolt_ertek', 'indoklas', 'forras_megjegyzes', 'sor_ellenorzo']) if (ix[c] === undefined) { res.errors.push({ line: 1, itemKey: '', message: `Hiányzó oszlop: ${c}` }); return res }
  if (rows.length - 1 > maxRows) { res.errors.push({ line: 0, itemKey: '', message: `Legfeljebb ${maxRows} sor tölthető vissza egyszerre.` }); return res }
  const byKey = new Map(items.map(i => [i.item_key, i])); const seen = new Set<string>()
  rows.slice(1).forEach((r, n) => {
    const line = n + 2, key = (r[ix.sor_id] ?? '').trim(), dec = (r[ix.dontes] ?? '').trim()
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
    res.valid.push({ itemId: it.id, itemKey: key, input: parsed.data })
  })
  return res
}
