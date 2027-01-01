/**
 * F32 – sikertelen tulajdonosi UAT helyreállítása: menünavigációs előellenőrzés, szintetikus UAT-adatok, helyi fixture,
 * UAT-első indító. A tesztek a forrásfájlok szerződéseit ellenőrzik (a böngészős futás a helyi stacken történik).
 */
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync, existsSync } from 'node:fs'
import { join } from 'node:path'
// @ts-expect-error – .mjs segédmodul típusdeklaráció nélkül
import { JOURNEYS, NOT_TESTABLE, summarize, stepSelector } from '../../scripts/vk-test-env/uat-nav-check.mjs'

const R = process.cwd()
const read = (p: string) => readFileSync(join(R, p), 'utf8')
type J = { role: string; id: string; label: string; steps: string[]; expect?: RegExp }

test('F32.1 menüút: az első lépés kötelezően a fejléc menüjéből, utána csak látható linkre kattintás (nincs közvetlen URL)', () => {
  assert.equal(stepSelector(0), 'header a[href]:visible')
  assert.equal(stepSelector(1), 'a[href]:visible')
  const src = read('scripts/vk-test-env/uat-nav-check.mjs')
  // a funkciókhoz vezető úton nincs page.goto – csak a kiinduló kezdőoldal és a belépési űrlap nyitható meg közvetlenül
  const gotos = [...src.matchAll(/page\.goto\((app \+[^)]*)\)/g)].map((m) => m[1])   // a fejléc-kommentben említett page.goto() nem hívás
  assert.ok(gotos.length > 0 && gotos.every((g) => /'\/belepes'|'\/'/.test(g)), `váratlan közvetlen URL: ${gotos.join(' | ')}`)
  assert.match(src, /input\[type=email\]/); assert.match(src, /button\[type=submit\]/)   // valódi űrlapos bejelentkezés, nem süti-injektálás
  assert.doesNotMatch(src, /addCookies|auth-token/)
})

test('F32.2 lefedettség: minden UAT-szerepkör és minden elkészült főfunkció szerepel a menüutak között', () => {
  const js = JOURNEYS as J[]
  const roles = new Set(js.map((j) => j.role))
  for (const r of ['uat-kitoltott', 'uat-uj-felhasznalo', 'uat-munkaltato', 'uat-munkaltato-fuggo', 'uat-admin', 'uat-szakerto']) assert.ok(roles.has(r), r)
  const last = js.map((j) => j.steps.at(-1) as string).join('\n')
  for (const p of ['munkaprofil', 'kepessegek', 'karrieriranytu', 'munkakorcsaladok', 'lehetosegek', 'kompatibilitas', 'mentett-lehetosegek', 'fejlodesi-terv',
    'preferencialap', 'hozzajarulas', 'munkaltato/profil', 'munkakorok/new', 'szerkesztes', 'munkaltato/lehetosegek', 'szakertoi-validacio',
    'admin/vedett-karrier/munkaltatok', 'admin/vedett-karrier/lehetosegek', 'admin/vedett-karrier/naplo', 'vedett-utvonal']) assert.ok(last.includes(p), `hiányzó funkció: ${p}`)
  assert.equal(new Set(js.map((j) => j.id)).size, js.length, 'egyedi azonosítók')
  for (const j of js) assert.ok(j.expect instanceof RegExp, `${j.id}: várt tartalom nélkül a betöltés nem bizonyít`)
})

test('F32.3 NOT_TESTABLE soha nem PASS; bármely FAIL → 1-es kilépési kód', () => {
  assert.deepEqual(summarize([{ status: 'PASS' }, { status: 'NOT_TESTABLE' }]), { pass: 1, fail: 0, not_testable: 1, exitCode: 0 })
  assert.equal(summarize([{ status: 'PASS' }, { status: 'FAIL' }, { status: 'NOT_TESTABLE' }]).exitCode, 1)
  assert.equal(summarize([{ status: 'NOT_TESTABLE' }]).pass, 0)
  for (const n of NOT_TESTABLE as { reason: string }[]) assert.ok(n.reason.length > 20, 'indoklás kötelező')
  assert.ok((NOT_TESTABLE as { id: string }[]).some((n) => n.id === 'R2'), 'az útvonaltervezés helyben nem kipróbálható – NOT_TESTABLE')
})

test('F32.4 a dokumentált belépési korlátot (20/perc) nem lazítjuk: egyszeri kivárás, rögzítve; második 429 FAIL', () => {
  const src = read('scripts/vk-test-env/uat-nav-check.mjs'), mw = read('middleware.ts')
  assert.match(mw, /pattern: \/\^\\\/belepes\/,\s+limit: 20, windowMs: 60_000/)
  assert.match(src, /status\(\) === 429/); assert.match(src, /notes\.push/); assert.match(src, /ismét 429-et adott/)
})

