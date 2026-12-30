/**
 * Védett Karrier – F18 munkakör- és lehetőségfeltárás: tiszta (DB nélküli) keresés, szűrés, összehasonlítás,
 * adat-aktualitás és hiányzó információ.
 *
 * KRITIKUS:
 *   - A szűrés a felhasználó döntését támogatja: NINCS automatikus rangsor, pontszám vagy „ajánlott” sorrend.
 *     A sorrend a felhasználó által választott, semleges szempont (feltöltés ideje, határidő, cím).
 *   - Ismeretlen ≠ nem felel meg: ha egy szempontról nincs adat, a lehetőség NEM esik ki, hanem külön,
 *     „erről nincs adat” csoportba kerül, a hiányzó szempont megnevezésével.
 *   - Nincs ATS, nincs jelentkezés-közvetítés: a kapcsolatfelvétel a munkáltató külső csatornáján marad.
 *   - A munkáltató belső megjegyzése (employer_note) ebben a modulban nem is létezik.
 */
import type { VkmmSubDimension } from '../types/index'

export interface PublicEnvValue {
  sub_dimension_code: string
  ordinal_value: number | null
  categorical_value: string | null
  boolean_value: boolean | null
  frequency_value: string | null
  data_source: string
  public_context_note: string | null
  last_reviewed_at: string | null
  updated_at: string
}

export type EmployerUnknownReason = 'dont_know' | 'varies'

export interface OpportunityCatalogItem {
  id: string
  title: string
  description: string
  requirements: string | null
  applicationMethod: string
  validFrom: string | null
  validUntil: string | null
  createdAt: string
  updatedAt: string
  role: null | {
    id: string; title: string; familySlug: string | null; familyName: string | null
    employmentType: string | null; summary: string | null; updatedAt: string; publishedAt: string | null
  }
  env: Record<string, PublicEnvValue>
  unknowns: Record<string, EmployerUnknownReason>
}

// ─── szűrési szempontok ────────────────────────────────────────────────────────────────────────────────────────────────

export const LOCATION_OPTIONS = ['office', 'remote', 'hybrid', 'on_site', 'field'] as const
export const SCHEDULE_OPTIONS = ['fixed', 'flex', 'shift', 'on_call', 'irregular'] as const
export const EMPLOYMENT_LABEL_HU: Record<string, string> = {
  full_time: 'Teljes munkaidő', part_time: 'Részmunkaidő', flexible: 'Rugalmas', shift: 'Műszakos',
}

type Tri = 'yes' | 'no' | 'unknown'
interface ConditionPreset { key: string; label: string; sub: string; test: (v: PublicEnvValue) => boolean }

/** Környezeti feltételek (mindegyik egy VKMM-aldimenzióra épül; a 2-es szint és alatta = alacsonyabb igénybevétel). */
export const CONDITION_PRESETS: ConditionPreset[] = [
  { key: 'csendes', label: 'Többnyire csendes munkahely', sub: 'env_noise', test: v => v.ordinal_value != null && v.ordinal_value <= 2 },
  { key: 'nem-zsufolt', label: 'Kevéssé zsúfolt munkaterület', sub: 'env_crowding', test: v => v.ordinal_value != null && v.ordinal_value <= 2 },
  { key: 'csendes-terulet', label: 'Van csendesebb munkaterület', sub: 'location_quiet_space', test: v => v.boolean_value === true },
  { key: 'nem-muszakos', label: 'Nem műszakos munka', sub: 'time_shift_work', test: v => v.boolean_value === false },
  { key: 'kiszamithato-szunet', label: 'Kiszámítható szünetek', sub: 'time_break_predictability', test: v => v.ordinal_value != null && v.ordinal_value <= 2 },
  { key: 'keves-emeles', label: 'Kevés emelés, fizikai erőkifejtés', sub: 'physical_lifting', test: v => v.ordinal_value != null && v.ordinal_value <= 2 },
  { key: 'keves-ugyfel', label: 'Kevés ügyfélkontaktus', sub: 'comm_customer', test: v => v.ordinal_value != null && v.ordinal_value <= 2 },
  { key: 'strukturalt-betanitas', label: 'Strukturált betanítás', sub: 'support_onboarding_quality', test: v => v.ordinal_value != null && v.ordinal_value <= 2 },
  { key: 'kapcsolattarto', label: 'Kijelölt kapcsolattartó', sub: 'support_contact_person', test: v => v.boolean_value === true },
]
const PRESET_BY_KEY = new Map(CONDITION_PRESETS.map(p => [p.key, p]))

