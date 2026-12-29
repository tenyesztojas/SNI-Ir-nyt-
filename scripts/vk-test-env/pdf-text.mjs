// Védett Karrier – PDF-szövegkinyerés a saját PDF-íróhoz (lib/vedett-karrier/pdf/preference-pdf.ts):
// objektumok → FlateDecode → ToUnicode CMap (bfchar) → tartalomfolyam Tf/Tj; BT…ET = egy sor.
// Platformfüggetlen (natív Windows alatt is fut, külső program nélkül). Ha a gépen van pdftotext (Linux CI),
// a pdfText() azt használja, és a kettő egyezését a unit-teszt keresztellenőrzi.
import { inflateSync } from 'node:zlib'
import { execFileSync } from 'node:child_process'
import { writeFileSync, readFileSync, mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

export function extractPdfText(pdf) {
  const s = pdf.toString('latin1')
  const objs = new Map()
  for (const m of s.matchAll(/(\d+) 0 obj\n([\s\S]*?)\nendobj/g)) {
    const body = m[2], si = body.indexOf('\nstream\n')
    if (si < 0) objs.set(+m[1], { dict: body })
    else {
      const data = Buffer.from(body.slice(si + 8, body.lastIndexOf('\nendstream')), 'latin1')
      objs.set(+m[1], { dict: body.slice(0, si), stream: /FlateDecode/.test(body.slice(0, si)) ? inflateSync(data) : data })
    }
  }
  const cmapOf = (fontObj) => {
    const tu = +objs.get(fontObj).dict.match(/\/ToUnicode (\d+) 0 R/)[1]
    const map = new Map()
    for (const m of objs.get(tu).stream.toString('latin1').matchAll(/<([0-9A-F]{4})> <([0-9A-F]+)>/g)) {
      const units = m[2].match(/.{4}/g).map((h) => parseInt(h, 16)); map.set(m[1], String.fromCharCode(...units))
    }
    return map
  }
  const pages = []
  for (const [, o] of objs) {
    if (!/\/Type \/Page\b/.test(o.dict)) continue
    const fonts = new Map()
    for (const m of o.dict.matchAll(/\/(F\d+) (\d+) 0 R/g)) fonts.set(m[1], cmapOf(+m[2]))
    const content = objs.get(+o.dict.match(/\/Contents (\d+) 0 R/)[1]).stream.toString('latin1')
    let cur, text = ''
    for (const line of content.split('\n')) {
      const tf = line.match(/^\/(F\d+) [\d.]+ Tf$/); if (tf) { cur = fonts.get(tf[1]); continue }
      const tj = line.match(/^<([0-9A-F]*)> Tj$/); if (tj) { for (const g of tj[1].match(/.{4}/g) ?? []) text += cur.get(g) ?? '\uFFFD'; continue }
      if (line === 'ET') text += '\n'
    }
    pages.push(text)
  }
  const im = s.match(/\/Info (\d+) 0 R/)
  return { pages, info: im ? objs.get(+im[1])?.dict ?? '' : '', raw: s }
}

let hasPdftotext
export function pdftotextAvailable() {
  if (hasPdftotext === undefined) { try { execFileSync('pdftotext', ['-v'], { stdio: 'ignore' }); hasPdftotext = true } catch { hasPdftotext = false } }
  return hasPdftotext
}

/** pdftotext, ha elérhető; különben a saját kinyerő (natív Windows). */
export function pdfText(buf) {
  if (!pdftotextAvailable()) return extractPdfText(buf).pages.join('\f')
  const d = mkdtempSync(join(tmpdir(), 'vkpdf-'))
  try {
    writeFileSync(join(d, 'a.pdf'), buf); execFileSync('pdftotext', ['-enc', 'UTF-8', join(d, 'a.pdf'), join(d, 'a.txt')])
    return readFileSync(join(d, 'a.txt'), 'utf8')
  } finally { rmSync(d, { recursive: true, force: true }) }
}
