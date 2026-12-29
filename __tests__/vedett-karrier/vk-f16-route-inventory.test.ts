/**
 * W1 – F16 regresszió: a Védett Karrier útvonal-leltár (scripts/vk-test-env/f16-route-inventory.mjs) és a kötelező
 * állapotok megléte. A leltár a tényleges app/ könyvtárból épül; ha új Karrier-oldal kerül be hibaállapot, továbbvezető
 * link vagy „Mi a következő lépés?” nélkül, ez a teszt elbukik.
 */
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { existsSync, readFileSync } from 'node:fs'
// @ts-expect-error – .mjs modul típusdeklaráció nélkül
import { buildInventory, extractLinks, dirToRoute, toMarkdown, ENTRY_POINTS } from '../../scripts/vk-test-env/f16-route-inventory.mjs'

type R = { route: string; kind: string; file: string; owner: string; role: string; gates: string[]; error: string | null; loading: string; ownLoading: boolean
  targets: string[]; incoming: string[]; issues: string[]; flowNav: boolean; nextStep: boolean; usesNotFound: boolean; notFound: string | null }
const inv: R[] = buildInventory()
const pages = inv.filter(r => r.kind === 'oldal')
const byRoute = new Map(inv.map(r => [r.route, r]))
const PERSONAL = (r: R) => r.gates.some(g => g.startsWith('bejelentkezés') || g.startsWith('hozzájárulás') || g.startsWith('zárt'))

test('a leltár felderíti a Karrier-útvonalakat (route group nélkül, dinamikus szegmensekkel)', () => {
  for (const r of ['/vedett-karrier', '/vedett-karrier/hozzajarulas', '/vedett-karrier/munkaprofil', '/vedett-karrier/kepessegek', '/vedett-karrier/karrieriranytu',
    '/vedett-karrier/karrieriranytu/fejlodesi-terv', '/vedett-karrier/karrieriranytu/mentett-lehetosegek', '/vedett-karrier/karrieriranytu/osszehasonlitas',
    '/vedett-karrier/munkakorcsaladok', '/vedett-karrier/munkakorcsaladok/[slug]', '/vedett-karrier/lehetosegek', '/vedett-karrier/lehetosegek/[id]',
    '/vedett-karrier/lehetosegek/osszehasonlitas', '/vedett-karrier/kompatibilitas/[jobRoleId]', '/vedett-karrier/preferencialap',
    '/vedett-karrier/preferencialap/megosztas/[token]', '/vedett-karrier/pilot'])
    assert.ok(byRoute.get(r)?.kind === 'oldal', r)
  assert.equal(byRoute.get('/vedett-karrier/preferencialap/pdf/[id]')?.kind, 'végpont')
  assert.equal(dirToRoute('/x/app', '/x/app/vedett-karrier/(csoport)/lehetosegek'), '/vedett-karrier/lehetosegek')
})

test('a linkkinyerés kezeli a sablonokat, a lekérdezési részt, a konstansokat, és kihagyja a megjegyzéseket', () => {
  const links = extractLinks(`
    // <Link href="/vedett-karrier/megjegyzesben">
    const self = \`/vedett-karrier/lehetosegek/\${id}\`
    <Link href={\`/vedett-karrier/lehetosegek/\${item.id}\`} /> <a href="/vedett-karrier/lehetosegek?q=1">x</a>
    <form action="/vedett-karrier/lehetosegek/osszehasonlitas" /> redirect('/vedett-karrier/karrieriranytu?hiba=x')
    <Link href={\`\${self}/szerkesztes\`} /> { href: '/vedett-karrier/kepessegek', label: 'k' }`)
  assert.deepEqual(links.sort(), ['/vedett-karrier/karrieriranytu', '/vedett-karrier/kepessegek', '/vedett-karrier/lehetosegek', '/vedett-karrier/lehetosegek/X',
    '/vedett-karrier/lehetosegek/X/szerkesztes', '/vedett-karrier/lehetosegek/osszehasonlitas'].sort())
})

test('minden Karrier-oldal mellett van Karrier-hibaállapot (saját vagy szülő error.tsx), és az ügyfélkomponens', () => {
  for (const r of pages) {
    assert.ok(r.error, `${r.route}: nincs error.tsx`)
    const src = readFileSync(r.error!, 'utf8')
    assert.match(src, /^'use client'/, r.error!)
    assert.match(src, /KarrierError/, r.error!)
  }
})

