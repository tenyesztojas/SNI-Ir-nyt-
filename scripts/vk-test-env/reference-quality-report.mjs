#!/usr/bin/env node
/**
 * Védett Karrier – W3/F31: referenciaadat-MINŐSÉGI riport (v0.6). Offline, csak olvas; értéket NEM állít elő és NEM módosít.
 *
 *   node scripts/vk-test-env/reference-quality-report.mjs --package=<vk-reference-data-v0.6.0.json> [--pipeline-report=<pipeline-jelentes.json>] [--out=<mappa>]
 *   node scripts/vk-test-env/reference-quality-report.mjs --db [--out=<mappa>]      (VK_TEST_DB_URL – csak helyi/teszt adatbázis)
 *
 * Kimenet (alap: .vk-test-env/reference/quality, gitignore-olt): minoseg-riport.json, minoseg-riport.md, SHA256SUMS.
 * Tartalom – KIZÁRÓLAG aggregált darabszám családonként és összesen (nem visszafejthető: nincs érték, nincs forrásérték,
 * nincs megjegyzés, nincs foglalkozáskód):
 *   - lefedettség: hány aktív aldimenzióhoz van érvényes érték (validált / előzetes bontásban)
 *   - ismeretlen: kifejezetten ismeretlen + a csomagból teljesen hiányzó bejegyzés (soha nem nulla, nem „nincs igény”)
 *   - érvénytelen: a modell tartományán kívüli érték (pl. 0-ra nullázott ismeretlen) – ismeretlenként kezelendő
 *   - elutasított: szakértő által elutasított érték – nem használható, ismeretlenként kezelendő
 *   - ütköző: v0.5 ↔ forrásból származtatott eltérés (pipeline-jelentés) – a bázisérték marad, szakértői döntés kell
 *   - szakértői validációt igénylő családok listája, okokkal
 * Tilos (kódban): érték kitalálása, ismeretlen nullázása, automatikus validáltnak jelölés – a riport ilyen mezőt nem is ír.
 * Szintetikus bemenetnél minden kimenet SZINTETIKUS jelölést kap. Kilépés: 0 OK · 3 BLOCKED (nincs bemenet) · 1 hiba.
 */
import { readFileSync, writeFileSync, existsSync, mkdirSync } from 'node:fs'
import { join, basename } from 'node:path'
import { pathToFileURL } from 'node:url'
import { createHash } from 'node:crypto'

export const REPORT_VERSION = 'vk-reference-quality/1'
export const VALIDATED = new Set(['internally_reviewed', 'expert_validated'])
const VALUE_KEYS = { ordinal: 'typical_ordinal', categorical: 'typical_category', boolean: 'typical_boolean', frequency: 'typical_frequency' }
/** A családszintű lefedettség e küszöb alatt „alacsony” (csak jelzés, nem minősítés). */
export const LOW_COVERAGE_RATIO = 0.25

const sha256 = b => createHash('sha256').update(b).digest('hex')
const pct = (a, b) => (b ? Math.round(1000 * a / b) / 10 : 0)

/** Egy bejegyzés osztályozása az adott aldimenzió modelljén. Sorrend: ismeretlen → elutasított → érvénytelen → validált/előzetes. */
export function classifyEntry(e, sub) {
  if (!e) return 'missing'
  if (e.status === 'unknown') return 'unknown'
  const v = e[VALUE_KEYS[sub.value_type]]
  if (v === undefined || v === null || v === '') return 'unknown'
  if (e.provenance?.validation_status === 'rejected') return 'rejected'
  const ok = sub.value_type === 'ordinal' ? Number.isInteger(v) && v >= (sub.ordinal_min ?? 1) && v <= (sub.ordinal_max ?? 5)
    : sub.value_type === 'categorical' ? typeof v === 'string' && (!sub.categorical_options || sub.categorical_options.includes(v))
    : sub.value_type === 'boolean' ? typeof v === 'boolean'
    : typeof v === 'string' && (!sub.frequency_options || sub.frequency_options.includes(v))
  if (!ok) return 'invalid'
  return VALIDATED.has(e.provenance?.validation_status ?? '') ? 'validated' : 'provisional'
}

/**
 * Tiszta függvény: csomag (+ opcionális pipeline-jelentés) → determinisztikus, aggregált minőségi riport.
 * @param data   { dataset, job_family_env_profile: [{ job_family_slug, entries: [...] }] }
 * @param subDims VKMM aldimenziók (csak az aktívak számítanak)
 * @param pipelineReport opcionális: { conflicts: [{family, code}], families_requiring_expert_validation: [{family, reason}] }
 */
