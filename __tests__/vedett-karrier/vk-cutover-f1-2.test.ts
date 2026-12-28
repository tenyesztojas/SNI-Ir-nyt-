/**
 * Védett Karrier – F1.2 cutover migráció invariánsai (statikus ellenőrzés)
 * DB-szintű bizonyítás: supabase/tests/vedett-karrier/run_vk_cutover_test.sh
 * Futtatás: node --test --experimental-strip-types __tests__/vedett-karrier/vk-cutover-f1-2.test.ts
 */
import { describe, it } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync, readdirSync, existsSync } from 'node:fs'

const MIG = readFileSync('supabase/migrations/20261212000200_vedett_karrier_vk_employers_cutover.sql', 'utf8')
const CODE = MIG.replace(/--.*$/gm, '')

describe('F1.2 cutover – adatbiztonság', () => {
  it('nem töröl adatot, táblát vagy oszlopot', () => {
    assert.doesNotMatch(CODE, /DELETE\s+FROM|TRUNCATE|DROP\s+TABLE|DROP\s+COLUMN/i)
  })
  it('nem másol a régi employers táblából', () => {
    assert.doesNotMatch(CODE, /INSERT\s+INTO\s+public\.vk_employers|FROM\s+public\.employers\b/i)
  })
  it('archivál és menti az előző állapotot', () => {
    assert.match(CODE, /legacy_archived_from_status = status/)
    assert.match(CODE, /status\s+= 'archived'/)
    assert.match(CODE, /status\s+= 'closed'/)
    assert.match(CODE, /legacy_archived_from_is_active = is_active/)
  })
  it('a régi FK ON DELETE SET NULL lesz (nincs kaszkádtörlés)', () => {
    assert.match(CODE, /REFERENCES public\.employers\(id\) ON DELETE SET NULL/)
  })
})

describe('F1.2 cutover – jogosultság', () => {
  it('mind a 9 régi employers-alapú VK-policyt eltávolítja', () => {
    const drops = CODE.match(/DROP POLICY IF EXISTS "(vk_employer_workplaces: employer_|vk_job_roles: employer_|job_role_env_values: employer_|vk_opp_employer_own_)[^"]*"/g) ?? []
    assert.equal(drops.length, 9)
  })
  it('a publikus olvasás vk_employers-tulajdont és jóváhagyást követel', () => {
    const pub = CODE.match(/CREATE POLICY "[^"]*public[^"]*"[\s\S]*?;/g) ?? []
    assert.equal(pub.length, 3)
    for (const p of pub) assert.match(p, /vk_employer_id IS NOT NULL[\s\S]*vk_employer_is_public/)
    assert.doesNotMatch(CODE, /vk_employer_id IS NULL OR/)
  })
  it('van utóellenőrzés és visszaállító szkript', () => {
    assert.match(CODE, /cutover: a legacy employers-based VK policy still exists/)
    assert.match(CODE, /cutover: active legacy-bound rows remain/)
    assert.ok(existsSync('supabase/deferred_migrations/ROLLBACK_20261212000200_vedett_karrier_vk_employers_cutover.sql'))
  })
})

describe('Migrációs verziók', () => {
  it('a hotfix (20261211*) és az F1 (20261212*) migrációk 14 jegyű, egyedi verziót kapnak, a meglévők után', () => {
    const files = readdirSync('supabase/migrations').filter(f => f.endsWith('.sql'))
    const hotfix = files.filter(f => /^20261211\d{6}_/.test(f))
    const f1 = files.filter(f => /^20261212\d{6}_/.test(f))
    assert.deepEqual(hotfix.map(f => f.split('_')[0]), ['20261211000000', '20261211000050', '20261211000060'])
    assert.deepEqual(f1.map(f => f.split('_')[0]), ['20261212000000', '20261212000100', '20261212000200'])
    const f2 = files.filter(f => /^20261213\d{6}_/.test(f))
    assert.deepEqual(f2.map(f => f.split('_')[0]), ['20261213000000'])
    const f4 = files.filter(f => /^20261214\d{6}_/.test(f))
    assert.deepEqual(f4.map(f => f.split('_')[0]), ['20261214000000'])
    const f5 = files.filter(f => /^20261215\d{6}_/.test(f))
    assert.deepEqual(f5.map(f => f.split('_')[0]), ['20261215000000'])
    const f9 = files.filter(f => /^20261223\d{6}_/.test(f))
    assert.deepEqual(f9.map(f => f.split('_')[0]), ['20261223000000', '20261223000100', '20261223000200'])
    const mine = [...hotfix, ...f1, ...f2, ...f4, ...f5, ...f9]
    const versions = files.map(f => f.split('_')[0])
    for (const f of mine) assert.equal(versions.filter(v => v === f.split('_')[0]).length, 1, f)
<<<<<<< HEAD
    // „Régebbi”: a Karrier-hotfix előtti (más modulok) migrációi. A későbbi (F16–F24) migrációk az F9 után, 14 jegyű egyedi verzióval jönnek.
    const older = files.filter(f => !mine.includes(f) && f.split('_')[0].padEnd(14, '0') < '20261211000000').map(f => f.split('_')[0].padEnd(14, '0'))
    const later = files.filter(f => !mine.includes(f) && f.split('_')[0].padEnd(14, '0') >= '20261211000000')
    for (const f of later) {
      assert.match(f, /^\d{14}_/, `${f}: 14 jegyű verzió`)
      assert.equal(versions.filter(v => v === f.split('_')[0]).length, 1, f)
      for (const y of f9) assert.ok(f.split('_')[0] > y.split('_')[0], `${f}: az F9 után fut`)
    }
=======
    // későbbi (F9 utáni) additív Karrier-migrációk: 14 jegyű, egyedi verzió, a fenti F9-migrációk után
    const later = files.filter(f => /^\d{14}_vedett_karrier_/.test(f) && f.split('_')[0] > '20261223999999')
    for (const f of later) { assert.equal(versions.filter(v => v === f.split('_')[0]).length, 1, f); for (const y of f9) assert.ok(f > y, `${f} az F9 után fut`) }
    const older = files.filter(f => !mine.includes(f) && !later.includes(f)).map(f => f.split('_')[0].padEnd(14, '0'))
>>>>>>> worktree-agent-a5ee6d32a528db770
    for (const f of mine) for (const o of older) assert.ok(f.split('_')[0] > o, `${f} <= ${o}`)
    for (const h of hotfix) for (const x of f1) assert.ok(x > h, 'az F1 a hotfix után fut')
    for (const x of f1) for (const y of f2) assert.ok(y > x, 'az F2 az F1 után fut')
    for (const x of f5) for (const y of f9) assert.ok(y > x, 'az F9 (szakértői validáció) az F5 után fut')
  })
})