export type SortKey = 'uj' | 'hatarido' | 'cim'
export const SORT_LABEL_HU: Record<SortKey, string> = { uj: 'Feltöltés ideje (legújabb elöl)', hatarido: 'Határidő (legkorábbi elöl)', cim: 'Cím (ábécérend)' }

export interface OpportunityFilters {
  q: string
  locations: string[]
  schedules: string[]
  remote: boolean
  partTime: boolean
  conditions: string[]
  family: string | null
  sort: SortKey
}

type Params = Record<string, string | string[] | undefined>
const list = (v: string | string[] | undefined) => (Array.isArray(v) ? v : v ? [v] : []).flatMap(x => x.split(',')).map(x => x.trim()).filter(Boolean)

/** URL-paraméterek → szűrők. Ismeretlen értékek csendben kiesnek (nincs injektálható szabad szöveg a szűrőkben). */
export function parseOpportunityFilters(sp: Params, knownFamilies?: Set<string>): OpportunityFilters {
  const q = (Array.isArray(sp.q) ? sp.q[0] : sp.q ?? '').toString().trim().slice(0, 100)
  const uniq = (a: string[]) => [...new Set(a)]
  const fam = (Array.isArray(sp.csalad) ? sp.csalad[0] : sp.csalad) ?? null
  const sort = (Array.isArray(sp.rendezes) ? sp.rendezes[0] : sp.rendezes) as SortKey
  return {
    q,
    locations: uniq(list(sp.hely).filter(x => (LOCATION_OPTIONS as readonly string[]).includes(x))),
    schedules: uniq(list(sp.munkarend).filter(x => (SCHEDULE_OPTIONS as readonly string[]).includes(x))),
    remote: list(sp.tavmunka).includes('1'),
    partTime: list(sp.reszmunkaido).includes('1'),
    conditions: uniq(list(sp.kornyezet).filter(x => PRESET_BY_KEY.has(x))),
    family: fam && (!knownFamilies || knownFamilies.has(fam)) ? fam : null,
    sort: sort === 'hatarido' || sort === 'cim' ? sort : 'uj',
  }
}

export function hasActiveFilters(f: OpportunityFilters): boolean {
  return !!(f.q || f.locations.length || f.schedules.length || f.remote || f.partTime || f.conditions.length || f.family)
}

/** Magyar ékezet- és kisbetű-független egyezés. */
export function normalizeHu(s: string): string {
  return s.toLocaleLowerCase('hu-HU').normalize('NFD').replace(/[\u0300-\u036f]/g, '')
}

interface CriterionResult { label: string; result: Tri }

function evaluate(item: OpportunityCatalogItem, f: OpportunityFilters): CriterionResult[] {
  const out: CriterionResult[] = []
  const cat = (code: string) => item.env[code]?.categorical_value ?? null
  if (f.locations.length) {
    const v = cat('location_type')
    out.push({ label: 'Munkavégzés helye', result: v == null ? 'unknown' : f.locations.includes(v) ? 'yes' : 'no' })
  }
  if (f.remote) {
    const v = cat('location_type')
    out.push({ label: 'Távmunka', result: v == null ? 'unknown' : v === 'remote' || v === 'hybrid' ? 'yes' : 'no' })
  }
  if (f.schedules.length) {
    const v = cat('time_schedule_type')
    out.push({ label: 'Munkarend', result: v == null ? 'unknown' : f.schedules.includes(v) ? 'yes' : 'no' })
  }
  if (f.partTime) {
    const v = item.role?.employmentType ?? null
    out.push({ label: 'Részmunkaidő', result: v == null || v === '' ? 'unknown' : v === 'part_time' ? 'yes' : 'no' })
  }
  for (const key of f.conditions) {
    const p = PRESET_BY_KEY.get(key)!
    const v = item.env[p.sub]
    out.push({ label: p.label, result: v ? (p.test(v) ? 'yes' : 'no') : 'unknown' })
  }
  if (f.family) {
    const v = item.role?.familySlug ?? null
    out.push({ label: 'Munkakörtípus', result: v == null ? 'unknown' : v === f.family ? 'yes' : 'no' })
  }
  return out
}

