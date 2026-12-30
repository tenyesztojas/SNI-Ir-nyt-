/**
 * W2 / F29 – „Hol tartasz?” onboarding-áttekintés (szerverkomponens, állapot nélkül).
 * Szöveges állapot minden lépésnél (az ikon csak kiegészítés). Nem pontoz, nem rangsorol; egyik lépés sem kötelező.
 */
import Link from 'next/link'
import { CheckCircle2, CircleDot, Circle, ArrowRight } from 'lucide-react'
import { ONBOARDING_STATE_LABEL_HU, type OnboardingProgress as Progress } from '@/lib/vedett-karrier/onboarding/progress'

const ICON = { done: CheckCircle2, started: CircleDot, ready: CircleDot, todo: Circle } as const

export default function OnboardingProgress({ progress, headingId = 'vk-onboarding-progress', title = 'Hol tartasz?' }: { progress: Progress; headingId?: string; title?: string }) {
  return (
    <section aria-labelledby={headingId} className="rounded-2xl border border-teal-200 bg-white px-5 py-5 sm:px-6">
      <h2 id={headingId} className="text-lg font-bold text-sni-brand-navy">{title}</h2>
      <p className="mt-1 text-sm text-gray-700">
        A válaszaid mentve vannak. Bármikor abbahagyhatod, és később ott folytathatod, ahol tartottál. Egyik lépés sem kötelező.
      </p>
      <ol className="mt-4 space-y-3">
        {progress.steps.map((s, i) => {
          const Icon = ICON[s.state]
          return (
            <li key={s.key} className="flex gap-3 text-sm">
              <Icon size={22} aria-hidden="true" focusable="false" className={`mt-0.5 shrink-0 ${s.state === 'done' ? 'text-teal-700' : s.state === 'todo' ? 'text-gray-500' : 'text-amber-700'}`} />
              <div className="min-w-0">
                <p className="font-semibold text-gray-900">
                  <Link href={s.href} className="inline-flex min-h-6 items-center underline decoration-teal-700 underline-offset-2 hover:text-teal-800">{i + 1}. {s.label}</Link>
                  <span className="ml-2 inline-block rounded-full bg-gray-100 px-2 py-0.5 text-xs font-semibold text-gray-800">{ONBOARDING_STATE_LABEL_HU[s.state]}</span>
                </p>
                <p className="text-gray-700">{s.detail}</p>
              </div>
            </li>
          )
        })}
      </ol>
      {progress.next && (
        <p className="mt-4">
          <Link href={progress.next.href} className="inline-flex min-h-[44px] items-center gap-1.5 rounded-full bg-teal-700 px-5 py-2 text-sm font-semibold text-white hover:bg-teal-800 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-teal-900">
            <span>{progress.next.label}</span><ArrowRight size={16} aria-hidden="true" focusable="false" />
          </Link>
        </p>
      )}
    </section>
  )
}
