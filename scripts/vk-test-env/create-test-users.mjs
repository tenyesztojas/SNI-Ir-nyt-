#!/usr/bin/env node
/**
 * Karrier tesztkörnyezet – szintetikus tesztfiókok létrehozása (Auth Admin API)
 *
 *   node scripts/vk-test-env/create-test-users.mjs --confirm-emails
 *
 * Mit csinál (csak az engedélyezett Karrier tesztprojektben, _guard.mjs):
 *  1. Létrehozza (vagy meghagyja) az 5 szintetikus fiókot, véletlen jelszóval.
 *  2. Az admin fiók profiles.role értékét 'admin'-ra állítja (service_role).
 *  3. --register-b: a „B” munkáltatót regisztrálja és jóváhagyja (az E2E 10. lépése idegen
 *     munkáltatóként használja). Csak az F1 atomi csomag után futtatható (vk_employers kell hozzá).
 *  4. A hitelesítő adatokat a gitignore-olt .vk-test-env/credentials.local.json fájlba írja.
 * A jelszavak és kulcsok nem jelennek meg a kimeneten.
 *
 * --fresh-a: új, egyedi „A” munkáltatói fiók (az E2E minden futása a felületen regisztrálja az
 *   „A” munkáltatót, ezért ismételt futtatáshoz új fiók kell; a korábbi szintetikus fiók megmarad).
 * --confirm-emails: az Auth Admin API megerősítettként hozza létre a fiókokat (e-mail nélkül).
 *   Csak ebben a dedikált tesztprojektben, a tulajdonos kifejezett döntésével használd.
 *
 * Környezet: VK_TEST_PROJECT_REF, VK_TEST_SUPABASE_URL, VK_TEST_ANON_KEY,
 *            VK_TEST_SERVICE_ROLE_KEY (TITOK, csak helyi gépen), VK_TEST_EMAIL_DOMAIN (alap: example.test)
 */
import { mkdirSync, readFileSync, writeFileSync, existsSync, chmodSync } from 'node:fs'
import { randomBytes } from 'node:crypto'
import { join } from 'node:path'
import { assertKarrierTestTarget, need, main, GuardError } from './_guard.mjs'

const CRED_DIR = '.vk-test-env'
const CRED_FILE = join(CRED_DIR, 'credentials.local.json')
const ROLES = [
  { key: 'EMPLOYER', label: 'E2E munkáltató A', local: 'vk-e2e-employer-a' },
  { key: 'EMPLOYER2', label: 'E2E munkáltató B', local: 'vk-e2e-employer-b' },
  { key: 'ADMIN', label: 'E2E admin', local: 'vk-e2e-admin' },
  { key: 'LEGACY', label: 'E2E régi munkáltató', local: 'vk-e2e-legacy' },
  { key: 'RLS', label: 'RLS-teszt munkáltató', local: 'vk-rls-employer' },
]

