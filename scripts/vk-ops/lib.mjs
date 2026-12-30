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

// ─── F43 (W1) – üzemmód-kapu, migrációs SHA-drift, diagnosztikai maszkolás ────────────────────────────────
export const LAUNCH_MODES = ['CLOSED', 'PUBLIC_INFORMATION', 'PUBLIC_BROWSE', 'LIMITED_PILOT', 'PUBLIC_LAUNCH', 'EMERGENCY_RESTRICTED']
/** production-profilban megengedett DB-üzemmódok (a tágabbak semmit nem nyitnak zárt vk_settings mellett, de eltérésnek számítanak) */
export const PRODUCTION_ALLOWED_MODES = ['CLOSED', 'PUBLIC_INFORMATION', 'PUBLIC_BROWSE', 'EMERGENCY_RESTRICTED']

/**
 * Üzemmód-kapu értékelése. mode: a vk_launch_mode() eredménye (null: a függvény hiányzik), effective: vk_setting_enabled kulcsonként.
 * production-profil: minden hatályos kapu zárt ÉS a mód legfeljebb PUBLIC_BROWSE (vagy vészmód).
 */
export function evaluateLaunchMode(mode, effective = {}, profile = 'production') {
  const issues = []
  if (mode == null) issues.push({ severity: 'warn', msg: 'vk_launch_mode() nem elérhető (F39 migráció hiányzik) – a régi kapcsolók döntenek' })
  else if (!LAUNCH_MODES.includes(mode)) issues.push({ severity: 'critical', msg: `ismeretlen üzemmód: ${mode}` })
  if (profile === 'production') {
    if (mode != null && LAUNCH_MODES.includes(mode) && !PRODUCTION_ALLOWED_MODES.includes(mode)) issues.push({ severity: 'critical', msg: `production-profilban nem megengedett üzemmód: ${mode}` })
    for (const [k, v] of Object.entries(effective)) if (v === true) issues.push({ severity: 'critical', msg: `hatályos kapu nyitva productionben: ${k}` })
  }
  return { mode, effective, profile, issues, ok: !issues.some((i) => i.severity === 'critical') }
}

/**
 * Migrációs SHA-drift: repó fájlok (version → sha256) vs. a napló (supabase_migrations.schema_migrations.statements).
 * A napló tartalma akkor ellenőrizhető, ha a statements egyetlen elem (a teljes fájl – így írja az apply-db / Supabase CLI
 * egyfájlos módja). Több elem vagy üres → 'unverifiable' (nem hamis PASS).
 */
export function compareMigrationShas(repo, logRows, sha256) {
  const byVersion = new Map(logRows.map((r) => [String(r.version), r]))
  const out = { match: [], mismatch: [], unverifiable: [], not_in_log: [], log_only: [] }
  for (const f of repo) {
    const row = byVersion.get(f.version)
    if (!row) { out.not_in_log.push(f.file); continue }
    const st = Array.isArray(row.statements) ? row.statements : []
    if (st.length !== 1 || typeof st[0] !== 'string' || !st[0].length) { out.unverifiable.push(f.file); continue }
    ;(sha256(st[0]) === f.sha256 ? out.match : out.mismatch).push(f.file)
  }
  const repoVersions = new Set(repo.map((f) => f.version))
  for (const r of logRows) if (!repoVersions.has(String(r.version))) out.log_only.push(String(r.version))
  return { ...out, counts: Object.fromEntries(Object.entries(out).map(([k, v]) => [k, v.length])), ok: out.mismatch.length === 0 }
}

/** Diagnosztikai összefoglaló maszkolása: kulcsnév alapján titok, szöveges értékben e-mail/UUID/token/JWT. */
export function maskDiagnostics(obj, depth = 0) {
  if (depth > 8) return '[mély]'
  if (Array.isArray(obj)) return obj.map((v) => maskDiagnostics(v, depth + 1))
  if (obj && typeof obj === 'object') {
    return Object.fromEntries(Object.entries(obj).map(([k, v]) => [k, /KEY|SECRET|TOKEN|PASSWORD|DB_URL|HMAC|AUTHORIZATION|COOKIE/i.test(k) && typeof v === 'string' ? maskValue(k, v) : maskDiagnostics(v, depth + 1)]))
  }
  if (typeof obj === 'string') {
    return redact(obj)
      .replace(/eyJ[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}/g, '[jwt]')
      .replace(/[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/g, '[email]')
      .replace(/\b[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\b/gi, '[uuid]')
      .replace(/\b[0-9a-f]{40,}\b/gi, '[token]')
  }
  return obj
}