export function qualityReport(data, subDims, pipelineReport = null, { source = 'package', synthetic = false } = {}) {
  const active = subDims.filter(s => s.is_active !== false).sort((a, b) => a.code.localeCompare(b.code))
  const SUB = new Map(active.map(s => [s.code, s]))
  const conflicts = new Map()
  for (const c of pipelineReport?.conflicts ?? []) if (SUB.has(c.code)) conflicts.set(c.family, (conflicts.get(c.family) ?? 0) + 1)
  const pipelineExpert = new Map((pipelineReport?.families_requiring_expert_validation ?? []).map(f => [f.family, f.reason]))
  const zero = () => ({ validated: 0, provisional: 0, unknown: 0, missing: 0, invalid: 0, rejected: 0 })
  const families = []
  const unknownSubDims = new Set()
  for (const f of [...(data?.job_family_env_profile ?? [])].sort((a, b) => String(a.job_family_slug).localeCompare(String(b.job_family_slug)))) {
    const byCode = new Map()
    for (const e of f.entries ?? []) {
      if (!SUB.has(e.sub_dimension_code)) { unknownSubDims.add(e.sub_dimension_code); continue }
      if (!byCode.has(e.sub_dimension_code)) byCode.set(e.sub_dimension_code, e)   // duplikált bejegyzés: az első számít, nem halmozódik
    }
    const c = zero()
    let highUncertainty = 0
    for (const s of active) {
      const k = classifyEntry(byCode.get(s.code), s); c[k]++
      if ((k === 'validated' || k === 'provisional') && byCode.get(s.code)?.provenance?.uncertainty === 'high') highUncertainty++
    }
    const withValue = c.validated + c.provisional
    const reasons = []
    if (c.provisional) reasons.push('provisional_values')
    if (conflicts.get(f.job_family_slug)) reasons.push('conflicts')
    if (c.invalid) reasons.push('invalid_values')
    if (withValue === 0) reasons.push('no_reference_data')
    if (pipelineExpert.has(f.job_family_slug)) reasons.push(pipelineExpert.get(f.job_family_slug))
    families.push({
      family: f.job_family_slug, total: active.length, with_value: withValue, coverage_pct: pct(withValue, active.length), ...c,
      unknown_total: c.unknown + c.missing + c.invalid + c.rejected, conflicts: conflicts.get(f.job_family_slug) ?? 0, high_uncertainty: highUncertainty,
      low_coverage: withValue / active.length < LOW_COVERAGE_RATIO, expert_validation_reasons: reasons,
    })
  }
  const sum = k => families.reduce((n, f) => n + f[k], 0)
  const totals = { families: families.length, cells: families.length * active.length, with_value: sum('with_value'), validated: sum('validated'), provisional: sum('provisional'),
    unknown: sum('unknown'), missing: sum('missing'), invalid: sum('invalid'), rejected: sum('rejected'), unknown_total: sum('unknown_total'), conflicts: sum('conflicts'), high_uncertainty: sum('high_uncertainty') }
  totals.coverage_pct = pct(totals.with_value, totals.cells)
  totals.validated_pct = pct(totals.validated, totals.cells)
  return {
    schema: REPORT_VERSION, source, synthetic: !!synthetic,
    dataset: { id: data?.dataset?.id ?? null, version: data?.dataset?.version ?? null },
    active_sub_dimensions: active.length, totals, families,
    families_requiring_expert_validation: families.filter(f => f.expert_validation_reasons.length).map(f => ({ family: f.family, reasons: f.expert_validation_reasons })),
    families_low_coverage: families.filter(f => f.low_coverage).map(f => f.family),
    unknown_sub_dimension_codes_ignored: [...unknownSubDims].sort().length,
    rules: [
      'Ismeretlen és hiányzó bejegyzés soha nem nulla és nem „nincs igénybevétel”.',
      'Előzetes = érték van, de szakértő még nem ellenőrizte (unvalidated); nem jelenik meg tényként.',
      'Érvénytelen és elutasított érték ismeretlenként kezelendő.',
      'A riport értéket, forrásértéket, megjegyzést és foglalkozáskódot nem tartalmaz (csak darabszámot).',
    ],
  }
}

const REASON_HU = { provisional_values: 'előzetes (nem validált) értékek', conflicts: 'v0.5 ↔ forrás ütközés', invalid_values: 'érvénytelen értékek',
  no_crosswalk: 'nincs foglalkozáskód-megfeleltetés', no_reference_data: 'nincs érvényes referenciaérték (szakértői értékelés / adatgyűjtés kell)', no_onet_primary: 'nincs O*NET-SOC fő jelölt' }