test('F32.5 UAT-adatok: pilot-hozzáférés csak a saját @uat.invalid fiókoknak, csak helyi célon; több állapotú szintetikus adat', () => {
  const s = read('scripts/vk-test-env/uat-setup.mjs')
  assert.match(s, /VK_TEST_TARGET !== 'local'/); assert.match(s, /assertKarrierTestTarget/)
  assert.match(s, /update profiles set pilot_access = array\['vedettmunka','vedett_route_beta'\] where id in \(select id from auth\.users where email like 'uat-%@uat\.invalid'\)/)
  assert.match(s, /update vk_settings set enabled = true where key = 'pilot_enabled'/)
  assert.match(s, /mkUser\('munkaltato-fuggo'/)                       // jóváhagyásra váró munkáltató
  assert.match(s, /vk_admin_moderation_hold/)                           // moderációra visszatartott lehetőség
  assert.match(s, /vk_saved_opportunities/)                             // mentett lehetőség
  assert.ok((s.match(/szintetikus/gi) ?? []).length >= 6, 'minden adat egyértelműen szintetikus')
  assert.doesNotMatch(s, /console\.log\([^)]*password/)                 // jelszó nem kerül a konzolra
})

test('F32.6 Védett Útvonal menüpont: a meglévő kapcsoló CSAK a helyi UAT-folyamatban; production és E2E-feltételek változatlanok', () => {
  const ps = read('scripts/vk-test-env/run-e2e-windows.ps1')
  assert.match(ps, /if \(\$Uat\) \{ \$env:VEDETT_ROUTE_ENABLED = 'true' \}/)
  assert.match(ps, /'VK_PERSONAL_FEATURES_OPEN', 'VEDETT_ROUTE_ENABLED',/)   // a futás végén törlődik
  assert.match(ps, /Step 'UAT: menünavigációs előellenőrzés \(fejléc-menü, kattintással\)' \{\n\s*if \(\(Run-Cmd 'uat-nav-check'/)
  // F32.1: elfogadási módban sikertelen menüellenőrzés után nem indul UAT; kivétel csak -Explore + elszigetelt funkcióhiba (F32.1d)
  const gate = 'if (-not $script:Failed -or ($Explore -and -not $preNav -and @($script:UatMarked).Count)) { Invoke-Uat }'
  assert.ok(ps.includes(gate) && ps.indexOf("uat-nav-check") < ps.indexOf(gate), 'sikertelen menüellenőrzés után (elfogadási mód) nem indul UAT')
  assert.match(read('lib/vedett-route/config.ts'), /process\.env\.VEDETT_ROUTE_ENABLED === "true"/)   // a kapcsoló logikája változatlan
})

test('F32.7 helyi /admin fixture: csak test-env, a repó production-definíciói, üres táblák, manifestben', () => {
  const f = 'supabase/test-env/karrier/98_local_platform_admin_minimal.sql'
  assert.ok(existsSync(join(R, f))); assert.ok(!existsSync(join(R, 'supabase/migrations/98_local_platform_admin_minimal.sql')))
  const sql = read(f)
  assert.doesNotMatch(sql, /\binsert\s+into\b/i, 'adat nem kerül bele')
  for (const t of ['public.reviews', 'public.reports', 'public.pwa_stats']) assert.match(sql, new RegExp(`create table if not exists ${t.replace('.', '\\.')}`))
  assert.match(sql, /Hosztolt vagy production projektben NEM futtatandó/)
  assert.match(read('scripts/vk-test-env/manifest.mjs'), /id: 'test-platform-admin', path: 'supabase\/test-env\/karrier\/98_local_platform_admin_minimal\.sql'/)
})

test('F32.8 szakértői menüút: a Védett Karrier kezdőlapján a kijelölt szakértő linket kap (ugyanaz a szerveroldali ellenőrzés)', () => {
  const p = read('app/vedett-karrier/page.tsx')
  assert.match(p, /getValidationAccess/); assert.match(p, /validation\?\.isExpert && \(/); assert.match(p, /href="\/vedett-karrier\/szakertoi-validacio"/)
})

test('F32.9 indító: alapból UAT-kipróbálás (felfedező, nem elfogadás); elfogadási UAT csak kapuval (VK_GATE=1 / VK_FULL=1)', () => {
  const t = read('scripts/vk-release/rc-launch-template.ps1')
  assert.match(t, /\$gated = \$full -or \("\$env:VK_GATE" -eq '1'\)/)
  assert.match(t, /if \(-not \$gated\) \{[\s\S]{0,400}\$explore = \$true/)
  assert.match(t, /NEM elfogadás, NEM release-bizonyíték/)
  assert.match(t, /\$ua = @\('-Repo', \$repo, '-ExpectedHead', \$head, '-Bundle', \$bundle, '-Uat'\); if \(\$explore\) \{ \$ua \+= '-Explore' \}/)
})

test('F32.10 a korábbi UAT-jegyzőkönyv nem íródik felül (futtató és master: időbélyeges archiválás)', () => {
  const ps = read('scripts/vk-test-env/run-e2e-windows.ps1'), m = read('scripts/vk-test-env/vk-master-runner.ps1')
  for (const src of [ps, m]) {
    assert.match(src, /uat-report-\{0\}\.md" -f \(Get-Item -LiteralPath \$\w+\)\.LastWriteTime\.ToString\('yyyyMMdd-HHmmss'\)/)
    assert.match(src, /Move-Item -LiteralPath \$\w+ -Destination \$keep/)
  }
  // a jegyzőkönyv írása/másolása csak az archiválás után történik
  assert.ok(ps.indexOf('Move-Item -LiteralPath $prevUat') < ps.indexOf('WriteAllLines($prevUat'))
  assert.ok(m.indexOf('Move-Item -LiteralPath $dst') < m.indexOf('Copy-Item -Force -LiteralPath $ur -Destination $dst'))
})
