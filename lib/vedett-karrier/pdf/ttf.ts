/**
 * F19 – minimális WOFF → TrueType átalakító és TrueType-metrika olvasó a preferencialap-PDF-hez.
 * Csak azt olvassa, ami a PDF-beágyazáshoz kell (cmap 4/12, hmtx, head, hhea, maxp, OS/2). Szerveroldali.
 */
import { inflateSync } from 'node:zlib'

export interface ParsedFont {
  ttf: Buffer
  unitsPerEm: number
  ascent: number
  descent: number
  capHeight: number
  bbox: [number, number, number, number]
  numGlyphs: number
  /** Unicode kódpont → glyph-azonosító */
  cmap: Map<number, number>
  advance: (gid: number) => number
}

export function woffToTtf(woff: Buffer): Buffer {
  if (woff.toString('latin1', 0, 4) !== 'wOFF') throw new Error('nem WOFF')
  const flavor = woff.readUInt32BE(4)
  const numTables = woff.readUInt16BE(12)
  const tables: { tag: string; data: Buffer; checksum: number }[] = []
  for (let i = 0; i < numTables; i++) {
    const o = 44 + i * 20
    const tag = woff.toString('latin1', o, o + 4)
    const offset = woff.readUInt32BE(o + 4), compLength = woff.readUInt32BE(o + 8), origLength = woff.readUInt32BE(o + 12)
    const checksum = woff.readUInt32BE(o + 16)
    const raw = woff.subarray(offset, offset + compLength)
    const data = compLength < origLength ? inflateSync(raw) : Buffer.from(raw)
    if (data.length !== origLength) throw new Error(`WOFF tábla mérethiba: ${tag}`)
    tables.push({ tag, data, checksum })
  }
  tables.sort((a, b) => (a.tag < b.tag ? -1 : a.tag > b.tag ? 1 : 0))
  let pow = 1, log = 0
  while (pow * 2 <= numTables) { pow *= 2; log++ }
  const headerLen = 12 + numTables * 16
  let total = headerLen
  for (const t of tables) total += (t.data.length + 3) & ~3
  const out = Buffer.alloc(total)
  out.writeUInt32BE(flavor, 0); out.writeUInt16BE(numTables, 4)
  out.writeUInt16BE(pow * 16, 6); out.writeUInt16BE(log, 8); out.writeUInt16BE(numTables * 16 - pow * 16, 10)
  let off = headerLen
  tables.forEach((t, i) => {
    const r = 12 + i * 16
    out.write(t.tag, r, 'latin1'); out.writeUInt32BE(t.checksum, r + 4); out.writeUInt32BE(off, r + 8); out.writeUInt32BE(t.data.length, r + 12)
    t.data.copy(out, off); off += (t.data.length + 3) & ~3
  })
  return out
}

function tableDir(ttf: Buffer) {
  const n = ttf.readUInt16BE(4); const m = new Map<string, { off: number; len: number }>()
  for (let i = 0; i < n; i++) { const r = 12 + i * 16; m.set(ttf.toString('latin1', r, r + 4), { off: ttf.readUInt32BE(r + 8), len: ttf.readUInt32BE(r + 12) }) }
  return m
}

function parseCmap(ttf: Buffer, base: number): Map<number, number> {
  const map = new Map<number, number>()
  const n = ttf.readUInt16BE(base + 2)
  let best = -1, bestFormat = 0
  for (let i = 0; i < n; i++) {
    const r = base + 4 + i * 8
    const pid = ttf.readUInt16BE(r), eid = ttf.readUInt16BE(r + 2), off = ttf.readUInt32BE(r + 4)
    const format = ttf.readUInt16BE(base + off)
    if ((pid === 3 && eid === 10 && format === 12) || (pid === 0 && format === 12)) { best = base + off; bestFormat = 12; break }
    if ((pid === 3 && eid === 1 && format === 4) || (pid === 0 && format === 4)) { if (bestFormat !== 4) { best = base + off; bestFormat = 4 } }
  }
  if (best < 0) throw new Error('nincs használható cmap')
  if (bestFormat === 12) {
    const groups = ttf.readUInt32BE(best + 12)
    for (let g = 0; g < groups; g++) {
      const r = best + 16 + g * 12
      const start = ttf.readUInt32BE(r), end = ttf.readUInt32BE(r + 4), gid = ttf.readUInt32BE(r + 8)
      for (let c = start; c <= end && c - start < 0x10000; c++) map.set(c, gid + (c - start))
    }
    return map
  }
  const segX2 = ttf.readUInt16BE(best + 6), seg = segX2 / 2
  const ends = best + 14, starts = ends + segX2 + 2, deltas = starts + segX2, ranges = deltas + segX2
  for (let s = 0; s < seg; s++) {
    const end = ttf.readUInt16BE(ends + s * 2), start = ttf.readUInt16BE(starts + s * 2)
    const delta = ttf.readInt16BE(deltas + s * 2), rangeOff = ttf.readUInt16BE(ranges + s * 2)
    for (let c = start; c <= end && c !== 0xffff; c++) {
      let gid: number
      if (rangeOff === 0) gid = (c + delta) & 0xffff
      else {
        const p = ranges + s * 2 + rangeOff + (c - start) * 2
        gid = ttf.readUInt16BE(p); if (gid !== 0) gid = (gid + delta) & 0xffff
      }
      if (gid !== 0) map.set(c, gid)
    }
  }
  return map
}

export function parseFont(woffOrTtf: Buffer): ParsedFont {
  const ttf = woffOrTtf.toString('latin1', 0, 4) === 'wOFF' ? woffToTtf(woffOrTtf) : woffOrTtf
  if (ttf.readUInt32BE(0) !== 0x00010000) throw new Error('csak TrueType körvonalas betűkészlet támogatott')
  const d = tableDir(ttf)
  const need = (t: string) => { const x = d.get(t); if (!x) throw new Error(`hiányzó tábla: ${t}`); return x.off }
  const head = need('head'), hhea = need('hhea'), hmtx = need('hmtx'), maxp = need('maxp'), cmap = need('cmap')
  const unitsPerEm = ttf.readUInt16BE(head + 18)
  const bbox: [number, number, number, number] = [ttf.readInt16BE(head + 36), ttf.readInt16BE(head + 38), ttf.readInt16BE(head + 40), ttf.readInt16BE(head + 42)]
  const ascent = ttf.readInt16BE(hhea + 4), descent = ttf.readInt16BE(hhea + 6)
  const numHMetrics = ttf.readUInt16BE(hhea + 34)
  const numGlyphs = ttf.readUInt16BE(maxp + 4)
  const os2 = d.get('OS/2')
  const capHeight = os2 && os2.len >= 90 ? ttf.readInt16BE(os2.off + 88) : Math.round(ascent * 0.7)
  const lastAdv = ttf.readUInt16BE(hmtx + (numHMetrics - 1) * 4)
  const advance = (gid: number) => (gid < numHMetrics ? ttf.readUInt16BE(hmtx + gid * 4) : lastAdv)
  return { ttf, unitsPerEm, ascent, descent, capHeight, bbox, numGlyphs, cmap: parseCmap(ttf, cmap), advance }
}
