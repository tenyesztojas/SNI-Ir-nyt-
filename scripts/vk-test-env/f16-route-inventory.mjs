#!/usr/bin/env node
/**
 * F16 – Védett Karrier útvonal- és funkcióleltár a TÉNYLEGES kódból (statikus forráselemzés, adatbázis és szerver nélkül).
 *
 *   node scripts/vk-test-env/f16-route-inventory.mjs                 → összefoglaló a konzolra (hiány esetén kilépési kód 1)
 *   node scripts/vk-test-env/f16-route-inventory.mjs --md=<fájl>     → Markdown-leltár (docs/vedett-karrier/f16-f24/W1_F16_INVENTORY.md)
 *   node scripts/vk-test-env/f16-route-inventory.mjs --json=<fájl>   → gépi leltár
 *
 * Felderíti az app/vedett-karrier alatti oldalakat (page.tsx) és végpontokat (route.ts), és útvonalanként megállapítja:
 * szerep (felhasználói / munkáltatói / szakértői / nyilvános megosztás), kapu (bejelentkezés, hozzájárulás, zárt személyes
 * kapu, token, munkáltató), cél (fejléc-megjegyzés vagy metadata.title), honnan érhető el (bejövő linkek), hová vezet tovább
 * (kimenő linkek az oldalból és az általa importált Karrier-komponensekből), betöltési / hiba / nem-található állapot
 * (saját vagy szülő szegmens loading.tsx / error.tsx / not-found.tsx, illetve oldalon belüli <Suspense>), üres állapot
 * (heurisztika), lépésjelző és „Mi a következő lépés?” kártya, mobil E2E-lefedettség (mely böngészős E2E-k nyitják meg
 * 375/320 px-en). Jelzi a hiányzó hibaállapotot, a zsákutcát (nincs kimenő Karrier-link) és a bejövő link nélküli oldalt.
 * Csak olvas; Windows-on is fut (nincs grep/find).
 */
