/**
 * F19 – a tárolt preferencialap-szöveg strukturált megjelenítése (cím, alcímek, felsorolás, bekezdések).
 * React-szövegként renderel (nincs dangerouslySetInnerHTML) → a felhasználói szöveg nem futtatható.
 * Ugyanazt a szabályt használja, mint a PDF (lib/vedett-karrier/pdf/preference-pdf.ts textToBlocks).
 */
import { textToBlocks } from '@/lib/vedett-karrier/pdf/blocks'
import { SHEET_HEADINGS } from '@/lib/vedett-karrier/preferencialap/sheet'

/**
 * omitTitleIfEquals: a címsort csak akkor hagyja el, ha az megegyezik a máshol (pl. h1-ben) már megjelenített címmel –
 * különben (régi vagy egysoros lap) az első sor tartalom, és el nem tűnhet.
 */
export default function PreferenceSheetText({ text, showTitle = true, omitTitleIfEquals, headingLevel = 2 }: { text: string; showTitle?: boolean; omitTitleIfEquals?: string; headingLevel?: 2 | 3 }) {
  const blocks = textToBlocks(text, SHEET_HEADINGS)
  const H = headingLevel === 2 ? 'h2' : 'h3'
  const out: JSX.Element[] = []
  let bullets: string[] = []
  const flush = (k: number) => {
    if (!bullets.length) return
    out.push(<ul key={`u${k}`} className="my-1 list-disc space-y-1 pl-5 text-sm text-gray-800">{bullets.map((b, i) => <li key={i}>{b}</li>)}</ul>)
    bullets = []
  }
  blocks.forEach((b, i) => {
    if (b.kind === 'bullet') { bullets.push(b.text); return }
    flush(i)
    if (b.kind === 'title') { if (showTitle && !(omitTitleIfEquals !== undefined && b.text === omitTitleIfEquals.trim())) out.push(<p key={i} className="text-lg font-semibold text-gray-900">{b.text}</p>) }
    else if (b.kind === 'heading') out.push(<H key={i} className="mt-4 text-base font-semibold text-gray-900">{b.text}</H>)
    else if (b.kind === 'meta') out.push(<p key={i} className="mt-1 text-xs text-gray-600">{b.text}</p>)
    else if (b.kind === 'para') out.push(<p key={i} className="my-1 whitespace-pre-wrap break-words text-sm text-gray-800">{b.text}</p>)
  })
  flush(blocks.length)
  return <div className="break-words">{out}</div>
}
