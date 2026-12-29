#!/usr/bin/env node
/**
 * F8 – az O*NET 31.0 szöveges adatbázis beszerzése a HIVATALOS, ingyenes forrásból (USDOL/ETA, CC BY 4.0).
 *   node scripts/vk-test-env/fetch-onet.mjs --dest=<repo>\.vk-test-env\reference\sources
 * Csak a rögzített hivatalos URL-ről tölt (paraméterrel nem írható felül). A fájl a gitignore-olt .vk-test-env alá kerül –
 * nyers forrásadat a repóba / bundle-be NEM kerül. Rögzíti: URL, verzió, licenc, attribúció, méret, SHA256, időpont.
 * Ellenőrzés: ZIP központi könyvtár, elvárt belső fájlok, mérethatár. A hash-t az első letöltéskor rögzítjük (nincs
 * hivatalosan közölt ellenőrzőösszeg); a későbbi futások ehhez hasonlítanak.
 * Kilépés: 0 OK · 3 BLOCKED (nem érhető el / nem 200) · 1 FAIL (sérült, hiányos, eltérő hash).
 */
import { createHash } from 'node:crypto'
import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync, rmSync } from 'node:fs'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'

export const OFFICIAL = {
  version: '31.0', file: 'db_31_0_text.zip', url: 'https://www.onetcenter.org/dl_files/database/db_31_0_text.zip',
  license: 'CC BY 4.0', attribution: 'O*NET 31.0 Database, U.S. Department of Labor, Employment and Training Administration (USDOL/ETA). Used under CC BY 4.0.',
  expect: ['Work Context.txt', 'Abilities.txt', 'Occupation Data.txt', 'Work Context Categories.txt'], maxBytes: 300 * 1024 * 1024,
}
export class FetchError extends Error { constructor(code, msg) { super(msg); this.code = code } }

/** ZIP központi könyvtárának fájlnevei (külső függőség nélkül). */
export function zipEntryNames(buf) {
  let eocd = -1
  for (let i = buf.length - 22; i >= Math.max(0, buf.length - 65557); i--) if (buf.readUInt32LE(i) === 0x06054b50) { eocd = i; break }
  if (eocd < 0) throw new FetchError('FAIL', 'nem ZIP (nincs központi könyvtár)')
  const count = buf.readUInt16LE(eocd + 10); let off = buf.readUInt32LE(eocd + 16); const names = []
  for (let n = 0; n < count; n++) {
    if (off + 46 > buf.length || buf.readUInt32LE(off) !== 0x02014b50) throw new FetchError('FAIL', 'sérült ZIP központi könyvtár')
    const nl = buf.readUInt16LE(off + 28), xl = buf.readUInt16LE(off + 30), cl = buf.readUInt16LE(off + 32)
    names.push(buf.subarray(off + 46, off + 46 + nl).toString('utf8')); off += 46 + nl + xl + cl
  }
  return names
}
export function checkOnetZip(buf, expect = OFFICIAL.expect) {
  const names = zipEntryNames(buf)
  if (names.some(n => /(^|[\\/])\.\.([\\/]|$)/.test(n) || /^([\\/]|[A-Za-z]:)/.test(n))) throw new FetchError('FAIL', 'veszélyes útvonal a ZIP-ben')
  const base = new Set(names.map(n => n.split(/[\\/]/).pop()))
  const missing = expect.filter(e => !base.has(e)); if (missing.length) throw new FetchError('FAIL', `hiányzó belső fájl: ${missing.join(', ')}`)
  return names.length
}
const sha256 = b => createHash('sha256').update(b).digest('hex').toUpperCase()

/** Letöltés + ellenőrzés + forráskövetés. `url`/`fetchImpl` csak a tesztben tér el (helyi loopback szerver). */
export async function fetchOnet({ dest, url = OFFICIAL.url, fetchImpl = fetch, now = () => new Date() }) {
  const u = new URL(url)
  if (!(u.protocol === 'https:' || (u.protocol === 'http:' && ['127.0.0.1', 'localhost'].includes(u.hostname)))) throw new FetchError('FAIL', 'csak HTTPS (vagy helyi tesztszerver)')
  mkdirSync(dest, { recursive: true })
  const target = join(dest, OFFICIAL.file), provPath = join(dest, OFFICIAL.file.replace(/\.zip$/, '.provenance.json'))
  if (existsSync(target) && existsSync(provPath)) {
    const prov = JSON.parse(readFileSync(provPath, 'utf8')), buf = readFileSync(target)
    if (sha256(buf) !== prov.sha256) throw new FetchError('FAIL', `a meglévő ${OFFICIAL.file} SHA256-ja eltér a rögzített forráskövetéstől`)
    checkOnetZip(buf); return { status: 'OK', reused: true, path: target, sha256: prov.sha256, size: buf.length }
  }
  let res
  try { res = await fetchImpl(url, { redirect: 'follow' }) } catch (e) { throw new FetchError('BLOCKED', `a hivatalos forrás nem érhető el (${e.cause?.code ?? e.message})`) }
  if (res.status !== 200) throw new FetchError('BLOCKED', `a hivatalos forrás HTTP ${res.status} választ adott (${url})`)
  const len = Number(res.headers.get('content-length') ?? 0); if (len > OFFICIAL.maxBytes) throw new FetchError('FAIL', `túl nagy: ${len} bájt`)
  const buf = Buffer.from(await res.arrayBuffer()); if (buf.length > OFFICIAL.maxBytes) throw new FetchError('FAIL', `túl nagy: ${buf.length} bájt`)
  const entries = checkOnetZip(buf)
  const tmp = target + '.part'; writeFileSync(tmp, buf); renameSync(tmp, target)
  const prov = { source: 'O*NET Database', version: OFFICIAL.version, url, license: OFFICIAL.license, attribution: OFFICIAL.attribution,
    file: OFFICIAL.file, size: buf.length, sha256: sha256(buf), zip_entries: entries, fetched_at: now().toISOString(),
    hash_basis: 'első letöltéskor rögzítve (hivatalosan közölt ellenőrzőösszeg nincs)', raw_data_policy: 'csak .vk-test-env alatt; repóba/bundle-be nem kerül' }
  writeFileSync(provPath, JSON.stringify(prov, null, 2) + '\n')
  return { status: 'OK', reused: false, path: target, sha256: prov.sha256, size: buf.length }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const dest = process.argv.find(a => a.startsWith('--dest='))?.slice(7)
  if (!dest) { console.error('--dest=<mappa> kötelező'); process.exit(2) }
  try { const r = await fetchOnet({ dest }); console.log(`O*NET ${OFFICIAL.version}: OK${r.reused ? ' (meglévő, hash egyezik)' : ''} · ${r.size} bájt · SHA256 ${r.sha256}`); process.exit(0) }
  catch (e) { try { rmSync(join(dest, OFFICIAL.file + '.part'), { force: true }) } catch {} console.error(`O*NET ${OFFICIAL.version}: ${e.code ?? 'FAIL'} – ${e.message}`); process.exit(e.code === 'BLOCKED' ? 3 : 1) }
}
