// W2 – F28 nyilvános kezdőlap, F29 álláskeresői onboarding, F30 Karrieriránytű 3.0: tiszta logika + forrásszintű invariánsok.
import { test, describe } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import {
  computeOnboardingProgress, resumeDimensionIndex, parseStepParam, dimensionAnswered, WITHDRAW_DELETES_HU, WITHDRAW_KEEPS_HU,
} from '../../lib/vedett-karrier/onboarding/progress.ts'
import { landingCta, currentLandingCta, HOW_IT_WORKS, NOT_DOING, FAQ, PRIVACY_SUMMARY } from '../../lib/vedett-karrier/landing/content.ts'
import { KARRIER_PERSONAL_CLOSED_MESSAGE } from '../../lib/vedett-karrier/legal/gate.ts'
import {
  suggestPlanSteps, suggestPlanStepsWithReasons, parsePlanFilter, filterPlanSteps, countPlanByStatus, toggleDoneTarget,
} from '../../lib/vedett-karrier/discovery/plan.ts'
import { VKMM_DIMENSIONS, VKMM_SUB_DIMENSIONS } from '../../lib/vedett-karrier/seed/vkmm-seed.ts'

const read = (p: string) => readFileSync(p, 'utf8')
const FORBIDDEN = /pontszám(?!ot rólad)|\d+\s*%|legjobb találat|top match|alkalmas(sági)? (vagy|ítélet)|#1\b/i

describe('F29 – onboarding-haladás (tiszta)', () => {
  const base = { consent: true, profileAnswered: 0, profileTotal: 40, skillCount: 0, interestCount: 0 }
  test('hozzájárulás nélkül minden személyes lépés „még nem kezdted el”, a folytatás a hozzájárulás', () => {
    const p = computeOnboardingProgress({ ...base, consent: false, profileAnswered: 12, skillCount: 3 })
    assert.deepEqual(p.steps.map(s => s.state), ['todo', 'todo', 'todo', 'todo'])
    assert.equal(p.next?.key, 'hozzajarulas')
    assert.match(p.next!.href, /^\/vedett-karrier\/hozzajarulas\?next=\/vedett-karrier\/munkaprofil$/)
  })
  test('elkezdett munkaprofil → „Folytatom: Munkaprofil”, az állapot szöveges, nem százalék', () => {
    const p = computeOnboardingProgress({ ...base, profileAnswered: 7 })
    assert.equal(p.steps[1].state, 'started')
    assert.equal(p.next?.label, 'Folytatom: Munkaprofil')
    assert.match(p.steps[1].detail, /7 kérdésre válaszoltál a 40-ból/)
    for (const s of p.steps) assert.doesNotMatch(s.detail, /%|pont/)
  })
  test('kész munkaprofil után a képességek, majd az Iránytű következik', () => {
    const a = computeOnboardingProgress({ ...base, profileAnswered: 40 })
    assert.equal(a.steps[1].state, 'done'); assert.equal(a.next?.key, 'kepessegek')
    const b = computeOnboardingProgress({ ...base, profileAnswered: 40, skillCount: 2 })
    assert.equal(b.steps[3].state, 'ready'); assert.equal(b.next?.key, 'karrieriranytu'); assert.equal(b.doneCount, 3)
  })
  test('érdeklődés is elég az Iránytűhöz; a kihagyott munkaprofil nem tiltja a továbblépést', () => {
    const p = computeOnboardingProgress({ ...base, interestCount: 1 })
    assert.equal(p.steps[2].state, 'done'); assert.equal(p.steps[3].state, 'ready')
    assert.equal(p.next?.key, 'munkaprofil')   // javaslat, nem kötelezés
  })
  test('érvénytelen / negatív számok nem okoznak hibát és nem válnak hamis „kész” állapottá', () => {
    const p = computeOnboardingProgress({ consent: true, profileAnswered: Number.NaN, profileTotal: -1, skillCount: -5, interestCount: Infinity })
    assert.equal(p.steps[1].state, 'todo'); assert.equal(p.steps[2].state, 'todo')
  })
})