await main(async () => {
  const env = process.env
  if (!process.argv.includes('--confirm-emails')) {
    throw new GuardError('Add meg a --confirm-emails kapcsolót (a fiókok megerősítve jönnek létre, e-mail nélkül).')
  }
  const url = need(env, 'VK_TEST_SUPABASE_URL').replace(/\/$/, '')
  assertKarrierTestTarget({ env, urls: [url] })
  const service = need(env, 'VK_TEST_SERVICE_ROLE_KEY')
  const anon = need(env, 'VK_TEST_ANON_KEY')
  const domain = (env.VK_TEST_EMAIL_DOMAIN ?? 'example.test').trim()

  const creds = existsSync(CRED_FILE) ? JSON.parse(readFileSync(CRED_FILE, 'utf8')) : {}
  const adminHeaders = { apikey: service, Authorization: `Bearer ${service}`, 'Content-Type': 'application/json' }

  async function findUserByEmail(email) {
    for (let page = 1; page <= 10; page++) {
      const r = await fetch(`${url}/auth/v1/admin/users?page=${page}&per_page=200`, { headers: adminHeaders })
      if (!r.ok) throw new Error(`admin/users lista: HTTP ${r.status}`)
      const j = await r.json()
      const hit = (j.users ?? []).find(u => u.email?.toLowerCase() === email.toLowerCase())
      if (hit) return hit
      if ((j.users ?? []).length < 200) return null
    }
    return null
  }

  if (process.argv.includes('--fresh-a')) {
    for (const k of ['EMAIL', 'PASSWORD', 'ID']) delete creds[`E2E_EMPLOYER_${k}`]
  }
  for (const role of ROLES) {
    const suffix = role.key === 'EMPLOYER' && process.argv.includes('--fresh-a') ? `-${Date.now().toString(36)}` : ''
    const email = creds[`E2E_${role.key}_EMAIL`] ?? `${role.local}${suffix}@${domain}`
    const existing = await findUserByEmail(email)
    if (existing) {
      if (!creds[`E2E_${role.key}_PASSWORD`]) throw new GuardError(`${email} már létezik, de a jelszava nincs a ${CRED_FILE} fájlban – töröld a fiókot a Dashboardon, vagy állíts be új jelszót.`)
      creds[`E2E_${role.key}_ID`] = existing.id
      console.log(`  megvan:      ${role.label} (${email})`)
      continue
    }
    const password = randomBytes(18).toString('base64url')
    const r = await fetch(`${url}/auth/v1/admin/users`, {
      method: 'POST', headers: adminHeaders,
      body: JSON.stringify({ email, password, email_confirm: true, user_metadata: { display_name: role.label } }),
    })
    if (!r.ok) throw new Error(`${email} létrehozása: HTTP ${r.status}`)
    const u = await r.json()
    Object.assign(creds, { [`E2E_${role.key}_EMAIL`]: email, [`E2E_${role.key}_PASSWORD`]: password, [`E2E_${role.key}_ID`]: u.id })
    console.log(`  létrehozva:  ${role.label} (${email})`)
  }

  // Admin szerepkör (service_role: auth.uid() nincs, a szerepkör-emelés tiltása nem akadályoz)
  const pr = await fetch(`${url}/rest/v1/profiles?id=eq.${creds.E2E_ADMIN_ID}`, {
    method: 'PATCH', headers: { ...adminHeaders, Prefer: 'return=minimal' }, body: JSON.stringify({ role: 'admin' }),
  })
  if (!pr.ok) throw new Error(`admin szerepkör beállítása: HTTP ${pr.status}`)
  console.log('  admin szerepkör beállítva')

  if (!process.argv.includes('--register-b')) {
    mkdirSync(CRED_DIR, { recursive: true })
    writeFileSync(CRED_FILE, JSON.stringify(creds, null, 2))
    try { chmodSync(CRED_FILE, 0o600) } catch {}
    console.log(`Kész. Hitelesítő adatok: ${CRED_FILE} (gitignore-olt, ne oszd meg).`)
    console.log('A B munkáltató regisztrációja az F1 csomag után: --register-b')
    return
  }
  // B munkáltató: regisztráció a saját nevében, jóváhagyás az admin nevében (RPC, naplózva)
  async function signIn(email, password) {
    const r = await fetch(`${url}/auth/v1/token?grant_type=password`, {
      method: 'POST', headers: { apikey: anon, 'Content-Type': 'application/json' }, body: JSON.stringify({ email, password }),
    })
    if (!r.ok) throw new Error(`bejelentkezés (${email}): HTTP ${r.status}`)
    return (await r.json()).access_token
  }
  const bToken = await signIn(creds.E2E_EMPLOYER2_EMAIL, creds.E2E_EMPLOYER2_PASSWORD)
  const userH = t => ({ apikey: anon, Authorization: `Bearer ${t}`, 'Content-Type': 'application/json' })
  let r = await fetch(`${url}/rest/v1/vk_employers?select=id,status&owner_user_id=eq.${creds.E2E_EMPLOYER2_ID}`, { headers: userH(bToken) })
  let rows = await r.json()
  if (!rows.length) {
    r = await fetch(`${url}/rest/v1/vk_employers`, {
      method: 'POST', headers: { ...userH(bToken), Prefer: 'return=representation' },
      body: JSON.stringify({ owner_user_id: creds.E2E_EMPLOYER2_ID, organization_name: 'E2E-SZINTETIKUS B Kft', contact_email: creds.E2E_EMPLOYER2_EMAIL }),
    })
    if (!r.ok) throw new Error(`B munkáltató regisztrációja: HTTP ${r.status}`)
    rows = await r.json()
  }
  if (rows[0].status === 'pending') {
    const aToken = await signIn(creds.E2E_ADMIN_EMAIL, creds.E2E_ADMIN_PASSWORD)
    r = await fetch(`${url}/rest/v1/rpc/vk_admin_set_employer_status`, {
      method: 'POST', headers: userH(aToken), body: JSON.stringify({ p_employer_id: rows[0].id, p_new_status: 'approved', p_reason: null }),
    })
    if (!r.ok) throw new Error(`B munkáltató jóváhagyása: HTTP ${r.status}`)
  }
  console.log('  B munkáltató regisztrálva és jóváhagyva')

  mkdirSync(CRED_DIR, { recursive: true })
  writeFileSync(CRED_FILE, JSON.stringify(creds, null, 2))
  try { chmodSync(CRED_FILE, 0o600) } catch {}
  console.log(`Kész. Hitelesítő adatok: ${CRED_FILE} (gitignore-olt, ne oszd meg).`)
  console.log(`Legacy fiók azonosítója a fixture-höz: ${creds.E2E_LEGACY_ID}`)
})
