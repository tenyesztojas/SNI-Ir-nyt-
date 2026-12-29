#!/usr/bin/env node
/**
 * Védett Karrier – referenciaadat v0.6 pipeline (F8). Determinisztikus, adatbázist NEM érint.
 *
 *   node scripts/vk-test-env/reference-pipeline-v06.mjs --base=<v0.5.json> --onet-dir=<O*NET 31.0 txt mappa>
 *        --crosswalk=<családok→SOC json | from-base> --version=0.6.0 --date=YYYY-MM-DD --out=<mappa>
 *        [--onet-version=31.0] [--expect-manifest=<forrás-sha256 lista>] [--onet-zip=<db_31_0_text.zip>] [--onet-provenance=<json>]
 *   node scripts/vk-test-env/reference-pipeline-v06.mjs --resolve-sources [--base=… | --base-zip=…] [--onet-dir=…] [--onet-zip=…]
 *        [--crosswalk=…] [--expect-manifest=…] [--report=<json>]   → csak forrásfeloldás (0 READY · 3 BLOCKED · 1 FAIL)
 *
 * Minden futás a végső forrásfeloldással kezd (reference-sources.mjs: hash, forráskövetés, licencjelölés, séma);
 * hiányzó forrásnál pontos, tulajdonosnak érthető BLOCKED okkal áll meg (kilépési kód 3), csomag nem készül.
 * Megfeleltetés: fő O*NET-SOC/ISCO-08 jelölt + rangsor nélküli alternatív jelöltek indoklással és bizonytalansággal
 * (reference-mapping.mjs; a csomag job_family_occupation_mapping szakasza). Értéket csak a fő O*NET-SOC jelölt ad.
 *
 * Bemenet: a v0.5 csomag (nincs a repóban), az O*NET 31.0 „Work Context.txt” és „Abilities.txt” (tab-elválasztott),
 * a családok→foglalkozáskódok megfeleltetése. Módszertan: docs/vedett-karrier/reference/v06-methodology.json.
 * Kimenet: importálható JSON (reference-import.schema.json), szakértői validációs CSV, forrás- és transzformációs
 * jegyzék, változás-, adatminőségi/lefedettségi/bizonytalansági jelentés, import- és visszaállítási útmutató, SHA256-lista.
 *
 * Tilos (kódban kikényszerítve): kitalált elemazonosító (csak a forrásfájlban ténylegesen szereplő név → ID),
 * hiányzó érték 0-val pótlása, átlagolás (medián/módusz, szórásküszöbbel), meglévő validált érték felülírása,
 * automatikus szakértői jóváhagyás (minden új érték validation_status = unvalidated), összesített pontszám.
 */
import { readFileSync, writeFileSync, mkdirSync, existsSync } from 'node:fs'
import { createHash } from 'node:crypto'
import { join, basename } from 'node:path'
import { pathToFileURL } from 'node:url'
import { repoRootFrom } from './lib/paths.mjs'
import { normalizeCrosswalk, mappingSection, validateMappingSection, reviewSourceValue, mappingIndex, licenseIndex, licenseAllowsRaw, MappingError } from './reference-mapping.mjs'
import { resolveSources, resolveSummary } from './reference-sources.mjs'

export const PIPELINE_VERSION = '0.6.0-pipeline.3'   // .3: F25.1 – stabil Element ID + teljes forrás-előellenőrzés
export const sha256 = b => createHash('sha256').update(b).digest('hex')
export class PipelineError extends Error { constructor(code, msg) { super(`${code}: ${msg}`); this.code = code } }

/** Kanonikus JSON: rendezett kulcsok → bájtszinten determinisztikus kimenet. */
export function canonical(v) {
  if (Array.isArray(v)) return `[${v.map(canonical).join(',')}]`
  if (v && typeof v === 'object') return `{${Object.keys(v).sort().filter(k => v[k] !== undefined).map(k => `${JSON.stringify(k)}:${canonical(v[k])}`).join(',')}}`
  return JSON.stringify(v)
}
const pretty = v => JSON.stringify(JSON.parse(canonical(v)), null, 2) + '\n'

/** O*NET tab-elválasztott tábla. Kötelező oszlopok ellenőrzése (sémaellenőrzés). */
export const ONET_COLUMNS = ['O*NET-SOC Code', 'Element ID', 'Element Name', 'Scale ID', 'Data Value', 'Recommend Suppress']
export function parseOnetTable(text, label = 'onet') {
  const lines = text.replace(/^\uFEFF/, '').split(/\r?\n/).filter(l => l.length)
  if (!lines.length) throw new PipelineError('SCHEMA', `${label}: üres fájl`)
  const head = lines[0].split('\t')
  for (const c of ONET_COLUMNS) if (!head.includes(c)) throw new PipelineError('SCHEMA', `${label}: hiányzó oszlop: ${c}`)
  const ix = Object.fromEntries(head.map((h, i) => [h, i]))
  return lines.slice(1).map((l, n) => {
    const f = l.split('\t')
    const v = Number(f[ix['Data Value']])
    if (!Number.isFinite(v)) throw new PipelineError('SCHEMA', `${label}: ${n + 2}. sor: nem szám Data Value`)
    return { soc: f[ix['O*NET-SOC Code']], id: f[ix['Element ID']], name: f[ix['Element Name']], scale: f[ix['Scale ID']],
      category: ix.Category !== undefined ? f[ix.Category] : 'n/a', value: v, suppress: (f[ix['Recommend Suppress']] ?? '').trim() === 'Y' }
  })
}

