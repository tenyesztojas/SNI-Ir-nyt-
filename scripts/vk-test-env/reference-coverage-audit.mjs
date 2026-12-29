#!/usr/bin/env node
/**
 * Védett Karrier – referenciaadat-lefedettségi audit (offline, csak olvas; adatbázist, hálózatot nem használ).
 *   node scripts/vk-test-env/reference-coverage-audit.mjs [--dir=.vk-test-env/reference] [--out=<mappa>]       → egy csomag (v0.5)
 *   node scripts/vk-test-env/reference-coverage-audit.mjs --compare [--dir=…] [--v05=<json>] [--v06=<json>] [--out=<mappa>]
 *        → v0.5 → v0.6 lefedettségi jelentés (alap: <dir>/vk-reference-data-v1.json és <dir>/v06-out1/vk-reference-data-v0.6.0.json;
 *          kimenet: <dir>/audit-v05-v06). A valódi csomag megérkezésekor EGY paranccsal fut (a runner F8.4 után hívja).
 * Bemenet: vk-reference-data-v1.json (a csomag nincs a repóban) + docs/vedett-karrier/reference/v06-source-mapping.json.
 * Kimenet (alap: <dir>/audit, gitignore-olt): lefedettseg-audit.md, lefedettseg-aldimenzio.csv, lefedettseg-csalad.csv.
 * Bontás: munkakörcsalád, fődimenzió, aldimenzió, forrás, eredet (provenance.kind), és a v0.6 bővítés lehetősége
 * kategóriánként (1 közvetlen · 2 dokumentált transzformáció · 3 szakértői értékelés · 4 nem meghatározható).
 * Determinisztikus: rendezett kulcsok, nincs rendszeridő, nincs útvonal a kimenetben (csak fájlnév + SHA256). Szintetikus
 * bemenetnél (szintetikus forrás / SZINTETIKUS módszertani jelölés) a kimenet minden fájlja SZINTETIKUS jelölést kap.
 * Értéket, súlyt, jóváhagyást NEM állít elő; a v0.5 állományt nem módosítja. Kilépés: 0 OK, 3 BLOCKED (nincs csomag).
 */
import { readFileSync, writeFileSync, existsSync, mkdirSync } from 'node:fs'
import { join, basename } from 'node:path'
import { pathToFileURL } from 'node:url'
import { createHash } from 'node:crypto'
import { classifyLicense } from './reference-mapping.mjs'

const VALUE_KEYS = { ordinal: 'typical_ordinal', categorical: 'typical_category', boolean: 'typical_boolean', frequency: 'typical_frequency' }
/** jelenlegi eredet → kategória (1–4); a „szakmai következtetés” is szakértői megerősítést igényel */
export const KIND_CAT = { source_direct: 1, source_transformed: 2, professional_inference: 3, expert_validation_required: 3, unknown: 4 }

export function auditPackage(data, mapping, subDims) {
  const SUB = new Map(subDims.map(s => [s.code, s]))
  const hasVal = e => { const s = SUB.get(e.sub_dimension_code); const v = s && e[VALUE_KEYS[s.value_type]]; return !!s && e.status !== 'unknown' && v !== undefined && v !== null && v !== '' }
  const inc = (m, k, f) => { const o = m.get(k) ?? { entries: 0, value: 0, unknown: 0, kinds: {}, sources: {} }; f(o); m.set(k, o) }
  const fam = new Map(), dim = new Map(), sub = new Map(), src = new Map(), kind = {}
  const potential = { 1: 0, 2: 0, 3: 0, 4: 0, unmapped: 0 }
  const unknownSubs = new Set()
  for (const f of data.job_family_env_profile ?? []) for (const e of f.entries ?? []) {
    const s = SUB.get(e.sub_dimension_code), v = hasVal(e), k = e.provenance?.kind ?? 'unknown', sid = e.provenance?.source_id ?? '(nincs)'
    if (!s) unknownSubs.add(e.sub_dimension_code)
    const upd = o => { o.entries++; v ? o.value++ : o.unknown++; o.kinds[k] = (o.kinds[k] ?? 0) + 1; if (v) o.sources[sid] = (o.sources[sid] ?? 0) + 1 }
    inc(fam, f.job_family_slug, upd); inc(dim, s?.dimension_code ?? '(ismeretlen)', upd); inc(sub, e.sub_dimension_code, upd); inc(src, v ? sid : '(érték nélkül)', upd)
    kind[k] = (kind[k] ?? 0) + 1
    if (!v) { const m = mapping.sub_dimensions?.[e.sub_dimension_code]; m ? potential[m.cat]++ : potential.unmapped++ }
  }
  const all = [...fam.values()].reduce((a, o) => ({ entries: a.entries + o.entries, value: a.value + o.value, unknown: a.unknown + o.unknown }), { entries: 0, value: 0, unknown: 0 })
  const byCurrentCat = { 1: 0, 2: 0, 3: 0, 4: 0 }
  for (const [k, n] of Object.entries(kind)) byCurrentCat[KIND_CAT[k] ?? 4] += n
  return { dataset: data.dataset, totals: all, families: fam, dimensions: dim, subDimensions: sub, sources: src, kinds: kind, byCurrentCat, potential, unknownSubs: [...unknownSubs] }
}

