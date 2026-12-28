// F19 – Preferencialap 2.0: 12 eltérő szintetikus preferencialap generálása (szöveg + PDF), adatminimalizálás,
// saját szöveg tisztítása, egészségügyi kifejezések figyelmeztetése, PDF-szövegkinyerés (saját ToUnicode-elemző;
// ha a gépen van pdftotext, azzal is keresztellenőrizve), PDF-metaadat és -biztonsági fejlécek.
import { test, describe } from 'node:test'
import assert from 'node:assert/strict'
import { inflateSync } from 'node:zlib'
import { execFileSync } from 'node:child_process'
import { writeFileSync, mkdtempSync, readFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { VKMM_SUB_DIMENSIONS } from '../../lib/vedett-karrier/seed/vkmm-seed.ts'
import {
  PREFERENCE_TOPICS, TOPIC_CODES, SHEET_HEADINGS, SHEET_LIMITS, assembleSheet, buildTopicPreviews, detectSensitiveTerms,
  sanitizeOwnText, normalizeChoice,
} from '../../lib/vedett-karrier/preferencialap/sheet.ts'
import { renderPreferencePdf, textToBlocks } from '../../lib/vedett-karrier/pdf/preference-pdf.ts'
import { PDF_SECURITY_HEADERS, pdfResponse, preferencePdfBytes } from '../../lib/vedett-karrier/pdf/response.ts'
import { preferenceColumns } from '../../scripts/e2e/_vkmm-preference-fixture.mjs'
import type { SavedDimensionRow } from '../../lib/vedett-karrier/profile/types.ts'

const SUBS = VKMM_SUB_DIMENSIONS.filter(s => s.is_active)
const DATE = new Date('2026-12-29T10:00:00Z')

function row(code: string, over: Partial<SavedDimensionRow> = {}): SavedDimensionRow {
  const sub = SUBS.find(s => s.code === code)!
  const c = preferenceColumns(sub) as Record<string, unknown>
  const j = (v: unknown) => (typeof v === 'string' && v.startsWith('[') ? JSON.parse(v) : v)
  return {
    sub_dimension_code: code, importance_level: 'medium', is_unknown: false, unknown_reason: null, user_note: null,
    preferred_max_value: (c.preferred_max_value as number) ?? null, acceptable_max_value: (c.acceptable_max_value as number) ?? null,
    preferred_min_value: (c.preferred_min_value as number) ?? null, acceptable_min_value: (c.acceptable_min_value as number) ?? null,
    preferred_categories_json: j(c.preferred_categories_json) as string[] ?? null, acceptable_categories_json: j(c.acceptable_categories_json) as string[] ?? null,
    preferred_boolean: (c.preferred_boolean as boolean) ?? null, acceptable_boolean_json: j(c.acceptable_boolean_json) as boolean[] ?? null,
    preferred_min_frequency: (c.preferred_min_frequency as string) ?? null, preferred_max_frequency: (c.preferred_max_frequency as string) ?? null,
    acceptable_min_frequency: (c.acceptable_min_frequency as string) ?? null, acceptable_max_frequency: (c.acceptable_max_frequency as string) ?? null,
    ...over,
  }
}
const unknown = (code: string, reason: 'dont_know' | 'depends' | 'prefer_not') => row(code, { is_unknown: true, unknown_reason: reason })

// ── PDF-szövegkinyerés: objektumok → ToUnicode CMap → tartalomfolyam Tf/Tj ──
function extractPdfText(pdf: Buffer): { pages: string[]; info: string; raw: string } {
  const s = pdf.toString('latin1')
  const objs = new Map<number, { dict: string; stream?: Buffer }>()
  for (const m of s.matchAll(/(\d+) 0 obj\n([\s\S]*?)\nendobj/g)) {
    const body = m[2], si = body.indexOf('\nstream\n')
    if (si < 0) objs.set(+m[1], { dict: body })
    else {
      const data = Buffer.from(body.slice(si + 8, body.lastIndexOf('\nendstream')), 'latin1')
      objs.set(+m[1], { dict: body.slice(0, si), stream: /FlateDecode/.test(body.slice(0, si)) ? inflateSync(data) : data })
    }
  }
  const cmapOf = (fontObj: number) => {
    const tu = +objs.get(fontObj)!.dict.match(/\/ToUnicode (\d+) 0 R/)![1]
    const map = new Map<string, string>()
    for (const m of objs.get(tu)!.stream!.toString('latin1').matchAll(/<([0-9A-F]{4})> <([0-9A-F]+)>/g)) {
      const units = m[2].match(/.{4}/g)!.map(h => parseInt(h, 16)); map.set(m[1], String.fromCharCode(...units))
    }
    return map
  }
  const pages: string[] = []
  for (const [, o] of objs) {
    if (!/\/Type \/Page\b/.test(o.dict)) continue
    const fonts = new Map<string, Map<string, string>>()
    for (const m of o.dict.matchAll(/\/(F\d+) (\d+) 0 R/g)) fonts.set(m[1], cmapOf(+m[2]))
    const content = objs.get(+o.dict.match(/\/Contents (\d+) 0 R/)![1])!.stream!.toString('latin1')
    let cur: Map<string, string> | undefined, text = ''
    for (const line of content.split('\n')) {
      const tf = line.match(/^\/(F\d+) [\d.]+ Tf$/); if (tf) { cur = fonts.get(tf[1]); continue }
      const tj = line.match(/^<([0-9A-F]*)> Tj$/); if (tj) { for (const g of tj[1].match(/.{4}/g) ?? []) text += cur!.get(g) ?? '\uFFFD'; continue }
      if (line === 'ET') text += '\n'
    }
    pages.push(text)
  }
  const infoRef = +s.match(/\/Info (\d+) 0 R/)![1]
  return { pages, info: objs.get(infoRef)!.dict, raw: s }
}
const pdftotext = (() => { try { execFileSync('pdftotext', ['-v'], { stdio: 'ignore' }); return true } catch { return false } })()
function popplerText(pdf: Buffer): string {
  const dir = mkdtempSync(join(tmpdir(), 'vk-f19-')); const f = join(dir, 'a.pdf'); writeFileSync(f, pdf)
  execFileSync('pdftotext', ['-enc', 'UTF-8', f, join(dir, 'a.txt')]); return readFileSync(join(dir, 'a.txt'), 'utf8')
}
const norm = (t: string) => t.replace(/\s+/g, ' ').trim()

// ── 12 eltérő szintetikus forgatókönyv ──
interface Scenario { name: string; rows: SavedDimensionRow[]; choice: { title?: string; intro?: string; topics: string[]; ownTexts?: Record<string, string> }; expectSections: number; mustContain: string[]; mustNotContain: string[] }
const ALL_ROWS = SUBS.map(s => row(s.code))
const LONG = 'Ha egy feladat változik, kérem, előtte írásban jelezzétek, és adjatok időt az átállásra. '.repeat(20)
const SCENARIOS: Scenario[] = [
  { name: '1. teljes profil, mind a 10 téma', rows: ALL_ROWS, choice: { topics: [...TOPIC_CODES] }, expectSections: 10, mustContain: ['Kommunikáció', 'Visszajelzés', 'Zajszint'], mustNotContain: [] },
  { name: '2. csak kommunikáció', rows: ALL_ROWS, choice: { topics: ['kommunikacio'] }, expectSections: 1, mustContain: ['Kommunikáció', 'Írásos kommunikáció'], mustNotContain: ['Zajszint', 'Betanulás'] },
  { name: '3. érzékszervi + szünetek, saját szöveggel', rows: ALL_ROWS, choice: { topics: ['erzekszervi', 'szunetek'], ownTexts: { erzekszervi: 'Fülhallgatót szívesen használok.' } }, expectSections: 2, mustContain: ['Fülhallgatót szívesen használok.', 'Szünetek'], mustNotContain: ['Kommunikáció'] },
  { name: '4. „Nem szeretnék válaszolni” soha nem kerül bele', rows: [unknown('env_noise', 'prefer_not'), row('env_light')], choice: { topics: ['erzekszervi'] }, expectSections: 1, mustContain: ['Megvilágítás'], mustNotContain: ['Zajszint', 'nem kívántam'] },
  { name: '5. „Helyzettől függ” és „Nem tudom” semleges mondattal', rows: [unknown('task_interruptions', 'depends'), unknown('task_switching', 'dont_know')], choice: { topics: ['megszakitasok'] }, expectSections: 1, mustContain: ['helyzettől függ, szívesen egyeztetem', 'még nem tudom pontosan'], mustNotContain: ['nehézség', 'probléma'] },
  { name: '6. üres profil, csak saját szöveg', rows: [], choice: { topics: ['valtozasok'], ownTexts: { valtozasok: 'Egy nappal előtte szóljatok, ha lehet.' } }, expectSections: 1, mustContain: ['Változások előzetes jelzése', 'Egy nappal előtte'], mustNotContain: ['•'] },
  { name: '7. hosszú bemutatkozás és hosszú saját szöveg (tördelés, több oldal)', rows: ALL_ROWS, choice: { intro: LONG, topics: [...TOPIC_CODES], ownTexts: Object.fromEntries(TOPIC_CODES.map(c => [c, LONG])) }, expectSections: 10, mustContain: ['Bemutatkozás', 'átállásra'], mustNotContain: [] },
  { name: '8. ékezetek: ő, ű, Ő, Ű, „idézőjel”, nagybetűs cím', rows: [row('support_change_notice')], choice: { title: 'ŐSZI ÁRVÍZTŰRŐ TÜKÖRFÚRÓGÉP', intro: 'Szőke Ődön vagyok, űrlapokat töltök ki „pontosan”.', topics: ['valtozasok'] }, expectSections: 1, mustContain: ['ŐSZI ÁRVÍZTŰRŐ TÜKÖRFÚRÓGÉP', 'Szőke Ődön', '„pontosan”'], mustNotContain: [] },
  { name: '9. ismeretlen témakód és hamis sor eldobva', rows: ALL_ROWS, choice: { topics: ['kommunikacio', 'diagnozis', '__proto__'], ownTexts: { diagnozis: 'NEM KERÜLHET BE' } }, expectSections: 1, mustContain: ['Kommunikáció'], mustNotContain: ['NEM KERÜLHET BE', 'diagnozis'] },
  { name: '10. a Munkaprofil privát megjegyzése nem kerül bele automatikusan', rows: [row('env_noise', { user_note: 'PRIVÁT-MEGJEGYZÉS: orvosi kezelés' })], choice: { topics: ['erzekszervi'] }, expectSections: 1, mustContain: ['Zajszint'], mustNotContain: ['PRIVÁT-MEGJEGYZÉS', 'orvosi'] },
  { name: '11. vezérlő- és irányváltó karakterek kiszűrve, generált sort nem utánozhat', rows: [row('time_shift_work')], choice: { title: 'Lap\u0000\u202Eneve', topics: ['munkarend'], ownTexts: { munkarend: '• hamis generált sor\nKommunikáció\n\u0007csengő' } }, expectSections: 1, mustContain: ['Lapneve', '– hamis generált sor', 'Kommunikáció.', 'csengő'], mustNotContain: ['\u0000', '\u202E', '\u0007'] },
  { name: '12. kiválasztott, de adat nélküli téma kimarad', rows: [row('support_feedback_freq')], choice: { topics: ['visszajelzes', 'kommunikacio'] }, expectSections: 1, mustContain: ['Visszajelzés'], mustNotContain: ['Kommunikáció'] },
]

describe('F19 – 12 eltérő szintetikus preferencialap (szöveg + PDF)', () => {
  for (const sc of SCENARIOS) {
    test(sc.name, () => {
      const previews = buildTopicPreviews(sc.rows, SUBS)
      const sheet = assembleSheet(sc.choice, previews, DATE)
      assert.equal(sheet.sections.length, sc.expectSections, JSON.stringify(sheet.sections.map(s => s.code)))
      for (const m of sc.mustContain) assert.ok(sheet.text.includes(m), `hiányzik a szövegből: ${m}`)
      for (const m of sc.mustNotContain) assert.ok(!sheet.text.includes(m), `nem kerülhet bele: ${m}`)
      assert.match(sheet.text, /Ez nem alkalmassági értékelés, nem diagnózis és nem rangsor\./)
      assert.match(sheet.text, /Készült: 2026\. december 29\./)
      // determinisztikus: azonos bemenet → azonos kimenet
      assert.equal(assembleSheet(sc.choice, buildTopicPreviews(sc.rows, SUBS), DATE).text, sheet.text)
      // a kiválasztott dimenziókódok csak létező, a lapra került aldimenziók
      for (const c of sheet.selectedDimensionCodes) assert.ok(SUBS.some(s => s.code === c))

      const pdf = preferencePdfBytes(sheet.text)
      assert.equal(pdf.subarray(0, 8).toString('latin1'), '%PDF-1.7')
      assert.ok(pdf.toString('latin1').trimEnd().endsWith('%%EOF'))
      const ex = extractPdfText(pdf)
      const all = norm(ex.pages.join(' '))
      for (const m of sc.mustContain) assert.ok(all.includes(norm(m).slice(0, 60)), `PDF-ből hiányzik: ${m}`)
      for (const m of sc.mustNotContain) if (m.trim()) assert.ok(!all.includes(norm(m)), `PDF-ben nem lehet: ${m}`)
      assert.ok(!all.includes('\uFFFD'), 'minden glyph-nek van Unicode-megfeleltetése')
      assert.match(all, /1\/\d+\. oldal/)
      if (pdftotext) {
        const pt = norm(popplerText(pdf))
        for (const m of sc.mustContain) assert.ok(pt.includes(norm(m).slice(0, 40)), `pdftotext: hiányzik: ${m}`)
      }
      if (sc.name.startsWith('7.')) assert.ok(ex.pages.length >= 2, `hosszú szöveg több oldalra tördelődik (oldalak: ${ex.pages.length})`)
    })
  }
})

describe('F19 – PDF biztonság és metaadat-minimalizálás', () => {
  test('az Info szótárban csak általános cím és előállító; nincs szerző, dátum, XMP, JavaScript', () => {
    const sheet = assembleSheet({ title: 'Kovács-Szintetikus Ödön lapja', topics: ['kommunikacio'] }, buildTopicPreviews(ALL_ROWS, SUBS), DATE)
    const { info, raw } = extractPdfText(preferencePdfBytes(sheet.text))
    assert.match(info, /\/Title <FEFF/); assert.match(info, /\/Producer \(Vedett Karrier\)/)
    assert.doesNotMatch(info, /Author|CreationDate|ModDate|Creator|Subject|Keywords/)
    assert.doesNotMatch(raw, /\/Metadata|\/JavaScript|\/JS |\/OpenAction|\/AA |\/URI|\/Launch|\/EmbeddedFile/)
    assert.ok(!raw.includes('Kovács-Szintetikus'), 'a felhasználói cím nem nyers szövegként (kereshető metaadatként) van a fájlban')
  })
  test('válaszfejlécek: no-store, noindex, nosniff, no-referrer, általános fájlnév', () => {
    const r = pdfResponse(Buffer.from('%PDF-1.7\n'), false)
    assert.equal(r.headers.get('content-type'), 'application/pdf')
    assert.match(r.headers.get('cache-control')!, /no-store/)
    assert.match(r.headers.get('x-robots-tag')!, /noindex/)
    assert.equal(r.headers.get('x-content-type-options'), 'nosniff')
    assert.equal(r.headers.get('referrer-policy'), 'no-referrer')
    assert.equal(r.headers.get('content-disposition'), 'attachment; filename="munkakorulmenyeim.pdf"')
    assert.ok(Object.keys(PDF_SECURITY_HEADERS).length >= 4)
  })
  test('a betűkészletben nem szereplő karakter „?”-ként, a túl hosszú szó karakterenként tördelődik', () => {
    const pdf = renderPreferencePdf(textToBlocks(`Cím\nEmoji: 😀 kínai: 中文\n${'x'.repeat(500)}`))
    const t = extractPdfText(pdf).pages.join('')
    assert.ok(t.includes('Emoji: ? kínai: ??'))
    const xs = t.split('\n').filter(l => /^x+$/.test(l))
    assert.ok(xs.length >= 2 && xs.join('').length === 500, `tördelt sorok: ${xs.map(x => x.length)}`)
  })
})

describe('F19 – adatminimalizálás és bemenet-tisztítás', () => {
  test('a 10 téma a meglévő, aktív Munkaprofil-kérdésekre képez le; egy kérdés legfeljebb egy témában', () => {
    assert.equal(PREFERENCE_TOPICS.length, 10)
    const seen = new Set<string>()
    for (const t of PREFERENCE_TOPICS) for (const c of t.subCodes) {
      assert.ok(SUBS.some(s => s.code === c), `nem létező kérdés: ${c}`); assert.ok(!seen.has(c), `ismétlődik: ${c}`); seen.add(c)
    }
    assert.deepEqual(SHEET_HEADINGS.slice(1), PREFERENCE_TOPICS.map(t => t.label_hu))
  })
  test('hosszkorlátok és a cím egysoros', () => {
    const c = normalizeChoice({ title: 'a\nb'.repeat(200), intro: 'x'.repeat(5000), topics: ['kommunikacio'], ownTexts: { kommunikacio: 'y'.repeat(5000) } })
    assert.ok(c.title.length <= SHEET_LIMITS.title && !c.title.includes('\n'))
    assert.equal(c.intro.length, SHEET_LIMITS.intro); assert.equal(c.ownTexts.kommunikacio.length, SHEET_LIMITS.topicText)
    assert.equal(sanitizeOwnText(42, 10), ''); assert.equal(sanitizeOwnText('a\n\n\n\nb', 10), 'a\n\nb')
  })
  test('egészségügyi / diagnosztikus kifejezés figyelmeztetést ad (ékezettől függetlenül), a hétköznapi szöveg nem', () => {
    assert.deepEqual(detectSensitiveTerms('Autizmus spektrumzavarom van, gyógyszert szedek.'), ['autizmus', 'gyogyszer'])
    assert.ok(detectSensitiveTerms('ADHD').includes('adhd'))
    assert.ok(detectSensitiveTerms('Diagnózisom nincs').includes('diagnozis'))
    assert.deepEqual(detectSensitiveTerms('Szeretem a csendes, rendezett munkahelyet és a reggeli kezdést.'), [])
  })
})
