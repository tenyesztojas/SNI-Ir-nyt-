import { test } from 'node:test'
import assert from 'node:assert/strict'
// @ts-expect-error – .mjs modul típusdeklaráció nélkül
import { pilotTechnicalChecks, decide } from '../../scripts/vk-release/readiness.mjs'

const toChecks = (rows: any[]) => rows.map(([id, status, , blocks]) => ({ id, status, blocks }))

test('F13: a repóban lévő F9/F11/F12 elemek PASS-t adnak, a production- és külső feltételek BLOCKED-ek maradnak', () => {
  const rows = pilotTechnicalChecks()
  const by = Object.fromEntries(rows.map((r: any[]) => [r[0], r[1]]))
  assert.equal(by['pilot.expert_validation_system'], 'PASS')
  assert.equal(by['pilot.cognitive_ux'], 'PASS')
  assert.equal(by['pilot.expert_validation_prod'], 'BLOCKED', 'production-állapot a repóból nem igazolható')
  assert.equal(by['pilot.feedback_channel'], 'BLOCKED')
  assert.equal(by['pilot.reference_expert_validated'], 'BLOCKED', 'összesítő nélkül nem lehet PASS')
  const st = decide(toChecks(rows))
  assert.equal(st.B.decision, 'NO-GO'); assert.equal(st.C.decision, 'NO-GO')
  assert.equal(st.A.decision, 'GO', 'a pilot-tételek az A szakaszt nem blokkolják')
})

test('F13: hiányzó fájlok → FAIL; hamisított vagy hiányos validációs összesítő nem ad PASS-t', () => {
  const none = pilotTechnicalChecks(() => false, () => { throw new Error('nincs') })
  assert.equal(none.find((r: any[]) => r[0] === 'pilot.expert_validation_system')[1], 'FAIL')
  const summary = (j: object) => pilotTechnicalChecks(() => true, () => JSON.stringify(j)).find((r: any[]) => r[0] === 'pilot.reference_expert_validated')[1]
  const sha = 'a'.repeat(64)
  assert.equal(summary({ total: 10, decided: 10, auto_approved: 0, package_sha256: sha }), 'PASS')
  assert.equal(summary({ total: 10, decided: 9, auto_approved: 0, package_sha256: sha }), 'BLOCKED', 'nem minden tétel eldöntve')
  assert.equal(summary({ total: 10, decided: 10, auto_approved: 1, package_sha256: sha }), 'BLOCKED', 'automatikus jóváhagyás')
  assert.equal(summary({ total: 0, decided: 0, auto_approved: 0, package_sha256: sha }), 'BLOCKED', 'üres csomag')
  assert.equal(summary({ total: 10, decided: 10, auto_approved: 0 }), 'BLOCKED', 'csomag-ujjlenyomat nélkül')
  assert.equal(pilotTechnicalChecks(() => true, () => '{nem json').find((r: any[]) => r[0] === 'pilot.reference_expert_validated')[1], 'BLOCKED')
})