const pct = (a, b) => b ? `${(100 * a / b).toFixed(1)}%` : '–'
const csvCell = v => { const s = String(v ?? ''); return /[",;\n\r]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s }
const toCsv = rows => '\uFEFF' + rows.map(r => r.map(csvCell).join(';')).join('\r\n') + '\r\n'

export function renderReport(a, mapping, subDims) {
  const SUB = new Map(subDims.map(s => [s.code, s]))
  const L = [`# Referenciaadat-lefedettségi audit – ${a.dataset?.id} ${a.dataset?.version}`, '',
    'Offline, csak olvasó elemzés. Értéket, súlyt, szakmai jóváhagyást nem állít elő; a v0.5 állomány változatlan.', '',
    `Összesen: ${a.totals.entries} környezeti bejegyzés · értékkel: ${a.totals.value} (${pct(a.totals.value, a.totals.entries)}) · ismeretlen: ${a.totals.unknown}`, '',
    '## Jelenlegi eredet (provenance.kind) és kategória', '', '| Eredet | Bejegyzés | Kategória |', '|---|---|---|',
    ...Object.entries(a.kinds).map(([k, n]) => `| ${k} | ${n} | ${KIND_CAT[k] ?? 4} – ${mapping.categories[KIND_CAT[k] ?? 4]} |`), '',
    '## Forrásonként (értékkel bíró bejegyzések)', '', '| Forrás | Érték |', '|---|---|',
    ...[...a.sources.entries()].filter(([k]) => k !== '(érték nélkül)').map(([k, o]) => `| ${k} | ${o.value} |`), '',
    '## Munkakörcsaládonként', '', '| Család | Bejegyzés | Érték | Ismeretlen | Lefedettség |', '|---|---|---|---|---|',
    ...[...a.families.entries()].sort((x, y) => y[1].value - x[1].value || x[0].localeCompare(y[0])).map(([k, o]) => `| ${k} | ${o.entries} | ${o.value} | ${o.unknown} | ${pct(o.value, o.entries)} |`), '',
    '## Fődimenziónként', '', '| Fődimenzió | Bejegyzés | Érték | Lefedettség |', '|---|---|---|---|',
    ...[...a.dimensions.entries()].map(([k, o]) => `| ${k} | ${o.entries} | ${o.value} | ${pct(o.value, o.entries)} |`), '',
    '## Aldimenziónként és a v0.6 bővítés lehetősége', '',
    '| Aldimenzió | Név | Érték/bejegyzés | v0.6 kategória | Szóba jöhető forráselem | Indoklás |', '|---|---|---|---|---|---|',
    ...[...a.subDimensions.entries()].map(([k, o]) => { const m = mapping.sub_dimensions?.[k]; return `| ${k} | ${SUB.get(k)?.name_user_hu ?? '?'} | ${o.value}/${o.entries} | ${m ? `${m.cat} – ${mapping.categories[m.cat]}` : 'nincs leképezés'} | ${m?.onet?.join('; ') || '–'} | ${m?.why ?? ''} |` }), '',
    '## A jelenleg ismeretlen bejegyzések v0.6-lehetősége (aldimenzió-leképezés szerint)', '',
    `| Kategória | Ismeretlen bejegyzés |`, '|---|---|',
    ...[1, 2, 3, 4].map(c => `| ${c} – ${mapping.categories[c]} | ${a.potential[c]} |`), `| leképezés nélkül | ${a.potential.unmapped} |`, '',
    'Megjegyzés: a 2. kategória csak akkor tölthető, ha a munkakörcsalád → O*NET-SOC megfeleltetés és a skálatranszformáció dokumentált,',
    'reprodukálható és szakmailag jóváhagyott; addig minden ilyen érték „unvalidated” marad. A 4. kategória foglalkozási szinten nem',
    'határozható meg megbízhatóan: ezt a munkáltató adja meg (munkakör-adatlap). A leképezés maga is tervezet (v06-source-mapping.json).',
  ]
  if (a.unknownSubs.length) L.push('', `FIGYELEM: a csomagban ismeretlen aldimenziókód: ${a.unknownSubs.join(', ')}`)
  return L.join('\n') + '\n'
}

// ─── v0.5 → v0.6 összehasonlítás ─────────────────────────────────────────────────────────────────────────────────
/** Szintetikus-e a csomag: szintetikus licencosztályú forrás vagy SZINTETIKUS módszertani jelölés. */
export function isSynthetic(data) {
  return /SZINTETIKUS|\bSZINT\b|synthetic/i.test(data?.dataset?.methodology_ref ?? '')
    || (data?.dataset?.sources ?? []).some(s => classifyLicense(s.license, s.source_id) === 'synthetic')
}
const sortObj = o => Object.fromEntries(Object.entries(o).sort(([a], [b]) => a.localeCompare(b)))
const ratio = (a, b) => (b ? Math.round(1000 * a / b) / 10 : null)

/** Tiszta függvény: két csomag → determinisztikus összehasonlítás (bejegyzésszintű átmenetekkel). */
export function compareCoverage(v05, v06, mapping, subDims, { files = {} } = {}) {
  const SUB = new Map(subDims.map(s => [s.code, s]))
  const hasVal = e => { const s = SUB.get(e.sub_dimension_code); const v = s && e[VALUE_KEYS[s.value_type]]; return !!s && e.status !== 'unknown' && v !== undefined && v !== null && v !== '' }
  const valOf = e => { const s = SUB.get(e.sub_dimension_code); return s ? e[VALUE_KEYS[s.value_type]] : undefined }
  const index = d => { const m = new Map(); for (const f of d.job_family_env_profile ?? []) for (const e of f.entries ?? []) m.set(`${f.job_family_slug}|${e.sub_dimension_code}`, e); return m }
  const A = index(v05), B = index(v06)
  const keys = [...new Set([...A.keys(), ...B.keys()])].sort()
  const tr = { unknown_to_value: 0, value_kept: 0, value_changed: 0, value_to_unknown: 0, unknown_kept: 0, new_value: 0, new_unknown: 0, removed: 0 }
  const fam = {}, sub = {}, dim = {}, warnings = []
  const bump = (m, k, which, v) => { const o = (m[k] ??= { v05_entries: 0, v05_value: 0, v06_entries: 0, v06_value: 0 }); o[`${which}_entries`]++; if (v) o[`${which}_value`]++ }
  for (const k of keys) {
    const [family, code] = k.split('|'), a = A.get(k), b = B.get(k), d = SUB.get(code)?.dimension_code ?? '(ismeretlen)'
    if (a) { const v = hasVal(a); bump(fam, family, 'v05', v); bump(sub, code, 'v05', v); bump(dim, d, 'v05', v) }
    if (b) { const v = hasVal(b); bump(fam, family, 'v06', v); bump(sub, code, 'v06', v); bump(dim, d, 'v06', v) }
    if (a && !b) { tr.removed++; warnings.push(`eltűnt bejegyzés: ${k}`); continue }
    if (!a) { hasVal(b) ? tr.new_value++ : tr.new_unknown++; continue }
    const va = hasVal(a), vb = hasVal(b)
    if (!va && vb) tr.unknown_to_value++
    else if (!va && !vb) tr.unknown_kept++
    else if (va && !vb) { tr.value_to_unknown++; warnings.push(`értékvesztés (v0.5 érték → v0.6 ismeretlen): ${k}`) }
    else if (JSON.stringify(valOf(a)) === JSON.stringify(valOf(b))) tr.value_kept++
    else { tr.value_changed++; warnings.push(`megváltozott érték: ${k} (${JSON.stringify(valOf(a))} → ${JSON.stringify(valOf(b))})`) }
  }
  const tot = m => [...m.values()].reduce((o, e) => { o.entries++; if (hasVal(e)) o.value++; else o.unknown++; return o }, { entries: 0, value: 0, unknown: 0 })
  const t05 = tot(A), t06 = tot(B)
  const kinds = (m, onlyValue) => { const o = {}; for (const e of m.values()) if (!onlyValue || hasVal(e)) { const k = e.provenance?.kind ?? 'unknown'; o[k] = (o[k] ?? 0) + 1 } return sortObj(o) }
  const vstat = m => { const o = {}; for (const e of m.values()) { const k = e.provenance?.validation_status ?? 'n/a'; o[k] = (o[k] ?? 0) + 1 } return sortObj(o) }
  const mapSec = v06.job_family_occupation_mapping ?? []
  const mapRep = { present: Array.isArray(v06.job_family_occupation_mapping), families: mapSec.length, by_basis: {}, alternatives_assessed: 0, alternatives_not_assessed: 0, alternatives_total: 0, primary_uncertainty: {} }
  for (const m of mapSec) {
    mapRep.by_basis[m.basis] = (mapRep.by_basis[m.basis] ?? 0) + 1
    m.alternatives_status === 'assessed' ? mapRep.alternatives_assessed++ : mapRep.alternatives_not_assessed++
    mapRep.alternatives_total += (m.alternatives ?? []).length
    mapRep.primary_uncertainty[m.primary_uncertainty] = (mapRep.primary_uncertainty[m.primary_uncertainty] ?? 0) + 1
  }
  mapRep.by_basis = sortObj(mapRep.by_basis); mapRep.primary_uncertainty = sortObj(mapRep.primary_uncertainty)
  const potential = { 1: 0, 2: 0, 3: 0, 4: 0, unmapped: 0 }
  for (const e of B.values()) if (!hasVal(e)) { const m = mapping.sub_dimensions?.[e.sub_dimension_code]; m ? potential[m.cat]++ : potential.unmapped++ }
  const synthetic = isSynthetic(v05) || isSynthetic(v06)
  const withPct = o => sortObj(Object.fromEntries(Object.entries(o).map(([k, x]) => [k, { ...x, v05_coverage_pct: ratio(x.v05_value, x.v05_entries), v06_coverage_pct: ratio(x.v06_value, x.v06_entries), delta_value: x.v06_value - x.v05_value }])))
  return {
    report: 'vk-reference-coverage-v05-v06/1', synthetic, real_reference_data: !synthetic,
    status_hu: synthetic ? 'SZINTETIKUS – nem valódi referenciaadat; a valódi v0.6 lefedettségi jelentést NEM helyettesíti' : 'valódi csomagokból – NEM VALIDÁLT (szakértői validáció szükséges)',
    inputs: { v05: { file: files.v05?.name ?? null, sha256: files.v05?.sha256 ?? null, dataset: `${v05.dataset?.id} ${v05.dataset?.version}`, synthetic: isSynthetic(v05) },
              v06: { file: files.v06?.name ?? null, sha256: files.v06?.sha256 ?? null, dataset: `${v06.dataset?.id} ${v06.dataset?.version}`, synthetic: isSynthetic(v06) } },
    totals: { v05: { ...t05, coverage_pct: ratio(t05.value, t05.entries) }, v06: { ...t06, coverage_pct: ratio(t06.value, t06.entries) }, delta_value: t06.value - t05.value },
    transitions: tr, kinds: { v05: kinds(A, false), v06: kinds(B, false), v06_values: kinds(B, true) }, validation_status: { v05: vstat(A), v06: vstat(B) },
    families: withPct(fam), dimensions: withPct(dim), sub_dimensions: withPct(sub), occupation_mapping: mapRep, v06_unknown_potential: potential,
    sources: { v05: (v05.dataset?.sources ?? []).map(s => ({ source_id: s.source_id, class: classifyLicense(s.license, s.source_id) })).sort((a, b) => a.source_id.localeCompare(b.source_id)),
               v06: (v06.dataset?.sources ?? []).map(s => ({ source_id: s.source_id, class: classifyLicense(s.license, s.source_id) })).sort((a, b) => a.source_id.localeCompare(b.source_id)) },
    warnings: warnings.sort(),
  }
}

export function renderCompare(c, mapping, subDims) {
  const SUB = new Map(subDims.map(s => [s.code, s]))
  const p = x => (x === null ? '–' : `${x}%`)
  const banner = c.synthetic ? ['> **SZINTETIKUS BEMENET – NEM VALÓDI REFERENCIAADAT.** Ez a jelentés a pipeline és az audit működését igazolja;', '> a valódi v0.5 → v0.6 lefedettségi jelentést NEM helyettesíti.', ''] : []
  const t = c.transitions
  return [`# Referenciaadat-lefedettség v0.5 → v0.6${c.synthetic ? ' (SZINTETIKUS)' : ''}`, '', ...banner,
    `Állapot: ${c.status_hu}. Offline, determinisztikus összehasonlítás; értéket, súlyt, szakmai jóváhagyást nem állít elő.`, '',
    `Bemenet: v0.5 = ${c.inputs.v05.file ?? '–'} (${c.inputs.v05.dataset}, SHA256 \`${c.inputs.v05.sha256 ?? '–'}\`) · v0.6 = ${c.inputs.v06.file ?? '–'} (${c.inputs.v06.dataset}, SHA256 \`${c.inputs.v06.sha256 ?? '–'}\`)`, '',
    '## Összesítés', '', '| | Bejegyzés | Értékkel | Ismeretlen | Lefedettség |', '|---|---|---|---|---|',
    `| v0.5 | ${c.totals.v05.entries} | ${c.totals.v05.value} | ${c.totals.v05.unknown} | ${p(c.totals.v05.coverage_pct)} |`,
    `| v0.6 | ${c.totals.v06.entries} | ${c.totals.v06.value} | ${c.totals.v06.unknown} | ${p(c.totals.v06.coverage_pct)} |`, '',
    '## Bejegyzésszintű átmenetek', '',
    `ismeretlen → érték: ${t.unknown_to_value} · érték megmaradt: ${t.value_kept} · érték megváltozott: ${t.value_changed} · érték → ismeretlen: ${t.value_to_unknown} · ismeretlen maradt: ${t.unknown_kept} · új értékkel: ${t.new_value} · új ismeretlen: ${t.new_unknown} · eltűnt: ${t.removed}`, '',
    `Eredet (v0.6 értékek): ${Object.entries(c.kinds.v06_values).map(([k, n]) => `${k}: ${n}`).join(' · ') || '–'}`,
    `Validációs állapot (v0.6): ${Object.entries(c.validation_status.v06).map(([k, n]) => `${k}: ${n}`).join(' · ') || '–'}`, '',
    '## Munkakörcsaládonként', '', '| Család | v0.5 érték/bejegyzés | v0.6 érték/bejegyzés | Változás |', '|---|---|---|---|',
    ...Object.entries(c.families).map(([k, o]) => `| ${k} | ${o.v05_value}/${o.v05_entries} (${p(o.v05_coverage_pct)}) | ${o.v06_value}/${o.v06_entries} (${p(o.v06_coverage_pct)}) | ${o.delta_value >= 0 ? '+' : ''}${o.delta_value} |`), '',
    '## Fődimenziónként', '', '| Fődimenzió | v0.5 | v0.6 | Változás |', '|---|---|---|---|',
    ...Object.entries(c.dimensions).map(([k, o]) => `| ${k} | ${o.v05_value}/${o.v05_entries} | ${o.v06_value}/${o.v06_entries} | ${o.delta_value >= 0 ? '+' : ''}${o.delta_value} |`), '',
    '## Aldimenziónként', '', '| Aldimenzió | Név | v0.5 | v0.6 | v0.6 kategória |', '|---|---|---|---|---|',
    ...Object.entries(c.sub_dimensions).map(([k, o]) => `| ${k} | ${SUB.get(k)?.name_user_hu ?? '?'} | ${o.v05_value}/${o.v05_entries} | ${o.v06_value}/${o.v06_entries} | ${mapping.sub_dimensions?.[k]?.cat ?? '–'} |`), '',
    '## Foglalkozás-megfeleltetés (v0.6)', '',
    c.occupation_mapping.present
      ? `Családok: ${c.occupation_mapping.families} · alap: ${Object.entries(c.occupation_mapping.by_basis).map(([k, n]) => `${k}: ${n}`).join(' · ')} · alternatívák értékelve: ${c.occupation_mapping.alternatives_assessed} · nem értékelt: ${c.occupation_mapping.alternatives_not_assessed} · alternatív jelölt összesen: ${c.occupation_mapping.alternatives_total} (rangsor nélkül)`
      : 'A v0.6 csomagban nincs megfeleltetés-szakasz (régebbi pipeline).', '',
    '## A v0.6-ban ismeretlen bejegyzések további lehetősége', '', '| Kategória | Bejegyzés |', '|---|---|',
    ...[1, 2, 3, 4].map(k => `| ${k} – ${mapping.categories[k]} | ${c.v06_unknown_potential[k]} |`), `| leképezés nélkül | ${c.v06_unknown_potential.unmapped} |`, '',
    '## Figyelmeztetések', '', ...(c.warnings.length ? c.warnings.map(w => `- ${w}`) : ['- nincs']), '',
    'Ismeretlen ≠ alkalmatlanság; a lefedettségi arány nem minőségi mérőszám. Minden új v0.6 érték „unvalidated”.', ''].join('\n')
}

export function compareFiles(c) {
  const fam = [['csalad', 'v05_ertek', 'v05_bejegyzes', 'v06_ertek', 'v06_bejegyzes', 'valtozas', 'szintetikus'], ...Object.entries(c.families).map(([k, o]) => [k, o.v05_value, o.v05_entries, o.v06_value, o.v06_entries, o.delta_value, c.synthetic ? 'IGEN' : 'nem'])]
  const sub = [['aldimenzio', 'v05_ertek', 'v05_bejegyzes', 'v06_ertek', 'v06_bejegyzes', 'valtozas', 'szintetikus'], ...Object.entries(c.sub_dimensions).map(([k, o]) => [k, o.v05_value, o.v05_entries, o.v06_value, o.v06_entries, o.delta_value, c.synthetic ? 'IGEN' : 'nem'])]
  return { fam: toCsv(fam), sub: toCsv(sub) }
}
const canon = v => Array.isArray(v) ? v.map(canon) : v && typeof v === 'object' ? Object.fromEntries(Object.keys(v).sort().map(k => [k, canon(v[k])])) : v

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) {
  const arg = k => process.argv.find(x => x.startsWith(`--${k}=`))?.split('=').slice(1).join('=')
  const dir = arg('dir') ?? process.env.VK_REFERENCE_DIR ?? '.vk-test-env/reference'
  const mapping = JSON.parse(readFileSync(new URL('../../docs/vedett-karrier/reference/v06-source-mapping.json', import.meta.url), 'utf8'))
  const { VKMM_SUB_DIMENSIONS } = await import(new URL('../../lib/vedett-karrier/seed/vkmm-seed.ts', import.meta.url).href)
  if (process.argv.includes('--compare')) {
    const f05 = arg('v05') ?? join(dir, 'vk-reference-data-v1.json'), f06 = arg('v06') ?? join(dir, 'v06-out1', 'vk-reference-data-v0.6.0.json')
    const miss = [[f05, 'v0.5 csomag (privát tulajdonosi forrás)'], [f06, 'v0.6 csomag (a runner F8.4 lépése állítja elő: v0.5 + O*NET 31.0)']].filter(([f]) => !existsSync(f))
    if (miss.length) { console.log(`BLOCKED: hiányzik: ${miss.map(([f, w]) => `${f} – ${w}`).join(' | ')} (helyettesítő adatot nem gyártunk)`); process.exit(3) }
    const load = f => { const buf = readFileSync(f); return { data: JSON.parse(buf.toString('utf8').replace(/^\uFEFF/, '')), name: basename(f), sha256: createHash('sha256').update(buf).digest('hex') } }
    const a = load(f05), b = load(f06)
    const c = compareCoverage(a.data, b.data, mapping, VKMM_SUB_DIMENSIONS, { files: { v05: a, v06: b } })
    const out = arg('out') ?? join(dir, 'audit-v05-v06'); mkdirSync(out, { recursive: true })
    const { fam, sub } = compareFiles(c)
    const w = { 'lefedettseg-v05-v06.json': JSON.stringify(canon(c), null, 2) + '\n', 'lefedettseg-v05-v06.md': renderCompare(c, mapping, VKMM_SUB_DIMENSIONS),
      'lefedettseg-v05-v06-csalad.csv': fam, 'lefedettseg-v05-v06-aldimenzio.csv': sub }
    for (const [n, x] of Object.entries(w)) writeFileSync(join(out, n), x)
    writeFileSync(join(out, 'SHA256SUMS'), Object.keys(w).sort().map(n => `${createHash('sha256').update(w[n]).digest('hex')}  ${n}`).join('\n') + '\n')
    console.log(`${c.synthetic ? 'SZINTETIKUS ' : ''}LEFEDETTSÉG v0.5→v0.6: OK: ${out} · v0.5 ${c.totals.v05.value}/${c.totals.v05.entries} → v0.6 ${c.totals.v06.value}/${c.totals.v06.entries} · ismeretlen→érték ${c.transitions.unknown_to_value} · figyelmeztetés ${c.warnings.length}${c.synthetic ? ' · NEM VALÓDI REFERENCIAADAT' : ''}`)
    process.exit(0)
  }
  const file = join(dir, 'vk-reference-data-v1.json')
  if (!existsSync(file)) { console.log(`BLOCKED: hiányzik: ${file} (helyettesítő adatot nem gyártunk)`); process.exit(3) }
  const data = JSON.parse(readFileSync(file, 'utf8').replace(/^\uFEFF/, ''))
  const a = auditPackage(data, mapping, VKMM_SUB_DIMENSIONS)
  const out = arg('out') ?? join(dir, 'audit'); mkdirSync(out, { recursive: true })
  writeFileSync(join(out, 'lefedettseg-audit.md'), renderReport(a, mapping, VKMM_SUB_DIMENSIONS))
  const SUB = new Map(VKMM_SUB_DIMENSIONS.map(s => [s.code, s]))
  writeFileSync(join(out, 'lefedettseg-aldimenzio.csv'), toCsv([['aldimenzio', 'fodimenzio', 'nev', 'bejegyzes', 'ertek', 'ismeretlen', 'v06_kategoria', 'forraselem', 'indoklas'],
    ...[...a.subDimensions.entries()].map(([k, o]) => { const m = mapping.sub_dimensions?.[k]; return [k, SUB.get(k)?.dimension_code ?? '', SUB.get(k)?.name_user_hu ?? '', o.entries, o.value, o.unknown, m?.cat ?? '', m?.onet?.join(' | ') ?? '', m?.why ?? ''] })]))
  writeFileSync(join(out, 'lefedettseg-csalad.csv'), toCsv([['csalad', 'bejegyzes', 'ertek', 'ismeretlen', 'eredet'],
    ...[...a.families.entries()].map(([k, o]) => [k, o.entries, o.value, o.unknown, JSON.stringify(o.kinds)])]))
  console.log(`OK: ${out} · ${a.totals.entries} bejegyzés, ${a.totals.value} értékkel · v0.6-lehetőség az ismeretlenekre: 2. kat. ${a.potential[2]}, 3. kat. ${a.potential[3]}, 4. kat. ${a.potential[4]}`)
}
