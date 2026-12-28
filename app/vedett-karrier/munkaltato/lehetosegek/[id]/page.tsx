/**
 * Védett Karrier – Employer lehetőség kezelés (detail + activate/close)
 * Sprint 6
 *
 * Csak az employer owner láthatja a saját lehetőségét (bármely státuszban).
 * Aktiválás: draft → active (publikusan látható lesz)
 * Lezárás: active → closed (visszafordíthatatlan, NEM törlés)
 */

import { redirect, notFound } from 'next/navigation'
import Link from 'next/link'
import { createClient } from '../../../../../lib/supabase/server'
import { getEmployerByUserId, isEmployerApproved } from '../../../../../lib/vedett-karrier/employer/data'
import { getOpportunityByIdForEmployer } from '../../../../../lib/vedett-karrier/opportunity/data'
import { activateJobOpportunity, closeJobOpportunity } from '../../../../../lib/vedett-karrier/opportunity/actions'
import { pauseJobOpportunity } from '../../../../../lib/vedett-karrier/employer/actions'
import { buildLoginRedirect } from '../../../../../lib/vedett-karrier/returnTo'
import { ConfirmSubmitButton } from '@/components/vedett-karrier/employer/ConfirmSubmitButton'

interface Props {
  params: Promise<{ id: string }>
  searchParams?: Promise<{ ok?: string; hiba?: string }>
}

const STATUS_LABELS: Record<string, string> = {
  draft:  'Nem nyilvános (piszkozat / szüneteltetve)',
  active: 'Aktív',
  closed: 'Lezárt',
}

// F12: a műveletek eredménye látható visszajelzést ad (korábban hiba esetén csendben ugyanoda irányított)
const OK_HU: Record<string, string> = {
  aktiv: 'A lehetőség aktív és nyilvános.',
  szunetel: 'A lehetőség szüneteltetve – most nem nyilvános. Bármikor újra aktiválhatod.',
  lezar: 'A lehetőség lezárva.',
  mentve: 'A módosítások mentve.',
}
const ERR_HU: Record<string, string> = {
  aktiv: 'Az aktiválás nem sikerült. A lehetőség csak aktív munkakörhöz és jóváhagyott munkáltatói fiókkal aktiválható.',
  szunetel: 'A szüneteltetés nem sikerült.',
  lezar: 'A lezárás nem sikerült.',
}

const METHOD_LABELS: Record<string, string> = {
  EXTERNAL_URL:         'Külső URL',
  EMAIL:                'E-mail',
  CONTACT_INSTRUCTIONS: 'Útmutató',
}