test('minden személyes (kapus) Karrier-útvonalnak SAJÁT szegmensszintű hibaállapota van, konkrét megnevezéssel', () => {
  const personal = pages.filter(r => r.owner === 'W1' && PERSONAL(r))
  assert.ok(personal.length >= 9, String(personal.length))
  for (const r of personal) {
    const dir = r.route.replace(/^\/vedett-karrier/, 'app/vedett-karrier')
    assert.ok(existsSync(`${dir}/error.tsx`), `${r.route}: saját error.tsx hiányzik`)
    assert.match(readFileSync(`${dir}/error.tsx`, 'utf8'), /what="[^"]+"/, r.route)
  }
})

test('a W1 oldalain nincs zsákutca, árva oldal, és a felhasználói oldalakon van „Mi a következő lépés?”', () => {
  for (const r of pages.filter(x => x.owner === 'W1')) {
    assert.deepEqual(r.issues, [], r.route)
    assert.ok(r.targets.length > 0, `${r.route}: zsákutca`)
    assert.ok(r.incoming.length > 0 || ENTRY_POINTS.has(r.route), `${r.route}: nincs bejövő link`)
  }
})

test('egységes lépésjelző a teljes Karrier-folyamaton (C1 + C2 oldalak)', () => {
  for (const r of ['/vedett-karrier/munkaprofil', '/vedett-karrier/kepessegek', '/vedett-karrier/karrieriranytu', '/vedett-karrier/karrieriranytu/fejlodesi-terv',
    '/vedett-karrier/karrieriranytu/mentett-lehetosegek', '/vedett-karrier/karrieriranytu/osszehasonlitas', '/vedett-karrier/munkakorcsaladok', '/vedett-karrier/munkakorcsaladok/[slug]',
    '/vedett-karrier/lehetosegek', '/vedett-karrier/lehetosegek/[id]', '/vedett-karrier/lehetosegek/osszehasonlitas', '/vedett-karrier/kompatibilitas/[jobRoleId]', '/vedett-karrier/preferencialap']) {
    assert.ok(byRoute.get(r)!.flowNav, `${r}: nincs KarrierFlowNav`)
    assert.ok(byRoute.get(r)!.nextStep, `${r}: nincs KarrierNextStep`)
  }
})

test('átjárás: munkaprofil ↔ képességek ↔ Karrieriránytű ↔ lehetőségek ↔ preferencialap mindkét irányban', () => {
  const chain = ['/vedett-karrier/munkaprofil', '/vedett-karrier/kepessegek', '/vedett-karrier/karrieriranytu', '/vedett-karrier/lehetosegek', '/vedett-karrier/preferencialap']
  for (let i = 0; i < chain.length - 1; i++) {
    assert.ok(byRoute.get(chain[i])!.targets.includes(chain[i + 1]), `${chain[i]} → ${chain[i + 1]}`)
    assert.ok(byRoute.get(chain[i + 1])!.targets.includes(chain[i]), `${chain[i + 1]} → ${chain[i]}`)
  }
  // a kezdőoldal az onboardingból a hozzájárulásra és a folyamat elejére visz
  const hub = byRoute.get('/vedett-karrier')!
  for (const t of ['/vedett-karrier/hozzajarulas', '/vedett-karrier/munkaprofil', '/vedett-karrier/kepessegek', '/vedett-karrier/karrieriranytu', '/vedett-karrier/lehetosegek'])
    assert.ok(hub.targets.includes(t), `kezdőoldal → ${t}`)
  assert.match(readFileSync('app/vedett-karrier/page.tsx', 'utf8'), /Hogyan kezdj hozzá\?/)
})