describe('F29 – munkaprofil folytatása megszakítás után', () => {
  const dims = VKMM_DIMENSIONS.map(d => d.code)
  test('nincs mentett válasz → 1. rész, nincs „folytatás” üzenet', () => {
    assert.deepEqual(resumeDimensionIndex(dims, VKMM_SUB_DIMENSIONS, []), { index: 0, resumed: false, allAnswered: false })
  })
  test('az első két rész kész → a 3. résznél folytatódik', () => {
    const answered = VKMM_SUB_DIMENSIONS.filter(s => s.dimension_code === dims[0] || s.dimension_code === dims[1]).map(s => s.code)
    const r = resumeDimensionIndex(dims, VKMM_SUB_DIMENSIONS, answered)
    assert.equal(r.index, 2); assert.equal(r.resumed, true)
  })
  test('hézagos kitöltés → az első hiányos rész (visszalépés adatvesztés nélkül később)', () => {
    const answered = VKMM_SUB_DIMENSIONS.filter(s => s.dimension_code !== dims[1]).map(s => s.code)
    assert.equal(resumeDimensionIndex(dims, VKMM_SUB_DIMENSIONS, answered).index, 1)
  })
  test('minden kész → áttekintés az 1. résztől', () => {
    assert.deepEqual(resumeDimensionIndex(dims, VKMM_SUB_DIMENSIONS, VKMM_SUB_DIMENSIONS.map(s => s.code)), { index: 0, resumed: false, allAnswered: true })
  })
  test('?resz= paraméter: 1-alapú, tartományon kívül / szemét → null', () => {
    assert.equal(parseStepParam('3', 10), 2)
    assert.equal(parseStepParam(['10'], 10), 9)
    for (const bad of ['0', '11', '-1', '2.5', 'abc', '', undefined, null, '1e2', '9999']) assert.equal(parseStepParam(bad as string, 10), null, String(bad))
  })
  test('rész-pipa: csak ha a rész minden kérdése mentve', () => {
    const subs = VKMM_SUB_DIMENSIONS.filter(s => s.dimension_code === dims[0])
    assert.equal(dimensionAnswered(dims[0], VKMM_SUB_DIMENSIONS, new Set(subs.map(s => s.code))), true)
    assert.equal(dimensionAnswered(dims[0], VKMM_SUB_DIMENSIONS, new Set(subs.slice(1).map(s => s.code))), false)
    assert.equal(dimensionAnswered('nincs-ilyen', VKMM_SUB_DIMENSIONS, new Set()), false)
  })
})

describe('F29 – hozzájárulás visszavonása és a saját Karrier-adatok törlése', () => {
  const MIG = read('supabase/migrations/20261215000000_vedett_karrier_legal_consent.sql')
  const PLAN_MIG = read('supabase/migrations/20261229000300_vedett_karrier_discovery_plan_saved.sql')
  test('a felületi tájékoztatás minden törlődő adatkört megnevez, amelyet az RPC + trigger ténylegesen töröl', () => {
    for (const t of ['work_preference_documents', 'vk_compatibility_results', 'career_interests', 'user_skills', 'career_profile_dimensions', 'career_profiles'])
      assert.match(MIG, new RegExp(`DELETE FROM ${t} WHERE`), t)
    assert.match(PLAN_MIG, /personalization_consent_withdrawn/)
    for (const t of ['vk_development_steps', 'vk_saved_opportunities']) assert.match(PLAN_MIG, new RegExp(t))
    const txt = WITHDRAW_DELETES_HU.join(' | ')
    for (const w of [/Munkaprofil/, /képesség/, /érdeklődés/, /Kompatibilitási/, /összefoglaló.*megosztási link/, /fejlődési terv/, /mentett munkalehetőség/]) assert.match(txt, w)
    assert.match(WITHDRAW_KEEPS_HU.join(' '), /fiókod/)
  })
  test('a visszavonás kifejezett megerősítést kér – a böngészőben ÉS a szerverműveletben', () => {
    const forms = read('app/vedett-karrier/hozzajarulas/ConsentForms.tsx')
    const actions = read('app/vedett-karrier/hozzajarulas/actions.ts')
    assert.match(forms, /name="confirm" value="1" required/)
    assert.match(actions, /formData\.get\('confirm'\) !== '1'/)
    assert.ok(actions.indexOf("formData.get('confirm')") < actions.indexOf("rpc('vk_withdraw_personalization')"), 'a megerősítés az RPC előtt')
  })
  test('a törlés jól látható: a lépésjelzőből és a hozzájárulási oldal „adataim” horgonyáról elérhető', () => {
    assert.match(read('components/vedett-karrier/KarrierFlowNav.tsx'), /href="\/vedett-karrier\/hozzajarulas#adataim"/)
    assert.match(read('app/vedett-karrier/hozzajarulas/page.tsx'), /id="adataim"/)
  })
})

