/**
 * F19 – biztonságos, függőség nélküli PDF-előállítás a preferencialaphoz (szerveroldali).
 *
 * - Magyar ékezetek (ő, ű, Ő, Ű is): beágyazott Nunito (OFL) TrueType, Identity-H kódolás + ToUnicode CMap,
 *   így a PDF-ből kimásolt/kinyert szöveg is helyes.
 * - Tördelés: szóhatáron, mért glyph-szélességgel; a túl hosszú szavak (pl. URL) karakterenként törnek; több oldal.
 * - Metaadat-minimalizálás: az Info szótárban CSAK általános cím és előállító van (nincs szerző, felhasználó-
 *   azonosító, dátum, XMP); a fájlnév általános. A tartalom a felhasználó által előnézetben jóváhagyott szöveg.
 * - Vezérlőkarakterek kiszűrve; a betűkészletben nem szereplő karakter „?”-ként jelenik meg.
 */
import { deflateSync } from 'node:zlib'
import { NUNITO_WOFF_BASE64 } from './nunito-fonts.generated.ts'
import { parseFont, type ParsedFont } from './ttf.ts'
import { cleanPdfText, type PdfBlock, type PdfBlockKind } from './blocks.ts'
export { cleanPdfText, textToBlocks, type PdfBlock, type PdfBlockKind } from './blocks.ts'

let FONTS: { regular: ParsedFont[]; bold: ParsedFont[] } | null = null
function fonts() {
  if (!FONTS) {
    const f = (b64: string) => parseFont(Buffer.from(b64, 'base64'))
    FONTS = {
      regular: [f(NUNITO_WOFF_BASE64.regularLatin), f(NUNITO_WOFF_BASE64.regularLatinExt)],
      bold: [f(NUNITO_WOFF_BASE64.boldLatin), f(NUNITO_WOFF_BASE64.boldLatinExt)],
    }
  }
  return FONTS
}

const PAGE_W = 595.28, PAGE_H = 841.89, MARGIN_X = 56, MARGIN_TOP = 60, MARGIN_BOTTOM = 64
const STYLE: Record<Exclude<PdfBlockKind, 'gap'>, { size: number; bold: boolean; gray: boolean; before: number; indent: number }> = {
  title: { size: 18, bold: true, gray: false, before: 0, indent: 0 },
  heading: { size: 13, bold: true, gray: false, before: 10, indent: 0 },
  para: { size: 11, bold: false, gray: false, before: 3, indent: 0 },
  bullet: { size: 11, bold: false, gray: false, before: 2, indent: 14 },
  meta: { size: 9, bold: false, gray: true, before: 3, indent: 0 },
}

interface Glyph { font: number; gid: number; adv: number; ch: number }   // font: globális index (0..3)
function shape(text: string, bold: boolean): Glyph[] {
  const fam = bold ? fonts().bold : fonts().regular
  const base = bold ? 2 : 0
  const out: Glyph[] = []
  for (const chStr of text) {
    let cp = chStr.codePointAt(0)!
    let fi = fam.findIndex(f => f.cmap.has(cp))
    if (fi < 0) { cp = 0x3f; fi = 0 }                       // nem támogatott karakter → „?”
    const f = fam[fi], gid = f.cmap.get(cp)!
    out.push({ font: base + fi, gid, adv: (f.advance(gid) * 1000) / f.unitsPerEm, ch: cp })
  }
  return out
}
const width = (gs: Glyph[], size: number) => gs.reduce((a, g) => a + g.adv, 0) * size / 1000

function wrap(text: string, bold: boolean, size: number, maxW: number): Glyph[][] {
  const lines: Glyph[][] = []
  const space = shape(' ', bold)
  let cur: Glyph[] = []
  const flush = () => { lines.push(cur); cur = [] }
  for (const word of text.split(/ +/)) {
    if (!word) continue
    let w = shape(word, bold)
    const sep = cur.length ? space : []
    if (width([...cur, ...sep, ...w], size) <= maxW) { cur = [...cur, ...sep, ...w]; continue }
    if (cur.length) flush()
    while (width(w, size) > maxW) {                        // túl hosszú szó: karakterenkénti törés
      let k = 1
      while (k < w.length && width(w.slice(0, k + 1), size) <= maxW) k++
      lines.push(w.slice(0, k)); w = w.slice(k)
    }
    cur = w
  }
  if (cur.length || !lines.length) flush()
  return lines
}