function matchesText(item: OpportunityCatalogItem, q: string): boolean {
  if (!q) return true
  const hay = normalizeHu([item.title, item.description, item.requirements ?? '', item.role?.title ?? '', item.role?.familyName ?? '', item.role?.summary ?? ''].join(' '))
  return normalizeHu(q).split(/\s+/).filter(Boolean).every(w => hay.includes(w))
}

export interface SearchOutcome {
  /** Minden kiválasztott szempontnak bizonyítottan megfelel */
  matching: OpportunityCatalogItem[]
  /** Egyik szempontnak sem mond ellent, de legalább egyről nincs adat (NEM esik ki) */
  partlyUnknown: { item: OpportunityCatalogItem; missing: string[] }[]
  /** Hány lehetőség nem felelt meg (szöveg vagy ismert, eltérő érték miatt) */
  excludedCount: number
  total: number
}

function sortItems(items: OpportunityCatalogItem[], sort: SortKey): OpportunityCatalogItem[] {
  const s = [...items]
  if (sort === 'cim') s.sort((a, b) => a.title.localeCompare(b.title, 'hu') || a.id.localeCompare(b.id))
  else if (sort === 'hatarido') s.sort((a, b) => (a.validUntil ?? '9999').localeCompare(b.validUntil ?? '9999') || b.createdAt.localeCompare(a.createdAt) || a.id.localeCompare(b.id))
  else s.sort((a, b) => b.createdAt.localeCompare(a.createdAt) || a.id.localeCompare(b.id))
  return s
}

export function searchOpportunities(items: OpportunityCatalogItem[], f: OpportunityFilters): SearchOutcome {
  const matching: OpportunityCatalogItem[] = []
  const partly: { item: OpportunityCatalogItem; missing: string[] }[] = []
  let excluded = 0
  for (const item of items) {
    if (!matchesText(item, f.q)) { excluded++; continue }
    const crit = evaluate(item, f)
    if (crit.some(c => c.result === 'no')) { excluded++; continue }
    const missing = crit.filter(c => c.result === 'unknown').map(c => c.label)
    if (missing.length) partly.push({ item, missing })
    else matching.push(item)
  }
  const order = sortItems([...matching, ...partly.map(p => p.item)], f.sort)
  const pos = new Map(order.map((x, i) => [x.id, i]))
  return {
    matching: matching.sort((a, b) => pos.get(a.id)! - pos.get(b.id)!),
    partlyUnknown: partly.sort((a, b) => pos.get(a.item.id)! - pos.get(b.item.id)!),
    excludedCount: excluded,
    total: items.length,
  }
}

/** Szűrők → URL-paraméterek (visszafelé: űrlap, „szűrő törlése” linkek, lapozás). Az 1. oldal nem kerül az URL-be. */
export function filtersToSearch(f: OpportunityFilters, page = 1): string {
  const p = new URLSearchParams()
  if (f.q) p.set('q', f.q)
  for (const v of f.locations) p.append('hely', v)
  for (const v of f.schedules) p.append('munkarend', v)
  if (f.remote) p.set('tavmunka', '1')
  if (f.partTime) p.set('reszmunkaido', '1')
  for (const v of f.conditions) p.append('kornyezet', v)
  if (f.family) p.set('csalad', f.family)
  if (f.sort !== 'uj') p.set('rendezes', f.sort)
  if (Number.isInteger(page) && page > 1) p.set('oldal', String(page))
  const s = p.toString()
  return s ? `?${s}` : ''
}