test('HTTP-státusz védelme: notFound()-ot vagy átirányítást hívó oldal fölött nincs szegmensszintű loading.tsx', () => {
  // A loading.tsx Suspense-be csomagolja a szegmenst: a 404 / 307 200-as streamelt válasszá romlana (C1 mérte a megosztott linken).
  for (const p of ['app/vedett-karrier/preferencialap/loading.tsx', 'app/vedett-karrier/preferencialap/megosztas/loading.tsx',
    'app/vedett-karrier/preferencialap/megosztas/[token]/loading.tsx', 'app/vedett-karrier/lehetosegek/loading.tsx', 'app/vedett-karrier/karrieriranytu/loading.tsx',
    'app/vedett-karrier/munkakorcsaladok/loading.tsx', 'app/vedett-karrier/kompatibilitas/loading.tsx', 'app/vedett-karrier/kompatibilitas/[jobRoleId]/loading.tsx', 'app/vedett-karrier/loading.tsx',
    'app/vedett-karrier/munkaprofil/loading.tsx', 'app/vedett-karrier/kepessegek/loading.tsx', 'app/vedett-karrier/hozzajarulas/loading.tsx'])
    assert.ok(!existsSync(p), `${p} nem lehet`)
  // általánosan: W1-oldal, amely notFound()-ot vagy átirányítást hív (bejelentkezési / hozzájárulási kapu), nem állhat loading.tsx alatt
  for (const r of pages.filter(x => x.owner === 'W1' && (x.usesNotFound || PERSONAL(x)))) assert.ok(!r.loading.startsWith('loading.tsx'), `${r.route}: ${r.loading}`)
  // a lassú részek oldalon belüli Suspense-szel kapnak betöltési állapotot – a kapu a Suspense ELŐTT dönt (valódi 307)
  const SUSP = { '/vedett-karrier/karrieriranytu': 'requireKarrierPersonalization(user.id', '/vedett-karrier/munkaprofil': 'requireKarrierPersonalization(user.id',
    '/vedett-karrier/kepessegek': 'requireKarrierPersonalization(user.id', '/vedett-karrier/munkakorcsaladok': '' }
  for (const [r, gate] of Object.entries(SUSP)) {
    assert.match(byRoute.get(r)!.loading, /Suspense/, r)
    const src = readFileSync(byRoute.get(r)!.file, 'utf8')
    if (gate) assert.ok(src.indexOf(gate) > 0 && src.indexOf(gate) < src.indexOf('<Suspense'), `${r}: a kapu a Suspense előtt`)
  }
  // ugyanarra az oldalra visszairányító szerverművelet-űrlapok NEM lehetnek Suspense-határon belül (mért hiba: a kliens nem navigált)
  for (const f of ['app/vedett-karrier/lehetosegek/page.tsx', 'app/vedett-karrier/hozzajarulas/page.tsx']) assert.doesNotMatch(readFileSync(f, 'utf8'), /<Suspense/, f)
})

test('a nem található állapotnak van továbblépése; a megosztott link saját not-found-ja megmarad', () => {
  assert.equal(byRoute.get('/vedett-karrier/lehetosegek/[id]')!.notFound, 'app/vedett-karrier/not-found.tsx')
  assert.equal(byRoute.get('/vedett-karrier/preferencialap/megosztas/[token]')!.notFound, 'app/vedett-karrier/preferencialap/megosztas/[token]/not-found.tsx')
  assert.match(readFileSync('app/vedett-karrier/not-found.tsx', 'utf8'), /href="\/vedett-karrier\/lehetosegek"/)
})

test('a hibaállapot újrapróbálása friss szerveradatot kér (router.refresh), technikai részlet nélkül', () => {
  const s = readFileSync('components/vedett-karrier/KarrierStatus.tsx', 'utf8')
  assert.match(s, /router\.refresh\(\); reset\(\)/)
  assert.doesNotMatch(s, /error\.message|digest\}/)
})

test('a Markdown-leltár minden útvonalat tartalmaz, és a dokumentált leltár naprakész', () => {
  const md = toMarkdown(inv)
  for (const r of inv) assert.ok(md.includes(`### \`${r.route}\``), r.route)
  const doc = 'docs/vedett-karrier/f16-f24/W1_F16_INVENTORY.md'
  assert.ok(existsSync(doc), doc)
  // Az útvonal-készlet egyezzen (új / törölt útvonal → újragenerálás kell). Az E2E-lefedettségi oszlopot nem hasonlítjuk
  // szó szerint: más munkafolyamat új E2E-szkriptje nem teheti hamisan pirossá ezt a tesztet.
  const heads = (x: string) => [...x.matchAll(/^### `([^`]+)`/gm)].map(m => m[1]).sort()
  assert.deepEqual(heads(readFileSync(doc, 'utf8')), heads(md), 'a leltár elavult: futtasd újra a szkriptet --md kapcsolóval')
})
