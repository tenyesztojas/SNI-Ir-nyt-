/**
 * Védett Karrier – F1 önálló munkáltatói rendszer: egység- és invariánstesztek
 *
 * Lefed:
 * - státuszszabályok (fail-closed jóváhagyás, adminátmenetek, indoklás, önbírálat tilalma)
 * - regisztrációs validáció (strict séma: státusz/tulajdonos nem csempészhető be)
 * - clean-room: VK-kód nem importál és nem hivatkozik a régi VédettMunkára / employers táblára
 * - szerveroldali sorrend: auth → admin → RPC; nincs service_role a VK munkáltatói kódban
 * - migrációs invariánsok (oszlopjogok, SECURITY DEFINER + search_path, anon tiltás)
 *
 * Az adatbázis-szintű jogosultsági tesztek (RLS, triggerek, RPC-k) külön, eldobható
 * Postgres-en futnak: supabase/tests/vedett-karrier/run_vk_employers_test.sh
 *
 * Futtatás:
 *   node --test --experimental-strip-types __tests__/vedett-karrier/vk-employers-f1.test.ts
 */

import { describe, it } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync, readdirSync, statSync } from 'node:fs'
import { join } from 'node:path'

import {
  isEmployerApproved,
  isAllowedAdminTransition,
  allowedAdminTransitions,
  checkAdminDecision,
  statusRequiresReason,
  employerStatusLabelHu,
  mapEmployerRpcError,
  VK_MIN_STATUS_REASON_LENGTH,
} from '../../lib/vedett-karrier/employer/status.ts'
import { parseVkEmployerRegistration } from '../../lib/vedett-karrier/employer/registration.ts'

const ROOT = join(import.meta.dirname, '..', '..')
const read = (p: string) => readFileSync(join(ROOT, p), 'utf8')

function walk(dir: string): string[] {
  const abs = join(ROOT, dir)
  let out: string[] = []
  for (const name of readdirSync(abs)) {
    const rel = join(dir, name)
    if (statSync(join(ROOT, rel)).isDirectory()) out = out.concat(walk(rel))
    else if (/\.(ts|tsx)$/.test(name)) out.push(rel)
  }
  return out
}

const VK_CODE_DIRS = [
  'app/vedett-karrier',
  'lib/vedett-karrier',
  'components/vedett-karrier',
  'app/admin/vedett-karrier',
]
const VK_FILES = VK_CODE_DIRS.flatMap(walk)
const MIGRATION = read('supabase/migrations/20261212000000_vedett_karrier_vk_employers.sql')

// ─────────────────────────────────────────────────────────────────────────────
describe('Fail-closed jóváhagyás', () => {
  it('csak a pontosan approved állapot ad írási jogot', () => {
    assert.equal(isEmployerApproved({ status: 'approved' }), true)
    for (const status of ['pending', 'rejected', 'suspended', 'APPROVED', 'pending_review', '', undefined, null, 1]) {
      assert.equal(isEmployerApproved({ status }), false, String(status))
    }
    assert.equal(isEmployerApproved(null), false)
    assert.equal(isEmployerApproved(undefined), false)
  })
})

describe('Adminisztrátori átmenetek', () => {
  it('megengedett átmenetek', () => {
    assert.deepEqual([...allowedAdminTransitions('pending')].sort(), ['approved', 'rejected'])
    assert.deepEqual([...allowedAdminTransitions('approved')], ['suspended'])
    assert.deepEqual([...allowedAdminTransitions('suspended')], ['approved'])
    assert.deepEqual([...allowedAdminTransitions('rejected')], [])
  })
  it('tiltott és ismeretlen átmenetek', () => {
    assert.equal(isAllowedAdminTransition('pending', 'suspended'), false)
    assert.equal(isAllowedAdminTransition('rejected', 'approved'), false)
    assert.equal(isAllowedAdminTransition('approved', 'approved'), false)
    assert.equal(isAllowedAdminTransition('approved', 'pending'), false)
    assert.equal(isAllowedAdminTransition('pending_review', 'approved'), false)
    assert.equal(isAllowedAdminTransition(undefined, 'approved'), false)
  })
  it('indoklás kötelező elutasításnál és felfüggesztésnél', () => {
    assert.equal(statusRequiresReason('rejected'), true)
    assert.equal(statusRequiresReason('suspended'), true)
    assert.equal(statusRequiresReason('approved'), false)
  })
})