// ─── lapozás (W3/F32) ──────────────────────────────────────────────────────────────────────────────────────────────────
// A sorrend stabil (a választott semleges szempont + azonosító mint döntő), ezért ugyanaz a szűrés ugyanazt a lapot adja;
// a lap sorszáma az URL-ben van (?oldal=), így megosztható, és a böngésző „vissza” gombja is működik.
// A „minden szempontnak megfelel” csoport mindig a „nincs adat” csoport előtt áll; a lapozás a kettő együttes listáján fut.

export const PAGE_SIZE = 20
export const MAX_PAGE = 10_000

export function parsePage(sp: Params): number {
  const raw = Array.isArray(sp.oldal) ? sp.oldal[0] : sp.oldal
  if (typeof raw !== 'string' || !/^\d{1,5}$/.test(raw)) return 1
  const n = Number(raw)
  return n >= 1 && n <= MAX_PAGE ? n : 1
}

export interface PagedOutcome {
  matching: OpportunityCatalogItem[]
  partlyUnknown: { item: OpportunityCatalogItem; missing: string[] }[]
  /** a ténylegesen megjelenített lap (túl nagy kérésnél az utolsó) */
  page: number
  pageCount: number
  /** a két csoport együttes elemszáma */
  shownTotal: number
  /** 1-től számozott első és utolsó elem ezen a lapon (0, ha nincs találat) */
  from: number
  to: number
}

export function paginateOutcome(o: SearchOutcome, page: number, size = PAGE_SIZE): PagedOutcome {
  const total = o.matching.length + o.partlyUnknown.length
  const pageCount = Math.max(1, Math.ceil(total / size))
  const p = Math.min(Math.max(1, Math.floor(page) || 1), pageCount)
  const start = (p - 1) * size, end = Math.min(total, start + size)
  const m = o.matching.length
  return {
    matching: o.matching.slice(Math.min(start, m), Math.min(end, m)),
    partlyUnknown: o.partlyUnknown.slice(Math.max(0, start - m), Math.max(0, end - m)),
    page: p, pageCount, shownTotal: total, from: total ? start + 1 : 0, to: end,
  }
}

// ─── értékek leírása, aktualitás, hiányzó információ, kérdések ─────────────────────────────────────────────────────────

export function describeEnvValue(sub: VkmmSubDimension, v: PublicEnvValue): string | null {
  switch (sub.value_type) {
    case 'ordinal': return v.ordinal_value == null ? null : sub.ordinal_labels?.find(l => l.v === v.ordinal_value)?.label ?? String(v.ordinal_value)
    case 'categorical': return v.categorical_value == null ? null : sub.categorical_labels?.[v.categorical_value] ?? v.categorical_value
    case 'boolean': return v.boolean_value == null ? null : v.boolean_value ? 'Igen' : 'Nem'
    case 'frequency': return v.frequency_value == null ? null : sub.frequency_labels?.[v.frequency_value] ?? v.frequency_value
  }
}

export const DATA_SOURCE_LABEL_HU: Record<string, string> = {
  CONFIRMED: 'A munkáltató megerősítette',
  SELF_REPORTED: 'A munkáltató adta meg',
}

export const STALE_AFTER_DAYS = 180

export interface Freshness { lastUpdated: string; lastReviewed: string | null; stale: boolean }

/** Adat aktualitása: a lehetőség, a munkakör és a környezeti értékek legutóbbi módosítása (nem csak a hirdetésé). */
export function freshnessOf(item: OpportunityCatalogItem, now: Date = new Date()): Freshness {
  const dates = [item.updatedAt, item.role?.updatedAt, ...Object.values(item.env).map(v => v.updated_at)].filter(Boolean) as string[]
  const lastUpdated = dates.sort().at(-1) ?? item.createdAt
  const reviewed = Object.values(item.env).map(v => v.last_reviewed_at).filter(Boolean) as string[]
  const lastReviewed = reviewed.sort().at(-1) ?? null
  const ageDays = (now.getTime() - new Date(lastUpdated).getTime()) / 86_400_000
  return { lastUpdated, lastReviewed, stale: ageDays > STALE_AFTER_DAYS }
}

