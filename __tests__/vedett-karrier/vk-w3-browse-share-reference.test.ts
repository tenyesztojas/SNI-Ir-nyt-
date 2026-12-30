// W3 – F32 böngészés (lapozás, URL-állapot, bejelentés), F34 megosztás (lenyomat, lejárat, 410, szivárgásmentesség),
// F31 referenciaadat-minőség (riport-generátor szintetikus fixture-rel, őszinte jelölés). Unit + forrásszintű invariánsok.
import { test, describe } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import {
  parseOpportunityFilters, searchOpportunities, filtersToSearch, parsePage, paginateOutcome, PAGE_SIZE, type OpportunityCatalogItem,
} from '../../lib/vedett-karrier/discovery/opportunity-search.ts'
import { parseReport, reportOutcomeOf, REPORT_REASONS, REPORT_REASON_HU, REPORT_OUTCOME_HU } from '../../lib/vedett-karrier/discovery/report.ts'
import { parseShareDays, SHARE_EXPIRY_DAYS, SHARE_TOKEN_RE, SHARE_SECURITY_HEADERS, shareGoneHtml, shareGoneResponse, SHARE_GONE_PATH } from '../../lib/vedett-karrier/preferencialap/share.ts'
import { summarizeFamilyEnv, formatFamilyEnvValue } from '../../lib/vedett-karrier/discovery/family-env-summary.ts'
import { compareFamilyEnvironment } from '../../lib/vedett-karrier/discovery/family-env.ts'
import { renderPreferencePdf, textToBlocks } from '../../lib/vedett-karrier/pdf/preference-pdf.ts'
import { SHEET_HEADINGS } from '../../lib/vedett-karrier/preferencialap/sheet.ts'
import { VKMM_SUB_DIMENSIONS } from '../../lib/vedett-karrier/seed/vkmm-seed.ts'
// @ts-expect-error – .mjs modul típus nélkül
import { qualityReport, classifyEntry, renderQualityMd } from '../../scripts/vk-test-env/reference-quality-report.mjs'