/**
 * Elem feloldása a forrásfájlból. F25.1: elsődlegesen a STABIL O*NET Element ID (spec.id) azonosít; a fájlbeli név és a skála
 * egyezését is megköveteljük (névváltozás → ELEMENT_NAME_MISMATCH, nem csendes közelítés). Azonosító nélküli (régi) hívásnál
 * a név alapján old fel – hiány vagy többértelműség → hiba (nincs kitalált ID).
 */
export function resolveElement(rows, nameOrSpec, scaleArg) {
  const spec = typeof nameOrSpec === 'object' ? nameOrSpec : { name: nameOrSpec, scale: scaleArg }
  const { name, scale } = spec
  if (spec.id) {
    const hit = rows.filter(r => r.id === spec.id && r.scale === scale)
    if (!hit.length) throw new PipelineError('ELEMENT_NOT_FOUND', `${spec.id} (${scale}) nincs a forrásfájlban ('${name}')`)
    const found = [...new Set(hit.map(r => r.name))]
    if (found.length !== 1 || found[0] !== name) throw new PipelineError('ELEMENT_NAME_MISMATCH', `${spec.id} (${scale}): a forrásban '${found.join(' | ')}', a módszertan '${name}'-t vár`)
    return spec.id
  }
  const ids = [...new Set(rows.filter(r => r.name === name && r.scale === scale).map(r => r.id))]
  if (ids.length === 0) throw new PipelineError('ELEMENT_NOT_FOUND', `'${name}' (${scale}) nincs a forrásfájlban`)
  if (ids.length > 1) throw new PipelineError('ELEMENT_AMBIGUOUS', `'${name}' (${scale}) több azonosítóval: ${ids.join(', ')}`)
  return ids[0]
}

/** Work Context Categories.txt (horgonyleírások): Element ID, Scale ID, Category, Category Description. */
export function parseOnetCategories(text, label = 'Work Context Categories.txt') {
  const lines = text.replace(/^\uFEFF/, '').split(/\r?\n/).filter(l => l.length)
  if (!lines.length) throw new PipelineError('SCHEMA', `${label}: üres fájl`)
  const head = lines[0].split('\t')
  for (const c of ['Element ID', 'Scale ID', 'Category', 'Category Description']) if (!head.includes(c)) throw new PipelineError('SCHEMA', `${label}: hiányzó oszlop: ${c}`)
  const ix = Object.fromEntries(head.map((h, i) => [h, i]))
  return lines.slice(1).map(l => { const f = l.split('\t'); return { id: f[ix['Element ID']], scale: f[ix['Scale ID']], category: f[ix.Category], description: f[ix['Category Description']] } })
}

/**
 * F25.1 – teljes forráskompatibilitási előellenőrzés: a módszertan MINDEN elemére egyetlen futásban jelenti az összes
 * hiányzó vagy hibás leképezést (azonosító, név, skála, értéktartomány, felhasználható sorok, CX-horgonyok szemantikája).
 * Nem állít elő és nem közelít értéket. { status: 'PASS'|'FAIL', errors: [...], elements: [...] }
 */
export function preflightOnet({ methodology, tables, categories }) {
  const errors = [], elements = []
  const scaleRange = sc => methodology.scales?.[sc]?.range
  const catIndex = new Map((categories ?? []).map(c => [`${c.id}|${c.scale}|${c.category}`, c.description]))
  for (const [code, spec] of Object.entries(methodology.sub_dimensions)) {
    for (const e of spec.elements ?? []) {
      const file = methodology.scales?.[e.scale]?.file ?? (e.scale === 'IM' ? 'abilities' : 'work_context')
      const rows = tables[file] ?? []
      const el = { sub_dimension: code, used: !!spec.transformation, id: e.id ?? null, scale: e.scale, name: e.name, issues: [] }
      const add = (c, msg, extra = {}) => { const er = { code: c, sub_dimension: code, id: e.id ?? null, scale: e.scale, expected_name: e.name, message: msg, ...extra }; errors.push(er); el.issues.push(c) }
      if (!e.id) add('ELEMENT_ID_MISSING', 'a módszertani elemhez nincs stabil O*NET Element ID rögzítve')
      const byId = rows.filter(r => r.id === e.id)
      const hit = byId.filter(r => r.scale === e.scale)
      if (e.id && !byId.length) {
        const sameName = [...new Set(rows.filter(r => r.name === e.name).map(r => r.id))]
        add('ELEMENT_NOT_FOUND', `${e.id} nincs a(z) ${file} fájlban`, sameName.length ? { found_ids_by_name: sameName } : {})
      } else if (e.id && !hit.length) add('SCALE_NOT_FOUND', `${e.id}: nincs ${e.scale} skálájú sor (van: ${[...new Set(byId.map(r => r.scale))].join(', ')})`)
      if (hit.length) {
        const names = [...new Set(hit.map(r => r.name))]
        if (names.length !== 1 || names[0] !== e.name) add('ELEMENT_NAME_MISMATCH', `a forrásban '${names.join(' | ')}'`, { found_name: names.join(' | ') })
        const usable = hit.filter(r => (r.category === 'n/a' || r.category === '' || r.category === undefined) && !r.suppress)
        const rng = scaleRange(e.scale)
        if (!rng) add('SCALE_UNDEFINED', `a módszertan nem rögzíti a(z) ${e.scale} skála tartományát`)
        else {
          const out = usable.filter(r => r.value < rng[0] || r.value > rng[1])
          if (out.length) add('VALUE_OUT_OF_RANGE', `${out.length} érték a [${rng[0]}, ${rng[1]}] tartományon kívül (pl. ${out[0].soc}: ${out[0].value})`)
        }
        if (!usable.length) add('NO_USABLE_ROWS', 'nincs nem-elnyomott, kategória nélküli (n/a) sor')
        el.rows = hit.length; el.usable_rows = usable.length
        if (usable.length) { const vs = usable.map(r => r.value); el.min = Math.min(...vs); el.max = Math.max(...vs) }
      }
      if (e.anchors) {
        if (!categories) add('ANCHORS_SOURCE_MISSING', 'a horgonyok nem ellenőrizhetők: Work Context Categories.txt nincs megadva')
        else for (const [cat, want] of Object.entries(e.anchors)) {
          const got = catIndex.get(`${e.id}|CXP|${cat}`)
          if (got !== want) add('ANCHOR_MISMATCH', `${cat}. kategória: a forrásban '${got ?? 'nincs'}', a módszertan '${want}'-t vár (skálairány/jelentés változhatott)`)
        }
      }
      elements.push(el)
    }
  }
  return { status: errors.length ? 'FAIL' : 'PASS', checked: elements.length, used: elements.filter(x => x.used).length, errors, elements }
}

