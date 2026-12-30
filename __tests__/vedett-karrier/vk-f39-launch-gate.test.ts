/**
 * F39 – központi funkciókapu: mód × képesség mátrix, fail-closed értelmezés, régi kapcsolók megőrzése,
 * production-zártság, a DB-migráció mátrixának egyezése a TS-mátrixszal (forrásszintű), bekötési invariánsok.
 * Futtatás: node --test --experimental-strip-types __tests__/vedett-karrier/vk-f39-launch-gate.test.ts
 */
import { describe, it } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import {
  CAPABILITIES, CAPABILITY_MATRIX, LAUNCH_MODES, PRODUCTION_CEILING, capabilitiesOf, dbSettingEnabled, getServerLaunchState,
  isKarrierCapabilityOpen, modeAllows, parseLaunchMode, resolveServerLaunchMode, validateLaunchModeChange,
  type Capability, type LaunchMode,
} from '../../lib/vedett-karrier/gates/launch-gate.ts'
import { isKarrierOwnDataAccessOpen, isKarrierPersonalOpen, isKarrierPilotOpen, isKarrierSharingOpen } from '../../lib/vedett-karrier/legal/gate.ts'
import { isEmployerRegistrationOpen } from '../../lib/vedett-karrier/employer/registration-gate.ts'

const read = (p: string) => readFileSync(p, 'utf8')
const MIGRATION = read('supabase/migrations/20261231000000_vedett_karrier_launch_mode.sql')

/** Elvárt mátrix – szándékosan kézzel kiírva (nem a modulból), hogy a modul véletlen módosítása elbukjon. */
const EXPECTED: Record<LaunchMode, Capability[]> = {
  CLOSED: ['expert_workspace', 'admin'],
  PUBLIC_INFORMATION: ['public_information', 'expert_workspace', 'admin'],
  PUBLIC_BROWSE: ['public_information', 'public_browse', 'expert_workspace', 'admin'],
  LIMITED_PILOT: ['public_information', 'public_browse', 'seeker_personal', 'preference_sharing', 'own_data_access', 'employer_posting', 'expert_workspace', 'pilot', 'admin'],
  PUBLIC_LAUNCH: [...CAPABILITIES],
  EMERGENCY_RESTRICTED: ['public_information', 'own_data_access', 'admin'],
}

describe('Mód × képesség mátrix (minden mód, minden képesség)', () => {
  for (const mode of LAUNCH_MODES) {
    for (const cap of CAPABILITIES) {
      it(`${mode} × ${cap} = ${EXPECTED[mode].includes(cap)}`, () => assert.equal(modeAllows(mode, cap), EXPECTED[mode].includes(cap)))
    }
  }
  it('pontosan 6 mód és 10 képesség', () => { assert.equal(LAUNCH_MODES.length, 6); assert.equal(CAPABILITIES.length, 10) })
  it('a nyitó módok monoton bővülnek (CLOSED ⊆ … ⊆ PUBLIC_LAUNCH)', () => {
    const order: LaunchMode[] = ['CLOSED', 'PUBLIC_INFORMATION', 'PUBLIC_BROWSE', 'LIMITED_PILOT', 'PUBLIC_LAUNCH']
    for (let i = 1; i < order.length; i++) for (const c of capabilitiesOf(order[i - 1])) assert.ok(modeAllows(order[i], c), `${order[i]} ⊇ ${c}`)
  })
  it('EMERGENCY_RESTRICTED csak csökkent: a PUBLIC_LAUNCH részhalmaza, és csak tájékoztató, admin, saját adat', () => {
    for (const c of capabilitiesOf('EMERGENCY_RESTRICTED')) assert.ok(modeAllows('PUBLIC_LAUNCH', c))
    assert.deepEqual(capabilitiesOf('EMERGENCY_RESTRICTED').sort(), ['admin', 'own_data_access', 'public_information'])
  })
  it('a mátrix fagyasztott (futásidőben nem módosítható)', () => assert.ok(Object.isFrozen(CAPABILITY_MATRIX)))
})

