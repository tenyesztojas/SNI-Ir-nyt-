/**
 * F2 – a régi VédettMunka funkcionális kivezetése: statikus regressziós tesztek.
 * (A futásidejű ellenőrzés: scripts/vk-test-env/legacy-sunset-http-test.mjs, postgrest-rls-test.mjs, SQL: run_legacy_lockdown_test.sh)
 */
import { describe, it } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync, existsSync, readdirSync } from 'node:fs'

const read = (p: string) => readFileSync(p, 'utf8').replace(/\r\n/g, '\n')  // Windows core.autocrlf

describe('F2 – régi VédettMunka lezárása', () => {
  it('minden régi server action fail-closed módon, elsőként elutasít', () => {
    const src = read('app/vedettmunka/actions.ts')
    const fns = [...src.matchAll(/export async function (\w+)/g)].map(m => m[1])
    assert.equal(fns.length, 10)
    for (const fn of fns) {
      const body = src.slice(src.indexOf(`export async function ${fn}`))
      const firstStmt = body.slice(body.indexOf('{\n') + 2).trimStart().replace(/^"use server";\s*/, '')
      assert.ok(firstStmt.startsWith('assertLegacyVedettmunkaOpen();'), fn)
    }
  })
  it('a régi API-végpont és a régi cronok 410-et adnak adatbázis-hívás előtt', () => {
    for (const p of ['app/api/vedettmunka/jelentkezes/route.ts', 'app/api/cron/expire-vedettmunka-jobs/route.ts', 'app/api/cron/send-weekly-job-alerts/route.ts']) {
      const src = read(p)
      const i = src.indexOf('if (LEGACY_VEDETTMUNKA_CLOSED) return legacyGoneResponse();')
      assert.ok(i > 0, p)
      assert.ok(i < src.search(/createAdminClient\(|createClient\(/), p)
    }
  })
  it('az állásértesítő-leiratkozás (adatvédelmi jog) nincs lezárva', () => {
    assert.doesNotMatch(read('app/api/vedettmunka/ertesito/leiratkozas/route.ts'), /legacyGoneResponse/)
  })
  it('a régi cronok nincsenek ütemezve, a többi modul cronja változatlan', () => {
    const paths = JSON.parse(read('vercel.json')).crons.map((c: { path: string }) => c.path)
    assert.ok(!paths.includes('/api/cron/expire-vedettmunka-jobs'))
    assert.ok(!paths.includes('/api/cron/send-weekly-job-alerts'))
    for (const p of ['/api/cron/community-report-cleanup', '/api/cron/akademia-emlekeztetok', '/api/cron/vedett-route-community-load']) assert.ok(paths.includes(p), p)
  })
  it('a régi URL-ek célzottan, ideiglenes átirányítással vezetnek tovább', () => {
    const cfg = read('next.config.mjs')
    for (const [s, d] of [['/vedettmunka/allasok', '"/vedett-karrier/lehetosegek"'], ['/vedettmunka/karrieriranytu', '"/vedett-karrier/karrieriranytu"'],
                          ['/vedettmunka/munkaltatoi-regisztracio', '"/vedett-karrier/munkaltato/regisztracio"'], ['/vedettmunka/oneletrajz/:path*', 'VK_SUNSET'],
                          ['/admin/vedettmunka/:path*', '"/admin/vedett-karrier/munkaltatok"']]) {
      assert.ok(cfg.includes(`["${s}", ${d}]`), s)
    }
    assert.match(cfg, /permanent: false \}\)\);/)
    assert.ok(existsSync('app/vedett-karrier/vedettmunka-megszunt/page.tsx'))
  })
  it('a régi admin felületre nem mutat hivatkozás', () => {
    assert.doesNotMatch(read('app/admin/page.tsx'), /href="\/admin\/vedettmunka"/)
  })
  it('a lezáró migráció mind a 10 régi táblát lefedi, adatot nem töröl, és visszaállítható', () => {
    const m = read('supabase/migrations/20261213000000_vedettmunka_legacy_access_lockdown.sql')
    for (const t of ['employers', 'job_posts', 'job_alerts', 'job_applications_log', 'job_reports', 'vm_admin_audit_log', 'vm_consent_log', 'vm_job_attributes', 'vm_job_attribute_values', 'vm_work_profiles']) assert.ok(m.includes(`'${t}'`), t)
    assert.doesNotMatch(m, /\b(DROP|DELETE|TRUNCATE)\b/i)
    assert.ok(existsSync('supabase/deferred_migrations/ROLLBACK_20261213000000_vedettmunka_legacy_access_lockdown.sql'))
  })
  it('az új Védett Karrier kód nem importál a régi VédettMunkából', () => {
    // platformfüggetlen (Windows cmd.exe alatt nincs grep): ugyanaz a minta, rekurzív bejárás Node-dal
    const walk = (d: string): string[] => existsSync(d) ? readdirSync(d, { withFileTypes: true }).flatMap(e => e.isDirectory() ? walk(`${d}/${e.name}`) : [`${d}/${e.name}`]) : []
    const re = /from ['"](@\/)?(\.\.\/)*(lib|components)\/vedettmunka/
    const hits = ['app/vedett-karrier', 'lib/vedett-karrier', 'components/vedett-karrier', 'app/admin/vedett-karrier'].flatMap(walk).filter(p => re.test(readFileSync(p, 'utf8'))).join('\n')
    assert.equal(hits, '')
  })
})

describe('régi értesítő-leiratkozás (lezárás után is működő opt-out)', () => {
  const s = read('app/api/vedettmunka/ertesito/leiratkozas/route.ts')
  it('időállandó tokenösszehasonlítás, szigorú uid/token formátum', () => {
    assert.match(s, /timingSafeEqual\(Buffer\.from\(token\.toLowerCase\(\), "hex"\), Buffer\.from\(expected, "hex"\)\)/)
    assert.doesNotMatch(s, /token !== expected/)
    assert.match(s, /\[0-9a-f\]\{64\}/)
    assert.ok(s.indexOf('/^[0-9a-f]{8}-') < s.indexOf('createAdminClient()'))
  })
})
