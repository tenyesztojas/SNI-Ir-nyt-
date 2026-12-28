/**
 * F22 – Védett Karrier üzemeltetési automatizáció: tiszta (I/O nélküli) logika, unit-tesztelhető.
 * A vk-ops.mjs CLI használja. Semmi nem töröl: a törlésjellegű műveletek kizárólag dry-run jelentést adnak.
 */
import { DENYLIST, refFromUrl } from '../vk-test-env/_guard.mjs'

export const PRODUCTION_REF = 'swrhxhbjkrbjrhlcepjb'
export const GATES = ['personal_features_enabled', 'employer_registration_enabled', 'pilot_enabled']

/** Célpont-ellenőrzés: production / tiltólistás cél MINDIG elutasítva; csak loopback (helyi) vagy az engedélyezett teszt-ref. */
export function classifyTarget(urls, env = {}) {
  const reasons = []
  for (const raw of urls.filter(Boolean)) {
    let host = ''
    try { host = new URL(raw).hostname.toLowerCase() } catch { reasons.push('érvénytelen URL'); continue }
    if (host.includes(PRODUCTION_REF)) { reasons.push('production cél'); continue }
    const ref = refFromUrl(raw)
    if (ref && DENYLIST[ref]) { reasons.push(`tiltólistás cél (${DENYLIST[ref]})`); continue }
    if (['127.0.0.1', 'localhost', '::1', '[::1]'].includes(host)) continue
    const allowed = String(env.VK_TEST_PROJECT_REF ?? '').trim().toLowerCase()
    if (!ref || !allowed || ref !== allowed) reasons.push(`nem engedélyezett cél: ${host}`)
  }
  if (urls.filter(Boolean).length === 0) reasons.push('nincs cél-URL')
  if (env.VERCEL_ENV === 'production') reasons.push('VERCEL_ENV=production környezetben az ops-szkript nem fut')
  return { ok: reasons.length === 0, reasons }
}

/** Törlő művelet: csak dry-run. Bármely --apply/--force/--delete kapcsoló elutasítás. */
export function assertDryRunOnly(argv) {
  const bad = argv.filter((a) => /^--(apply|force|delete|execute|no-dry-run)\b/.test(a))
  if (bad.length) throw new Error(`MEGTAGADVA: az F22 ops-eszköz csak dry-run módban fut (${bad.join(', ')} nem engedélyezett)`)
  return true
}

/** Elvárt funkciókapu-állapot környezeti profilonként. production: minden zárva (tulajdonosi döntés). */
export const EXPECTED_GATES = {
  production: { personal_features_enabled: false, employer_registration_enabled: false, pilot_enabled: false },
  local: null,   // helyi teszt: bármilyen állapot megengedett, de jelentjük
}

export function evaluateGates(rows, profile = 'production') {
  const actual = Object.fromEntries(GATES.map((k) => [k, rows.find((r) => r.key === k)?.enabled ?? null]))
  const expected = EXPECTED_GATES[profile]
  const issues = []
  for (const k of GATES) {
    if (actual[k] === null) issues.push({ key: k, severity: 'warn', msg: 'a kapu sora hiányzik (fail-closed: zártnak számít)' })
    if (expected && actual[k] !== null && actual[k] !== expected[k]) issues.push({ key: k, severity: 'critical', msg: `elvárt ${expected[k]}, tényleges ${actual[k]}` })
  }
  const extra = rows.filter((r) => !GATES.includes(r.key)).map((r) => r.key)
  return { profile, actual, expected, unknown_keys: extra, issues, ok: !issues.some((i) => i.severity === 'critical') }
}

/** Konfigurációs eltérés: elvárt kulcs → érték (vagy predikátum) a tényleges konfigurációhoz képest. Titkot nem ad vissza. */
export function detectConfigDrift(expected, actual) {
  const drift = []
  for (const [k, exp] of Object.entries(expected)) {
    const val = actual[k]
    const ok = typeof exp === 'function' ? exp(val) : val === exp
    if (!ok) drift.push({ key: k, expected: typeof exp === 'function' ? (exp.description ?? 'feltétel') : exp, actual: maskValue(k, val) })
  }
  return { ok: drift.length === 0, drift }
}
export function maskValue(key, v) {
  if (v == null) return null
  if (/KEY|SECRET|TOKEN|PASSWORD|DB_URL|HMAC/i.test(key)) return `(megadva, ${String(v).length} karakter)`
  return v
}

/** Vercel crontab: Karrier-ütemezés NEM lehet aktív; a meglévő (Útvonal/Akadémia) cronok érintetlenek. */
export const KNOWN_FOREIGN_CRONS = ['/api/cron/community-report-cleanup', '/api/cron/akademia-emlekeztetok', '/api/cron/vedett-route-community-load']
export function checkCrons(vercelJson) {
  const crons = (vercelJson?.crons ?? []).map((c) => c.path)
  const karrier = crons.filter((p) => /karrier|vk[-_]|vedett-?munka/i.test(p))
  const missingForeign = KNOWN_FOREIGN_CRONS.filter((p) => !crons.includes(p))
  return { ok: karrier.length === 0, karrier_crons: karrier, foreign_crons: crons.filter((p) => !karrier.includes(p)), missing_foreign: missingForeign }
}