interface PlacedLine { x: number; y: number; size: number; gray: boolean; glyphs: Glyph[] }

export function renderPreferencePdf(blocks: PdfBlock[], opts: { footer?: string } = {}): Buffer {
  const maxW = PAGE_W - 2 * MARGIN_X
  const pages: PlacedLine[][] = [[]]
  let y = PAGE_H - MARGIN_TOP
  for (const b of blocks) {
    if (b.kind === 'gap') { y -= 6; continue }
    const st = STYLE[b.kind]
    const lh = st.size * 1.45
    const text = cleanPdfText(b.text).replace(/\n/g, ' ')
    const lines = wrap(text, st.bold, st.size, maxW - st.indent)
    y -= st.before
    lines.forEach((gl, i) => {
      if (y - lh < MARGIN_BOTTOM) { pages.push([]); y = PAGE_H - MARGIN_TOP }
      y -= lh
      const page = pages[pages.length - 1]
      if (b.kind === 'bullet' && i === 0) page.push({ x: MARGIN_X + 2, y, size: st.size, gray: false, glyphs: shape('•', false) })
      page.push({ x: MARGIN_X + st.indent, y, size: st.size, gray: st.gray, glyphs: gl })
    })
  }
  const footer = cleanPdfText(opts.footer ?? 'Védett Karrier – Munkakörülményeim. Nem alkalmassági értékelés, nem diagnózis.')
  pages.forEach((p, i) => {
    p.push({ x: MARGIN_X, y: 36, size: 8, gray: true, glyphs: shape(`${footer}  ·  ${i + 1}/${pages.length}. oldal`, false) })
  })

  // ── használt glyph-ek betűkészletenként (W-tömb és ToUnicode) ──
  const all = [...fonts().regular, ...fonts().bold]
  const used = all.map(() => new Map<number, number>())          // gid → unicode
  for (const p of pages) for (const l of p) for (const g of l.glyphs) used[g.font].set(g.gid, g.ch)

  const objs: (string | Buffer)[] = []
  const add = (o: string | Buffer) => { objs.push(o); return objs.length }
  const stream = (dict: string, data: Buffer) => Buffer.concat([Buffer.from(`<< ${dict} /Length ${data.length} /Filter /FlateDecode >>\nstream\n`, 'latin1'), data, Buffer.from('\nendstream', 'latin1')])
  const hex4 = (n: number) => n.toString(16).toUpperCase().padStart(4, '0')
  const utf16hex = (s: string) => 'FEFF' + [...s].map(c => { const cp = c.codePointAt(0)!; if (cp < 0x10000) return hex4(cp); const v = cp - 0x10000; return hex4(0xd800 + (v >> 10)) + hex4(0xdc00 + (v & 0x3ff)) }).join('')

  const catalog = add(''), pagesObj = add(''), info = add(`<< /Title <${utf16hex('Munkakörülményeim')}> /Producer (Vedett Karrier) >>`)
  const fontRef: (number | null)[] = all.map((f, i) => {
    if (!used[i].size) return null
    const name = `VKNunito${i < 2 ? 'Regular' : 'Bold'}${i % 2 ? 'Ext' : ''}`
    const file = add(stream(`/Length1 ${f.ttf.length}`, deflateSync(f.ttf)))
    const k = 1000 / f.unitsPerEm, sc = (v: number) => Math.round(v * k)
    const desc = add(`<< /Type /FontDescriptor /FontName /${name} /Flags 32 /FontBBox [${f.bbox.map(sc).join(' ')}] /ItalicAngle 0 /Ascent ${sc(f.ascent)} /Descent ${sc(f.descent)} /CapHeight ${sc(f.capHeight)} /StemV 80 /FontFile2 ${file} 0 R >>`)
    const gids = [...used[i].keys()].sort((a, b) => a - b)
    const w = gids.map(g => `${g} [${Math.round(f.advance(g) * k)}]`).join(' ')
    const cid = add(`<< /Type /Font /Subtype /CIDFontType2 /BaseFont /${name} /CIDSystemInfo << /Registry (Adobe) /Ordering (Identity) /Supplement 0 >> /FontDescriptor ${desc} 0 R /CIDToGIDMap /Identity /DW 500 /W [${w}] >>`)
    const entries = gids.map(g => `<${hex4(g)}> <${utf16hex(String.fromCodePoint(used[i].get(g)!)).slice(4)}>`)
    let cmap = '/CIDInit /ProcSet findresource begin\n12 dict begin\nbegincmap\n/CIDSystemInfo << /Registry (Adobe) /Ordering (UCS) /Supplement 0 >> def\n/CMapName /Adobe-Identity-UCS def\n/CMapType 2 def\n1 begincodespacerange\n<0000> <FFFF>\nendcodespacerange\n'
    for (let s = 0; s < entries.length; s += 100) { const chunk = entries.slice(s, s + 100); cmap += `${chunk.length} beginbfchar\n${chunk.join('\n')}\nendbfchar\n` }
    cmap += 'endcmap\nCMapName currentdict /CMap defineresource pop\nend\nend'
    const tu = add(stream('', deflateSync(Buffer.from(cmap, 'latin1'))))
    return add(`<< /Type /Font /Subtype /Type0 /BaseFont /${name} /Encoding /Identity-H /DescendantFonts [${cid} 0 R] /ToUnicode ${tu} 0 R >>`)
  })
  const fontDict = fontRef.map((r, i) => (r ? `/F${i} ${r} 0 R` : '')).join(' ')

  const pageIds: number[] = []
  for (const p of pages) {
    let cs = ''
    for (const l of p) {
      if (!l.glyphs.length) continue
      cs += `${l.gray ? '0.35 g' : '0.1 g'}\nBT\n${l.x.toFixed(2)} ${l.y.toFixed(2)} Td\n`
      let curFont = -1
      let run = ''
      for (const g of l.glyphs) {
        if (g.font !== curFont) { if (run) cs += `<${run}> Tj\n`; run = ''; cs += `/F${g.font} ${l.size} Tf\n`; curFont = g.font }
        run += hex4(g.gid)
      }
      if (run) cs += `<${run}> Tj\n`
      cs += 'ET\n'
    }
    const content = add(stream('', deflateSync(Buffer.from(cs, 'latin1'))))
    pageIds.push(add(`<< /Type /Page /Parent ${pagesObj} 0 R /MediaBox [0 0 ${PAGE_W} ${PAGE_H}] /Resources << /Font << ${fontDict} >> >> /Contents ${content} 0 R >>`))
  }
  objs[catalog - 1] = `<< /Type /Catalog /Pages ${pagesObj} 0 R /Lang (hu-HU) /ViewerPreferences << /DisplayDocTitle true >> >>`
  objs[pagesObj - 1] = `<< /Type /Pages /Kids [${pageIds.map(id => `${id} 0 R`).join(' ')}] /Count ${pageIds.length} >>`

  const parts: Buffer[] = [Buffer.from('%PDF-1.7\n%\xE2\xE3\xCF\xD3\n', 'latin1')]
  let offset = parts[0].length
  const xref: number[] = []
  objs.forEach((o, i) => {
    xref.push(offset)
    const buf = Buffer.concat([Buffer.from(`${i + 1} 0 obj\n`, 'latin1'), typeof o === 'string' ? Buffer.from(o, 'latin1') : o, Buffer.from('\nendobj\n', 'latin1')])
    parts.push(buf); offset += buf.length
  })
  let tail = `xref\n0 ${objs.length + 1}\n0000000000 65535 f \n`
  for (const x of xref) tail += `${String(x).padStart(10, '0')} 00000 n \n`
  tail += `trailer\n<< /Size ${objs.length + 1} /Root ${catalog} 0 R /Info ${info} 0 R >>\nstartxref\n${offset}\n%%EOF\n`
  parts.push(Buffer.from(tail, 'latin1'))
  return Buffer.concat(parts)
}