describe('F28 – nyilvános kezdőlap', () => {
  const PAGE = read('app/vedett-karrier/page.tsx')
  test('kapuállapothoz igazodó CTA: zárt kapunál őszinte üzenet és nyilvános böngészés, nyitottnál Munkaprofil', () => {
    const closed = landingCta(false), open = landingCta(true)
    assert.equal(closed.seekerNote, KARRIER_PERSONAL_CLOSED_MESSAGE)
    assert.equal(closed.seekerPrimary.href, '/vedett-karrier/lehetosegek')
    assert.equal(open.seekerNote, null)
    assert.equal(open.seekerPrimary.href, '/vedett-karrier/munkaprofil')
    assert.match(PAGE, /currentLandingCta\(\)/)
    assert.equal(currentLandingCta({ VK_PERSONAL_FEATURES_OPEN: 'true', VERCEL_ENV: 'production' }).open, false)   // production: mindig zárt
    assert.equal(currentLandingCta({ VK_PERSONAL_FEATURES_OPEN: 'true' }).open, true)
    assert.equal(currentLandingCta({}).open, false)
  })
  test('3–5 lépéses „Hogyan működik?”, „Mit NEM csinál” (pontszám, rangsor, diagnózis, automatikus döntés), GYIK, adatvédelem', () => {
    assert.ok(HOW_IT_WORKS.length >= 3 && HOW_IT_WORKS.length <= 5)
    const nd = NOT_DOING.join(' ')
    for (const w of [/pontszám/, /rangsorol/, /diagnózis/, /döntés/]) assert.match(nd, w)
    assert.ok(FAQ.length >= 4); assert.ok(PRIVACY_SUMMARY.length >= 3)
    for (const id of ['vk-for-seekers', 'vk-for-employers', 'vk-how', 'vk-not-doing', 'vk-privacy', 'vk-faq', 'vk-help', 'vk-onboarding', 'vk-latest']) assert.match(PAGE, new RegExp(`id="${id}"`), id)
    assert.match(PAGE, /href="\/adatkezelesi-tajekoztato#vedett-karrier"/)
    assert.match(PAGE, /href="\/vedett-karrier\/munkaltato"/)
  })
  test('nincs kitalált tartalom: nincs beégetett munkáltató, vélemény, statisztika; üres állapot valódi adat hiányában', () => {
    const all = [PAGE, read('lib/vedett-karrier/landing/content.ts')].join('\n')
    assert.doesNotMatch(all, /Kft\.?["'<]|Zrt\.|„[^”]{3,}” – |\b\d{2,}\s*(felhasználó|munkáltató|állás|sikeres)|értékelés: ★|csillag/i)
    assert.match(PAGE, /latest\.length === 0/)
    assert.match(PAGE, /Jelenleg nincs nyilvános munkalehetőség/)
    assert.match(read('lib/vedett-karrier/landing/data.ts'), /\.eq\('status', 'active'\)/)
  })
  test('a felületi szövegben nincs pontszám, százalék, „legjobb találat”, alkalmassági ítélet', () => {
    for (const t of [...HOW_IT_WORKS.map(h => h.text), ...FAQ.map(f => f.a), ...PRIVACY_SUMMARY]) assert.doesNotMatch(t, FORBIDDEN, t)
  })
  test('SEO: title / description / kanonikus / Open Graph a nyilvános oldalakon; a személyes oldalak noindex-esek maradnak', () => {
    const seo = read('lib/vedett-karrier/seo.ts')
    for (const k of ['openGraph', 'twitter', 'canonical', 'description', 'metadataBase']) assert.match(seo, new RegExp(k))
    for (const f of ['app/vedett-karrier/page.tsx', 'app/vedett-karrier/lehetosegek/page.tsx', 'app/vedett-karrier/munkakorcsaladok/page.tsx'])
      assert.match(read(f), /karrierPublicMetadata\(/, f)
    for (const f of ['app/vedett-karrier/munkaprofil/page.tsx', 'app/vedett-karrier/kepessegek/page.tsx', 'app/vedett-karrier/hozzajarulas/page.tsx'])
      assert.match(read(f), /index: false/, f)
  })
  test('anonim látogatónál nincs személyes lekérdezés (a haladás csak bejelentkezve, nyitott kapunál töltődik)', () => {
    assert.match(PAGE, /user && open \? loadOnboardingProgress\(user\.id\)/)
  })
})

describe('F30 – Karrieriránytű 3.0: fejlődési terv és mentett lehetőségek', () => {
  test('javaslatok „Miért javasoljuk?” indoklással; a cím-lista visszafelé kompatibilis', () => {
    const inp = { familyName: 'Adatrögzítés', developableSkillNames: ['Táblázatkezelés'], questions: ['?'] }
    const r = suggestPlanStepsWithReasons(inp)
    assert.deepEqual(suggestPlanSteps(inp), r.map(x => x.title))
    assert.ok(r.length <= 5 && r.every(x => x.why.length > 20))
    for (const x of r) assert.doesNotMatch(x.why, FORBIDDEN, x.why)
    assert.match(r[1].why, /nem jelenti, hogy nem lennél alkalmas/)
  })
  test('előzetes (nem ellenőrzött) képesség–munkatípus kapcsolatnál az indoklás ezt őszintén kimondja', () => {
    const r = suggestPlanStepsWithReasons({ familyName: 'X', developableSkillNames: ['Y'], skillLinkPreliminary: true })
    assert.match(r.find(x => /gyakorlást/.test(x.title))!.why, /előzetes adat, szakértő még nem ellenőrizte/)
    const v = suggestPlanStepsWithReasons({ familyName: 'X', developableSkillNames: ['Y'], skillLinkPreliminary: false })
    assert.doesNotMatch(v.find(x => /gyakorlást/.test(x.title))!.why, /előzetes/)
  })
  test('állapotszűrő, darabszám (nem százalék) és a „Kész” kapcsoló', () => {
    const steps = [{ status: 'done' as const }, { status: 'planned' as const }, { status: 'done' as const }, { status: 'paused' as const }]
    assert.equal(parsePlanFilter('done'), 'done'); assert.equal(parsePlanFilter('kesz'), 'osszes'); assert.equal(parsePlanFilter(undefined), 'osszes')
    assert.equal(filterPlanSteps(steps, 'done').length, 2); assert.equal(filterPlanSteps(steps, 'osszes').length, 4)
    assert.deepEqual(countPlanByStatus(steps), { planned: 1, in_progress: 0, done: 2, paused: 1 })
    assert.equal(toggleDoneTarget('done'), 'planned'); assert.equal(toggleDoneTarget('paused'), 'done')
  })
  test('a terv oldala: szerkeszthető munkatípus és állapot, szűrő megőrzése, nincs haladási százalék', () => {
    const src = read('app/vedett-karrier/karrieriranytu/fejlodesi-terv/page.tsx')
    assert.match(src, /name="family" defaultValue=\{s\.job_family_slug/)
    assert.match(src, /name="status" defaultValue=\{s\.status\}/)
    assert.match(src, /Miért javasoljuk\?/)
    assert.doesNotMatch(src, /%\}|progressbar/)
    const act = read('lib/vedett-karrier/discovery/actions.ts')
    assert.match(act, /if \(fd\.has\('family'\)\) patch\.job_family_slug/)
    assert.match(act, /planBack\(fd, \{ ok: 'torolve' \}\)/)
  })
  test('mentett lehetőségek: őszinte hiányjelzés, nem elérhetők eltávolítása megerősítéssel, csak saját sorok', () => {
    const src = read('app/vedett-karrier/karrieriranytu/mentett-lehetosegek/page.tsx')
    assert.match(src, /körülményről nincs adat/)
    assert.match(src, /nem jelent sem előnyt, sem hátrányt/)
    assert.match(src, /removeUnavailableSaved/)
    const act = read('lib/vedett-karrier/discovery/actions.ts')
    const fn = act.slice(act.indexOf('export async function removeUnavailableSaved'))
    assert.match(fn, /str\(fd, 'confirm'\) !== '1'/)
    assert.match(fn, /\.delete\(\)\.eq\('user_id', user\.id\)/)
  })
})

describe('F29 – munkaprofil-varázsló: automatikus mentés, folytatás, „Később folytatom”', () => {
  const W = read('components/vedett-karrier/MunkaprofilWizard.tsx')
  test('debounce-olt automatikus mentés, amely a sikertelen választ nem ismétli végtelenül', () => {
    assert.match(W, /AUTOSAVE_MS = \d{4}/)
    assert.match(W, /opts\?\.auto && subStates\[sub\.code\]\?\.saveError/)
  })
  test('a mentés közbeni módosítás nem vész el (revízió-számláló)', () => {
    assert.match(W, /changedMeanwhile/)
    assert.match(W, /dirty: !result\.ok \|\| changedMeanwhile/)
  })
  test('URL-ben tartott rész, „Később folytatom”, a Mentés gomb mindig használható', () => {
    assert.match(W, /#resz=\$\{currentDimIdx \+ 1\}/)
    assert.doesNotMatch(W, /searchParams\.set\('resz'/)
    assert.match(W, /Később folytatom/)
    assert.match(W, /router\.push\('\/vedett-karrier\?mentve=1'\)/)
    assert.doesNotMatch(W, /disabled=\{isSaving \|\| !hasDirty\}/)
    // a fókuszcél címsor nem lehet „csak fókuszkor látható” (kattintáskor elcsúsztatná a tartalmat)
    assert.doesNotMatch(W, /sr-only focus:not-sr-only/)
  })
})
