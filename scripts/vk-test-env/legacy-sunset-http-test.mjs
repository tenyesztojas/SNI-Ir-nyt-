#!/usr/bin/env node
/**
 * F2 – a régi VédettMunka URL-jei és végpontjai a futó helyi szerveren (alap: http://localhost:3000).
 * Csak loopback címre fut. Ellenőrzi az átirányítások célját, a 410-es API/cron válaszokat, és hogy az
 * állásértesítő-leiratkozás (adatvédelmi jog) nem zárult le.
 */
const BASE = (process.env.E2E_BASE_URL ?? 'http://localhost:3000').replace(/\/$/, '')
if (!/^http:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/.test(BASE)) { console.error('MEGTAGADVA: csak helyi szerver.'); process.exit(2) }
const redirects = [
  ['/vedettmunka', '/vedett-karrier'],
  ['/vedettmunka/allasok', '/vedett-karrier/lehetosegek'],
  ['/vedettmunka/allasok/123', '/vedett-karrier/lehetosegek'],
  ['/vedettmunka/karrieriranytu', '/vedett-karrier/karrieriranytu'],
  ['/vedettmunka/munkaprofil', '/vedett-karrier/munkaprofil'],
  ['/vedettmunka/munkaltatok', '/vedett-karrier/munkaltato'],
  ['/vedettmunka/munkaltatoi-regisztracio', '/vedett-karrier/munkaltato/regisztracio'],
  ['/vedettmunka/hirdetes-feladas', '/vedett-karrier/munkaltato'],
  ['/vedettmunka/oneletrajz/szerkeszto', '/vedett-karrier/vedettmunka-megszunt'],
  ['/vedettmunka/ertesito', '/vedett-karrier/vedettmunka-megszunt'],
  ['/vedettmunka/jelentkezes/abc', '/vedett-karrier/vedettmunka-megszunt'],
  ['/admin/vedettmunka/munkaltatok', '/admin/vedett-karrier/munkaltatok'],
  ['/vedettkarrier', '/vedett-karrier'],
]
let fail = 0
const ok = (c, n, why) => { console.log(`${c ? 'PASS' : 'FAIL'}: ${n}${c ? '' : ' – ' + why}`); if (!c) fail++ }
for (const [src, dst] of redirects) {
  const r = await fetch(BASE + src, { redirect: 'manual' })
  const loc = new URL(r.headers.get('location') ?? '/', BASE).pathname
  ok([307, 308].includes(r.status) && loc === dst, `${src} → ${dst}`, `${r.status} → ${loc}`)
}
for (const [m, p] of [['POST', '/api/vedettmunka/jelentkezes'], ['GET', '/api/cron/expire-vedettmunka-jobs'], ['GET', '/api/cron/send-weekly-job-alerts']]) {
  const r = await fetch(BASE + p, { method: m, redirect: 'manual' })
  ok(r.status === 410, `${m} ${p} → 410`, `${r.status}`)
}
const u = await fetch(BASE + '/api/vedettmunka/ertesito/leiratkozas', { redirect: 'manual' })
ok(u.status !== 410 && u.status < 500, 'leiratkozás nem zárult le (adatvédelmi jog)', `${u.status}`)
const s = await fetch(BASE + '/vedett-karrier/vedettmunka-megszunt')
ok(s.status === 200 && (await s.text()).includes('A régi VédettMunka megszűnt'), 'megszűnési tájékoztató elérhető', `${s.status}`)
const v = await fetch(BASE + '/vedett-karrier')
ok(v.status === 200, 'Védett Karrier főoldal működik', `${v.status}`)
console.log(`\nF2 HTTP: ${redirects.length + 6 - fail} PASS, ${fail} FAIL`)
process.exit(fail ? 1 : 0)
