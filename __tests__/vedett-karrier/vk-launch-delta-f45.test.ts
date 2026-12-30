// F45 – nyilvános indulás DB-deltája: generátor (sorrend, előellenőrzés, napló, utóellenőrzés), naprakészség,
// próbafuttatási átalakítás és a production kóddal való visszafelé-kompatibilitás statikus kapuja.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { build, deltaMigrations, PROD_LAST, OUT } from '../../scripts/vk-release/build-launch-delta-tx.mjs'
import { rehearsalSql, compatibilityViolations } from '../../scripts/vk-test-env/launch-delta-rehearsal.mjs'

test('delta: csak a PROD_LAST utáni vedett_karrier migrációk, verziósorrendben; a fájl naprakész', () => {
  const d = deltaMigrations()
  assert.ok(d.length >= 11)
  assert.ok(d.every(x => x.version > PROD_LAST && x.name.startsWith('vedett_karrier_')))
  assert.deepEqual(d.map(x => x.version), [...d.map(x => x.version)].sort())
  assert.equal(readFileSync(OUT, 'utf8').replace(/\r\n/g, '\n'), build(), 'futtasd: node scripts/vk-release/build-launch-delta-tx.mjs')
  const f = deltaMigrations(['20261215000000_vedett_karrier_legal_consent.sql', '20261231000001_vedett_karrier_x.sql', '20261231000000_vedett_karrier_y.sql', '20261231000002_masik_modul.sql'])
  assert.deepEqual(f.map(x => x.version), ['20261231000000', '20261231000001'], 'az A szakasz és más modul migrációja kimarad')
})

test('delta: egy tranzakció, előellenőrzés a migrációk előtt, napló és utóellenőrzés utánuk', () => {
  const s = build()
  assert.equal(s.split('\n').filter(l => l === 'BEGIN;').length, 1); assert.equal(s.split('\n').filter(l => l === 'COMMIT;').length, 1)
  const pre = s.indexOf('$vkpre$'), first = s.indexOf('-- >>>>> supabase/migrations/'), log = s.indexOf('-- >>>>> migrációs napló'), post = s.indexOf('$vkpost$')
  assert.ok(pre > 0 && pre < first && first < log && log < post)
  assert.match(s, /precheck: a delta részben már telepítve/); assert.match(s, /precheck: % funkciókapcsoló nyitva/)
  assert.match(s, /postcheck: RLS nélküli vk_ tábla/); assert.match(s, /vk_launch_mode\(\)/)
})

test('próbafuttatás: COMMIT helyett ROLLBACK, injektálás a COMMIT helyén, előtét a BEGIN után', () => {
  const r = rehearsalSql('\\set ON_ERROR_STOP 1\nBEGIN;\nSELECT 1;\nCOMMIT;\n', { inject: 'SELECT 2;', before: 'SELECT 0;' })
  assert.equal(r, 'BEGIN;\nSELECT 0;\nSELECT 1;\nSELECT 2;\nROLLBACK;')
  assert.throws(() => rehearsalSql('SELECT 1;'), /szerkezete/)
})

test('visszafelé-kompatibilitás: a valódi delta tiszta; a kapu megfogja a romboló mintákat', () => {
  assert.deepEqual(compatibilityViolations(build()), [])
  assert.deepEqual(compatibilityViolations('DROP POLICY IF EXISTS p ON public.t; CREATE POLICY p ON public.t USING (true);'), [])
  assert.match(compatibilityViolations('DROP POLICY p ON public.t;').join(), /újralétrehozás nélkül/)
  assert.match(compatibilityViolations('REVOKE SELECT ON public.vk_regi FROM authenticated;').join(), /meglévő objektumon: vk_regi/)
  assert.deepEqual(compatibilityViolations('CREATE TABLE IF NOT EXISTS public.vk_uj(id int); REVOKE ALL ON public.vk_uj FROM anon;'), [])
  for (const bad of ['ALTER TABLE public.t DROP COLUMN x;', 'DROP TABLE public.t;', 'ALTER TABLE t RENAME COLUMN a TO b;', 'ALTER TABLE t ALTER COLUMN a TYPE int;', 'ALTER TABLE t ALTER COLUMN a SET NOT NULL;', 'DELETE FROM public.t;'])
    assert.ok(compatibilityViolations(bad).length > 0, bad)
  assert.deepEqual(compatibilityViolations('CREATE FUNCTION f() RETURNS void AS $$ BEGIN DELETE FROM t; END $$ LANGUAGE plpgsql;'), [], 'függvénytörzs nem telepítéskori törlés')
  assert.deepEqual(compatibilityViolations('DROP FUNCTION IF EXISTS public.f(uuid); CREATE OR REPLACE FUNCTION public.f(p_id uuid, p_days integer DEFAULT 7) RETURNS int AS $$ SELECT 1 $$ LANGUAGE sql;'), [], 'DEFAULT-os bővítés kompatibilis')
  assert.match(compatibilityViolations('DROP FUNCTION IF EXISTS public.f(uuid); CREATE FUNCTION public.f(p_id uuid, p_days integer) RETURNS int AS $$ SELECT 1 $$ LANGUAGE sql;').join(), /kompatibilis újralétrehozás nélkül/)
  assert.match(compatibilityViolations('DROP FUNCTION public.f(uuid);').join(), /kompatibilis újralétrehozás nélkül/)
  assert.match(compatibilityViolations('DROP FUNCTION public.f(uuid); CREATE FUNCTION public.f(p_id text) RETURNS int AS $$ SELECT 1 $$ LANGUAGE sql;').join(), /kompatibilis/)
})

test('futtatók: Linux és Windows is az A szakasz állapotán próbálja a deltát, utána telepíti a migrációkat', () => {
  for (const f of ['scripts/vk-test-env/run-local-docker.sh', 'scripts/vk-test-env/run-e2e-windows.ps1']) {
    const s = readFileSync(f, 'utf8')
    const a = s.indexOf('--stop-before=f9-expert-validation'), r = s.indexOf('launch-delta-rehearsal.mjs'), d = s.indexOf('Karrier delta migrációk')
    assert.ok(a > 0 && a < r && r < d, f)
  }
})