const band = (v, lo = 1, hi = 5) => Math.min(hi, Math.max(lo, Math.floor(v + 0.5)))
const lowerMedian = a => { const s = [...a].sort((x, y) => x - y); return s[Math.floor((s.length - 1) / 2)] }

/** Egy aldimenzió egy családra: foglalkozásonkénti érték → családszintű javaslat vagy unknown (indokkal). */
export function deriveEntry(code, spec, tr, tables, socs) {
  const els = spec.elements.map(e => {
    const rows = tables[e.scale === 'IM' ? 'abilities' : 'work_context']
    return { ...e, id: resolveElement(rows, e), rows }
  })
  const perSoc = {}
  for (const soc of [...socs].sort()) {
    const vals = {}
    for (const e of els) {
      const r = e.rows.find(x => x.soc === soc && x.id === e.id && x.scale === e.scale && (x.category === 'n/a' || x.category === '' || x.category === undefined))
      if (r && !r.suppress) vals[e.id] = r.value
    }
    if (Object.keys(vals).length === els.length) perSoc[soc] = vals   // részleges elemlefedés → a foglalkozás kimarad
  }
  const used = Object.keys(perSoc)
  const base = { sub_dimension_code: code }
  const prov = (kind, extra) => ({ kind, source_id: 'onet', source_occupation_codes: used.length ? used : [...socs].sort(),
    source_element: els.map(e => `${e.id} ${e.name} [${e.scale}]`).join('; '), source_value: perSoc,
    transformation: spec.transformation, uncertainty: spec.uncertainty ?? tr.default_uncertainty, validation_status: 'unvalidated', ...extra })
  if (!used.length) return { ...base, status: 'unknown', provenance: prov('unknown', { notes: 'no_source_data: nincs nem-elnyomott forrásérték a családhoz rendelt foglalkozásokra' }) }
  const socBand = s => Math.max(...Object.values(perSoc[s]).map(v => band(v)))
  if (tr.target === 'frequency') {
    const opts = used.map(s => tr.table[String(socBand(s))])
    const cnt = {}; for (const o of opts) cnt[o] = (cnt[o] ?? 0) + 1
    const max = Math.max(...Object.values(cnt)); const top = Object.keys(cnt).filter(k => cnt[k] === max).sort()
    if (top.length > 1) return { ...base, status: 'unknown', provenance: prov('unknown', { notes: `ambiguous_across_occupations: holtverseny (${top.join(', ')})` }) }
    return { ...base, status: 'value', typical_frequency: top[0], provenance: prov('source_transformed', { notes: `aggregáció: módusz ${used.length} foglalkozásból` }) }
  }
  const bands = used.map(socBand)
  const spread = Math.max(...bands) - Math.min(...bands)
  if (spread > 1) return { ...base, status: 'unknown', provenance: prov('unknown', { notes: `ambiguous_across_occupations: sávterjedelem ${spread} (> 1) – családszinten nem meghatározható` }) }
  return { ...base, status: 'value', typical_ordinal: lowerMedian(bands), provenance: prov('source_transformed', { notes: `aggregáció: alsó medián ${used.length} foglalkozásból; sávok: ${bands.join(',')}` }) }
}

/** Családok → SOC kódok: explicit megfeleltetés vagy a v0.5 csomag forráskövetéséből (új adatgyűjtés nélkül). */
export function crosswalkFromBase(base) {
  const out = {}
  const add = (slug, codes) => { for (const c of codes ?? []) if (/^\d{2}-\d{4}\.\d{2}$/.test(c)) (out[slug] ??= new Set()).add(c) }
  for (const r of base.job_family_skills ?? []) add(r.job_family_slug, r.provenance?.source_occupation_codes)
  for (const f of base.job_family_env_profile ?? []) for (const e of f.entries ?? []) add(f.job_family_slug, e.provenance?.source_occupation_codes)
  return Object.fromEntries(Object.entries(out).map(([k, v]) => [k, [...v].sort()]))
}

const isReviewed = p => ['internally_reviewed', 'expert_validated', 'rejected'].includes(p?.validation_status)
const valueOf = e => e.typical_ordinal ?? e.typical_category ?? e.typical_boolean ?? e.typical_frequency ?? null

