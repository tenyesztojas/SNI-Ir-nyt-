/**
 * F12 – munkáltatói életciklus és a 12 forgatókönyves böngészős E2E-ben talált hibák regressziós tesztjei.
 * Futtatás: node --test --experimental-strip-types __tests__/vedett-karrier/vk-employer-lifecycle-f12.test.ts
 */
import { describe, it } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { jobRoleLifecycle, roleWriteBlockReason, JOB_ROLE_LIFECYCLE_HU } from '../../lib/vedett-karrier/employer/lifecycle.ts'

const read = (p: string) => readFileSync(p, 'utf8')
const DATA = read('lib/vedett-karrier/employer/data.ts')
const ACTIONS = read('lib/vedett-karrier/employer/actions.ts')
const OPP_ACTIONS = read('lib/vedett-karrier/opportunity/actions.ts')
const CARD = read('components/vedett-karrier/employer/wizard/DimensionQuestionCard.tsx')
const ORDINAL = read('components/vedett-karrier/employer/inputs/OrdinalInput.tsx')
const WIZ = read('components/vedett-karrier/employer/wizard/JobRoleWizard.tsx')
const STEP7 = read('components/vedett-karrier/employer/wizard/Step7Review.tsx')
const ROLE_PAGE = read('app/vedett-karrier/munkaltato/munkakorok/[id]/page.tsx')
const EDIT_PAGE = read('app/vedett-karrier/munkaltato/munkakorok/[id]/szerkesztes/page.tsx')

describe('Munkakör-életciklus (tiszta logika)', () => {
  it('állapotok: piszkozat, aktív, szüneteltetett (korábban közzétett piszkozat), archivált', () => {
    assert.equal(jobRoleLifecycle({ status: 'draft', published_at: null }), 'draft')
    assert.equal(jobRoleLifecycle({ status: 'active', published_at: '2026-12-01T00:00:00Z' }), 'active')
    assert.equal(jobRoleLifecycle({ status: 'draft', published_at: '2026-12-01T00:00:00Z' }), 'paused')
    assert.equal(jobRoleLifecycle({ status: 'archived', published_at: null }), 'archived')
    for (const k of ['draft', 'active', 'paused', 'archived'] as const) assert.ok(JOB_ROLE_LIFECYCLE_HU[k].label.length > 0)
  })
  it('archivált munkakör nem írható, a többi igen', () => {
    assert.match(roleWriteBlockReason({ status: 'archived' }) ?? '', /Archivált/)
    for (const s of ['draft', 'active']) assert.equal(roleWriteBlockReason({ status: s }), null)
  })
})

describe('Gyökérok-javítások (statikus)', () => {
  it('értékmentés nem törli a nyilvános magyarázatot és a belső megjegyzést', () => {
    assert.match(DATA, /publicContextNote !== undefined && \{ public_context_note: publicContextNote \}/)
    assert.match(DATA, /if \(employerNote !== undefined\) \{/)
    assert.doesNotMatch(ACTIONS, /employerNote \?\? null,\s*\n\s*publicContextNote \?\? null/)
  })
  it('az írási műveletek elutasítják az archivált munkakört', () => {
    for (const fn of ['updateJobRoleBasics', 'saveJobRoleDimension', 'markJobRoleDimensionUnknown', 'saveJobRoleDimensionDetails', 'saveWizardStep']) {
      const body = ACTIONS.slice(ACTIONS.indexOf(`export async function ${fn}(`))
      assert.match(body.slice(0, 1500), /ownRoleForWrite\(/, fn)
    }
  })
  it('szüneteltetés/archiválás a lehetőségeket is nem nyilvánossá teszi; lehetőség csak aktív munkakörhöz aktiválható', () => {
    const pause = DATA.slice(DATA.indexOf('export async function pauseJobRole'), DATA.indexOf('export async function archiveJobRole'))
    assert.match(pause, /from\('vk_opportunities'\)[\s\S]*status: 'draft'/)
    const archive = DATA.slice(DATA.indexOf('export async function archiveJobRole'), DATA.indexOf('export async function pauseOpportunity'))
    assert.match(archive, /status: 'closed'/)
    assert.match(OPP_ACTIONS, /role\.status !== 'active'\) return \{ ok: false/)
  })
  it('az adatforrás értékmódosításkor megmarad (nem áll vissza „becsültre”)', () => {
    assert.doesNotMatch(CARD, /dataSource: 'SELF_REPORTED' \}\) \}\}/)
    assert.match(CARD, /value: v, dataSource \}\)/)
  })
  it('a belső megjegyzés mezője egyértelműen jelzi, hogy soha nem nyilvános; a panel csak megadott értékhez jelenik meg', () => {
    assert.match(CARD, /Belső megjegyzés – csak a szervezeted látja, soha nem jelenik meg nyilvánosan/)
    assert.match(CARD, /!unknown && getCurrentValue\(\) !== null && \(/)
  })
  it('a felület nem ösztönöz kedvezőbb értékre: nincs „x / 5” pontszámszerű kijelzés; a kitöltöttség nem minősítés', () => {
    assert.doesNotMatch(ORDINAL, /\{value\} \/ \{max\}/)
    assert.match(WIZ, /nem a munkahely minőségét és nem alkalmasságot/)
    assert.match(read('components/vedett-karrier/employer/wizard/StepDimensions.tsx'), /Nincs jó vagy rossz válasz/)
  })
  it('navigáció: nincs duplikált lépésnavigáció; lépésváltáskor azonnali (nem animált) görgetés', () => {
    assert.equal((WIZ.match(/Következő →/g) ?? []).length, 0)
    assert.match(WIZ, /behavior: 'instant'/)
    assert.match(WIZ, /preventScroll: true/)
  })
  it('aktív/archivált munkakörnél nincs aktiválógomb a 7. lépésben; van előnézet', () => {
    assert.match(STEP7, /\(lifecycle === 'draft' \|\| lifecycle === 'paused'\)/)
    assert.match(STEP7, /elonezet=1/)
  })
  it('az előnézet és a nyilvános oldal nem kér tulajdonosi megjegyzést; a szerkesztő előbb a tulajdonjogot ellenőrzi', () => {
    assert.doesNotMatch(ROLE_PAGE, /getEnvValuesForOwner|vk_get_own_job_role_env_notes/)
    assert.ok(EDIT_PAGE.indexOf('getJobRoleByIdForEmployer(') < EDIT_PAGE.indexOf('getEnvValuesForOwner('))
    assert.match(EDIT_PAGE, /role\.status === 'archived'/)
  })
})