export default async function EmployerOpportunityDetailPage(props: Props) {
  const params = await props.params;
  const sp = (await props.searchParams) ?? {}
  const supabase = await createClient()
  const { data: { user } } = await supabase.auth.getUser()
  if (!user) redirect(buildLoginRedirect(`/vedett-karrier/munkaltato/lehetosegek/${params.id}`))

  const employer = await getEmployerByUserId(user.id).catch(() => null)
  if (!employer) notFound()

  const opp = await getOpportunityByIdForEmployer(params.id, employer.id).catch(() => null)
  if (!opp) notFound()

  const statusLabel = STATUS_LABELS[opp.status] ?? opp.status
  const approved = isEmployerApproved(employer)
  const self = `/vedett-karrier/munkaltato/lehetosegek/${params.id}`

  return (
    <div className="max-w-2xl mx-auto px-4 py-10">
      <nav className="mb-6 flex flex-wrap gap-4 text-sm" aria-label="Vissza">
        <Link href={`/vedett-karrier/munkaltato/munkakorok/${opp.job_role_id}`} className="text-blue-700 hover:underline">← Vissza a munkakörre</Link>
        <Link href="/vedett-karrier/munkaltato" className="text-blue-700 hover:underline">Munkáltatói felület</Link>
      </nav>

      {sp.ok && OK_HU[sp.ok] && <p className="mb-4 rounded-lg bg-teal-50 px-4 py-2 text-sm text-teal-900" role="status">{OK_HU[sp.ok]}</p>}
      {sp.hiba && ERR_HU[sp.hiba] && <p className="mb-4 rounded-lg bg-red-50 px-4 py-2 text-sm text-red-800" role="alert">{ERR_HU[sp.hiba]}</p>}

      <div className="flex items-start justify-between gap-4 mb-4">
        <h1 className="text-2xl font-semibold text-gray-900">
          {opp.title_override_hu ?? '(cím nincs megadva)'}
        </h1>
        <span className={`shrink-0 rounded-full px-3 py-1 text-xs font-semibold ${
          opp.status === 'active'  ? 'bg-teal-50 text-teal-700' :
          opp.status === 'draft'  ? 'bg-amber-100 text-amber-700' :
                                    'bg-gray-100 text-gray-600'
        }`}>
          {statusLabel}
        </span>
      </div>

      {/* Leírás */}
      <section className="mb-5">
        <h2 className="text-xs font-medium text-gray-500 uppercase tracking-wide mb-1">Leírás</h2>
        <p className="text-sm text-gray-800 whitespace-pre-wrap">{opp.description_hu}</p>
      </section>

      {opp.requirements_hu && (
        <section className="mb-5">
          <h2 className="text-xs font-medium text-gray-500 uppercase tracking-wide mb-1">Elvárások</h2>
          <p className="text-sm text-gray-800 whitespace-pre-wrap">{opp.requirements_hu}</p>
        </section>
      )}

      {/* Kapcsolatfelvétel */}
      <section className="mb-5">
        <h2 className="text-xs font-medium text-gray-500 uppercase tracking-wide mb-1">Kapcsolatfelvétel</h2>
        <p className="text-sm text-gray-700">Módszer: <strong>{METHOD_LABELS[opp.application_method] ?? opp.application_method}</strong></p>
        {opp.application_url   && <p className="text-sm text-gray-700 break-all mt-1">URL: {opp.application_url}</p>}
        {opp.application_email && <p className="text-sm text-gray-700 mt-1">E-mail: {opp.application_email}</p>}
        {opp.application_instructions_hu && (
          <p className="text-sm text-gray-700 mt-1 whitespace-pre-wrap">{opp.application_instructions_hu}</p>
        )}
      </section>

      {/* Érvényesség */}
      {(opp.valid_from || opp.valid_until) && (
        <section className="mb-5">
          <h2 className="text-xs font-medium text-gray-500 uppercase tracking-wide mb-1">Érvényesség</h2>
          {opp.valid_from  && <p className="text-sm text-gray-700">Kezdete: {opp.valid_from}</p>}
          {opp.valid_until && <p className="text-sm text-gray-700">Határidő: {opp.valid_until}</p>}
        </section>
      )}

      {/* Actions */}
      <div className="pt-4 flex flex-wrap gap-3 border-t border-gray-200">
        {opp.status !== 'closed' && approved && (
          <Link href={`${self}/szerkesztes`}
            className="px-4 py-2 border border-gray-300 text-gray-800 text-sm font-medium rounded hover:bg-gray-50">
            Módosítás
          </Link>
        )}

        {opp.status === 'active' && approved && (
          <form action={async () => {
            'use server'
            const r = await pauseJobOpportunity(params.id)
            redirect(`${self}?${r.ok ? 'ok' : 'hiba'}=szunetel`)
          }}>
            <button type="submit" className="px-4 py-2 border border-gray-400 text-gray-800 text-sm font-medium rounded hover:bg-gray-50">
              Szüneteltetés
            </button>
          </form>
        )}

        {opp.status === 'draft' && approved && (
          <form action={async () => {
            'use server'
            const r = await activateJobOpportunity(params.id)
            redirect(`${self}?${r.ok ? 'ok' : 'hiba'}=aktiv`)
          }}>
            <button
              type="submit"
              className="px-4 py-2 bg-teal-700 text-white text-sm font-medium rounded hover:bg-teal-800"
            >
              Aktiválás (nyilvánosra)
            </button>
          </form>
        )}

        {opp.status === 'active' && approved && (
          <form action={async () => {
            'use server'
            const r = await closeJobOpportunity(params.id)
            redirect(`${self}?${r.ok ? 'ok' : 'hiba'}=lezar`)
          }}>
            <ConfirmSubmitButton
              message="Biztosan lezárod ezt a lehetőséget? Ez nem vonható vissza."
              className="px-4 py-2 border border-red-300 text-red-600 text-sm font-medium rounded hover:bg-red-50"
            >
              Lehetőség lezárása
            </ConfirmSubmitButton>
          </form>
        )}

        {opp.status === 'active' && (
          <Link
            href={`/vedett-karrier/lehetosegek/${opp.id}`}
            target="_blank"
            className="px-4 py-2 border border-gray-300 text-gray-700 text-sm font-medium rounded hover:bg-gray-50"
          >
            Nyilvános nézet ↗
          </Link>
        )}
      </div>

      {opp.status === 'closed' && (
        <p className="mt-4 text-sm text-gray-500">Ez a lehetőség lezárt – nyilvánosan nem látható.</p>
      )}
    </div>
  )
}