describe('checkAdminDecision', () => {
  const base = { actorUserId: 'admin', ownerUserId: 'owner' }
  it('jóváhagyás pendingből', () => {
    assert.deepEqual(checkAdminDecision({ ...base, fromStatus: 'pending', toStatus: 'approved', reason: null }), { ok: true })
  })
  it('önbírálat tiltott', () => {
    const r = checkAdminDecision({ ...base, ownerUserId: 'admin', fromStatus: 'pending', toStatus: 'approved', reason: null })
    assert.deepEqual(r, { ok: false, code: 'self_review_forbidden' })
  })
  it('rövid indoklás elutasításnál', () => {
    const r = checkAdminDecision({ ...base, fromStatus: 'pending', toStatus: 'rejected', reason: 'x'.repeat(VK_MIN_STATUS_REASON_LENGTH - 1) })
    assert.deepEqual(r, { ok: false, code: 'reason_required' })
  })
  it('szóközökkel kitöltött indoklás nem elég', () => {
    const r = checkAdminDecision({ ...base, fromStatus: 'approved', toStatus: 'suspended', reason: '            ' })
    assert.deepEqual(r, { ok: false, code: 'reason_required' })
  })
  it('kliens által küldött pending/ismeretlen célállapot tiltott', () => {
    assert.deepEqual(checkAdminDecision({ ...base, fromStatus: 'approved', toStatus: 'pending', reason: null }), { ok: false, code: 'invalid_status' })
    assert.deepEqual(checkAdminDecision({ ...base, fromStatus: 'pending', toStatus: 'deleted', reason: null }), { ok: false, code: 'invalid_status' })
  })
  it('érvénytelen átmenet', () => {
    const r = checkAdminDecision({ ...base, fromStatus: 'rejected', toStatus: 'approved', reason: null })
    assert.deepEqual(r, { ok: false, code: 'invalid_transition' })
  })
})

describe('Felhasználói üzenetek', () => {
  it('státuszcímkék és ismeretlen állapot', () => {
    assert.equal(employerStatusLabelHu('pending'), 'Jóváhagyásra vár')
    assert.equal(employerStatusLabelHu('nonsense'), 'Ismeretlen állapot')
  })
  it('RPC-hibák lefordítása, belső részlet nélkül', () => {
    assert.match(mapEmployerRpcError('ERROR: not_admin'), /adminisztrátori/)
    const generic = mapEmployerRpcError('relation "secret_table" does not exist')
    assert.doesNotMatch(generic, /secret_table/)
  })
})

// ─────────────────────────────────────────────────────────────────────────────
describe('Regisztrációs validáció (strict)', () => {
  const valid = { organization_name: '  Teszt Kft  ', contact_email: 'Info@Example.TEST', website_url: 'https://example.test' }
  it('érvényes adat normalizálva', () => {
    const r = parseVkEmployerRegistration(valid)
    assert.equal(r.ok, true)
    if (r.ok) {
      assert.equal(r.data.organization_name, 'Teszt Kft')
      assert.equal(r.data.contact_email, 'info@example.test')
    }
  })
  it('üres weboldal megengedett', () => {
    const r = parseVkEmployerRegistration({ ...valid, website_url: '' })
    assert.equal(r.ok, true)
    if (r.ok) assert.equal(r.data.website_url, undefined)
  })
  it('kliensoldali státusz- vagy tulajdonosmező elutasítva', () => {
    for (const extra of [{ status: 'approved' }, { owner_user_id: '00000000-0000-0000-0000-000000000000' }, { id: 'x' }, { status_reason: 'x' }]) {
      const r = parseVkEmployerRegistration({ ...valid, ...extra })
      assert.equal(r.ok, false, JSON.stringify(extra))
    }
  })
  it('nem https weboldal és hibás e-mail elutasítva', () => {
    assert.equal(parseVkEmployerRegistration({ ...valid, website_url: 'http://example.test' }).ok, false)
    assert.equal(parseVkEmployerRegistration({ ...valid, website_url: 'javascript:alert(1)' }).ok, false)
    assert.equal(parseVkEmployerRegistration({ ...valid, contact_email: 'nem-email' }).ok, false)
    assert.equal(parseVkEmployerRegistration({ ...valid, organization_name: 'x' }).ok, false)
    assert.equal(parseVkEmployerRegistration(null).ok, false)
  })
})