import { readFileSync, readdirSync, existsSync, writeFileSync, statSync } from 'node:fs'
import { join, dirname, relative, sep, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const HERE = dirname(fileURLToPath(import.meta.url))
export const ROOT = resolve(HERE, '..', '..')
const posix = p => p.split(sep).join('/')

/** A W2 munkafolyamat (munkáltatói, szakértői) területe – leltárba kerül, de a W1 nem módosítja. */
export const W2_PREFIXES = ['/vedett-karrier/munkaltato', '/vedett-karrier/szakertoi-validacio']
/** Szándékosan bejövő belső link nélküli útvonalak (külső belépési pont: e-mailes/QR meghívó, megosztott link, régi URL). */
export const ENTRY_POINTS = new Map([
  ['/vedett-karrier', 'kezdőoldal (fejléc menüpontja)'],
  ['/vedett-karrier/preferencialap/megosztas/[token]', 'a felhasználó által megosztott, 7 napig érvényes link'],
  ['/vedett-karrier/preferencialap/megosztas/[token]/pdf', 'a megosztott oldal PDF-je'],
  ['/vedett-karrier/pilot', 'meghívó link (admin küldi)'],
  ['/vedett-karrier/vedettmunka-megszunt', 'a régi VédettMunka URL-ek átirányítási célja (middleware)'],
])
/** Oldalak, ahol a szegmensben loading.tsx szándékosan NINCS (a HTTP-státusz védelme) – lásd W1_F16 dokumentáció. */
export const NO_LOADING_SEGMENTS = new Map([
  ['/vedett-karrier/preferencialap', 'a megosztott link lejárt/visszavont 404-e 200-ra romlana (C1)'],
  ['/vedett-karrier/lehetosegek', 'a lezárt lehetőség 404-e 200-ra romlana; Suspense sincs: a mentés-űrlap ugyanide irányít vissza, ami Suspense-ben nem mindig véglegesült (mérve)'],
  ['/vedett-karrier/karrieriranytu', 'a gyermekoldalak bejelentkezési/hozzájárulási átirányítása 200-ra romlana – oldalon belüli Suspense'],
  ['/vedett-karrier/munkakorcsaladok', 'a nem létező munkakörtípus 404-e 200-ra romlana – oldalon belüli Suspense'],
  ['/vedett-karrier/kompatibilitas', 'a nem aktív munkakör 404-e 200-ra romlana'],
  ['/vedett-karrier/munkaprofil', 'a bejelentkezési/hozzájárulási 307 200-as meta-refresh-re romlott (mérve) – oldalon belüli Suspense'],
  ['/vedett-karrier/kepessegek', 'a bejelentkezési/hozzájárulási 307 200-as meta-refresh-re romlana – oldalon belüli Suspense'],
  ['/vedett-karrier/hozzajarulas', 'a bejelentkezési 307 200-as meta-refresh-re romlott (mérve); Suspense sincs: a nyilatkozat-űrlap ugyanide irányít vissza'],
])

function walk(dir) {
  if (!existsSync(dir)) return []
  return readdirSync(dir, { withFileTypes: true }).flatMap(e => e.isDirectory() ? walk(join(dir, e.name)) : [join(dir, e.name)])
}
const read = p => readFileSync(p, 'utf8')
/** Megjegyzések nélküli forrás (a linkek / kapuk keresésénél a dokumentáló megjegyzés ne számítson). */
const stripComments = s => s.replace(/\/\*[\s\S]*?\*\//g, '').replace(/(^|[^:'"`])\/\/[^\n]*/g, '$1')

/** app-relatív könyvtár → URL-minta (route group nélkül). */
export function dirToRoute(appDir, dir) {
  const rel = posix(relative(appDir, dir))
  const segs = rel.split('/').filter(s => s && !/^\(.*\)$/.test(s))
  return '/' + segs.join('/')
}
/** URL-minta → regex, amely konkrét vagy sablonos (`${…}`) linkre illeszkedik. */
function routeRegex(route) {
  const body = route.split('/').map(s => /^\[.*\]$/.test(s) ? '[^/?#]+' : s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')).join('/')
  return new RegExp(`^${body}$`)
}
/** Forrásból kinyert link-célok: href="…", href={`…`}, action="…", redirect('…'), router.push('…'). A ${…} → X. */
export function extractLinks(src) {
  let s = stripComments(src)
  const out = new Set()
  // helyi / exportált útvonal-konstansok (pl. const self = `/vedett-karrier/…/${id}`, BASE) behelyettesítése a sablonokba
  const consts = new Map()
  for (const m of s.matchAll(/const\s+(\w+)\s*=\s*(['"`])(\/vedett-karrier[^'"`]*)\2/g)) consts.set(m[1], m[3])
  s = s.replace(/`\$\{(\w+)\}/g, (all, name) => consts.has(name) ? '`' + consts.get(name) : all)
  const re = /(?:href|action)=\{?\s*(['"`])(\/vedett-karrier[^'"`]*)\1|(?:redirect|push|replace)\(\s*(['"`])(\/vedett-karrier[^'"`]*)\3|(?:href|returnTo|next)\s*:\s*(['"`])(\/vedett-karrier[^'"`]*)\5/g
  let m
  while ((m = re.exec(s))) {
    const raw = (m[2] ?? m[4] ?? m[6]).replace(/\$\{[^}]*\}/g, 'X').split(/[?#]/)[0].replace(/\/$/, '') || '/vedett-karrier'
    out.add(raw)
  }
  return [...out]
}
/** Az oldal által importált Karrier-komponensek (rekurzívan, csak a components/vedett-karrier és a szegmens saját fájljai). */
function importedFiles(file, seen = new Set()) {
  if (seen.has(file)) return seen
  seen.add(file)
  const src = read(file)
  const re = /from\s+['"]([^'"]+)['"]/g
  let m
  while ((m = re.exec(src))) {
    let spec = m[1], base
    if (spec.startsWith('@/components/vedett-karrier/')) base = join(ROOT, spec.slice(2))
    else if (spec.startsWith('./') || spec.startsWith('../')) {
      base = resolve(dirname(file), spec)
      const relp = posix(relative(ROOT, base))
      if (!relp.startsWith('app/vedett-karrier') && !relp.startsWith('components/vedett-karrier')) continue
    } else continue
    for (const cand of [base, base + '.tsx', base + '.ts', join(base, 'index.tsx'), join(base, 'index.ts')]) {
      if (existsSync(cand) && statSync(cand).isFile()) { importedFiles(cand, seen); break }
    }
  }
  return seen
}
/** Szegmens-állapotfájl keresése felfelé app/vedett-karrier-ig (bezárólag). */
function nearest(appDir, dir, name) {
  const stop = join(appDir, 'vedett-karrier')
  for (let d = dir; ; d = dirname(d)) {
    if (existsSync(join(d, name + '.tsx'))) return posix(relative(ROOT, join(d, name + '.tsx')))
    if (d === stop || !d.startsWith(stop)) return null
  }
}
function purposeOf(src) {
  const doc = src.match(/^\s*\/\*\*([\s\S]*?)\*\//)
  if (doc) {
    const lines = doc[1].split('\n').map(l => l.replace(/^\s*\*\s?/, '').trim()).filter(l => l && !l.startsWith('/vedett-karrier') && !/^(Server Component|Public|Publikus|Sprint \d)/i.test(l))
    if (lines.length) return lines[0].replace(/^Védett Karrier\s*[–-]\s*/, '').slice(0, 140)
  }
  const t = src.match(/title:\s*['"`]([^'"`]+)['"`]/)
  return t ? t[1] : '–'
}
function gateOf(src, route) {
  const s = stripComments(src), g = []
  if (/\/megosztas\//.test(route)) g.push('megosztási token (lejárat, visszavonás)')
  if (/redirect\(\s*[`'"]\/belepes/.test(s) || /status:\s*401/.test(s)) g.push('bejelentkezés')
  if (/requireKarrierPersonalization\(|isKarrierPersonalizationActive\(|personalization/.test(s)) g.push('hozzájárulás (személyre szabás)')
  if (/isKarrierPersonalOpen\(|getKarrierConsentStatus\(/.test(s)) g.push('zárt személyes kapu (VK_PERSONAL_FEATURES_OPEN)')
  if (/getEmployerByUserId|isEmployerApproved|requireEmployer/.test(s)) g.push('munkáltatói fiók')
  if (/isValidator|expert|szakert/i.test(s) && route.includes('szakertoi')) g.push('szakértői szerep')
  return g.length ? g : ['nyilvános']
}
function roleOf(route, gates) {
  if (route.startsWith('/vedett-karrier/munkaltato')) return 'munkáltató'
  if (route.startsWith('/vedett-karrier/szakertoi-validacio')) return 'szakértő'
  if (route.includes('/megosztas/')) return 'megosztott link címzettje'
  return gates.some(x => x !== 'nyilvános') ? 'álláskereső (személyes)' : 'nyilvános / álláskereső'
}
function emptyStateOf(src) {
  const s = stripComments(src)
  return /\.length\s*===\s*0|length\s*<\s*\d|Még nincs|Jelenleg nincs|Nincs (olyan|adat|még)|!profile|!hasAnyData/.test(s)
}

/** A leltár felépítése. `root`: repo gyökér (tesztekhez felülírható). */
export function buildInventory(root = ROOT) {
  const appDir = join(root, 'app')
  const base = join(appDir, 'vedett-karrier')
  const files = walk(base).filter(f => /[\\/](page\.tsx|route\.ts)$/.test(f))
  const routes = files.map(f => {
    const dir = dirname(f), route = dirToRoute(appDir, dir), kind = f.endsWith('page.tsx') ? 'oldal' : 'végpont'
    const src = read(f)
    const deps = kind === 'oldal' ? [...importedFiles(f)] : [f]
    const allSrc = deps.map(read).join('\n')
    const gates = gateOf(src, route)
    const ownLoading = existsSync(join(dir, 'loading.tsx'))
    const loadingFile = kind === 'oldal' ? nearest(appDir, dir, 'loading') : null
    const suspense = /<Suspense[\s>]/.test(stripComments(src))
    return {
      route, kind, file: posix(relative(root, f)),
      role: roleOf(route, gates), gates, purpose: purposeOf(src),
      owner: W2_PREFIXES.some(p => route === p || route.startsWith(p + '/')) ? 'W2' : 'W1',
      links: [...new Set(deps.flatMap(d => extractLinks(read(d))))].sort(),
      loading: kind !== 'oldal' ? 'n/a' : loadingFile ? `loading.tsx (${loadingFile})` : suspense ? 'oldalon belüli <Suspense>' : 'nincs',
      ownLoading,
      error: kind !== 'oldal' ? 'n/a' : nearest(appDir, dir, 'error'),
      notFound: kind !== 'oldal' ? 'n/a' : nearest(appDir, dir, 'not-found'),
      usesNotFound: /notFound\(\)/.test(stripComments(src)),
      emptyState: kind === 'oldal' && emptyStateOf(src),
      flowNav: /<KarrierFlowNav[\s/]/.test(stripComments(src)),
      nextStep: /<KarrierNextStep[\s/]/.test(stripComments(src)),
    }
  })
  // linkcél → útvonal feloldás; bejövő linkek
  const matchers = routes.map(r => ({ r, re: routeRegex(r.route) }))
  const resolveLink = l => {
    const exact = matchers.find(m => m.r.route === l)
    if (exact) return exact.r.route
    const hits = matchers.filter(m => m.re.test(l))
    hits.sort((a, b) => (a.r.route.match(/\[/g)?.length ?? 0) - (b.r.route.match(/\[/g)?.length ?? 0))
    return hits[0]?.r.route ?? null
  }
  for (const r of routes) {
    r.targets = [...new Set(r.links.map(resolveLink).filter(Boolean))].filter(t => t !== r.route).sort()
    r.unresolved = r.links.filter(l => !resolveLink(l))
  }
  for (const r of routes) r.incoming = routes.filter(o => o.targets.includes(r.route)).map(o => o.route).sort()
  // Karrier-oldalon kívüli belépési források: közös fejléc, admin felület, szerverműveletek átirányításai
  const external = [
    ['fejléc', [join(root, 'components', 'HeaderClient.tsx')]],
    ['admin', walk(join(appDir, 'admin', 'vedett-karrier')).filter(f => /\.tsx?$/.test(f))],
    ['szerverművelet', walk(join(root, 'lib', 'vedett-karrier')).filter(f => /\.tsx?$/.test(f))],
  ]
  for (const [label, fs] of external) {
    const targets = new Set(fs.filter(f => existsSync(f)).flatMap(f => extractLinks(read(f))).map(resolveLink).filter(Boolean))
    for (const r of routes) if (targets.has(r.route)) r.incoming.push(`(${label})`)
  }
  // mobil E2E-lefedettség: mely böngészős E2E nyitja meg az útvonalat, és fut-e 320/375 px-en
  const e2eDirs = [join(root, 'scripts', 'vk-test-env'), join(root, 'scripts', 'e2e')]
  const e2e = e2eDirs.flatMap(walk).filter(f => /e2e[^/\\]*\.mjs$/.test(f)).map(f => ({ name: posix(relative(root, f)), src: read(f) }))
  for (const r of routes) {
    const literal = r.route.replace(/\/\[[^\]]+\]/g, '/')
    const cover = e2e.filter(x => x.src.includes(r.route.includes('[') ? literal : `${r.route}'`) || x.src.includes(`${r.route}\``) || x.src.includes(`${r.route}?`) || x.src.includes(`${r.route}"`))
    r.e2e = cover.map(x => x.name.split('/').pop())
    r.mobileE2e = cover.filter(x => /\b(375|320)\b/.test(x.src)).map(x => x.name.split('/').pop())
  }
  // hiányok
  for (const r of routes) {
    const issues = []
    if (r.kind === 'oldal') {
      if (!r.error) issues.push('nincs Karrier-hibaállapot (error.tsx)')
      if (r.targets.length === 0) issues.push('zsákutca: nincs továbbvezető Karrier-link')
      if (r.incoming.length === 0 && !ENTRY_POINTS.has(r.route)) issues.push('nincs bejövő link (árva oldal)')
      if (r.owner === 'W1' && r.role.startsWith('álláskereső') && !r.nextStep && !r.route.startsWith('/vedett-karrier/hozzajarulas') && r.route !== '/vedett-karrier/pilot')
        issues.push('nincs „Mi a következő lépés?” kártya')
    }
    r.issues = issues
  }
  return routes.sort((a, b) => a.route.localeCompare(b.route))
}

export function toMarkdown(routes) {
  const L = []
  const yes = b => (b ? 'igen' : 'nem')
  L.push('# W1 – F16 útvonal- és funkcióleltár (Védett Karrier)', '')
  L.push('Generálva a tényleges kódból: `node scripts/vk-test-env/f16-route-inventory.mjs --md=docs/vedett-karrier/f16-f24/W1_F16_INVENTORY.md`.')
  L.push('Statikus forráselemzés: a „honnan/hová” az oldal és az általa importált Karrier-komponensek linkjeiből, a betöltési / hiba /')
  L.push('nem-található állapot a saját vagy a szülő szegmens `loading.tsx` / `error.tsx` / `not-found.tsx` fájljából (vagy oldalon belüli')
  L.push('`<Suspense>`-ből), a mobil-lefedettség a böngészős E2E-szkriptekből (melyik nyitja meg az útvonalat, és fut-e 320/375 px-en) jön.')
  L.push('Az üres állapot heurisztika (forrásminta). A regressziót a `__tests__/vedett-karrier/vk-f16-route-inventory.test.ts` őrzi.', '')
  const pages = routes.filter(r => r.kind === 'oldal'), eps = routes.filter(r => r.kind === 'végpont')
  const withIssues = routes.filter(r => r.issues.length)
  L.push(`Összesen: ${pages.length} oldal, ${eps.length} végpont; W1-terület: ${routes.filter(r => r.owner === 'W1').length}, W2-terület (munkáltató, szakértő): ${routes.filter(r => r.owner === 'W2').length}.`)
  L.push(`Nyitott hiány: ${withIssues.length ? withIssues.map(r => `\`${r.route}\` (${r.issues.join('; ')})`).join(', ') : 'nincs'}.`, '')
  L.push('## Összefoglaló táblázat', '')
  L.push('| Útvonal | Szerep | Kapu | Betöltés | Hiba | Üres állapot | Lépésjelző | Következő lépés | Mobil E2E | Hiány |')
  L.push('|---|---|---|---|---|---|---|---|---|---|')
  for (const r of pages) {
    L.push(`| \`${r.route}\`${r.owner === 'W2' ? ' (W2)' : ''} | ${r.role} | ${r.gates.join(', ')} | ${r.loading.startsWith('loading') ? 'loading.tsx' : r.loading} | ${r.error ? 'error.tsx' : '**nincs**'} | ${r.emptyState ? 'van' : '–'} | ${yes(r.flowNav)} | ${yes(r.nextStep)} | ${r.mobileE2e.length ? r.mobileE2e.join(', ') : '–'} | ${r.issues.join('; ') || '–'} |`)
  }
  L.push('', '## Útvonalanként', '')
  for (const r of routes) {
    L.push(`### \`${r.route}\` (${r.kind}${r.owner === 'W2' ? ', W2-terület' : ''})`, '')
    L.push(`- Fájl: \`${r.file}\``)
    L.push(`- Cél: ${r.purpose}`)
    L.push(`- Szerep: ${r.role}; kapu: ${r.gates.join(', ')}`)
    L.push(`- Honnan érhető el: ${r.incoming.length ? r.incoming.map(x => `\`${x}\``).join(', ') : ENTRY_POINTS.get(r.route) ? `külső belépési pont – ${ENTRY_POINTS.get(r.route)}` : '**nincs bejövő link**'}`)
    L.push(`- Hová vezet tovább: ${r.targets.length ? r.targets.map(x => `\`${x}\``).join(', ') : '**nincs (zsákutca)**'}`)
    if (r.kind === 'oldal') {
      const nl = NO_LOADING_SEGMENTS.get([...NO_LOADING_SEGMENTS.keys()].find(k => r.route === k || r.route.startsWith(k + '/')) ?? '')
      L.push(`- Betöltési állapot: ${r.loading}${nl && !r.loading.startsWith('loading') ? ` – szegmensszintű loading.tsx szándékosan nincs: ${nl}` : ''}`)
      L.push(`- Hibaállapot: ${r.error ? `\`${r.error}\`` : '**nincs**'}; nem található: ${r.notFound ? `\`${r.notFound}\`` : 'a Next alapértelmezett 404-e'}${r.usesNotFound ? ' (az oldal notFound()-ot hív)' : ''}`)
      L.push(`- Üres állapot (heurisztika): ${r.emptyState ? 'van' : 'nem jelzett'}; lépésjelző: ${yes(r.flowNav)}; „Mi a következő lépés?”: ${yes(r.nextStep)}`)
      L.push(`- Böngészős E2E: ${r.e2e.length ? r.e2e.join(', ') : '–'}; mobil (320/375 px): ${r.mobileE2e.length ? r.mobileE2e.join(', ') : '–'}`)
    }
    if (r.unresolved.length) L.push(`- Fel nem oldott link: ${r.unresolved.map(x => `\`${x}\``).join(', ')}`)
    if (r.issues.length) L.push(`- **Hiány:** ${r.issues.join('; ')}`)
    L.push('')
  }
  return L.join('\n')
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const routes = buildInventory()
  const md = process.argv.find(a => a.startsWith('--md='))?.slice(5)
  const json = process.argv.find(a => a.startsWith('--json='))?.slice(7)
  if (md) writeFileSync(md, toMarkdown(routes) + '\n')
  if (json) writeFileSync(json, JSON.stringify(routes, null, 2) + '\n')
  const bad = routes.filter(r => r.issues.length && r.owner === 'W1'), w2 = routes.filter(r => r.issues.length && r.owner === 'W2')
  console.log(`${routes.filter(r => r.kind === 'oldal').length} oldal, ${routes.filter(r => r.kind === 'végpont').length} végpont; hiányos (W1): ${bad.length}; W2-területen jelzett: ${w2.length}`)
  for (const r of bad) console.log(`HIÁNY  ${r.route}: ${r.issues.join('; ')}`)
  for (const r of w2) console.log(`W2     ${r.route}: ${r.issues.join('; ')} (a W2 munkafolyamat területe – átadva)`)
  process.exit(bad.length ? 1 : 0)
}