/** Fő transzformáció. Tiszta függvény: ugyanarra a bemenetre bájtazonos kimenet. */
export function buildV06({ base, methodology, mapping, subDims, tables, categories, crosswalk, crosswalkBasis = 'crosswalk_file', crosswalkSources = [], synthetic = false, version, date, onetVersion, sourceFiles = [] }) {
  if (!/^\d+\.\d+\.\d+$/.test(version ?? '')) throw new PipelineError('ARG', '--version=X.Y.Z kötelező')
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date ?? '')) throw new PipelineError('ARG', '--date=YYYY-MM-DD kötelező (determinizmus: nincs rendszeridő)')
  const expected = methodology.sources.onet.expected_version
  if (onetVersion !== expected) throw new PipelineError('SOURCE_VERSION', `O*NET verzió: ${onetVersion} – a módszertan ${expected}-t vár`)
  // F25.1: teljes forrás-előellenőrzés – MINDEN hiányzó/hibás leképezés egyszerre (nem az első hibánál áll meg)
  const pre = preflightOnet({ methodology, tables, categories })
  if (pre.status !== 'PASS') {
    const err = new PipelineError('SOURCE_PREFLIGHT', `${pre.errors.length} forráskompatibilitási hiba ${pre.checked} elemen: ${pre.errors.map(x => `${x.code} ${x.sub_dimension} ${x.id ?? ''} ${x.message}`).join(' ¦ ')}`)
    err.preflight = pre; throw err
  }
  const codes = new Set(subDims.map(s => s.code))
  for (const k of Object.keys(methodology.sub_dimensions)) if (!codes.has(k)) throw new PipelineError('UNKNOWN_DIMENSION', k)
  for (const k of Object.keys(mapping.sub_dimensions)) if (!codes.has(k)) throw new PipelineError('UNKNOWN_DIMENSION', k)
  const sd = new Map(subDims.map(s => [s.code, s]))
  for (const [k, spec] of Object.entries(methodology.sub_dimensions)) {
    if (!spec.transformation) continue
    const tr = methodology.transformations[spec.transformation]
    if (!tr) throw new PipelineError('METHOD', `${k}: ismeretlen transzformáció ${spec.transformation}`)
    const vt = sd.get(k).value_type
    if ((tr.target === 'frequency') !== (vt === 'frequency') || (tr.target.startsWith('ordinal') && vt !== 'ordinal')) throw new PipelineError('INCOMPATIBLE_MODEL', `${k}: ${tr.target} ↔ ${vt}`)
    if (vt === 'ordinal' && (sd.get(k).ordinal_min !== 1 || sd.get(k).ordinal_max !== 5)) throw new PipelineError('SCALE', `${k}: a cél nem 1..5`)
  }
  const classify = code => methodology.sub_dimensions[code]?.cat ?? ({ 1: 1, 2: 3, 3: 3, 4: 4 })[mapping.sub_dimensions[code].cat]
  // megfeleltetés: sémakapu (hibás → MappingError), licencszűrés; értéket KIZÁRÓLAG a fő O*NET-SOC jelölt(ek) adnak
  let cwn
  try { cwn = normalizeCrosswalk(crosswalk, { basis: crosswalkBasis, sources: [...(base.dataset?.sources ?? []), ...crosswalkSources] }) }
  catch (e) { if (e instanceof MappingError) throw new PipelineError('CROSSWALK_SCHEMA', e.message.replace(/^CROSSWALK_SCHEMA: /, '')); throw e }
  const changes = [], conflicts = []
  const families = (base.job_family_env_profile ?? []).map(f => {
    const cwf = cwn.families[f.job_family_slug]
    const socs = cwf?.primary.onet_soc ?? []
    const byCode = new Map((f.entries ?? []).map(e => [e.sub_dimension_code, e]))
    for (const [code, spec] of Object.entries(methodology.sub_dimensions)) {
      if (!spec.transformation) continue
      const old = byCode.get(code)
      if (old && isReviewed(old.provenance)) { changes.push({ family: f.job_family_slug, code, action: 'kept_reviewed' }); continue }
      const neu = socs.length ? deriveEntry(code, spec, methodology.transformations[spec.transformation], tables, socs)
        : { sub_dimension_code: code, status: 'unknown', provenance: { kind: 'unknown', source_id: null, validation_status: 'unvalidated', notes: cwf
          ? 'no_onet_primary: a családnak nincs O*NET-SOC fő jelöltje (csak ISCO-08) – O*NET-értékből nem vezethető le'
          : 'no_crosswalk: a családhoz nincs foglalkozáskód-megfeleltetés' } }
      if (old && old.status === 'value') {
        if (neu.status === 'value' && valueOf(neu) !== valueOf(old)) conflicts.push({ family: f.job_family_slug, code, v05: valueOf(old), v06: valueOf(neu) })
        changes.push({ family: f.job_family_slug, code, action: 'kept_v05_value' }); continue   // létező értéket nem ír felül
      }
      if (neu.status === 'value') { byCode.set(code, neu); changes.push({ family: f.job_family_slug, code, action: 'unknown_to_value' }) }
      else if (!old) byCode.set(code, neu)
      else if (old.status === 'unknown') { byCode.set(code, neu); changes.push({ family: f.job_family_slug, code, action: 'unknown_reason_documented' }) }
    }
    const entries = [...byCode.values()].sort((a, b) => a.sub_dimension_code.localeCompare(b.sub_dimension_code))
    return { job_family_slug: f.job_family_slug, notes_hu: f.notes_hu ?? null, entries }
  }).sort((a, b) => a.job_family_slug.localeCompare(b.job_family_slug))

  // licencszűrés: korlátozott (pl. KSH) vagy ismeretlen licencű forrás nyers értéke nem kerül a kimenetbe
  const lic = licenseIndex(base.dataset?.sources ?? [])
  let stripped = 0
  const scrub = p => {
    if (!p?.source_id || licenseAllowsRaw(lic.get(p.source_id) ?? (p.source_id === 'onet' ? 'open' : 'unknown')) || p.source_value === undefined) return p
    stripped++; const { source_value, ...rest } = p
    return { ...rest, notes: `${p.notes ? p.notes + ' · ' : ''}licenc: a nyers forrásérték nem kerül a csomagba (${lic.get(p.source_id) ?? 'unknown'})` }
  }
  for (const f of families) f.entries = f.entries.map(e => ({ ...e, provenance: scrub(e.provenance) }))
  const src = methodology.sources.onet
  const baseSources = (base.dataset?.sources ?? []).filter(s => s.source_id !== 'onet')
  const data = {
    dataset: { id: base.dataset?.id ?? 'vk-jobfamily-ref', version, created_at: date,
      methodology_ref: synthetic ? `${methodology.methodology_ref} · SZINTETIKUS – nem valódi referenciaadat, csak teszt` : methodology.methodology_ref,
      sources: [...baseSources, { source_id: 'onet', name: src.name, version: `O*NET ${onetVersion}`, license: src.license, url: src.url, attribution: src.attribution }]
        .sort((a, b) => a.source_id.localeCompare(b.source_id)) },
    job_family_skills: [...(base.job_family_skills ?? [])].map(r => ({ ...r, provenance: scrub(r.provenance) }))
      .sort((a, b) => `${a.job_family_slug}|${a.skill_code}`.localeCompare(`${b.job_family_slug}|${b.skill_code}`)),
    job_family_env_profile: families,
    job_family_occupation_mapping: mappingSection([...families.map(f => f.job_family_slug), ...(base.job_family_skills ?? []).map(r => r.job_family_slug)], cwn.families),
  }
  const mapSec = data.job_family_occupation_mapping
  const mappingReport = { families: mapSec.length, by_basis: {}, alternatives_assessed: mapSec.filter(m => m.alternatives_status === 'assessed').length,
    alternatives_not_assessed: mapSec.filter(m => m.alternatives_status === 'not_assessed').length, alternatives_total: mapSec.reduce((n, m) => n + m.alternatives.length, 0),
    primary_uncertainty: {}, alternative_uncertainty: {}, crosswalk_families_not_in_base: Object.keys(cwn.families).filter(k => !mapSec.some(m => m.job_family_slug === k)).sort() }
  for (const m of mapSec) {
    mappingReport.by_basis[m.basis] = (mappingReport.by_basis[m.basis] ?? 0) + 1
    mappingReport.primary_uncertainty[m.primary_uncertainty] = (mappingReport.primary_uncertainty[m.primary_uncertainty] ?? 0) + 1
    for (const a of m.alternatives) mappingReport.alternative_uncertainty[a.uncertainty] = (mappingReport.alternative_uncertainty[a.uncertainty] ?? 0) + 1
  }
  const licenseReport = { sources: [...lic.entries()].map(([source_id, cls]) => ({ source_id, class: cls })).sort((a, b) => a.source_id.localeCompare(b.source_id)),
    stripped_source_values: stripped, dropped_mapping_alternatives: cwn.filtered.restricted_alternatives, dropped_mapping_primary_fields: cwn.filtered.restricted_primary_fields }
  // jelentések
  const cats = {}; for (const s of subDims) { const c = classify(s.code); (cats[c] ??= []).push(s.code) }
  const tally = { value: 0, unknown: 0, by_kind: {}, by_uncertainty: {}, by_validation: {} }
  for (const f of families) for (const e of f.entries) {
    tally[e.status === 'value' ? 'value' : 'unknown']++
    const k = e.provenance?.kind ?? 'none'; tally.by_kind[k] = (tally.by_kind[k] ?? 0) + 1
    if (e.status === 'value') { const u = e.provenance?.uncertainty ?? 'n/a'; tally.by_uncertainty[u] = (tally.by_uncertainty[u] ?? 0) + 1 }
    const v = e.provenance?.validation_status ?? 'n/a'; tally.by_validation[v] = (tally.by_validation[v] ?? 0) + 1
  }
  const reasons = {}; for (const f of families) for (const e of f.entries) if (e.status === 'unknown') { const r = (e.provenance?.notes ?? 'v0.5: ismeretlen').split(':')[0]; reasons[r] = (reasons[r] ?? 0) + 1 }
  const report = { pipeline_version: PIPELINE_VERSION, dataset_version: version, synthetic: !!synthetic, onet_version: onetVersion, categories: Object.fromEntries(Object.entries(cats).map(([k, v]) => [k, v.sort()])),
    totals: tally, unknown_reasons: reasons, changes: changes.sort((a, b) => `${a.family}|${a.code}`.localeCompare(`${b.family}|${b.code}`)),
    conflicts, families_without_crosswalk: families.filter(f => !cwn.families[f.job_family_slug]).map(f => f.job_family_slug),
    families_without_onet_primary: families.filter(f => cwn.families[f.job_family_slug] && !cwn.families[f.job_family_slug].primary.onet_soc.length).map(f => f.job_family_slug),
    // F25.1: a megfeleltetés nélküli / O*NET fő jelölt nélküli családok EXPLICIT ismeretlenek – szakértői validációt igényelnek
    families_requiring_expert_validation: families.filter(f => !cwn.families[f.job_family_slug] || !cwn.families[f.job_family_slug].primary.onet_soc.length)
      .map(f => ({ family: f.job_family_slug, reason: !cwn.families[f.job_family_slug] ? 'no_crosswalk' : 'no_onet_primary', status: 'unknown – szakértői validáció szükséges' })),
    source_preflight: { status: pre.status, checked: pre.checked, used: pre.used, elements: pre.elements.map(x => ({ sub_dimension: x.sub_dimension, id: x.id, scale: x.scale, name: x.name, used: x.used, usable_rows: x.usable_rows ?? 0, min: x.min ?? null, max: x.max ?? null })) },
    occupation_mapping: mappingReport, license_filter: licenseReport,
    source_files: [...sourceFiles].sort((a, b) => a.name.localeCompare(b.name)) }
  return { data, report }
}