// ─────────────────────────────────────────────────────────────────────────────
describe('Clean-room és függőségi invariánsok', () => {
  it('VK-kód nem importál régi VédettMunka modult', () => {
    const offenders = VK_FILES.filter(f =>
      /from\s+['"][^'"]*(lib\/vedettmunka|components\/vedettmunka|app\/vedettmunka|lib\/actions)/.test(read(f))
    )
    assert.deepEqual(offenders, [])
  })
  it('VK-kód nem olvassa és nem írja a régi employers táblát', () => {
    const offenders = VK_FILES.filter(f => /\.from\(\s*['"]employers['"]\s*\)/.test(read(f)))
    assert.deepEqual(offenders, [])
  })
  it('VK-felület nem linkel a régi /vedettmunka oldalakra', () => {
    const offenders = VK_FILES.filter(f => /href=\{?['"`]\/vedettmunka/.test(read(f)))
    assert.deepEqual(offenders, [])
  })
  it('VK munkáltatói adatlekérés az új tulajdonosi oszlopot használja', () => {
    for (const f of ['lib/vedett-karrier/employer/data.ts', 'lib/vedett-karrier/opportunity/data.ts']) {
      const src = read(f)
      assert.doesNotMatch(src, /\.eq\(\s*'employer_id'/, f)
      assert.doesNotMatch(src, /[^_]employer_id:\s*employerId/, f)
      assert.match(src, /vk_employer_id/, f)
    }
  })
  it('VK munkáltatói és admin kód nem használ service_role kulcsot', () => {
    for (const f of VK_FILES.filter(f => /employer|admin/.test(f))) {
      const code = read(f).replace(/\/\*[\s\S]*?\*\//g, '').replace(/\/\/.*$/gm, '')
      assert.doesNotMatch(code, /SERVICE_ROLE|createServiceClient|createAdminClient|service_role/i, f)
    }
  })
})

describe('Szerveroldali sorrend (Server Actions)', () => {
  it('regisztráció: auth → validáció → insert a munkamenet tulajdonosával, státusz nélkül', () => {
    const src = read('lib/vedett-karrier/employer/registration-actions.ts')
    assert.match(src, /^'use server'/)
    const iAuth = src.indexOf('auth.getUser()')
    const iParse = src.indexOf('parseVkEmployerRegistration(raw)')
    const iInsert = src.indexOf(".from('vk_employers').insert(")
    assert.ok(iAuth > 0 && iAuth < iParse && iParse < iInsert)
    const insertBlock = src.slice(iInsert, src.indexOf('})', iInsert))
    assert.match(insertBlock, /owner_user_id:\s*user\.id/)
    assert.doesNotMatch(insertBlock, /status/)
  })
  it('admin döntés: admin-ellenőrzés az RPC előtt, státusz csak RPC-vel', () => {
    const src = read('lib/vedett-karrier/admin/employer-actions.ts')
    assert.match(src, /^'use server'/)
    const iAdmin = src.indexOf('if (!isAdmin)')
    const iRpc = src.indexOf("rpc('vk_admin_set_employer_status'")
    assert.ok(iAdmin > 0 && iAdmin < iRpc)
    assert.doesNotMatch(src, /\.update\(/)
  })
  it('admin oldal újra ellenőrzi a jogosultságot', () => {
    const src = read('app/admin/vedett-karrier/munkaltatok/page.tsx')
    assert.match(src, /if \(!userId \|\| !isAdmin\) redirect/)
  })
})

describe('Migrációs invariánsok (20261212000000_vedett_karrier_vk_employers)', () => {
  it('a státuszoszlopok nem kapnak INSERT/UPDATE jogot authenticated szerepnek', () => {
    const grants = [...MIGRATION.matchAll(/GRANT (INSERT|UPDATE) \(([^)]*)\)\s+ON public\.vk_employers TO authenticated/g)]
    assert.equal(grants.length, 2)
    for (const g of grants) assert.doesNotMatch(g[2], /status/)
    const update = grants.find(g => g[1] === 'UPDATE')
    assert.ok(update)
    assert.doesNotMatch(update![2], /owner_user_id/)
  })
  it('minden SECURITY DEFINER függvény rögzített search_path-szal fut', () => {
    const blocks = MIGRATION.split(/CREATE OR REPLACE FUNCTION/).slice(1)
    for (const b of blocks.filter(b => /SECURITY DEFINER/.test(b.slice(0, 400)))) {
      assert.match(b.slice(0, 400), /SET search_path = public, pg_temp/)
    }
  })
  it('anon nem hívhatja az admin és a resubmit RPC-t', () => {
    assert.match(MIGRATION, /REVOKE ALL ON FUNCTION public\.vk_admin_set_employer_status\(uuid, text, text\) FROM PUBLIC, anon/)
    assert.match(MIGRATION, /REVOKE ALL ON FUNCTION public\.vk_employer_resubmit\(text, text, text\) FROM PUBLIC, anon/)
  })
  it('a migráció additív: nincs DROP TABLE / DROP COLUMN / DELETE / TRUNCATE', () => {
    const code = MIGRATION.replace(/--.*$/gm, '')
    assert.doesNotMatch(code, /DROP\s+TABLE|DROP\s+COLUMN|DELETE\s+FROM|TRUNCATE/i)
  })
  it('a régi employers táblából nem másol adatot', () => {
    const code = MIGRATION.replace(/--.*$/gm, '')
    assert.doesNotMatch(code, /FROM\s+(public\.)?employers\b/i)
  })
})
