// A-technical (zárt funkciókapus technikai telepítés) alternatív bizonyítékának ellenőrzése – release-check.mjs használja.
import { existsSync } from 'node:fs'
import { readJson } from './dep-gate.mjs'

/** A-technical: alternatív bizonyíték ellenőrzése (a readiness.mjs JSON-ja). Hiba esetén az okot adja vissza. */
export function checkAltEvidence(p, head, now = Date.now()) {
  if (!p || !existsSync(p)) return 'VK_RELEASE_ALT_EVIDENCE hiányzik'
  let r; try { r = readJson(p) } catch { return 'nem olvasható JSON' }
  if (r.schema !== 'vk-readiness/1') return 'nem readiness-jelentés'
  if (r.commit !== head) return `más commitra készült (${String(r.commit).slice(0, 7)} ≠ ${head.slice(0, 7)})`
  if (!(now - Date.parse(r.generated_at) < 24 * 3600e3)) return '24 óránál régebbi vagy érvénytelen időpont'
  if (r.hosted_gate !== 'NOT_SATISFIED') return 'a hosztolt kapu állapota nem NOT_SATISFIED (hamis hosztolt PASS?)'
  // Mélységi védelem: a kötelező ellenőrzéseknek magukban is PASS-nak kell lenniük (egy kézzel átírt "GO" nem elég).
  for (const id of ['deps.audit_production', 'tests.karrier_unit', 'build.production', 'prod.backup_restore', 'prod.ro_preflight', 'repo.secret_scan', 'tests.browser_e2e', 'approval.deploy_data']) {
    const c = (r.checks ?? []).find(x => x.id === id)
    if (!c || c.status !== 'PASS' || c.commit !== head) return `kötelező ellenőrzés nem PASS erre a commitra: ${id} (${c?.status ?? 'hiányzik'})`
  }
  if (r.stages?.A?.decision !== 'GO') return `A szakasz: ${r.stages?.A?.decision ?? 'nincs'} (${(r.stages?.A?.blockers ?? []).join(', ')})`
  const ra = r.risk_acceptance
  if (!ra || !ra.accepted_by || ra.scope !== 'A-technical' || ra.commit !== head) return 'hiányzik a tulajdonosi kockázatelfogadás erre a commitra'
  return null
}
