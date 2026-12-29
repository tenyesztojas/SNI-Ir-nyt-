import { test } from 'node:test'
import assert from 'node:assert/strict'
import { createServer } from 'node:http'
import { mkdtempSync, readFileSync, rmSync, existsSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { deflateRawSync } from 'node:zlib'
// @ts-expect-error – .mjs modul típusdeklaráció nélkül
import { fetchOnet, zipEntryNames, OFFICIAL } from '../../scripts/vk-test-env/fetch-onet.mjs'

/** Minimális, valódi ZIP (deflate) a teszthez – a központi könyvtárat a modul saját értelmezője olvassa. */
function zip(files: Record<string, string>) {
  const parts: Buffer[] = [], cd: Buffer[] = []; let off = 0
  for (const [name, text] of Object.entries(files)) {
    const data = deflateRawSync(Buffer.from(text)), nb = Buffer.from(name)
    const lh = Buffer.alloc(30); lh.writeUInt32LE(0x04034b50, 0); lh.writeUInt16LE(20, 4); lh.writeUInt16LE(8, 8); lh.writeUInt32LE(data.length, 18); lh.writeUInt32LE(text.length, 22); lh.writeUInt16LE(nb.length, 26)
    parts.push(lh, nb, data)
    const ch = Buffer.alloc(46); ch.writeUInt32LE(0x02014b50, 0); ch.writeUInt16LE(20, 6); ch.writeUInt16LE(8, 10); ch.writeUInt32LE(data.length, 20); ch.writeUInt32LE(text.length, 24); ch.writeUInt16LE(nb.length, 28); ch.writeUInt32LE(off, 42)
    cd.push(ch, nb); off += 30 + nb.length + data.length
  }
  const cdb = Buffer.concat(cd), e = Buffer.alloc(22); e.writeUInt32LE(0x06054b50, 0); e.writeUInt16LE(cd.length / 2, 8); e.writeUInt16LE(cd.length / 2, 10); e.writeUInt32LE(cdb.length, 12); e.writeUInt32LE(off, 16)
  return Buffer.concat([...parts, cdb, e])
}
async function serve(routes: Record<string, [number, Buffer]>) {
  const s = createServer((q, r) => { const x = routes[q.url ?? '']; r.writeHead(x?.[0] ?? 404); r.end(x?.[1] ?? '') })
  await new Promise<void>(ok => s.listen(0, '127.0.0.1', ok)); const port = (s.address() as { port: number }).port
  return { url: (p: string) => `http://127.0.0.1:${port}${p}`, close: () => new Promise(ok => s.close(ok)) }
}

test('F8 O*NET-beszerzés: valódi HTTP-letöltés, ZIP-ellenőrzés, SHA256 + forráskövetés, ismételt futás hash-összevetéssel', async () => {
  const good = zip({ 'db_31_0_text/Work Context.txt': 'a', 'db_31_0_text/Abilities.txt': 'b', 'db_31_0_text/Occupation Data.txt': 'c', 'db_31_0_text/Work Context Categories.txt': 'd' })
  const srv = await serve({ '/ok.zip': [200, good], '/bad.zip': [200, zip({ 'Work Context.txt': 'a' })], '/evil.zip': [200, zip({ '../x/Work Context.txt': 'a', 'Abilities.txt': 'b', 'Occupation Data.txt': 'c' })] })
  const dir = mkdtempSync(join(tmpdir(), 'vk-onet-'))
  try {
    assert.equal(zipEntryNames(good).length, 4)
    const r = await fetchOnet({ dest: dir, url: srv.url('/ok.zip') }); assert.equal(r.status, 'OK'); assert.equal(r.reused, false)
    const prov = JSON.parse(readFileSync(join(dir, 'db_31_0_text.provenance.json'), 'utf8'))
    assert.equal(prov.license, 'CC BY 4.0'); assert.equal(prov.version, '31.0'); assert.match(prov.sha256, /^[0-9A-F]{64}$/); assert.equal(prov.size, good.length)
    const r2 = await fetchOnet({ dest: dir, url: 'http://127.0.0.1:1/never' }); assert.equal(r2.reused, true)   // nem tölt újra
    writeFileSync(join(dir, OFFICIAL.file), Buffer.concat([good, Buffer.from('x')]))
    await assert.rejects(fetchOnet({ dest: dir, url: srv.url('/ok.zip') }), /SHA256-ja eltér/)          // manipulált meglévő fájl
    const d2 = mkdtempSync(join(tmpdir(), 'vk-onet-'))
    await assert.rejects(fetchOnet({ dest: d2, url: srv.url('/bad.zip') }), /hiányzó belső fájl: Abilities.txt, Occupation Data.txt, Work Context Categories.txt/)
    await assert.rejects(fetchOnet({ dest: d2, url: srv.url('/evil.zip') }), /veszélyes útvonal/)
    await assert.rejects(fetchOnet({ dest: d2, url: srv.url('/nincs.zip') }), (e: { code: string }) => e.code === 'BLOCKED')
    await assert.rejects(fetchOnet({ dest: d2, url: 'http://example.com/x.zip' }), /csak HTTPS/)
    assert.equal(existsSync(join(d2, OFFICIAL.file)), false); rmSync(d2, { recursive: true, force: true })
  } finally { await srv.close(); rmSync(dir, { recursive: true, force: true }) }
})

test('F8 O*NET-beszerzés: a CLI csak a rögzített hivatalos URL-t használja (nincs felülírható URL-paraméter)', () => {
  const s = readFileSync('scripts/vk-test-env/fetch-onet.mjs', 'utf8')
  assert.equal(OFFICIAL.url, 'https://www.onetcenter.org/dl_files/database/db_31_0_text.zip')
  assert.match(s, /await fetchOnet\(\{ dest \}\)/); assert.doesNotMatch(s, /startsWith\('--url=/)
})
