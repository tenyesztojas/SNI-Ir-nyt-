'use client'
import Link from 'next/link'
import { useFormState, useFormStatus } from 'react-dom'
import { acceptKarrierTerms, givePersonalizationConsent, withdrawPersonalizationConsent } from './actions'
import { WITHDRAW_DELETES_HU, WITHDRAW_KEEPS_HU } from '@/lib/vedett-karrier/onboarding/progress'

type State = { error: string } | null
const BTN = 'mt-3 rounded-full bg-sni-brand-teal px-5 py-2 text-sm font-semibold text-gray-900 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-teal-700 disabled:opacity-60'

function Submit({ label }: { label: string }) {
  const { pending } = useFormStatus()
  return <button type="submit" disabled={pending} className={BTN}>{pending ? 'Mentés…' : label}</button>
}
function Err({ s }: { s: State }) {
  return s?.error ? <p role="alert" className="mt-2 text-sm text-red-700">{s.error}</p> : null
}

export function TermsForm({ next }: { next: string }) {
  const [s, act] = useFormState(acceptKarrierTerms, null)
  return (
    <form action={act} className="rounded-xl border border-gray-200 bg-white p-5">
      <input type="hidden" name="next" value={next} />
      <label className="flex items-start gap-3 text-sm text-gray-800">
        <input type="checkbox" name="terms_18" required className="mt-1 h-5 w-5 shrink-0" />
        <span>Elmúltam 18 éves, és elfogadom a Védett Karrier{' '}
          <Link href="/aszf#vedett-karrier" className="underline">felhasználási feltételeit (VK-ASZF-1.0)</Link>.</span>
      </label>
      <p className="mt-3 text-sm text-gray-600">
        <Link href="/adatkezelesi-tajekoztato#vedett-karrier" className="underline">Adatkezelési tájékoztató (VK-PRIV-1.0)</Link>
      </p>
      <Err s={s} />
      <Submit label="Tovább" />
    </form>
  )
}

export function PersonalizationForm({ next }: { next: string }) {
  const [s, act] = useFormState(givePersonalizationConsent, null)
  return (
    <form action={act} className="rounded-xl border border-gray-200 bg-white p-5">
      <input type="hidden" name="next" value={next} />
      <label className="flex items-start gap-3 text-sm text-gray-800">
        <input type="checkbox" name="personalization" required className="mt-1 h-5 w-5 shrink-0" />
        <span>Kifejezetten hozzájárulok ahhoz, hogy a 4 Nature Kft. a megadott munkakörnyezeti preferenciáimat, képességeimet,
          érdeklődésemet és az ezekből képzett eredményeket a saját Karrieriránytűm és preferencialapom elkészítéséhez kezelje,
          akkor is, ha ezekből egészségi állapotomra lehet következtetni. A hozzájárulást bármikor visszavonhatom. Enélkül is
          böngészhetem a nyilvános munkalehetőségeket.</span>
      </label>
      <Err s={s} />
      <Submit label="Hozzájárulok" />
    </form>
  )
}

export function WithdrawForm() {
  const [s, act] = useFormState(withdrawPersonalizationConsent, null)
  return (
    <section id="adataim-torlese" aria-labelledby="vk-withdraw-h" className="scroll-mt-20 rounded-xl border border-red-200 bg-white p-5">
      <h2 id="vk-withdraw-h" className="text-base font-semibold text-gray-900">Hozzájárulás visszavonása és a Karrier-adataim törlése</h2>
      <form action={act} className="mt-2">
        <p className="text-sm text-gray-700">A visszavonással azonnal és véglegesen törlődik:</p>
        <ul className="mt-1 list-disc space-y-0.5 pl-5 text-sm text-gray-700">
          {WITHDRAW_DELETES_HU.map(t => <li key={t}>{t}</li>)}
        </ul>
        <p className="mt-3 text-sm text-gray-700">Megmarad:</p>
        <ul className="mt-1 list-disc space-y-0.5 pl-5 text-sm text-gray-700">
          {WITHDRAW_KEEPS_HU.map(t => <li key={t}>{t}</li>)}
        </ul>
        <p className="mt-3 text-sm text-gray-700">Később újra bekapcsolhatod a személyre szabást, de a törölt válaszokat nem tudjuk visszaállítani.</p>
        <label className="mt-3 flex items-start gap-3 text-sm text-gray-800">
          <input type="checkbox" name="confirm" value="1" required className="mt-1 h-5 w-5 shrink-0" />
          <span>Értem, hogy a fenti Karrier-adataim véglegesen törlődnek.</span>
        </label>
        <Err s={s} />
        <button type="submit" className="mt-3 rounded-full border-2 border-red-700 bg-white px-5 py-2 text-sm font-semibold text-red-800 hover:bg-red-50 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-red-800">
          <WithdrawLabel />
        </button>
      </form>
    </section>
  )
}

function WithdrawLabel() {
  const { pending } = useFormStatus()
  return <>{pending ? 'Törlés folyamatban…' : 'Hozzájárulás visszavonása és adataim törlése'}</>
}