describe('Fail-closed értelmezés', () => {
  for (const v of [undefined, null, '', 'closed', 'public_launch', ' PUBLIC_LAUNCH', 'PUBLIC_LAUNCH ', 'OPEN', 42, {}, 'toString', '__proto__']) {
    it(`parseLaunchMode(${JSON.stringify(v) ?? 'undefined'}) → CLOSED`, () => assert.equal(parseLaunchMode(v), 'CLOSED'))
  }
  it('ismeretlen képesség → false minden módban', () => { for (const m of LAUNCH_MODES) { assert.equal(modeAllows(m, 'x'), false); assert.equal(modeAllows(m, 'constructor'), false) } })
  it('ismeretlen mód = CLOSED (csak admin és szakértő)', () => assert.deepEqual(capabilitiesOf('???'), ['expert_workspace', 'admin']))
  it('VK_LAUNCH_MODE hibás értéke → CLOSED, régi kapcsolók mellett is', () => {
    const env = { VK_LAUNCH_MODE: 'public_launch', VK_PERSONAL_FEATURES_OPEN: 'true', VK_EMPLOYER_REGISTRATION_OPEN: 'true' }
    assert.deepEqual(resolveServerLaunchMode(env), { mode: 'CLOSED', source: 'env' })
    assert.equal(isKarrierPersonalOpen(env), false); assert.equal(isEmployerRegistrationOpen(env), false)
  })
  it('semmi beállítás → CLOSED', () => assert.deepEqual(resolveServerLaunchMode({}), { mode: 'CLOSED', source: 'default-closed' }))
})

describe('Régi kapcsolók viselkedése változatlan (API és eredmény)', () => {
  const cases: [Record<string, string>, boolean, boolean][] = [
    [{}, false, false],
    [{ VK_PERSONAL_FEATURES_OPEN: 'true' }, true, false],
    [{ VK_EMPLOYER_REGISTRATION_OPEN: 'true' }, false, true],
    [{ VK_PERSONAL_FEATURES_OPEN: 'true', VK_EMPLOYER_REGISTRATION_OPEN: 'true' }, true, true],
    [{ VK_PERSONAL_FEATURES_OPEN: 'TRUE', VK_EMPLOYER_REGISTRATION_OPEN: '1' }, false, false],
    [{ VERCEL_ENV: 'preview', VK_PERSONAL_FEATURES_OPEN: 'true', VK_EMPLOYER_REGISTRATION_OPEN: 'true' }, true, true],
    [{ VERCEL_ENV: 'production', VK_PERSONAL_FEATURES_OPEN: 'true', VK_EMPLOYER_REGISTRATION_OPEN: 'true' }, false, false],
  ]
  for (const [env, personal, reg] of cases) {
    it(`${JSON.stringify(env)} → személyes ${personal}, regisztráció ${reg}`, () => {
      assert.equal(isKarrierPersonalOpen(env), personal); assert.equal(isEmployerRegistrationOpen(env), reg)
      assert.equal(isKarrierSharingOpen(env), personal); assert.equal(isKarrierPilotOpen(env), personal); assert.equal(isKarrierOwnDataAccessOpen(env), personal)
    })
  }
})

describe('A mód csak szűkít (régi kapcsoló ÉS mód)', () => {
  const open = { VK_PERSONAL_FEATURES_OPEN: 'true', VK_EMPLOYER_REGISTRATION_OPEN: 'true' }
  for (const mode of LAUNCH_MODES) {
    it(`${mode}: a szerveroldali döntés = régi kapcsoló ÉS mátrix`, () => {
      for (const cap of CAPABILITIES) {
        assert.equal(isKarrierCapabilityOpen(cap, { ...open, VK_LAUNCH_MODE: mode }), modeAllows(mode, cap), `${mode}/${cap}`)
        // zárt régi kapcsolóval a mód semmit nem nyit meg, amihez régi kapcsoló tartozik
        if (['seeker_personal', 'preference_sharing', 'own_data_access', 'pilot', 'employer_registration'].includes(cap)) {
          assert.equal(isKarrierCapabilityOpen(cap, { VK_LAUNCH_MODE: mode }), false, `${mode}/${cap} régi kapcsoló nélkül`)
        }
      }
    })
  }
  it('LIMITED_PILOT: személyes funkciók élnek, új munkáltatói regisztráció nem', () => {
    const env = { ...open, VK_LAUNCH_MODE: 'LIMITED_PILOT' }
    assert.equal(isKarrierPersonalOpen(env), true); assert.equal(isEmployerRegistrationOpen(env), false)
  })
  it('EMERGENCY_RESTRICTED: személyes, megosztás, pilot zárt; a saját adatok kezelése megmarad', () => {
    const env = { ...open, VK_LAUNCH_MODE: 'EMERGENCY_RESTRICTED' }
    assert.equal(isKarrierPersonalOpen(env), false); assert.equal(isKarrierSharingOpen(env), false); assert.equal(isKarrierPilotOpen(env), false)
    assert.equal(isEmployerRegistrationOpen(env), false); assert.equal(isKarrierCapabilityOpen('expert_workspace', env), false)
    assert.equal(isKarrierOwnDataAccessOpen(env), true); assert.equal(isKarrierCapabilityOpen('admin', env), true)
  })
})