const read = (p: string) => readFileSync(p, 'utf8')
const code = (p: string) => read(p).replace(/\/\*[\s\S]*?\*\//g, '').replace(/(^|[^:])\/\/[^\n]*/g, '$1')

// ─── F32: lapozás ─────────────────────────────────────────────────────────────────────────────────────────────────────
const item = (i: number, extra: Partial<OpportunityCatalogItem> = {}): OpportunityCatalogItem => ({
  id: `00000000-0000-4000-8000-${String(i).padStart(12, '0')}`, title: `Lehetőség ${String(i).padStart(3, '0')}`, description: 'Leírás', requirements: null,
  applicationMethod: 'EMAIL', validFrom: null, validUntil: null, createdAt: `2026-12-${String(1 + (i % 3)).padStart(2, '0')}T10:00:00Z`, updatedAt: '2026-12-01T10:00:00Z',
  role: null, env: i % 4 === 0 ? {} : { location_type: { sub_dimension_code: 'location_type', ordinal_value: null, categorical_value: i % 2 ? 'remote' : 'office', boolean_value: null, frequency_value: null, data_source: 'SELF_REPORTED', public_context_note: null, last_reviewed_at: null, updated_at: '2026-12-01T10:00:00Z' } },
  unknowns: {}, ...extra,
})

describe('F32 – lapozás és URL-állapot', () => {
  const all = Array.from({ length: 47 }, (_, i) => item(i + 1))
  test('oldalszám: csak pozitív egész (1–10000); minden más az 1. oldal', () => {
    assert.equal(parsePage({}), 1); assert.equal(parsePage({ oldal: '3' }), 3); assert.equal(parsePage({ oldal: ['2', '5'] }), 2)
    for (const bad of ['0', '-1', '1.5', 'abc', '99999999', '<script>', '']) assert.equal(parsePage({ oldal: bad }), 1, bad)
  })
  test('a lapok együtt pontosan a teljes, stabilan rendezett listát adják (nincs ismétlés, nincs kimaradás), csoportsorrend megmarad', () => {
    for (const sp of [{}, { rendezes: 'cim' }, { rendezes: 'hatarido' }, { hely: 'remote' }]) {
      const f = parseOpportunityFilters(sp as Record<string, string>)
      const o = searchOpportunities(all, f)
      const full = [...o.matching.map(x => x.id), ...o.partlyUnknown.map(x => x.item.id)]
      const first = paginateOutcome(o, 1)
      const seen: string[] = []
      for (let p = 1; p <= first.pageCount; p++) {
        const pg = paginateOutcome(o, p)
        assert.ok(pg.matching.length + pg.partlyUnknown.length <= PAGE_SIZE)
        seen.push(...pg.matching.map(x => x.id), ...pg.partlyUnknown.map(x => x.item.id))
        // determinizmus: ugyanaz a kérés ugyanazt a lapot adja
        assert.deepEqual(paginateOutcome(searchOpportunities([...all].reverse(), f), p), pg)
      }
      assert.deepEqual(seen, full)
      assert.equal(first.pageCount, Math.max(1, Math.ceil(full.length / PAGE_SIZE)))
    }
  })
  test('határok: túl nagy oldalszám → utolsó oldal; üres találat → 1/1, 0–0', () => {
    const o = searchOpportunities(all, parseOpportunityFilters({}))
    const last = paginateOutcome(o, 999)
    assert.equal(last.page, last.pageCount); assert.equal(last.to, 47); assert.equal(last.from, 41)
    const none = paginateOutcome(searchOpportunities(all, parseOpportunityFilters({ q: 'nincs-ilyen-szo' })), 1)
    assert.deepEqual([none.page, none.pageCount, none.from, none.to, none.shownTotal], [1, 1, 0, 0, 0])
  })
  test('URL: a szűrők és az oldal oda-vissza alakíthatók; az 1. oldal nem kerül az URL-be', () => {
    const f = parseOpportunityFilters({ q: 'raktár', hely: ['remote', 'office'], munkarend: 'flex', tavmunka: '1', kornyezet: 'csendes', rendezes: 'cim' })
    const s = filtersToSearch(f, 3)
    const sp: Record<string, string | string[]> = {}
    for (const [k, v] of new URLSearchParams(s.slice(1))) sp[k] = k in sp ? [...([] as string[]).concat(sp[k]), v] : v
    assert.deepEqual(parseOpportunityFilters(sp), f)
    assert.equal(parsePage(sp), 3)
    assert.doesNotMatch(filtersToSearch(f, 1), /oldal=/)
    assert.equal(filtersToSearch(parseOpportunityFilters({}), 1), '')
  })
  test('lista oldal: lapozó navigáció GET-linkekkel (vissza gomb működik), külön üres állapot és nulla találat; nincs pontszám/rangsor', () => {
    const src = code('app/vedett-karrier/lehetosegek/page.tsx')
    assert.match(src, /aria-label="Lapozás"/); assert.match(src, /pageHref\(paged\.page - 1\)/); assert.match(src, /pageHref\(paged\.page \+ 1\)/)
    assert.match(src, /vk-opp-empty/); assert.match(src, /vk-opp-noresult/)
    assert.match(src, /method="get"/)
    assert.doesNotMatch(src, /score|pontsz|rangsor[a-z]*\s*=|ranking/i)
  })
})

// ─── F32: bejelentés ──────────────────────────────────────────────────────────────────────────────────────────────────
describe('F32 – hirdetés bejelentése', () => {
  const id = '11111111-2222-4333-8444-555555555555'
  test('validáció: ismert ok, UUID, hosszkorlát, „Egyéb” csak leírással', () => {
    assert.deepEqual(parseReport({ opportunityId: id, reason: 'scam', details: '  ' }), { ok: true, data: { opportunityId: id, reason: 'scam', details: null } })
    assert.equal(parseReport({ opportunityId: 'x', reason: 'scam' }).ok, false)
    assert.equal(parseReport({ opportunityId: id, reason: 'rossz_jelolt' }).ok, false)
    assert.equal(parseReport({ opportunityId: id, reason: 'other', details: 'rövid' }).ok, false)
    assert.equal(parseReport({ opportunityId: id, reason: 'other', details: 'A hirdetés pénzt kér a jelentkezéshez.' }).ok, true)
    assert.equal(parseReport({ opportunityId: id, reason: 'misleading', details: 'x'.repeat(1001) }).ok, false)
    for (const r of REPORT_REASONS) assert.ok(REPORT_REASON_HU[r])
  })
  test('RPC-eredmény → visszajelzés: nyers DB-üzenet nem jut ki; duplikáció és korlát külön üzenet', () => {
    assert.equal(reportOutcomeOf('created', null), 'kuldve')
    assert.equal(reportOutcomeOf('duplicate', null), 'mar-jelezted')
    assert.equal(reportOutcomeOf(null, 'rate_limited'), 'korlat')
    assert.equal(reportOutcomeOf(null, 'not_found'), 'nem-talalhato')
    assert.equal(reportOutcomeOf(null, 'permission denied for table vk_opportunity_reports'), 'hiba')
    for (const v of Object.values(REPORT_OUTCOME_HU)) assert.doesNotMatch(v.text, /vk_|sql|error/i)
  })
  test('migráció: RLS, kliens nem éri el a táblát, bejelentő azonosítója nincs az admin-listában, duplikáció- és sebességkorlát a DB-ben', () => {
    const sql = read('supabase/migrations/20261231000210_vedett_karrier_w3_opportunity_reports.sql')
    assert.match(sql, /ENABLE ROW LEVEL SECURITY/); assert.match(sql, /REVOKE ALL ON public\.vk_opportunity_reports FROM PUBLIC, anon, authenticated/)
    assert.match(sql, /UNIQUE INDEX[^;]*\(opportunity_id, reporter_user_id\) WHERE status = 'open'/)
    assert.match(sql, /n >= 5 THEN RAISE EXCEPTION 'rate_limited'/)
    const adminFn = sql.slice(sql.indexOf('vk_admin_opportunity_reports('), sql.indexOf('vk_admin_resolve_opportunity_report('))
    assert.doesNotMatch(adminFn.slice(0, adminFn.indexOf('BEGIN')), /reporter/)
    assert.doesNotMatch(sql, /GRANT[^;]*TO[^;]*\banon\b/)
  })
})

// ─── F34: megosztás ───────────────────────────────────────────────────────────────────────────────────────────────────
describe('F34 – megosztási link: lenyomat, lejárat, 410, szivárgásmentesség', () => {
  test('lejárat: alapértelmezés és maximum 7 nap; tartományon kívül elutasítás', () => {
    assert.equal(SHARE_EXPIRY_DAYS.default, 7); assert.equal(SHARE_EXPIRY_DAYS.max, 7)
    assert.equal(parseShareDays(undefined), 7); assert.equal(parseShareDays(''), 7); assert.equal(parseShareDays(3), 3); assert.equal(parseShareDays('1'), 1)
    for (const bad of [0, 8, 30, -1, 1.5, 'x', 365]) assert.equal(parseShareDays(bad), null, String(bad))
    assert.ok(SHARE_EXPIRY_DAYS.options.every(d => d >= SHARE_EXPIRY_DAYS.min && d <= SHARE_EXPIRY_DAYS.max))
  })
  test('token-forma: csak kanonikus UUID (122 bit véletlen); más bemenet nem jut el az adatbázisig', () => {
    assert.ok(SHARE_TOKEN_RE.test('3f2a1b4c-5d6e-4f70-8a9b-0c1d2e3f4a5b'))
    for (const bad of ['', '----', '3f2a1b4c5d6e4f708a9b0c1d2e3f4a5b', "' or 1=1 --", '3f2a1b4c-5d6e-4f70-8a9b-0c1d2e3f4a5b/../x']) assert.equal(SHARE_TOKEN_RE.test(bad), false, bad)
  })
  test('410-es válasz: no-store, noindex, no-referrer; tokenmentes, szkript- és inline stílusmentes, magyar nyelvű', async () => {
    const r = shareGoneResponse()
    assert.equal(r.status, 410)
    for (const [k, v] of Object.entries(SHARE_SECURITY_HEADERS)) assert.equal(r.headers.get(k), v)
    assert.match(r.headers.get('Cache-Control')!, /no-store/); assert.equal(r.headers.get('Referrer-Policy'), 'no-referrer')
    const html = await r.text()
    assert.equal(html, shareGoneHtml())
    assert.match(html, /<html lang="hu">/); assert.match(html, /<main>/); assert.match(html, /<h1>/)
    assert.doesNotMatch(html, /<script|style=|<style|<link|https?:\/\/|[0-9a-f]{8}-[0-9a-f]{4}-/i)
    assert.doesNotMatch(html, /készült:|tulajdonos|user_id/i)
    assert.ok(!SHARE_GONE_PATH.includes('['))
  })
  test('migráció: a token csak SHA-256 lenyomatként tárolódik; share_token mindig NULL; lejárat a DB-ben is legfeljebb 7 nap', () => {
    const sql = read('supabase/migrations/20261231000200_vedett_karrier_w3_share_token_hash.sql')
    assert.match(sql, /token_hash\s+text\s+NOT NULL UNIQUE CHECK \(token_hash ~ '\^\[0-9a-f\]\{64\}\$'\)/)
    assert.match(sql, /CHECK \(share_token IS NULL\)/)
    assert.match(sql, /expires_at <= created_at \+ interval '7 days'/)
    assert.match(sql, /IF d < 1 OR d > 7 THEN RAISE EXCEPTION 'invalid_share_expiry'/)
    assert.match(sql, /extensions\.digest\(/)
    assert.match(sql, /REVOKE ALL ON public\.vk_pref_share_links FROM PUBLIC, anon, authenticated/)
    // a link-tábla soha nem ad vissza nyers tokent; a megosztási RPC a tokent csak a létrehozó válaszában adja vissza
    assert.doesNotMatch(sql.replace(/--[^\n]*/g, ''), /INSERT INTO vk_pref_share_links[^;]*\btok\b(?!::text\))/)
    for (const s of sql.matchAll(/SECURITY DEFINER SET search_path = ([^ ]+ [^ ]+) AS/g)) assert.equal(s[1], 'public, pg_temp')
  })
  test('megosztási oldal és PDF: megszűnt link → 410 (tokenmentes URL), ismeretlen → 404; nincs naplózás, nincs harmadik fél', () => {
    const page = code('app/vedett-karrier/preferencialap/megosztas/[token]/page.tsx')
    assert.match(page, /getSharedPreferenceStatus/); assert.match(page, /redirect\(SHARE_GONE_PATH\)/); assert.match(page, /notFound\(\)/)
    assert.match(page, /referrer: 'no-referrer'/)
    const pdf = code('app/vedett-karrier/preferencialap/megosztas/[token]/pdf/route.ts')
    assert.match(pdf, /pdfError\(410/)
    for (const f of ['app/vedett-karrier/preferencialap/megosztas/[token]/page.tsx', 'app/vedett-karrier/preferencialap/megosztas/[token]/pdf/route.ts',
      'app/vedett-karrier/preferencialap/megosztas/megszunt/route.ts', 'lib/vedett-karrier/preferencialap/data.ts', 'lib/vedett-karrier/preferencialap/share.ts']) {
      const c = code(f)
      assert.doesNotMatch(c, /console\.|gtag|googletagmanager|fetch\(['"`]https?:/, `${f}: naplózás vagy külső hívás`)
    }
    // a gyorsítótár- és hivatkozó-tiltás a megosztási útvonalon (middleware + next.config) változatlanul él
    assert.match(read('middleware.ts'), /preferencialap\|[^\n]*\n[^\n]*\n[^\n]*no-store[\s\S]{0,200}no-referrer/)
    assert.match(read('lib/analytics/consent.ts'), /ANALYTICS_EXCLUDED_PATH = [^\n]*preferencialap/)
  })
  test('tulajdonosi felület: a nyers token nem kerül a lapra újratöltés után (a DB nem is tárolja)', () => {
    const v = code('app/vedett-karrier/preferencialap/PreferenceDocumentViewer.tsx')
    assert.doesNotMatch(v, /doc\.share_token/)
    assert.match(v, /useState<string \| null>\(null\)/)
    assert.match(v, /share-days/)
  })
  test('PDF: nincs dátum, szerző, azonosító-ujjlenyomat; ugyanarra a szövegre bájtazonos (nincs rejtett metaadat)', () => {
    const text = 'Munkakörülményeim\n\nCsendes munkahely segít.\n\nSajat cim: Teszt Elek'
    const a = renderPreferencePdf(textToBlocks(text, SHEET_HEADINGS), { footer: 'x' }), b = renderPreferencePdf(textToBlocks(text, SHEET_HEADINGS), { footer: 'x' })
    assert.ok(Buffer.compare(a, b) === 0)
    const s = a.toString('latin1')
    assert.doesNotMatch(s, /\/ID\s*\[|\/CreationDate|\/ModDate|\/Author|\/Creator|\/Metadata|\/JavaScript|\/OpenAction|\/URI/)
    const info = s.match(/\/Title <[0-9A-F]+> \/Producer \(Vedett Karrier\)/)
    assert.ok(info, 'az Info csak általános címet és előállítót tartalmaz')
    assert.doesNotMatch(s, /Teszt Elek/)   // a szöveg csak CID-kódolt tartalomfolyamban van, nem a metaadatban (nyers latin1 egyezés nincs)
  })
})

// ─── F31: referenciaadat-minőség ──────────────────────────────────────────────────────────────────────────────────────
describe('F31 – referenciaadat-minőségi riport és őszinte jelölés', () => {
  const SUBS = VKMM_SUB_DIMENSIONS.filter(s => s.is_active)
  const ord = SUBS.find(s => s.value_type === 'ordinal')!, cat = SUBS.find(s => s.value_type === 'categorical')!
  const boo = SUBS.find(s => s.value_type === 'boolean')!, fre = SUBS.find(s => s.value_type === 'frequency')!
  const e = (sub: any, v: any, vs = 'unvalidated', extra: any = {}) => ({ sub_dimension_code: sub.code, status: 'value',
    [{ ordinal: 'typical_ordinal', categorical: 'typical_category', boolean: 'typical_boolean', frequency: 'typical_frequency' }[sub.value_type as string] as string]: v,
    provenance: { kind: 'source_transformed', validation_status: vs, source_value: { 'X-1': 9.99 }, notes: 'TITKOS-FORRAS-MEGJEGYZES', ...extra } })
  const fixture = {
    dataset: { id: 'szintetikus', version: '0.6.0-test', methodology_ref: 'SZINTETIKUS teszt' },
    job_family_env_profile: [
      { job_family_slug: 'a-csalad', entries: [e(ord, 3, 'expert_validated'), e(cat, cat.categorical_options![0]), e(boo, false, 'internally_reviewed', { uncertainty: 'high' }),
        { sub_dimension_code: fre.code, status: 'unknown', provenance: { kind: 'unknown', validation_status: 'unvalidated' } }, e(ord, 5)] },   // duplikált ord: az első számít
      { job_family_slug: 'b-csalad', entries: [e(ord, 0), e(cat, 'nincs_ilyen'), e(boo, true, 'rejected'), e(fre, fre.frequency_options![0]), { sub_dimension_code: 'nem_letezo', status: 'value' }] },
      { job_family_slug: 'c-csalad', entries: [] },
    ],
  }
  const pipeline = { conflicts: [{ family: 'a-csalad', code: cat.code, v05: 'x', v06: 'y' }], families_requiring_expert_validation: [{ family: 'c-csalad', reason: 'no_crosswalk' }] }
  const r = qualityReport(fixture, VKMM_SUB_DIMENSIONS, pipeline, { synthetic: true })
  const F = Object.fromEntries(r.families.map((f: any) => [f.family, f]))

  test('osztályozás: ismeretlen ≠ 0; érvénytelen (0, ismeretlen kód) és elutasított érték ismeretlenként számít; validált csak kifejezett státusszal', () => {
    assert.equal(classifyEntry(undefined, ord), 'missing')
    assert.equal(classifyEntry({ status: 'unknown' }, ord), 'unknown')
    assert.equal(classifyEntry(e(ord, 0), ord), 'invalid')
    assert.equal(classifyEntry(e(ord, 2), ord), 'provisional')
    assert.equal(classifyEntry(e(ord, 2, 'expert_validated'), ord), 'validated')
    assert.equal(classifyEntry(e(boo, false), boo), 'provisional')   // a false érvényes érték
    assert.equal(classifyEntry(e(boo, true, 'rejected'), boo), 'rejected')
  })
  test('családonkénti darabszámok és összesítés (51 aldimenzió / család; hiányzó bejegyzés ismeretlen)', () => {
    assert.equal(r.active_sub_dimensions, 51)
    assert.deepEqual([F['a-csalad'].validated, F['a-csalad'].provisional, F['a-csalad'].unknown, F['a-csalad'].missing, F['a-csalad'].conflicts, F['a-csalad'].high_uncertainty], [2, 1, 1, 47, 1, 1])
    assert.deepEqual([F['b-csalad'].invalid, F['b-csalad'].rejected, F['b-csalad'].provisional, F['b-csalad'].missing], [2, 1, 1, 47])
    assert.equal(F['c-csalad'].missing, 51); assert.equal(F['c-csalad'].with_value, 0)
    for (const f of r.families) assert.equal(f.with_value + f.unknown_total, 51)
    assert.equal(r.totals.cells, 153); assert.equal(r.totals.with_value, 4); assert.equal(r.unknown_sub_dimension_codes_ignored, 1)
  })
  test('szakértői validációt igénylő családok okokkal; alacsony lefedettség külön jelzés', () => {
    const m = Object.fromEntries(r.families_requiring_expert_validation.map((x: any) => [x.family, x.reasons]))
    assert.deepEqual(m['a-csalad'], ['provisional_values', 'conflicts'])
    assert.deepEqual(m['b-csalad'], ['provisional_values', 'invalid_values'])
    assert.deepEqual(m['c-csalad'], ['no_reference_data', 'no_crosswalk'])
    assert.deepEqual(r.families_low_coverage, ['a-csalad', 'b-csalad', 'c-csalad'])
  })
  test('nem visszafejthető: a riport nem tartalmaz értéket, forrásértéket, megjegyzést; nem jelöl semmit validáltnak; determinisztikus', () => {
    const json = JSON.stringify(r) + renderQualityMd(r)
    assert.doesNotMatch(json, /typical_|source_value|TITKOS|9\.99|nincs_ilyen|validation_status/)
    assert.deepEqual(qualityReport(structuredClone(fixture), VKMM_SUB_DIMENSIONS, pipeline, { synthetic: true }), r)
    assert.match(renderQualityMd(r), /^# SZINTETIKUS/)
    assert.equal(r.synthetic, true)
  })
  test('felület: hiányzó bejegyzés is „nincs adat”; elutasított és tartományon kívüli érték nem jelenik meg; előzetes külön számolva', () => {
    const s = summarizeFamilyEnv(fixture.job_family_env_profile[1].entries as any)
    assert.equal(s.total, 51); assert.equal(s.withValue.length, 1); assert.equal(s.provisional, 1); assert.equal(s.unknownCodes.length, 50)
    assert.equal(formatFamilyEnvValue(e(ord, 0) as any), null)
    assert.equal(formatFamilyEnvValue(e(boo, true, 'rejected') as any), null)
    const a = summarizeFamilyEnv(fixture.job_family_env_profile[0].entries as any)
    assert.equal(a.withValue.length, 3); assert.equal(a.provisional, 1)
    // a családszintű összevetés sem használja az elutasított / érvénytelen értéket (ismeretlen, nem nehézség)
    const cmp = compareFamilyEnvironment([], fixture.job_family_env_profile[1].entries as any, VKMM_SUB_DIMENSIONS)
    assert.equal(cmp.referenceCoverage.withReference, 1)
    assert.equal(cmp.mayBeHard.length, 0)
    const ui = code('components/vedett-karrier/discovery/FamilyEnvProfileSection.tsx')
    assert.match(ui, /family-env-legend/); assert.match(ui, /Előzetes/); assert.match(ui, /nincs adat/)
  })
})
