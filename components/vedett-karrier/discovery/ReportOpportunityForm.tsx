/**
 * W3/F32 – „Hirdetés bejelentése”: összecsukható, JavaScript nélkül is működő űrlap a lehetőség részletes oldalán.
 * Bejelentkezés nélkül csak tájékoztató link. A bejelentő személyét a munkáltató nem látja.
 */
import Link from 'next/link'
import { reportOpportunity } from '@/lib/vedett-karrier/discovery/report-actions'
import { REPORT_REASONS, REPORT_REASON_HU, REPORT_DETAILS_MAX, REPORT_OUTCOME_HU, type ReportOutcome } from '@/lib/vedett-karrier/discovery/report'

interface Props { opportunityId: string; loggedIn: boolean; outcome?: string; error?: string }

export default function ReportOpportunityForm({ opportunityId, loggedIn, outcome, error }: Props) {
  const fb = outcome && outcome in REPORT_OUTCOME_HU ? REPORT_OUTCOME_HU[outcome as ReportOutcome] : null
  const open = !!error || (!!fb && !fb.ok)
  return (
    <section id="bejelentes" aria-labelledby="vk-report-h" className="mt-8 rounded-lg border border-gray-200 bg-white p-4" data-testid="vk-report">
      <h2 id="vk-report-h" className="text-sm font-semibold text-gray-900">Probléma ezzel a hirdetéssel?</h2>
      {fb && <p role={fb.ok ? 'status' : 'alert'} className={`mt-2 text-sm ${fb.ok ? 'text-teal-900' : 'text-amber-900'}`} data-testid="vk-report-feedback">{fb.text}</p>}
      {error && <p role="alert" className="mt-2 text-sm text-amber-900">{error.slice(0, 200)}</p>}
      {!loggedIn ? (
        <p className="mt-2 text-sm text-gray-700">
          Ha a hirdetés félrevezető, sértő vagy gyanús, jelezheted nekünk.{' '}
          <Link href={`/belepes?next=${encodeURIComponent(`/vedett-karrier/lehetosegek/${opportunityId}#bejelentes`)}`} className="font-medium text-teal-800 underline">Bejelentkezés a bejelentéshez</Link>
        </p>
      ) : fb?.ok ? null : (
        <details className="mt-2" open={open}>
          <summary className="cursor-pointer text-sm font-medium text-teal-800 underline">Hirdetés bejelentése</summary>
          <form action={reportOpportunity} className="mt-3 space-y-3">
            <input type="hidden" name="opportunityId" value={opportunityId} />
            <fieldset>
              <legend className="text-sm font-semibold text-gray-800">Mi a probléma?</legend>
              <div className="mt-1 space-y-1">
                {REPORT_REASONS.map(r => (
                  <label key={r} className="flex items-start gap-2 text-sm text-gray-800">
                    <input type="radio" name="reason" value={r} required className="mt-0.5 h-4 w-4 accent-teal-700" />{REPORT_REASON_HU[r]}
                  </label>
                ))}
              </div>
            </fieldset>
            <div>
              <label htmlFor="vk-report-details" className="block text-sm font-semibold text-gray-800">Röviden leírhatod (nem kötelező, „Egyéb” esetén igen)</label>
              <textarea id="vk-report-details" name="details" maxLength={REPORT_DETAILS_MAX} rows={3}
                className="mt-1 w-full rounded-lg border border-gray-400 px-3 py-2 text-sm text-gray-900" />
              <p className="mt-1 text-xs text-gray-600">Kérjük, ne írj ide saját személyes vagy egészségügyi adatot. A munkáltató nem látja, ki jelezte.</p>
            </div>
            <button type="submit" className="rounded-full bg-teal-700 px-4 py-2 text-sm font-semibold text-white hover:bg-teal-800">Bejelentés elküldése</button>
          </form>
        </details>
      )}
    </section>
  )
}