/** Hibanapló-összesítés: sorok → kategória/útvonal szerinti darabszám; titkok (JWT, kulcs, e-mail) kiszűrve. */
export function redact(s) {
  return String(s).replace(/eyJ[\w-]{10,}\.[\w-]+\.[\w-]+/g, '[JWT]').replace(/:\/\/([^:@/\s]+):[^@/\s]+@/g, '://$1:***@')
    .replace(/[\w.+-]+@[\w-]+\.[\w.-]+/g, '[email]').replace(/\b[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\b/gi, '[uuid]')
}
export function summarizeErrors(lines) {
  const by = new Map(); let total = 0
  for (const raw of lines) {
    const line = String(raw)
    const m = line.match(/(⨯|\bError\b|\bERROR\b|\bFATAL\b|\[error\]|Unhandled|5\d\d\b.*(GET|POST))/)
    if (!m) continue
    total++
    const route = (line.match(/\/vedett-karrier[\w/[\]-]*/) ?? line.match(/\/api\/[\w/-]+/) ?? ['–'])[0].replace(/\/[0-9a-f-]{36}/gi, '/:id')
    const kind = (line.match(/\b(\w+Error|ECONNREFUSED|ETIMEDOUT|PGRST\d+|\b[0-9A-Z]{5}\b(?= ))/) ?? ['Error'])[0]
    const key = `${kind} ${route}`
    const e = by.get(key) ?? { kind, route, count: 0, sample: redact(line).slice(0, 200) }; e.count++; by.set(key, e)
  }
  return { total, groups: [...by.values()].sort((a, b) => b.count - a.count) }
}

/** Mentési bizonyíték: manifest { created_at, files:[{path, sha256, bytes}] } – kor és ellenőrzőösszeg-egyezés. */
export function evaluateBackupEvidence(manifest, actualHashes, { now = Date.now(), maxAgeHours = 26 } = {}) {
  const issues = []
  if (!manifest || !Array.isArray(manifest.files) || !manifest.created_at) return { ok: false, issues: ['hiányzó vagy érvénytelen mentési manifest'] }
  const age = (now - Date.parse(manifest.created_at)) / 3600000
  if (!(age >= 0)) issues.push('érvénytelen created_at')
  else if (age > maxAgeHours) issues.push(`a legutóbbi mentés ${age.toFixed(1)} órás (> ${maxAgeHours})`)
  if (manifest.files.length === 0) issues.push('a manifest nem tartalmaz fájlt')
  for (const f of manifest.files) {
    if (!(f.path in actualHashes)) issues.push(`hiányzó mentési fájl: ${f.path}`)
    else if (actualHashes[f.path] !== f.sha256) issues.push(`ellenőrzőösszeg-eltérés: ${f.path}`)
    if (!(f.bytes > 0)) issues.push(`üres mentési fájl: ${f.path}`)
  }
  return { ok: issues.length === 0, age_hours: Number.isFinite(age) ? +age.toFixed(2) : null, issues }
}

/** Migrációs állapot: a repó Karrier-migrációi vs. az adatbázisban azonosított objektumok/verziók. */
export function compareMigrations(repoFiles, appliedVersions, objectChecks = {}) {
  const repo = repoFiles.filter((f) => /vedett_karrier|vedettmunka/.test(f)).map((f) => ({ file: f, version: f.split('_')[0] }))
  // A napló csak akkor mérvadó, ha legalább egy Karrier-migráció szerepel benne (helyben psql-lel alkalmazott séma: nincs bejegyzés).
  const applied = new Set(appliedVersions.filter((v) => repo.some((r) => r.version === v)))
  const pending = applied.size ? repo.filter((r) => !applied.has(r.version)).map((r) => r.file) : []
  const unknown = []
  const missingObjects = Object.entries(objectChecks).filter(([, present]) => !present).map(([k]) => k)
  return { repo_count: repo.length, tracked: applied.size > 0, pending, unknown_applied: unknown, missing_objects: missingObjects, ok: pending.length === 0 && missingObjects.length === 0 }
}

/** Release readiness: a MASTER_DEVELOPMENT_STATE + a futás ellenőrzéseinek összesítése (nem írja felül a dokumentumot). */
export function releaseReadiness(checks) {
  const failed = Object.entries(checks).filter(([, c]) => c && c.ok === false).map(([k]) => k)
  const skipped = Object.entries(checks).filter(([, c]) => c == null || c.skipped).map(([k]) => k)
  return { ok: failed.length === 0 && skipped.length === 0, failed, skipped, verdict: failed.length ? 'NEM KÉSZ' : skipped.length ? 'RÉSZLEGES (kihagyott ellenőrzés)' : 'technikai ellenőrzések rendben' }
}