export function formatDateHu(iso: string | null | undefined): string {
  if (!iso) return '–'
  const d = new Date(iso)
  if (Number.isNaN(d.getTime())) return iso
  return `${d.getUTCFullYear()}. ${String(d.getUTCMonth() + 1).padStart(2, '0')}. ${String(d.getUTCDate()).padStart(2, '0')}.`
}

export interface MissingInfo {
  /** A munkáltató jelezte: nem tudják / helyzettől függ */
  employerMarked: { code: string; name: string; reason: EmployerUnknownReason }[]
  /** Egyáltalán nincs adat */
  noData: { code: string; name: string }[]
  withValue: number
  total: number
}

export function missingInfoOf(item: OpportunityCatalogItem, subDimensions: VkmmSubDimension[]): MissingInfo {
  const active = subDimensions.filter(s => s.is_active)
  const employerMarked: MissingInfo['employerMarked'] = []
  const noData: MissingInfo['noData'] = []
  let withValue = 0
  for (const s of active) {
    const v = item.env[s.code]
    if (v && describeEnvValue(s, v) != null) { withValue++; continue }
    const u = item.unknowns[s.code]
    if (u) employerMarked.push({ code: s.code, name: s.name_user_hu, reason: u })
    else noData.push({ code: s.code, name: s.name_user_hu })
  }
  return { employerMarked, noData, withValue, total: active.length }
}

/** A szűrési szempontokhoz tartozó, gyakran fontos körülmények: ezekre vonatkozó hiány elöl. */
const KEY_SUBS = ['location_type', 'time_schedule_type', ...CONDITION_PRESETS.map(p => p.sub)]

/** Tisztázandó kérdések a munkáltató felé: a hiányzó / „helyzettől függ” kulcskörülmények munkáltatói kérdései. */
export function clarifyingQuestionsOf(item: OpportunityCatalogItem, subDimensions: VkmmSubDimension[], limit = 6): string[] {
  const subByCode = new Map(subDimensions.map(s => [s.code, s]))
  const out: string[] = []
  const add = (code: string) => { const q = subByCode.get(code)?.employer_question_hu; if (q && !out.includes(q) && out.length < limit) out.push(q) }
  for (const code of Object.keys(item.unknowns)) if (item.unknowns[code] === 'varies') add(code)
  for (const code of KEY_SUBS) if (!item.env[code]) add(code)
  if (!item.role?.employmentType && out.length < limit) out.push('Hány órás a munkaidő (teljes vagy részmunkaidő)?')
  return out
}

/** Összehasonlítás: 2–3 lehetőségazonosító (UUID-forma, ismétlés nélkül). */
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i
export function parseCompareIds(raw: string | string[] | undefined, max = 3): string[] {
  const out: string[] = []
  for (const x of list(raw)) { if (UUID.test(x) && !out.includes(x.toLowerCase())) out.push(x.toLowerCase()); if (out.length === max) break }
  return out
}

/** Az összehasonlító táblázat sorai: a kulcskörülmények, és ha legalább egy lehetőségnél van érték, a többi is. */
export function comparisonRows(items: OpportunityCatalogItem[], subDimensions: VkmmSubDimension[]): { code: string; name: string; cells: { text: string; kind: 'value' | 'employer_unknown' | 'none' }[] }[] {
  const active = subDimensions.filter(s => s.is_active)
  const keyFirst = [...active].sort((a, b) => Number(!KEY_SUBS.includes(a.code)) - Number(!KEY_SUBS.includes(b.code)) || a.display_order - b.display_order)
  return keyFirst
    .filter(s => KEY_SUBS.includes(s.code) || items.some(i => i.env[s.code]))
    .map(s => ({
      code: s.code, name: s.name_user_hu,
      cells: items.map(i => {
        const v = i.env[s.code]; const t = v ? describeEnvValue(s, v) : null
        if (t) return { text: t, kind: 'value' as const }
        const u = i.unknowns[s.code]
        if (u) return { text: u === 'varies' ? 'A munkáltató szerint helyzettől függ' : 'A munkáltató nem tudja megadni', kind: 'employer_unknown' as const }
        return { text: 'Nincs adat', kind: 'none' as const }
      }),
    }))
}