describe('Production (VERCEL_ENV=production) bizonyíthatóan zárt', () => {
  for (const mode of [...LAUNCH_MODES, undefined]) {
    it(`VK_LAUNCH_MODE=${mode ?? '(nincs)'}: személyes/megosztás/pilot/regisztráció zárt, plafon ${PRODUCTION_CEILING}`, () => {
      const env: Record<string, string | undefined> = { VERCEL_ENV: 'production', VK_PERSONAL_FEATURES_OPEN: 'true', VK_EMPLOYER_REGISTRATION_OPEN: 'true', VK_LAUNCH_MODE: mode }
      for (const cap of ['seeker_personal', 'preference_sharing', 'own_data_access', 'pilot', 'employer_registration', 'employer_posting'] as const) {
        assert.equal(isKarrierCapabilityOpen(cap, env), false, cap)
      }
      for (const cap of CAPABILITIES) if (isKarrierCapabilityOpen(cap, env)) assert.ok(modeAllows(PRODUCTION_CEILING, cap), `plafon felett: ${cap}`)
      const st = getServerLaunchState(env)
      assert.equal(st.production, true); assert.equal(st.ceiling, PRODUCTION_CEILING)
    })
  }
  it('VK_LAUNCH_MODE nélkül productionben CLOSED (a régi kapcsolók productionben nem adnak módot)', () => {
    assert.deepEqual(resolveServerLaunchMode({ VERCEL_ENV: 'production', VK_PERSONAL_FEATURES_OPEN: 'true' }), { mode: 'CLOSED', source: 'default-closed' })
  })
})

describe('DB-kapu modellje és a migráció egyezése a TS-mátrixszal', () => {
  it('dbSettingEnabled = régi érték ÉS mód; ismeretlen kulcs/NULL → false', () => {
    for (const mode of LAUNCH_MODES) {
      assert.equal(dbSettingEnabled('personal_features_enabled', true, mode), modeAllows(mode, 'seeker_personal'))
      assert.equal(dbSettingEnabled('employer_registration_enabled', true, mode), modeAllows(mode, 'employer_registration'))
      assert.equal(dbSettingEnabled('pilot_enabled', true, mode), modeAllows(mode, 'pilot'))
      for (const k of ['personal_features_enabled', 'employer_registration_enabled', 'pilot_enabled']) {
        assert.equal(dbSettingEnabled(k, false, mode), false); assert.equal(dbSettingEnabled(k, null, mode), false)
      }
      assert.equal(dbSettingEnabled('unknown', true, mode), false); assert.equal(dbSettingEnabled('toString', true, mode), false)
    }
  })
  it('a vk_launch_mode_allows CASE-ágai pontosan a TS-mátrixot írják le', () => {
    const fn = MIGRATION.slice(MIGRATION.indexOf('FUNCTION public.vk_launch_mode_allows'), MIGRATION.indexOf('END $$;', MIGRATION.indexOf('FUNCTION public.vk_launch_mode_allows')))
    for (const cap of CAPABILITIES) {
      const m = new RegExp(`WHEN '${cap}'\\s+THEN (.+)`).exec(fn)
      assert.ok(m, `hiányzó képesség a DB-mátrixban: ${cap}`)
      const modes = m![1].trim() === 'true' ? [...LAUNCH_MODES] : [...m![1].matchAll(/'([A-Z_]+)'/g)].map(x => x[1])
      assert.deepEqual(modes.sort(), [...CAPABILITY_MATRIX[cap]].sort(), cap)
    }
    assert.match(fn, /ELSE 'CLOSED' END/); assert.match(fn, /ELSE false END, false\)/)
  })
  it('a migráció: alapérték CLOSED, újrafuttatáskor nem írja felül, RLS, REVOKE, search_path, AND-kapcsolat', () => {
    assert.match(MIGRATION, /DEFAULT 'CLOSED'/)
    assert.match(MIGRATION, /ON CONFLICT \(id\) DO NOTHING;/)
    assert.match(MIGRATION, /ALTER TABLE public\.vk_launch_mode_state ENABLE ROW LEVEL SECURITY/)
    assert.match(MIGRATION, /REVOKE ALL ON public\.vk_launch_mode_state FROM PUBLIC, anon, authenticated/)
    const definers = [...MIGRATION.matchAll(/SECURITY DEFINER([^\n]*)/g)].map(m => m[1])
    assert.ok(definers.length >= 8); for (const d of definers) assert.match(d, /SET search_path = public, pg_temp/)
    const se = MIGRATION.slice(MIGRATION.indexOf('FUNCTION public.vk_setting_enabled'))
    assert.match(se.slice(0, 600), /coalesce\(\(SELECT enabled FROM vk_settings WHERE key = p_key\), false\)\s+AND vk_launch_capability_allowed/)
    for (const sig of ['vk_launch_mode()', 'vk_admin_set_launch_mode(p_mode text, p_reason text) RETURNS text', 'vk_launch_emergency_close(p_reason text) RETURNS text']) {
      assert.ok(MIGRATION.includes(`FUNCTION public.${sig}`), sig)
    }
    assert.match(MIGRATION, /GRANT EXECUTE ON FUNCTION public\.vk_launch_mode\(\) TO anon, authenticated, service_role;/)
    assert.match(MIGRATION, /GRANT EXECUTE ON FUNCTION public\.vk_launch_mode_allows\(text, text\), public\.vk_launch_capability_allowed\(text\) TO service_role;/)
  })
})