export function renderQualityMd(r) {
  const S = r.synthetic ? 'SZINTETIKUS – NEM VALÓDI REFERENCIAADAT. ' : ''
  const t = r.totals
  const rows = r.families.map(f => `| ${f.family} | ${f.with_value}/${f.total} (${f.coverage_pct}%) | ${f.validated} | ${f.provisional} | ${f.unknown} | ${f.missing} | ${f.invalid} | ${f.rejected} | ${f.conflicts} | ${f.expert_validation_reasons.map(x => REASON_HU[x] ?? x).join('; ') || '–'} |`)
  return `# ${S}Referenciaadat-minőségi riport (${r.schema})

${S}Forrás: ${r.source} · adatkészlet: ${r.dataset.id ?? '–'} ${r.dataset.version ?? ''} · aktív aldimenzió: ${r.active_sub_dimensions}

## Összesítés

- családok: ${t.families}, cellák (család × aldimenzió): ${t.cells}
- érvényes értékkel: ${t.with_value} (${t.coverage_pct}%) – ebből validált: ${t.validated} (${t.validated_pct}%), előzetes: ${t.provisional}
- ismeretlen összesen: ${t.unknown_total} (kifejezetten ismeretlen ${t.unknown}, hiányzó bejegyzés ${t.missing}, érvénytelen ${t.invalid}, elutasított ${t.rejected})
- ütköző érték (szakértői döntés kell): ${t.conflicts} · magas bizonytalanságú érték: ${t.high_uncertainty}
- szakértői validációt igénylő család: ${r.families_requiring_expert_validation.length} · alacsony lefedettségű család (< ${LOW_COVERAGE_RATIO * 100}%): ${r.families_low_coverage.length}

## Családonként

| Család | Lefedettség | Validált | Előzetes | Ismeretlen | Hiányzó | Érvénytelen | Elutasított | Ütköző | Szakértői validáció oka |
|---|---|---|---|---|---|---|---|---|---|
${rows.join('\n')}

## Szabályok

${r.rules.map(x => `- ${x}`).join('\n')}
`
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) {
  const arg = k => process.argv.find(x => x.startsWith(`--${k}=`))?.split('=').slice(1).join('=')
  const { VKMM_SUB_DIMENSIONS } = await import(new URL('../../lib/vedett-karrier/seed/vkmm-seed.ts', import.meta.url).href)
  const { isSynthetic } = await import('./reference-coverage-audit.mjs')
  let data, pipeline = null, source, synthetic = false, inputs = []
  if (process.argv.includes('--db')) {
    const url = process.env.VK_TEST_DB_URL
    if (!url) { console.log('BLOCKED: VK_TEST_DB_URL nincs megadva'); process.exit(3) }
    if (!/(127\.0\.0\.1|localhost|::1)/.test(url)) { console.log('HIBA: csak helyi teszt-adatbázison fut (production nem)'); process.exit(1) }
    const pg = (await import('pg')).default
    const db = new pg.Client({ connectionString: url }); await db.connect()
    try {
      const rows = (await db.query(`select f.slug, coalesce(p.profile_entries, '[]'::jsonb) e from job_families f left join job_family_env_profile p on p.job_family_id = f.id where f.is_active order by f.slug`)).rows
      data = { dataset: { id: 'helyi-teszt-db', version: null }, job_family_env_profile: rows.map(r => ({ job_family_slug: r.slug, entries: r.e })) }
    } finally { await db.end() }
    source = 'helyi teszt-adatbázis (job_family_env_profile)'; synthetic = true
  } else {
    const pkg = arg('package')
    if (!pkg || !existsSync(pkg)) { console.log(`BLOCKED: hiányzik a csomag (--package=${pkg ?? ''}); helyettesítő adatot nem gyártunk`); process.exit(3) }
    const buf = readFileSync(pkg); data = JSON.parse(buf.toString('utf8').replace(/^\uFEFF/, '')); inputs.push({ name: basename(pkg), sha256: sha256(buf) })
    const pr = arg('pipeline-report')
    if (pr) { const b = readFileSync(pr); pipeline = JSON.parse(b.toString('utf8')); inputs.push({ name: basename(pr), sha256: sha256(b) }) }
    source = 'csomag'; synthetic = isSynthetic(data) || !!pipeline?.synthetic
  }
  const r = { ...qualityReport(data, VKMM_SUB_DIMENSIONS, pipeline, { source, synthetic }), inputs }
  const out = arg('out') ?? '.vk-test-env/reference/quality'; mkdirSync(out, { recursive: true })
  const w = { 'minoseg-riport.json': JSON.stringify(r, null, 2) + '\n', 'minoseg-riport.md': renderQualityMd(r) }
  for (const [n, x] of Object.entries(w)) writeFileSync(join(out, n), x)
  writeFileSync(join(out, 'SHA256SUMS'), Object.keys(w).sort().map(n => `${sha256(w[n])}  ${n}`).join('\n') + '\n')
  const t = r.totals
  console.log(`${synthetic ? 'SZINTETIKUS ' : ''}MINŐSÉGI RIPORT: OK: ${out} · ${t.families} család · érték ${t.with_value}/${t.cells} (validált ${t.validated}, előzetes ${t.provisional}) · ismeretlen ${t.unknown_total} · ütköző ${t.conflicts} · szakértői validáció: ${r.families_requiring_expert_validation.length} család`)
}
