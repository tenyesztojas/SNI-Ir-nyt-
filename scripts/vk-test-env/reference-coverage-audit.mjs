#!/usr/bin/env node
/**
 * Védett Karrier – referenciaadat-lefedettségi audit (offline, csak olvas; adatbázist, hálózatot nem használ).
 *   node scripts/vk-test-env/reference-coverage-audit.mjs [--dir=.vk-test-env/reference] [--out=<mappa>]
 * Bemenet: vk-reference-data-v1.json (a csomag nincs a repóban) + docs/vedett-karrier/reference/v06-source-mapping.json.
 * Kimenet (alap: <dir>/audit, gitignore-olt): lefedettseg-audit.md, lefedettseg-aldimenzio.csv, lefedettseg-csalad.csv.
 * Bontás: munkakörcsalád, fődimenzió, aldimenzió, forrás, eredet (provenance.kind), és a v0.6 bővítés lehetősége
 * kategóriánként (1 közvetlen · 2 dokumentált transzformáció · 3 szakértői értékelés · 4 nem meghatározható).
 * Értéket, súlyt, jóváhagyást NEM állít elő; a v0.5 állományt nem módosítja. Kilépés: 0 OK, 3 BLOCKED (nincs csomag).
 */
import { readFileSync, writeFileSync, existsSync, mkdirSync } from 'node:fs'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'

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

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) {
  const arg = k => process.argv.find(x => x.startsWith(`--${k}=`))?.split('=').slice(1).join('=')
  const dir = arg('dir') ?? process.env.VK_REFERENCE_DIR ?? '.vk-test-env/reference'
  const file = join(dir, 'vk-reference-data-v1.json')
  if (!existsSync(file)) { console.log(`BLOCKED: hiányzik: ${file} (helyettesítő adatot nem gyártunk)`); process.exit(3) }
  const data = JSON.parse(readFileSync(file, 'utf8').replace(/^\uFEFF/, ''))
  const mapping = JSON.parse(readFileSync(new URL('../../docs/vedett-karrier/reference/v06-source-mapping.json', import.meta.url), 'utf8'))
  const { VKMM_SUB_DIMENSIONS } = await import(new URL('../../lib/vedett-karrier/seed/vkmm-seed.ts', import.meta.url).href)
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
