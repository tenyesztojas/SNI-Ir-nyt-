/**
 * Karrier tesztkörnyezet – közös biztonsági kapu (alapértelmezésben tagad)
 *
 * Minden szkript ezt hívja, mielőtt hálózati vagy adatbázis-műveletet végez.
 *  - Csak a VK_TEST_PROJECT_REF változóban MEGADOTT projekt engedélyezett.
 *  - A production és a Védett Család tesztprojektje tiltólistán van (felülírhatatlan).
 *  - A cél (Supabase URL / adatbázis-URL) projektazonosítójának egyeznie kell.
 *  - Titkot (kulcs, jelszó, adatbázis-URL) soha nem ír ki: csak maszkolt formát.
 */

export const DENYLIST = Object.freeze({
  swrhxhbjkrbjrhlcepjb: 'production (SNI)',
  csyjctsgmmxubibwrapv: 'Védett Család teszt (vedettsarok-auth-test)',
})

const REF_RE = /^[a-z0-9]{20}$/

export class GuardError extends Error {}

/** A projektazonosító kinyerése Supabase API-URL-ből vagy adatbázis-URL-ből. */
export function refFromUrl(raw) {
  if (!raw) return null
  let u
  try { u = new URL(raw) } catch { return null }
  const host = u.hostname.toLowerCase()
  let m = host.match(/^([a-z0-9]{20})\.supabase\.co$/)           // https://<ref>.supabase.co
  if (m) return m[1]
  m = host.match(/^db\.([a-z0-9]{20})\.supabase\.co$/)            // postgres://…@db.<ref>.supabase.co
  if (m) return m[1]
  if (/\.pooler\.supabase\.com$/.test(host)) {                    // postgres://postgres.<ref>:…@…pooler.supabase.com
    m = decodeURIComponent(u.username).match(/^postgres\.([a-z0-9]{20})$/)
    if (m) return m[1]
  }
  return null
}

/** Fail-closed ellenőrzés. Visszaadja az engedélyezett ref-et, vagy GuardError-t dob. */
export function assertKarrierTestTarget({ env = process.env, urls = [] } = {}) {
  // Helyi, hivatalos Docker-alapú Supabase (supabase start): csak loopback cím engedélyezett.
  if ((env.VK_TEST_TARGET ?? '').trim() === 'local') {
    if (urls.length === 0) throw new GuardError('Nincs ellenőrizhető cél-URL.')
    for (const raw of urls) {
      let host = ''
      try { host = new URL(raw).hostname } catch { /* érvénytelen */ }
      if (!['127.0.0.1', 'localhost', '[::1]', '::1'].includes(host)) {
        throw new GuardError(`Helyi módban csak loopback cél engedélyezett: ${maskUrl(raw)}`)
      }
    }
    return 'local'
  }
  const allowed = (env.VK_TEST_PROJECT_REF ?? '').trim().toLowerCase()
  if (!REF_RE.test(allowed)) {
    throw new GuardError('VK_TEST_PROJECT_REF nincs megadva vagy érvénytelen – a futás alapértelmezésben tiltott.')
  }
  if (DENYLIST[allowed]) {
    throw new GuardError(`A(z) ${allowed} projekt tiltólistán van (${DENYLIST[allowed]}).`)
  }
  if (urls.length === 0) throw new GuardError('Nincs ellenőrizhető cél-URL.')
  for (const raw of urls) {
    const ref = refFromUrl(raw)
    if (!ref) throw new GuardError(`A cél nem Supabase-projekt vagy nem azonosítható: ${maskUrl(raw)}`)
    if (DENYLIST[ref]) throw new GuardError(`A cél tiltólistán van: ${ref} (${DENYLIST[ref]}).`)
    if (ref !== allowed) throw new GuardError(`A cél (${ref}) nem egyezik a VK_TEST_PROJECT_REF értékkel (${allowed}).`)
  }
  return allowed
}

/** Kulcs/jelszó maszkolása naplózáshoz. */
export function mask(secret) {
  if (!secret) return '(nincs megadva)'
  return `…${String(secret).slice(-4)} (${String(secret).length} karakter)`
}

/** URL naplózható formában: jelszó és lekérdezés nélkül. */
export function maskUrl(raw) {
  try {
    const u = new URL(raw)
    if (u.password) u.password = '***'
    u.search = ''
    return u.toString()
  } catch { return '(érvénytelen URL)' }
}

/** Kötelező környezeti változó; hiány esetén GuardError (az érték nem kerül naplóba). */
export function need(env, name) {
  const v = env[name]
  if (!v || !String(v).trim()) throw new GuardError(`Hiányzó környezeti változó: ${name}`)
  return String(v).trim()
}

/** Egységes hibakezelés a szkriptek fő függvényéhez. */
export async function main(fn) {
  try {
    await fn()
  } catch (e) {
    if (e instanceof GuardError) { console.error(`MEGTAGADVA: ${e.message}`); process.exit(2) }
    // A hibaüzenetből a lehetséges titkokat kiszűrjük.
    const msg = String(e?.message ?? e).replace(/(eyJ[\w-]{10,})\.[\w-]+\.[\w-]+/g, '[JWT]').replace(/:\/\/([^:@/]+):[^@/]+@/g, '://$1:***@')
    console.error(`HIBA: ${msg}`)
    process.exit(1)
  }
}
