/**
 * Védett Karrier – F11 egyszerű, kognitívan akadálymentes kompatibilitási összefoglaló.
 * A motor eredményét (változatlan) az explain.ts hat felhasználói kategóriájára vetíti.
 * Nincs összpontszám, nincs százalék, nincs rangsor. Az ikon mindig a felirat mellett áll (aria-hidden).
 * A „nincs adat” és a „nem adtál meg igényt” külön kategória: egyik sem jelent rosszat.
 */
import { CheckCircle2, SlidersHorizontal, MessagesSquare, AlertTriangle, HelpCircle, CircleDashed, type LucideIcon } from 'lucide-react'
import VkmmIcon from '../VkmmIcon'
import { explainAll, missingInfo, UNKNOWN_MARK_HU, CATEGORY_ORDER, CATEGORY_LABEL_HU, type UserFacingCategory, type ExplainContext } from '../../../lib/vedett-karrier/compatibility/explain'
import type { CompatibilityResult, VkmmSubDimension } from '../../../lib/vedett-karrier/types'

export const CATEGORY_ICON: Record<UserFacingCategory, LucideIcon> = {
  APPEARS_SUITABLE: CheckCircle2, ADAPTABLE: SlidersHorizontal, NEEDS_DISCUSSION: MessagesSquare,
  POSSIBLE_DIFFICULTY: AlertTriangle, UNKNOWN_CONDITION: HelpCircle, INSUFFICIENT_INFO: CircleDashed,
}
const CATEGORY_STYLE: Record<UserFacingCategory, string> = {
  APPEARS_SUITABLE: 'border-green-200 bg-green-50', ADAPTABLE: 'border-teal-200 bg-teal-50', NEEDS_DISCUSSION: 'border-amber-200 bg-amber-50',
  POSSIBLE_DIFFICULTY: 'border-orange-200 bg-orange-50', UNKNOWN_CONDITION: 'border-gray-200 bg-white', INSUFFICIENT_INFO: 'border-gray-200 bg-white',
}

/** Rákérdező mondat a felhasználó saját szavaival (a belső kulcs soha nem jelenik meg). */
export function questionFor(sub: Pick<VkmmSubDimension, 'name_user_hu'>): string {
  return `Kérdezd meg: milyen itt a(z) „${sub.name_user_hu.toLowerCase()}”?`
}

export default function ExplainedSummary({ results, subDimensions, context, detailHref }: {
  results: CompatibilityResult[]; subDimensions: VkmmSubDimension[]; context: ExplainContext; detailHref: string
}) {
  const ov = explainAll(results, subDimensions, context)
  const subBy = new Map(subDimensions.map(s => [s.code, s]))
  const miss = missingInfo(ov)
  const marked = ov.findings.filter(f => f.unknownMark)
  const questions = ov.findings
    .filter(f => f.category === 'NEEDS_DISCUSSION' || f.category === 'POSSIBLE_DIFFICULTY' || f.category === 'UNKNOWN_CONDITION')
    .map(f => subBy.get(f.subDimensionCode)).filter((s): s is VkmmSubDimension => !!s).slice(0, 8)
  return (
    <section aria-labelledby="vk-simple-summary" className="mb-6 space-y-3">
      <h2 id="vk-simple-summary" className="text-lg font-semibold text-gray-900">Röviden</h2>
      <p className="text-sm text-gray-700">Ez nem pontszám és nem döntés. Csak azt mutatja, mi illik ahhoz, amit megadtál, és mire érdemes rákérdezni.</p>
      {ov.hasPreliminary && <p role="note" className="rounded-lg border border-amber-200 bg-amber-50 p-2 text-sm">Néhány adat előzetes, szakértő még nem ellenőrizte.</p>}
      <ul className="space-y-2">
        {CATEGORY_ORDER.filter(c => ov.counts[c] > 0).map(c => {
          const Icon = CATEGORY_ICON[c]
          const items = ov.findings.filter(f => f.category === c)
          return (
            <li key={c} className={`rounded-xl border p-3 ${CATEGORY_STYLE[c]}`}>
              <p className="flex items-center gap-2 font-medium text-gray-900">
                <Icon size={20} aria-hidden="true" focusable="false" className="shrink-0" />
                <span>{CATEGORY_LABEL_HU[c].title}: {ov.counts[c]}</span>
              </p>
              <p className="mt-1 text-sm text-gray-700">{CATEGORY_LABEL_HU[c].simple}</p>
              <ul className="mt-2 flex flex-wrap gap-2" aria-label={`${CATEGORY_LABEL_HU[c].title} – körülmények`}>
                {items.map(f => (
                  <li key={f.subDimensionCode} className="inline-flex items-center gap-1 rounded-full border border-gray-200 bg-white px-2 py-1 text-xs text-gray-800">
                    <VkmmIcon code={f.subDimensionCode} size={14} />
                    {subBy.get(f.subDimensionCode)?.name_user_hu ?? f.subDimensionCode}
                    {f.preliminary && <span className="text-gray-500"> (előzetes)</span>}
                  </li>
                ))}
              </ul>
            </li>
          )
        })}
      </ul>
      {(miss.userUnanswered.length > 0 || miss.employerNoData.length > 0 || miss.employerMarked.length > 0) && (
        <div className="rounded-xl border border-gray-200 bg-white p-3" aria-labelledby="vk-missing-info">
          <h3 id="vk-missing-info" className="font-medium text-gray-900">Mi hiányzik még?</h3>
          <ul className="mt-1 list-disc pl-5 text-sm text-gray-800">
            {miss.employerNoData.length > 0 && <li>A munkáltató {miss.employerNoData.length} körülményről nem adott meg adatot.</li>}
            {miss.employerMarked.length > 0 && <li>A munkáltató {miss.employerMarked.length} körülménynél jelezte, hogy nem tudja vagy helyzettől függ.</li>}
            {miss.userUnanswered.length > 0 && <li>{miss.userUnanswered.length} körülménynél nem adtál meg igényt. Ez nem hátrány; a munkaprofilban bármikor pótolhatod.</li>}
          </ul>
          {marked.length > 0 && (
            <ul className="mt-2 space-y-1 text-sm text-gray-700">
              {marked.slice(0, 8).map(f => (
                <li key={f.subDimensionCode}>
                  <span className="font-medium">{subBy.get(f.subDimensionCode)?.name_user_hu ?? f.subDimensionCode}:</span>{' '}
                  {f.unknownMark!.side === 'employer' ? UNKNOWN_MARK_HU.employer[f.unknownMark!.reason as 'dont_know' | 'varies'] : UNKNOWN_MARK_HU.user[f.unknownMark!.reason as 'dont_know' | 'depends' | 'prefer_not']}
                </li>
              ))}
            </ul>
          )}
        </div>
      )}
      {questions.length > 0 && (
        <div className="rounded-xl border border-blue-100 bg-blue-50 p-3">
          <h3 className="font-medium text-gray-900">Ezekre kérdezhetsz rá</h3>
          <ul className="mt-1 list-disc pl-5 text-sm text-gray-800">{questions.map(s => <li key={s.code}>{questionFor(s)}</li>)}</ul>
        </div>
      )}
      <p className="text-sm"><a href={detailHref} className="underline">Részletes nézet</a></p>
    </section>
  )
}
