// F32.1 – S9 React #418 (B-14) javítás, felfedező UAT-folytatás, valódi v0.6 csomag újrafelhasználása
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { exploreMayContinue } from '../../scripts/vk-test-env/uat-nav-check.mjs'

const rd = (f: string) => readFileSync(join(process.cwd(), f), 'utf8')

test('F32.1a kompatibilitási oldal: tartalék nélküli Suspense-határ (az F9 bizonyított #418-javítása), suppressHydrationWarning nélkül', () => {
  const src = rd('app/vedett-karrier/kompatibilitas/[jobRoleId]/page.tsx')
  assert.match(src, /import \{ Suspense \} from 'react'/)
  // a fő (profilos) ág teljes tartalma a határon belül; tartalék (fallback) nincs → a szerver a teljes tartalmat rendereli
  assert.match(src, /return \(\n\s*<Suspense>\n\s*<div className="min-h-screen bg-gray-50">/)
  assert.match(src, /<\/Suspense>\n\s*\)\n\}\s*$/)
  assert.doesNotMatch(src, /fallback=|suppressHydrationWarning/)
})

test('F32.1b a hiba nem nyelődik el: a menüellenőrzés a pageerror mellé az oldal útvonalát is rögzíti', () => {
  const src = rd('scripts/vk-test-env/uat-nav-check.mjs')
  assert.match(src, /page\.on\('pageerror', \(e\) => errs\.push\(`\$\{pathOf\(page\.url\(\)\)/)
  assert.match(src, /oldalhiba: \$\{errs\[0\]\}/)
})

test('F32.1c felfedező UAT: csak 1–2 elszigetelt, nem biztonsági funkcióhiba mellett folytatható; belépési/jogosultsági hiba soha', () => {
  assert.equal(exploreMayContinue([{ status: 'PASS' }]), false)   // nincs hiba → nincs „folytatás hibával”
  assert.equal(exploreMayContinue([{ status: 'FAIL', detail: 'oldalhiba: /x: Minified React error #418' }, { status: 'PASS' }]), true)
  assert.equal(exploreMayContinue([{ status: 'FAIL', detail: 'bejelentkezés az űrlapon sikertelen' }]), false)
  assert.equal(exploreMayContinue([{ status: 'FAIL', detail: 'a /belepes oldalra irányított' }]), false)
  assert.equal(exploreMayContinue([{ status: 'FAIL' }, { status: 'FAIL' }, { status: 'FAIL' }]), false)
})

test('F32.1d futtató: a menülépés FAIL marad, a UAT csak -Explore módban indul, jelölt hibával, „NEM elfogadás” felirattal', () => {
  const src = rd('scripts/vk-test-env/run-e2e-windows.ps1')
  assert.match(src, /\[switch\]\$Explore\)/)
  assert.match(src, /if \(\$Explore -and \(Test-Path -LiteralPath \$nj\)\)/)
  assert.match(src, /throw "elszigetelt funkcióhiba: /)   // a lépés eredménye FAIL – a futás nem PASS
  assert.match(src, /if \(-not \$script:Failed -or \(\$Explore -and -not \$preNav -and @\(\$script:UatMarked\)\.Count\)\) \{ Invoke-Uat \}/)
  assert.match(src, /FELFEDEZŐ KIPRÓBÁLÁS – NEM elfogadás/)
  assert.match(src, /elseif \(\$accepted -and -not @\(\$script:UatMarked\)\.Count\) \{ 'ELFOGADVA/)
})

test('F32.1e master: -Explore továbbadva; felfedező eredmény NOT_RUN (nem PASS); v0.6 csomag csak igazolt integritással, újragenerálás nélkül', () => {
  const src = rd('scripts/vk-test-env/vk-master-runner.ps1')
  assert.match(src, /if \(\$Explore\) \{ \$ua \+= '-Explore' \}/)
  assert.match(src, /'UAT – FELFEDEZŐ kipróbálás \(NEM elfogadás\)' 'NOT_RUN'/)
  const fn = src.slice(src.indexOf('function Resolve-UatPackage'), src.indexOf('function Add-Result'))
  assert.match(fn, /SHA256SUMS/)
  assert.match(fn, /v06-out2/)          // kétszeri futás bájtazonossága
  assert.match(fn, /'0\.6\.0'/)
  assert.doesNotMatch(fn, /reference-pipeline-v06/)   // nem futtatja újra a pipeline-t
  const run = rd('scripts/vk-test-env/run-e2e-windows.ps1')
  assert.match(run, /\$env:VK_UAT_PACKAGE -and \(Test-Path -LiteralPath \$env:VK_UAT_PACKAGE\)/)
})

test('F32.1f hamis PASS ellen: a tartalomellenőrzés a süti-ablak szövegét kizárja; N1 az oldal saját címét várja', async () => {
  const src = rd('scripts/vk-test-env/uat-nav-check.mjs')
  assert.match(src, /body = await visibleText\(page\);/)
  assert.match(src, /t\.replace\(d\.innerText, ' '\)/)
  const { JOURNEYS, COOKIE_DIALOG } = await import('../../scripts/vk-test-env/uat-nav-check.mjs')
  assert.equal(COOKIE_DIALOG, '[role="dialog"][aria-label="Süti beállítások"]')
  const n1 = JOURNEYS.find((j: { id: string }) => j.id === 'N1')
  assert.ok(n1.expect.test('Védett Karrier – mielőtt elkezded'))
  assert.ok(!n1.expect.test('analitikai sütiket is használunk a hozzájárulásoddal'), 'a süti-ablak szövege nem adhat PASS-t')
  assert.match(rd('app/vedett-karrier/hozzajarulas/page.tsx'), /Védett Karrier – mielőtt elkezded/)
})

test('F32.1g mobilnézet: hamburger-menü, a bezárható platformablakok (süti, PWA) locator-handlerrel, semleges választással', () => {
  const src = rd('scripts/vk-test-env/uat-nav-check.mjs')
  assert.match(src, /mobile = arg\('viewport'\) === 'mobile'/)
  assert.match(src, /devices\['Pixel 7'\]/)
  assert.match(src, /addLocatorHandler\(page\.locator\('\[role="dialog"\]\[aria-label="Süti beállítások"\]'\), async \(d\) => \{ await d\.locator\('button:has-text\("Csak szükséges sütik"\)'\)/)
  assert.match(src, /addLocatorHandler\(page\.locator\('button\[aria-label="Most nem"\]'\)/)
  assert.doesNotMatch(src, /Analitikai sütik elfogadása/)   // az analitikát nem fogadjuk el a felhasználó helyett
  assert.match(src, /button\[aria-label="Menü megnyitása"\]/)
})
