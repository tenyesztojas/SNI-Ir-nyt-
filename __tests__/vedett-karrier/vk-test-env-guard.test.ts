/**
 * F1.4 – Karrier tesztkörnyezet: a futtatók alapértelmezésben megtagadnak, és csak az
 * explicit engedélyezett Karrier tesztprojektre futnak. Statikus/egységteszt, hálózat nélkül.
 */
import { describe, it } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync, readdirSync } from 'node:fs'
// @ts-ignore – .mjs modul
import { assertKarrierTestTarget, refFromUrl, maskUrl, GuardError, DENYLIST } from '../../scripts/vk-test-env/_guard.mjs'
// @ts-ignore – .mjs modul
import { loadManifest } from '../../scripts/vk-test-env/manifest.mjs'

const OK = 'abcdefghijklmnopqrst'
const ok = (env: Record<string, string>, urls: string[] = []) => assertKarrierTestTarget({ env, urls })

describe('Karrier tesztkörnyezet – célvédelem', () => {
  it('projektazonosító nélkül megtagad', () => {
    assert.throws(() => ok({}), GuardError)
  })
  it('a production és a Védett Család tesztprojekt tiltólistán van', () => {
    assert.ok(DENYLIST.swrhxhbjkrbjrhlcepjb)
    assert.ok(DENYLIST.csyjctsgmmxubibwrapv)
    for (const ref of Object.keys(DENYLIST)) {
      assert.throws(() => ok({ VK_TEST_PROJECT_REF: ref }), GuardError)
      assert.throws(() => ok({ VK_TEST_PROJECT_REF: OK }, [`https://${ref}.supabase.co`]), GuardError)
      assert.throws(() => ok({ VK_TEST_PROJECT_REF: OK }, [`postgresql://postgres.${ref}:x@aws-0-eu-central-1.pooler.supabase.com:5432/postgres`]), GuardError)
    }
  })
  it('eltérő vagy fel nem ismerhető URL-re megtagad', () => {
    assert.throws(() => ok({ VK_TEST_PROJECT_REF: OK }, ['https://zzzzzzzzzzzzzzzzzzzz.supabase.co']), GuardError)
    assert.throws(() => ok({ VK_TEST_PROJECT_REF: OK }, ['https://example.com']), GuardError)
  })
  it('az engedélyezett projektre fut (közvetlen, db. és pooler URL)', () => {
    ok({ VK_TEST_PROJECT_REF: OK }, [
      `https://${OK}.supabase.co`,
      `postgresql://postgres:x@db.${OK}.supabase.co:5432/postgres`,
      `postgresql://postgres.${OK}:x@aws-0-eu-central-1.pooler.supabase.com:6543/postgres`,
    ])
    assert.equal(refFromUrl(`https://${OK}.supabase.co`), OK)
  })
  it('helyi (Docker) módban csak loopback cél engedélyezett', () => {
    assert.equal(ok({ VK_TEST_TARGET: 'local' }, ['http://127.0.0.1:54321', 'postgresql://postgres:postgres@127.0.0.1:54322/postgres']), 'local')
    assert.throws(() => ok({ VK_TEST_TARGET: 'local' }, ['https://swrhxhbjkrbjrhlcepjb.supabase.co']), GuardError)
    assert.throws(() => ok({ VK_TEST_TARGET: 'local' }, ['postgresql://postgres:x@db.abcdefghijklmnopqrst.supabase.co:5432/postgres']), GuardError)
    assert.throws(() => ok({ VK_TEST_TARGET: 'local' }, []), GuardError)
  })
  it('a naplózott URL nem tartalmaz jelszót', () => {
    assert.doesNotMatch(maskUrl(`postgresql://postgres:TitkosJelszo123@db.${OK}.supabase.co:5432/postgres`), /TitkosJelszo123/)
  })
})

describe('Karrier tesztkörnyezet – manifest és titkok', () => {
  it('a manifest a hotfixet az F1 atomi csomag előtt alkalmazza, és nem tartalmaz kizárt migrációt', () => {
    const m = loadManifest().manifest
    const ids = m.order.map((s: { id: string }) => s.id)
    assert.ok(ids.indexOf('f1-atomic') > ids.indexOf('hotfix-legacy-write'))
    const files = JSON.stringify(m.order.filter((s: { id: string }) => s.id !== 'f1-atomic'))
    assert.doesNotMatch(files, /20260922_vedett_karrier_easy_language|_vedettmunka\.sql|vm_attributes|vm_pictogram/)
  })
  it('a szkriptek nem írnak ki kulcsot, és a hitelesítő fájl gitignore-olt', () => {
    // alkönyvtárakkal együtt (pl. render/) – minden szkriptfájl átvizsgálva
    const files = (readdirSync('scripts/vk-test-env', { recursive: true }) as string[]).filter(f => /\.(m?js|ts|ps1|sh)$/.test(f))
    assert.ok(files.length > 10)
    for (const f of files) {
      const src = readFileSync(`scripts/vk-test-env/${f}`, 'utf8')
      assert.doesNotMatch(src, /console\.log\([^)]*(SERVICE_ROLE_KEY|PASSWORD|service\b|password\b)\s*\)/i, f)
    }
    assert.match(readFileSync('.gitignore', 'utf8'), /^\.vk-test-env\/$/m)
  })
})
