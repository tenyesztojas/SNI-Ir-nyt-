/**
 * Biztonsági hotfix – employer_note adatvédelem (F1 nélkül; kódszintű invariánsok)
 *
 * Az adatbázis oszlopjoggal tiltja az employer_note olvasását (20261211000050);
 * a kódnak ehhez igazodnia kell, különben `select('*')` jogosultsági hibát adna,
 * vagy egy jövőbeli módosítás visszahozhatná a mezőt publikus válaszba.
 * DB-szintű bizonyítás: supabase/tests/security/run_env_note_privacy_hotfix_test.sh
 *
 * Futtatás: node --test --experimental-strip-types __tests__/security/env-note-privacy-hotfix.test.ts
 */
import { describe, it } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync, readdirSync, statSync } from 'node:fs'
import { join, sep } from 'node:path'

const read = (p: string) => readFileSync(p, 'utf8')
function walk(dir: string): string[] {
  let out: string[] = []
  for (const n of readdirSync(dir)) {
    const p = join(dir, n)
    if (statSync(p).isDirectory()) out = out.concat(walk(p))
    else if (/\.(ts|tsx)$/.test(n)) out.push(p)
  }
  return out
}
// repó-relatív, '/'-elválasztós utak (Windowson a join '\\'-t ad – különben az útvonal-összevetések platformfüggők)
const FILES = ['app', 'lib', 'components'].flatMap(walk).map(p => p.split(sep).join('/'))
const DATA = read('lib/vedett-karrier/employer/data.ts')
const MIG = read('supabase/migrations/20261211000050_vedett_karrier_env_note_column_privacy.sql')

describe('employer_note – kód', () => {
  it('a job_role_env_values táblát sehol nem olvassák select(*)-gal', () => {
    for (const f of FILES) {
      const src = read(f)
      const re = /from\(\s*['"]job_role_env_values['"]\s*\)([\s\S]{0,200})/g
      for (const m of src.matchAll(re)) {
        assert.doesNotMatch(m[1], /\.select\(\s*(['"]\*['"])?\s*\)/, `${f}: select('*') vagy üres select a job_role_env_values táblán`)
      }
    }
  })
  it('a publikus oszloplista nem tartalmazza az employer_note mezőt', () => {
    const m = DATA.match(/ENV_VALUE_PUBLIC_COLUMNS =\s*'([^']+)'/)
    assert.ok(m)
    assert.doesNotMatch(m![1], /employer_note/)
    for (const col of ['id', 'job_role_id', 'sub_dimension_code', 'public_context_note']) assert.match(m![1], new RegExp(`\\b${col}\\b`))
  })
  it('a publikus lekérés employer_note-ot mindig null-ra állítja', () => {
    assert.match(DATA, /employer_note: null/)
  })
  it('az upsert nem írja és nem kéri vissza az employer_note mezőt', () => {
    const up = DATA.slice(DATA.indexOf('.upsert('), DATA.indexOf("onConflict: 'job_role_id,sub_dimension_code'"))
    assert.doesNotMatch(up, /employer_note/)
    assert.match(DATA, /\.update\(\{ employer_note: employerNote \}\)/)
  })
  it('a belső megjegyzést csak a tulajdonosi szerkesztő oldal kéri le', () => {
    const users = FILES.filter(f => /getEnvValuesForOwner\(/.test(read(f)) && !f.endsWith('employer/data.ts'))
    assert.deepEqual(users.map(u => u.replace(/\\/g, '/')), ['app/vedett-karrier/munkaltato/munkakorok/[id]/szerkesztes/page.tsx'])
  })
  it('a kompatibilitási és publikus oldalak nem kérnek tulajdonosi megjegyzést', () => {
    for (const f of ['app/vedett-karrier/kompatibilitas/[jobRoleId]/page.tsx', 'app/vedett-karrier/kompatibilitas/[jobRoleId]/actions.ts', 'app/vedett-karrier/munkaltato/munkakorok/[id]/page.tsx']) {
      assert.doesNotMatch(read(f), /getEnvValuesForOwner|vk_get_own_job_role_env_notes/, f)
    }
  })
})

describe('employer_note – migráció', () => {
  it('táblaszintű SELECT visszavonva anon/authenticated szerepektől', () => {
    assert.match(MIG, /REVOKE SELECT ON public\.job_role_env_values FROM PUBLIC, anon, authenticated;/)
  })
  it('oszlopszintű SELECT az employer_note kivételével', () => {
    assert.match(MIG, /column_name <> 'employer_note'/)
    assert.match(MIG, /GRANT SELECT \(%s\) ON public\.job_role_env_values TO anon, authenticated/)
  })
  it('a tulajdonosi RPC SECURITY DEFINER, rögzített search_path, anon nem hívhatja', () => {
    assert.match(MIG, /SECURITY DEFINER\s+SET search_path = public, pg_temp/)
    assert.match(MIG, /e\.user_id = auth\.uid\(\)/)
    assert.match(MIG, /REVOKE ALL ON FUNCTION public\.vk_get_own_job_role_env_notes\(uuid\) FROM PUBLIC, anon;/)
  })
  it('a migráció nem módosít adatot', () => {
    const code = MIG.replace(/--.*$/gm, '')
    assert.doesNotMatch(code, /\bUPDATE\b|\bDELETE\b|\bTRUNCATE\b|DROP\s+(TABLE|COLUMN)/i)
  })
})
