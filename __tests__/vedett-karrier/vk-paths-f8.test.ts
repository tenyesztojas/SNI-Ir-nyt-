import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync, readdirSync, statSync } from 'node:fs'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'
// @ts-expect-error – .mjs modul típusdeklaráció nélkül
import { repoRootFrom } from '../../scripts/vk-test-env/lib/paths.mjs'

test('F8 útvonal: Windows fájl-URL → meghajtóbetűs útvonal, nincs `C:\\C:\\` (szóköz, ékezet, hosszú út)', () => {
  const u = 'file:///C:/Users/holva/Desktop/Projekt/0624_karrier_parity_1216/.vk-test-env/wt-master/scripts/vk-test-env/reference-pipeline-v06.mjs'
  assert.equal(repoRootFrom(u, 2, { windows: true }), 'C:\\Users\\holva\\Desktop\\Projekt\\0624_karrier_parity_1216\\.vk-test-env\\wt-master')
  const sp = 'file:///D:/Saj%C3%A1t%20mappa/%C3%A1rv%C3%ADzt%C5%B1r%C5%91%20t%C3%BCk%C3%B6rf%C3%BAr%C3%B3g%C3%A9p/scripts/vk-test-env/x.mjs'
  assert.equal(repoRootFrom(sp, 2, { windows: true }), 'D:\\Saját mappa\\árvíztűrő tükörfúrógép')
  const long = 'file:///C:/' + Array.from({ length: 40 }, (_, i) => `mappa${i}`).join('/') + '/scripts/vk-test-env/x.mjs'
  const r = repoRootFrom(long, 2, { windows: true }); assert.ok(r.startsWith('C:\\mappa0\\') && r.length > 260 && !r.includes('C:\\C:'))
  assert.equal(repoRootFrom('file://server/share/repo/scripts/vk-test-env/x.mjs', 2, { windows: true }), '\\\\server\\share\\repo')
})

test('F8 útvonal: POSIX fájl-URL (szóköz, ékezet) és a valódi modul helye', () => {
  assert.equal(repoRootFrom('file:///home/u/Saj%C3%A1t%20repo/scripts/vk-test-env/x.mjs', 2, { windows: false }), '/home/u/Saját repo')
  const here = repoRootFrom(pathToFileURL(join(process.cwd(), 'scripts/vk-test-env/x.mjs')).href, 2)
  assert.equal(here, process.cwd())
})

test('F8 útvonal: import.meta.url-ből .pathname nem képez fájlrendszer-útvonalat (statikus őr az összes F8–F15 szkriptre)', () => {
  const walk = (d: string): string[] => readdirSync(d).flatMap(n => { const p = join(d, n); return statSync(p).isDirectory() ? walk(p) : /\.(mjs|ts|js)$/.test(n) ? [p] : [] })
  const bad = ['scripts/vk-test-env', 'scripts/vk-release', 'scripts/e2e'].flatMap(walk)
    .filter(f => /import\.meta\.url\)\s*\.pathname/.test(readFileSync(f, 'utf8')))
  assert.deepEqual(bad, [])
})
