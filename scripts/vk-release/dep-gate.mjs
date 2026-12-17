// Production-függőségi biztonsági kapu – a readiness.mjs ÉS a release-check.mjs közös, egyetlen szabálya.
// Szabály (fail-closed):
//  - nincs (értelmezhető) auditeredmény            → FAIL (ismeretlen kitettség = blokkol)
//  - bármely critical advisory                      → FAIL; kockázati nyilvántartással NEM menthető fel
//  - high advisory                                  → FAIL, kivéve ha a nyilvántartásban érvényes, a tulajdonos
//                                                     által aláírt (accepted_by), lejárat előtti értékelés van rá
//  - moderate/low                                   → nem blokkol, de a jelentés felsorolja
// A zárt Karrier-funkciókapu és a hosztolt teszt hiányára adott tulajdonosi kockázatelfogadás ezt NEM írja felül.
import { existsSync, readFileSync } from 'node:fs'
import { spawnSync } from 'node:child_process'

export const REGISTER_PATH = 'docs/security/dependency-risk-register.json'
export const readJson = p => JSON.parse(readFileSync(p, 'utf8').replace(/^\uFEFF/, ''))

/** npm audit --json → advisory-lista (GHSA-azonosítónként egy, a legsúlyosabb csomag-előfordulással). */
export function advisoriesFromAudit(audit) {
  const out = new Map()
  for (const [pkg, v] of Object.entries(audit?.vulnerabilities ?? {}))
    for (const via of v.via ?? []) if (via && typeof via === 'object' && via.url) {
      const id = via.url.split('/').pop()
      if (!out.has(id)) out.set(id, { id, pkg: via.name ?? pkg, severity: via.severity, range: via.range, title: via.title ?? '' })
    }
  return [...out.values()]
}

export function loadRegister(p = REGISTER_PATH) { try { return existsSync(p) ? readJson(p) : { entries: [] } } catch { return null } }

/** @returns {{status:'PASS'|'FAIL', detail:string, critical:string[], unassessedHigh:string[], accepted:string[]}} */
export function evaluateDeps(audit, register, now = Date.now()) {
  const fail = detail => ({ status: 'FAIL', detail, critical: [], unassessedHigh: [], accepted: [] })
  if (!audit || typeof audit !== 'object' || !audit.metadata?.vulnerabilities || !audit.vulnerabilities) return fail('az audit nem futott vagy nem értelmezhető – fail-closed')
  if (!register || !Array.isArray(register.entries)) return fail(`a kockázati nyilvántartás (${REGISTER_PATH}) sérült – fail-closed`)
  const adv = advisoriesFromAudit(audit)
  const critical = adv.filter(a => a.severity === 'critical').map(a => `${a.pkg}:${a.id}`)
  const accepted = [], unassessedHigh = []
  for (const a of adv.filter(x => x.severity === 'high')) {
    const e = register.entries.find(x => x.advisory === a.id && x.package === a.pkg)
    const valid = e && ['not-exploitable', 'mitigated'].includes(e.decision) && typeof e.accepted_by === 'string' && e.accepted_by.trim()
      && !/^(claude|auto|ai|bot)/i.test(e.accepted_by.trim()) && e.rationale && e.evidence && Date.parse(e.review_by) > now
    ;(valid ? accepted : unassessedHigh).push(`${a.pkg}:${a.id}`)
  }
  const m = audit.metadata.vulnerabilities
  const counts = `critical ${m.critical}, high ${m.high}, moderate ${m.moderate}, low ${m.low}`
  if (critical.length) return { status: 'FAIL', detail: `${counts} · critical (nem menthető fel): ${critical.join(', ')}`, critical, unassessedHigh, accepted }
  if (unassessedHigh.length) return { status: 'FAIL', detail: `${counts} · értékeletlen/elfogadatlan high: ${unassessedHigh.join(', ')}`, critical, unassessedHigh, accepted }
  return { status: 'PASS', detail: `${counts}${accepted.length ? ' · aláírt high-értékelés: ' + accepted.join(', ') : ''}`, critical, unassessedHigh, accepted }
}

/** npm audit futtatása (production vagy teljes). Hálózati hiba esetén null (→ fail-closed). */
export function runAudit(omitDev = true) {
  const win = process.platform === 'win32'
  const r = spawnSync(win ? 'npm.cmd' : 'npm', ['audit', ...(omitDev ? ['--omit=dev'] : []), '--json'], { encoding: 'utf8', shell: win, maxBuffer: 64 << 20 })
  try { return JSON.parse(r.stdout) } catch { return null }
}
