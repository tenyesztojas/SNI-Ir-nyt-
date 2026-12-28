/**
 * F19 – a preferencialap-szöveg blokkokra bontása (tiszta modul, kliensen és szerveren is használható).
 * Ugyanez a szabály dönti el a képernyős megjelenítést és a PDF-elrendezést.
 */
export type PdfBlockKind = 'title' | 'heading' | 'para' | 'bullet' | 'meta' | 'gap'
export interface PdfBlock { kind: PdfBlockKind; text: string }

/** Vezérlőkarakterek (a sortörés kivételével) és láthatatlan irányváltók eltávolítása. */
export function cleanPdfText(s: string): string {
  return s.normalize('NFC').replace(/\r\n?/g, '\n').replace(/[\u0000-\u0009\u000B-\u001F\u007F-\u009F\u200B-\u200F\u202A-\u202E\u2066-\u2069\uFEFF]/g, '')
}

/** A tárolt preferencialap-szövegből blokkok: 1. sor cím, „• ” felsorolás, ismert témacím = alcím. */
export function textToBlocks(text: string, headings: Iterable<string> = []): PdfBlock[] {
  const hs = new Set(headings)
  const lines = cleanPdfText(text).split('\n')
  const blocks: PdfBlock[] = []
  lines.forEach((raw, i) => {
    const line = raw.trimEnd()
    if (i === 0 && line.trim()) { blocks.push({ kind: 'title', text: line.trim() }); return }
    if (!line.trim()) { if (blocks.length && blocks[blocks.length - 1].kind !== 'gap') blocks.push({ kind: 'gap', text: '' }); return }
    if (/^[•\-*] /.test(line.trim())) { blocks.push({ kind: 'bullet', text: line.trim().slice(2) }); return }
    if (hs.has(line.trim())) { blocks.push({ kind: 'heading', text: line.trim() }); return }
    if (/^(Készült|Ez nem alkalmassági|A tartalmat|Dátum:)/.test(line.trim())) { blocks.push({ kind: 'meta', text: line.trim() }); return }
    blocks.push({ kind: 'para', text: line.trim() })
  })
  return blocks
}