describe('Admin módváltás validálása', () => {
  it('ismeretlen cél, azonos mód, rövid/hosszú indoklás → elutasítva', () => {
    assert.equal(validateLaunchModeChange({ target: 'OPEN', reason: 'elég hosszú indoklás' }).ok, false)
    assert.equal(validateLaunchModeChange({ target: 'CLOSED', current: 'CLOSED', reason: 'elég hosszú indoklás' }).ok, false)
    assert.equal(validateLaunchModeChange({ target: 'CLOSED', reason: 'rövid' }).ok, false)
    assert.equal(validateLaunchModeChange({ target: 'CLOSED', reason: 'x'.repeat(501) }).ok, false)
    assert.deepEqual(validateLaunchModeChange({ target: 'EMERGENCY_RESTRICTED', current: 'PUBLIC_LAUNCH', reason: '  incidens: adatszivárgás gyanú  ' }),
      { ok: true, target: 'EMERGENCY_RESTRICTED', reason: 'incidens: adatszivárgás gyanú' })
  })
})

describe('Bekötés a meglévő belépési pontokba', () => {
  it('a régi kapufüggvények a központi modult hívják (nincs saját env-logika)', () => {
    for (const p of ['lib/vedett-karrier/legal/gate.ts', 'lib/vedett-karrier/employer/registration-gate.ts']) {
      const s = read(p); assert.match(s, /isKarrierCapabilityOpen\(/); assert.doesNotMatch(s, /env\.VK_[A-Z_]+_OPEN/)
    }
  })
  it('megosztás oldala és PDF-je: preference_sharing kapu', () => {
    for (const p of ['app/vedett-karrier/preferencialap/megosztas/[token]/page.tsx', 'app/vedett-karrier/preferencialap/megosztas/[token]/pdf/route.ts']) assert.match(read(p), /if \(!isKarrierSharingOpen\(\)\)/)
  })
  it('pilot: személyes ÉS pilot képesség', () => {
    assert.match(read('lib/vedett-karrier/pilot/participant-actions.ts'), /!isKarrierPersonalOpen\(\) \|\| !isKarrierPilotOpen\(\)/)
    assert.match(read('app/vedett-karrier/pilot/page.tsx'), /!isKarrierPersonalOpen\(\) \|\| !isKarrierPilotOpen\(\)/)
  })
  it('szakértői felület: expert_workspace képesség', () => assert.match(read('lib/vedett-karrier/validation/data.ts'), /ex === true && isKarrierCapabilityOpen\('expert_workspace'\)/))
  it('hozzájárulás oldala: zárt állapotban is törölhető a meglévő adat (own_data_access)', () => {
    assert.match(read('app/vedett-karrier/hozzajarulas/page.tsx'), /hasKarrierOwnDataToManage\(userId\)/)
    assert.match(read('lib/vedett-karrier/legal/consent.ts'), /if \(!isKarrierOwnDataAccessOpen\(\)\) return false/)
  })
  it('admin: módváltás csak megerősítéssel, kötelező indoklással, RPC-n (vk_admin_set_launch_mode)', () => {
    const page = read('app/admin/vedett-karrier/page.tsx'), act = read('lib/vedett-karrier/admin/actions.ts')
    assert.match(page, /VkAdminActionButton[\s\S]{0,200}kind: 'launch_mode'/); assert.match(page, /reason=\{\{ field: 'reason'/)
    assert.match(act, /kind: z\.literal\('launch_mode'\), mode: z\.enum\(LAUNCH_MODES\), reason: z\.string\(\)\.trim\(\)\.min\(LAUNCH_MODE_REASON_MIN\)/)
    assert.match(act, /rpc\('vk_admin_set_launch_mode', \{ p_mode: req\.mode, p_reason: req\.reason \}\)/)
  })
  it('health endpoint: no-store, titok nélkül, a szerződés szerinti mezők', () => {
    const s = read('app/api/vedett-karrier/health/route.ts')
    assert.match(s, /'Cache-Control': 'no-store'/)
    for (const k of ['ok:', 'commit: process.env.VERCEL_GIT_COMMIT_SHA ?? null', 'mode,', 'db,', 'checked_at:']) assert.ok(s.includes(k), k)
    assert.doesNotMatch(s, /SERVICE_ROLE|error\.message/)
  })
})