// ─── szakértői validációs CSV (SZAKERTOI_VALIDACIO_TERV.md 2. pont szerinti oszlopok) ────────────────────────
export const DECISIONS = ['JOVAHAGY', 'MODOSIT', 'ELUTASIT', 'NEM_MEGHATAROZHATO', 'TOVABBI_INFO', 'MAS_KOMPETENCIA']
const csvCell = v => { const s = v === undefined || v === null ? '' : typeof v === 'object' ? canonical(v) : String(v); return /[";\n\r]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s }
export const rowId = (t, fam, el) => sha256(`${t}|${fam}|${el}`).slice(0, 12)
export function validationRows(data, subDims, classify) {
  const sd = new Map(subDims.map(s => [s.code, s])), mi = mappingIndex(data)
  const head = ['sor_id', 'tipus', 'munkakorcsalad', 'fodimenzio', 'aldimenzio', 'aldimenzio_nev', 'ertek', 'ertek_cimke', 'adat_statusz', 'eredet', 'bizonytalansag',
    'forras_id', 'forras_elem', 'forras_ertek', 'transzformacio', 'v06_kategoria', 'megjegyzes', 'dontes', 'javasolt_ertek', 'indoklas', 'validalo', 'datum', 'sor_ellenorzo']
  const rows = []
  for (const f of data.job_family_env_profile) for (const e of f.entries) {
    const s = sd.get(e.sub_dimension_code); const v = valueOf(e)
    const label = s?.ordinal_labels?.find(l => l.v === v)?.label ?? s?.frequency_labels?.[v] ?? s?.categorical_labels?.[v] ?? ''
    const fixed = [rowId('kornyezet', f.job_family_slug, e.sub_dimension_code), 'kornyezet', f.job_family_slug, s?.dimension_code ?? '', e.sub_dimension_code, s?.name_user_hu ?? '',
      v ?? '', label, e.status, e.provenance?.kind ?? '', e.provenance?.uncertainty ?? '', e.provenance?.source_id ?? '', e.provenance?.source_element ?? '',
      reviewSourceValue(e.provenance?.source_value, mi.get(f.job_family_slug)) ?? '', e.provenance?.transformation ?? '', classify(e.sub_dimension_code), e.provenance?.notes ?? '']
    rows.push([...fixed, '', '', '', '', '', sha256(fixed.map(csvCell).join(';')).slice(0, 16)])
  }
  for (const r of data.job_family_skills) {
    const fixed = [rowId('kepesseg', r.job_family_slug, r.skill_code), 'kepesseg', r.job_family_slug, '', r.skill_code, '', r.relevance, '', 'value',
      r.provenance?.kind ?? '', r.provenance?.uncertainty ?? '', r.provenance?.source_id ?? '', r.provenance?.source_element ?? '', reviewSourceValue(r.provenance?.source_value, mi.get(r.job_family_slug)) ?? '',
      r.provenance?.transformation ?? '', '', r.provenance?.notes ?? '']
    rows.push([...fixed, '', '', '', '', '', sha256(fixed.map(csvCell).join(';')).slice(0, 16)])
  }
  rows.sort((a, b) => a[0].localeCompare(b[0]))
  return [head, ...rows]
}
export const toCsv = rows => '\uFEFF' + rows.map(r => r.map(csvCell).join(';')).join('\r\n') + '\r\n'

function renderMd(report, data) {
  const t = report.totals, n = t.value + t.unknown
  const pct = x => n ? `${(100 * x / n).toFixed(1)}%` : '–'
  const ch = {}; for (const c of report.changes) ch[c.action] = (ch[c.action] ?? 0) + 1
  return `# Referenciaadat ${report.dataset_version} – adatminőségi, lefedettségi és bizonytalansági jelentés

${report.synthetic ? '> **SZINTETIKUS CSOMAG – NEM VALÓDI REFERENCIAADAT.** O*NET-formátumú tesztbemenetből készült; nem importálható productionbe, és nem helyettesíti a valódi v0.6 csomagot.\n\n' : ''}Pipeline: ${report.pipeline_version} · O*NET ${report.onet_version} · ÁLLAPOT: **NEM VALIDÁLT** – minden új érték \`validation_status = unvalidated\`.

## Lefedettség
| | db | arány |
|---|---|---|
| Bejegyzés összesen | ${n} | 100% |
| Értékkel | ${t.value} | ${pct(t.value)} |
| Ismeretlen | ${t.unknown} | ${pct(t.unknown)} |

Eredet szerint: ${Object.entries(t.by_kind).sort().map(([k, v]) => `${k}: ${v}`).join(' · ')}
Validációs állapot: ${Object.entries(t.by_validation).sort().map(([k, v]) => `${k}: ${v}`).join(' · ')}
Értékek bizonytalansága: ${Object.entries(t.by_uncertainty).sort().map(([k, v]) => `${k}: ${v}`).join(' · ') || '–'}

## Ismeretlen értékek oka
${Object.entries(report.unknown_reasons).sort().map(([k, v]) => `- ${k}: ${v}`).join('\n') || '- nincs'}

## Módszertani besorolás (51 aldimenzió)
${Object.entries(report.categories).sort().map(([k, v]) => `- **${k}.** (${v.length}): ${v.join(', ')}`).join('\n')}

## Változás a bázishoz képest
${Object.entries(ch).sort().map(([k, v]) => `- ${k}: ${v}`).join('\n') || '- nincs'}
- ütközés (a bázisérték megmaradt, szakértői döntés kell): ${report.conflicts.length}
${report.conflicts.map(c => `  - ${c.family} / ${c.code}: v0.5=${c.v05} ↔ forrásból=${c.v06}`).join('\n')}
- megfeleltetés nélküli családok: ${report.families_without_crosswalk.join(', ') || 'nincs'}

## Munkakörcsalád → foglalkozás megfeleltetés (fő jelölt + rangsor nélküli alternatívák)
- családok: ${report.occupation_mapping.families} · alap szerint: ${Object.entries(report.occupation_mapping.by_basis).sort().map(([k, v]) => `${k}: ${v}`).join(' · ') || '–'}
- alternatívák értékelve: ${report.occupation_mapping.alternatives_assessed} család · nem értékelt: ${report.occupation_mapping.alternatives_not_assessed} család · alternatív jelölt összesen: ${report.occupation_mapping.alternatives_total}
- fő jelölt bizonytalansága: ${Object.entries(report.occupation_mapping.primary_uncertainty).sort().map(([k, v]) => `${k}: ${v}`).join(' · ') || '–'} · alternatívák bizonytalansága: ${Object.entries(report.occupation_mapping.alternative_uncertainty).sort().map(([k, v]) => `${k}: ${v}`).join(' · ') || '–'}
- O*NET-SOC fő jelölt nélküli (csak ISCO-08) családok: ${report.families_without_onet_primary.join(', ') || 'nincs'}
Az alternatívák nem rangsoroltak (rendszer+kód szerinti sorrend), értéket nem adnak és nem választanak; szakértői döntést igényelnek.

## Licencszűrés
- forrásosztályok: ${report.license_filter.sources.map(s => `${s.source_id}: ${s.class}`).join(' · ') || '–'}
- kihagyott nyers forrásérték (korlátozott / ismeretlen licenc): ${report.license_filter.stripped_source_values}
- kihagyott megfeleltetés-elem (KSH / korlátozott): alternatíva ${report.license_filter.dropped_mapping_alternatives}, fő jelölt mező ${report.license_filter.dropped_mapping_primary_fields}

## Forrásfájlok
${report.source_files.map(f => `- ${f.name}: \`${f.sha256}\``).join('\n')}

A cél nem kitöltöttségi arány, hanem bizonyítható adatminőség. Ismeretlen ≠ alkalmatlanság; családszintű érték ≠ konkrét munkahelyi tény.
`
}
const IMPORT_MD = v => `# Referenciaadat ${v} – import és visszaállítás

1. Integritás: \`sha256sum -c SHA256SUMS\` (vagy PowerShell Get-FileHash) – eltérésnél STOP.
2. Dry-run (helyi Docker-Supabase): \`node scripts/vk-test-env/import-reference-data.mjs vk-reference-data-v${v}.json\`
3. Import: ugyanez \`--apply\` – egy tranzakció, upsert, importnapló (\`vk_reference_import_log\`, fájl-sha256).
4. Visszaállítás: a korábbi csomag (v0.5) újraimportálása \`--apply\`-jal (upsert) – a validált sorok a pipeline-ban sosem íródnak felül.
5. Production import: TILOS külön tulajdonosi + szakértői jóváhagyás nélkül; ez a csomag NEM VALIDÁLT.
`

// ─── CLI ─────────────────────────────────────────────────────────────────────────────────────────────────────
async function main() {
  const arg = n => process.argv.find(a => a.startsWith(`--${n}=`))?.slice(n.length + 3)
  const need = n => arg(n) ?? (() => { throw new PipelineError('ARG', `--${n}= kötelező`) })()
  const root = repoRootFrom(import.meta.url, 2)   // fileURLToPath – Windows-on nem `C:\C:\…`
  const methodology = JSON.parse(readFileSync(join(root, 'docs/vedett-karrier/reference/v06-methodology.json'), 'utf8'))
  const mapping = JSON.parse(readFileSync(join(root, 'docs/vedett-karrier/reference/v06-source-mapping.json'), 'utf8'))
  const { validateSchema } = await import('./import-reference-data.mjs')
  // 0. végső forrásfeloldás – hiányzó / nem igazolható forrásnál BLOCKED (3), sérültnél FAIL (1); hamis PASS nincs
  const resolveOnly = process.argv.includes('--resolve-sources')
  const res = await resolveSources({ base: arg('base'), baseZip: arg('base-zip'), onetDir: arg('onet-dir'), onetZip: arg('onet-zip'), onetProvenance: arg('onet-provenance'),
    crosswalk: arg('crosswalk') ?? (resolveOnly ? 'from-base' : undefined), expectManifest: arg('expect-manifest'), methodology, validateSchema,
    synthetic: process.argv.includes('--synthetic') })
  for (const c of res.checks) console.log(`  ${c.status.padEnd(7)} ${c.id.padEnd(16)} ${c.detail_hu}`)
  console.log(resolveSummary(res))
  if (arg('report')) writeFileSync(arg('report'), pretty({ status: res.status, synthetic: res.synthetic, onet_expected_version: res.onet_expected_version, checks: res.checks, licenses: res.licenses }))
  if (resolveOnly || res.status !== 'READY') { process.exitCode = res.exit; return }

  const { VKMM_SUB_DIMENSIONS } = await import(pathToFileURL(join(root, 'lib/vedett-karrier/seed/vkmm-seed.ts')).href)
  const base = JSON.parse(readFileSync(need('base'), 'utf8').replace(/^\uFEFF/, ''))
  const dir = need('onet-dir'), out = need('out')
  const files = methodology.sources.onet.files, sourceFiles = [], tables = {}
  for (const [k, f] of Object.entries(files)) {
    const p = join(dir, f); if (!existsSync(p)) throw new PipelineError('SOURCE_MISSING', `${p} – töltsd le az O*NET ${methodology.sources.onet.expected_version} szöveges adatbázist`)
    const buf = readFileSync(p); sourceFiles.push({ name: f, sha256: sha256(buf) }); tables[k] = parseOnetTable(buf.toString('utf8'), f)
  }
  // F25.1: horgonyleírások (CX-skála szemantikája) – a hivatalos csomag része; hiánya a preflightban hiba (nem csendes)
  let categories
  for (const f of Object.values(methodology.sources.onet.reference_files ?? {})) {
    const p = join(dir, f)
    if (existsSync(p)) { const buf = readFileSync(p); sourceFiles.push({ name: f, sha256: sha256(buf) }); categories = parseOnetCategories(buf.toString('utf8'), f) }
  }
  // teljes forrás-előellenőrzés: egy futásban az összes hiányzó/hibás leképezés (jelentés: forras-preflight.json)
  const pre = preflightOnet({ methodology, tables, categories })
  mkdirSync(out, { recursive: true }); writeFileSync(join(out, 'forras-preflight.json'), pretty(pre))
  for (const e of pre.errors) console.log(`  PREFLIGHT ${e.code.padEnd(22)} ${e.sub_dimension.padEnd(26)} ${e.id ?? '-'} [${e.scale}] ${e.message}`)
  console.log(`FORRÁS-ELŐELLENŐRZÉS (O*NET ${methodology.sources.onet.expected_version}): ${pre.status} – ${pre.checked} elem (${pre.used} használt), ${pre.errors.length} hiba · ${join(out, 'forras-preflight.json')}`)
  if (process.argv.includes('--preflight-only')) { process.exitCode = pre.status === 'PASS' ? 0 : 1; return }
  const fromBase = need('crosswalk') === 'from-base'
  const cwRaw = fromBase ? null : JSON.parse(readFileSync(arg('crosswalk'), 'utf8').replace(/^\uFEFF/, ''))
  const version = need('version')
  const { data, report } = buildV06({ base, methodology, mapping, subDims: VKMM_SUB_DIMENSIONS, tables, categories, crosswalk: fromBase ? crosswalkFromBase(base) : cwRaw.families,
    crosswalkBasis: fromBase ? 'v05_source_occupation_codes' : 'crosswalk_file', crosswalkSources: cwRaw?.sources ?? [], synthetic: res.synthetic,
    version, date: need('date'), onetVersion: arg('onet-version') ?? '31.0', sourceFiles })
  // sémakapu: a meglévő import-séma (docs/vedett-karrier/f3/reference-import.schema.json) + a megfeleltetés tartalmi szabályai
  const schemaErrors = [...validateSchema(data), ...validateMappingSection(data)]
  if (schemaErrors.length) throw new PipelineError('SCHEMA', `a csomag nem felel meg az import-sémának (${schemaErrors.length} hiba): ${schemaErrors.slice(0, 5).join('; ')}`)
  const classify = c => report.categories && Object.entries(report.categories).find(([, v]) => v.includes(c))?.[0]
  mkdirSync(out, { recursive: true })
  const w = {}
  w[`vk-reference-data-v${version}.json`] = pretty(data)
  w['szakertoi-validacio-v06.csv'] = toCsv(validationRows(data, VKMM_SUB_DIMENSIONS, classify))
  w['forrasjegyzek.json'] = pretty({ sources: data.dataset.sources, files: report.source_files })
  w['forrasfeloldas.json'] = pretty({ status: res.status, synthetic: res.synthetic, onet_expected_version: res.onet_expected_version, checks: res.checks, licenses: res.licenses })
  w['transzformacios-jegyzek.json'] = pretty({ methodology_ref: methodology.methodology_ref, transformations: methodology.transformations, aggregation_rules: methodology.aggregation_rules, sub_dimensions: methodology.sub_dimensions })
  w['pipeline-jelentes.json'] = pretty(report)
  w['ADATMINOSEG_LEFEDETTSEG.md'] = renderMd(report, data)
  w['IMPORT_VISSZAALLITAS.md'] = IMPORT_MD(version)
  for (const [n, c] of Object.entries(w)) writeFileSync(join(out, n), c)
  writeFileSync(join(out, 'SHA256SUMS'), Object.keys(w).sort().map(n => `${sha256(w[n])}  ${n}`).join('\n') + '\n')
  console.log(`v${version}: ${report.totals.value} érték / ${report.totals.unknown} ismeretlen · ütközés: ${report.conflicts.length} · alternatív jelölt: ${report.occupation_mapping.alternatives_total} · csomag-sha256: ${sha256(w[`vk-reference-data-v${version}.json`])}`)
}
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) main().catch(e => { console.error(`STOP ${e.message}`); process.exit(e.code === 'ARG' ? 2 : 1) })
