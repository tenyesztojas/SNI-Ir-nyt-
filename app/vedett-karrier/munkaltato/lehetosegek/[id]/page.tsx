/**
 * Védett Karrier – Employer lehetőség kezelése (Sprint 6; W4/F35: teljes közzétételi életciklus).
 *
 * Csak a tulajdonos munkáltató láthatja a saját lehetőségét (bármely állapotban); idegen / nem létező → 404.
 * Állapotok (lib/vedett-karrier/employer/opportunity-lifecycle.ts): piszkozat, szüneteltetve, közzétéve,
 * visszaküldve javításra (moderátori indoklással), moderációra vár, archivált.
 * Műveletek: módosítás, előnézet, közzététel (draft → active), szüneteltetés, újraküldés moderációra, archiválás (→ closed).
 * Minden műveletet a szerver és az adatbázis (RLS, zárolási trigger, SECURITY DEFINER függvény) is ellenőriz.
 */

import { redirect, notFound } from 'next/navigation'
import Link from 'next/link'
import { createClient } from '../../../../../lib/supabase/server'
import { getEmployerByUserId, isEmployerApproved, getJobRoleByIdForEmployer } from '../../../../../lib/vedett-karrier/employer/data'
import { getOpportunityByIdForEmployer } from '../../../../../lib/vedett-karrier/opportunity/data'
import { activateJobOpportunity, closeJobOpportunity } from '../../../../../lib/vedett-karrier/opportunity/actions'
import { pauseJobOpportunity } from '../../../../../lib/vedett-karrier/employer/actions'
import { getModerationState, getModerationHistory } from '../../../../../lib/vedett-karrier/employer/moderation'
import { requestModerationReview } from '../../../../../lib/vedett-karrier/employer/moderation-actions'
import {
  opportunityLifecycle, allowedOpportunityActions, publishBlockReason, OPPORTUNITY_LIFECYCLE_HU, MODERATION_EVENT_HU, MODERATION_REVIEW_NOTE_MAX,
} from '../../../../../lib/vedett-karrier/employer/opportunity-lifecycle'
import { buildLoginRedirect } from '../../../../../lib/vedett-karrier/returnTo'
import { ConfirmSubmitButton } from '@/components/vedett-karrier/employer/ConfirmSubmitButton'
import VkLifecycleBadge from '@/components/vedett-karrier/employer/VkLifecycleBadge'

interface Props {
  params: Promise<{ id: string }>
  searchParams?: Promise<{ ok?: string; hiba?: string }>
}

// F12/W4: a műveletek eredménye látható visszajelzést ad – csak rögzített kódok (az URL-ből nem jelenik meg tetszőleges szöveg)
const OK_HU: Record<string, string> = {
  aktiv: 'A lehetőség aktív és nyilvános.',
  szunetel: 'A lehetőség szüneteltetve – most nem nyilvános. Bármikor újra aktiválhatod.',
  lezar: 'A lehetőség lezárva (archiválva). Nyilvánosan nem látható, és már nem módosítható.',
  mentve: 'A módosítások mentve.',
  ujrakuldve: 'Újraküldted moderációra. Most nincs teendőd – a döntésről itt értesülsz.',
}
const ERR_HU: Record<string, string> = {
  aktiv: 'Az aktiválás nem sikerült. A lehetőség csak aktív munkakörhöz, jóváhagyott munkáltatói fiókkal és moderálási zárolás nélkül aktiválható.',
  szunetel: 'A szüneteltetés nem sikerült.',
  lezar: 'A lezárás (archiválás) nem sikerült.',
  ujrakuld: 'Az újraküldés nem sikerült. Ellenőrizd, hogy a lehetőség valóban vissza van-e küldve, és a megjegyzés legfeljebb 500 karakter.',
}

const METHOD_LABELS: Record<string, string> = {
  EXTERNAL_URL:         'Külső URL',
  EMAIL:                'E-mail',
  CONTACT_INSTRUCTIONS: 'Útmutató',
}

const fmt = (v: string) => new Date(v).toLocaleString('hu-HU', { timeZone: 'Europe/Budapest' })
const btn = 'inline-flex min-h-[44px] items-center rounded px-4 text-sm font-medium'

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

  const [role, mod, history, roleMod] = await Promise.all([
    getJobRoleByIdForEmployer(opp.job_role_id, employer.id).catch(() => null),
    getModerationState('opportunity', opp.id),
    getModerationHistory('opportunity', opp.id).catch(() => []),
    getModerationState('job_role', opp.job_role_id).catch(() => null),
  ])
  const approved = isEmployerApproved(employer)
  const lc = opportunityLifecycle(opp, mod)
  const ctx = { employerApproved: approved, roleActive: role?.status === 'active', roleHeld: !!roleMod }
  const actions = new Set(allowedOpportunityActions(lc, ctx))
  const blockHint = (lc === 'draft' || lc === 'paused') ? publishBlockReason(lc, ctx) : null
  const self = `/vedett-karrier/munkaltato/lehetosegek/${params.id}`
  const info = OPPORTUNITY_LIFECYCLE_HU[lc]

  return (
    <div className="max-w-2xl mx-auto px-4 py-10">
      <nav className="mb-6 flex flex-wrap gap-4 text-sm" aria-label="Vissza">
        <Link href={`/vedett-karrier/munkaltato/munkakorok/${opp.job_role_id}`} className="inline-flex min-h-[24px] items-center text-blue-700 hover:underline">← Vissza a munkakörre</Link>
        <Link href="/vedett-karrier/munkaltato" className="inline-flex min-h-[24px] items-center text-blue-700 hover:underline">Munkáltatói felület</Link>
      </nav>

      {sp.ok && OK_HU[sp.ok] && <p className="mb-4 rounded-lg bg-teal-50 px-4 py-2 text-sm text-teal-900" role="status">{OK_HU[sp.ok]}</p>}
      {sp.hiba && ERR_HU[sp.hiba] && <p className="mb-4 rounded-lg bg-red-50 px-4 py-2 text-sm text-red-800" role="alert">{ERR_HU[sp.hiba]}</p>}

      <div className="flex flex-wrap items-start justify-between gap-4 mb-4">
        <h1 className="text-2xl font-semibold text-gray-900 break-words min-w-0">
          {opp.title_override_hu ?? role?.title_hu ?? '(cím nincs megadva)'}
        </h1>
        <VkLifecycleBadge state={lc} testId="vk-opp-state" />
      </div>

      {/* W4/F35: állapot, magyarázat, moderátori indoklás, újraküldés */}
      <section className="mb-6 rounded-xl border border-gray-200 bg-white p-4" aria-labelledby="vk-opp-lc-h" data-testid="vk-opp-lifecycle" data-state={lc}>
        <h2 id="vk-opp-lc-h" className="text-sm font-bold text-gray-900">Állapot: {info.label}</h2>
        <p className="mt-1 text-sm text-gray-800">{info.text}</p>
        {mod?.holdReason && (
          <div className="mt-3 rounded-lg border border-red-200 bg-red-50 p-3" data-testid="vk-opp-moderation-reason">
            <p className="text-xs font-semibold uppercase tracking-wide text-red-900">A moderátor indoklása</p>
            <p className="mt-1 text-sm text-red-950 whitespace-pre-wrap break-words">{mod.holdReason}</p>
          </div>
        )}
        {roleMod && !mod && (
          <p className="mt-2 text-sm text-amber-900" data-testid="vk-opp-role-held">A kapcsolódó munkakört a moderátor visszaküldte javításra – amíg ez fennáll, a lehetőség sem tehető közzé.</p>
        )}
        {blockHint && <p className="mt-2 text-xs text-gray-700" data-testid="vk-opp-publish-hint">Közzététel előtt: {blockHint}</p>}
        {actions.has('request_review') && (
          <form className="mt-3 space-y-2" action={async (fd: FormData) => {
            'use server'
            const note = String(fd.get('note') ?? '')
            const r = await requestModerationReview({ kind: 'opportunity', targetId: params.id, ...(note.trim() ? { note } : {}) })
            redirect(`${self}?${r.ok ? 'ok=ujrakuldve' : 'hiba=ujrakuld'}`)
          }}>
            <label htmlFor="vk-review-note" className="block text-sm font-semibold text-gray-800">Mit javítottál? (nem kötelező, a moderátor látja)</label>
            <textarea id="vk-review-note" name="note" rows={2} maxLength={MODERATION_REVIEW_NOTE_MAX} aria-describedby="vk-review-note-help"
              className="w-full rounded-lg border border-gray-300 px-3 py-2 text-sm" />
            <p id="vk-review-note-help" className="text-xs text-gray-700">Legfeljebb {MODERATION_REVIEW_NOTE_MAX} karakter. Előbb a „Módosítás” gombbal javítsd a lehetőséget.</p>
            <button type="submit" className={`${btn} bg-teal-700 text-white hover:bg-teal-800`}>Újraküldés moderációra</button>
          </form>
        )}
        {history.length > 0 && (
          <details className="mt-3 text-sm" data-testid="vk-opp-moderation-history">
            <summary className="inline-flex min-h-[44px] cursor-pointer items-center font-semibold text-gray-800">Moderációs előzmények ({history.length})</summary>
            <ol className="mt-1 space-y-2">
              {history.map(h => (
                <li key={h.id} className="rounded border border-gray-200 p-2 break-words">
                  <span className="font-medium">{MODERATION_EVENT_HU[h.event] ?? h.event}</span>
                  <span className="block text-xs text-gray-700"><time dateTime={h.created_at}>{fmt(h.created_at)}</time></span>
                  {h.reason && <span className="block text-gray-800">{h.event === 'review_requested' ? 'Megjegyzésed: ' : 'Indoklás: '}{h.reason}</span>}
                </li>
              ))}
            </ol>
          </details>
        )}
      </section>

      {/* Leírás */}
      <section className="mb-5">
        <h2 className="text-xs font-medium text-gray-700 uppercase tracking-wide mb-1">Leírás</h2>
        <p className="text-sm text-gray-800 whitespace-pre-wrap break-words">{opp.description_hu}</p>
      </section>

      {opp.requirements_hu && (
        <section className="mb-5">
          <h2 className="text-xs font-medium text-gray-700 uppercase tracking-wide mb-1">Elvárások</h2>
          <p className="text-sm text-gray-800 whitespace-pre-wrap break-words">{opp.requirements_hu}</p>
        </section>
      )}

      {/* Kapcsolatfelvétel */}
      <section className="mb-5">
        <h2 className="text-xs font-medium text-gray-700 uppercase tracking-wide mb-1">Kapcsolatfelvétel</h2>
        <p className="text-sm text-gray-700">Módszer: <strong>{METHOD_LABELS[opp.application_method] ?? opp.application_method}</strong></p>
        {opp.application_url   && <p className="text-sm text-gray-700 break-all mt-1">URL: {opp.application_url}</p>}
        {opp.application_email && <p className="text-sm text-gray-700 break-all mt-1">E-mail: {opp.application_email}</p>}
        {opp.application_instructions_hu && (
          <p className="text-sm text-gray-700 mt-1 whitespace-pre-wrap break-words">{opp.application_instructions_hu}</p>
        )}
      </section>

      {/* Érvényesség */}
      {(opp.valid_from || opp.valid_until) && (
        <section className="mb-5">
          <h2 className="text-xs font-medium text-gray-700 uppercase tracking-wide mb-1">Érvényesség</h2>
          {opp.valid_from  && <p className="text-sm text-gray-700">Kezdete: {opp.valid_from}</p>}
          {opp.valid_until && <p className="text-sm text-gray-700">Határidő: {opp.valid_until}</p>}
        </section>
      )}

      {/* Műveletek */}
      <div className="pt-4 flex flex-wrap gap-3 border-t border-gray-200" data-testid="vk-opp-actions">
        {actions.has('edit') && (
          <Link href={`${self}/szerkesztes`} className={`${btn} border border-gray-300 text-gray-800 hover:bg-gray-50`}>
            Módosítás
          </Link>
        )}

        {actions.has('preview') && (
          <Link href={`${self}/elonezet`} className={`${btn} border border-gray-300 text-gray-800 hover:bg-gray-50`}>
            Előnézet
          </Link>
        )}

        {actions.has('pause') && (
          <form action={async () => {
            'use server'
            const r = await pauseJobOpportunity(params.id)
            redirect(`${self}?${r.ok ? 'ok' : 'hiba'}=szunetel`)
          }}>
            <button type="submit" className={`${btn} border border-gray-400 text-gray-800 hover:bg-gray-50`}>
              Szüneteltetés
            </button>
          </form>
        )}

        {actions.has('publish') && (
          <form action={async () => {
            'use server'
            const r = await activateJobOpportunity(params.id)
            redirect(`${self}?${r.ok ? 'ok' : 'hiba'}=aktiv`)
          }}>
            <button type="submit" className={`${btn} bg-teal-700 text-white hover:bg-teal-800`}>
              Aktiválás (nyilvánosra)
            </button>
          </form>
        )}

        {actions.has('archive') && (
          <form action={async () => {
            'use server'
            const r = await closeJobOpportunity(params.id)
            redirect(`${self}?${r.ok ? 'ok' : 'hiba'}=lezar`)
          }}>
            <ConfirmSubmitButton
              message="Biztosan lezárod (archiválod) ezt a lehetőséget? Ez nem vonható vissza: nyilvánosan nem lesz látható, és nem módosítható."
              className={`${btn} border border-red-300 text-red-700 hover:bg-red-50`}
            >
              Lehetőség lezárása (archiválás)
            </ConfirmSubmitButton>
          </form>
        )}

        {lc === 'published' && (
          <Link href={`/vedett-karrier/lehetosegek/${opp.id}`} target="_blank"
            className={`${btn} border border-gray-300 text-gray-700 hover:bg-gray-50`}>
            Nyilvános nézet ↗
          </Link>
        )}
      </div>

      {lc === 'archived' && (
        <p className="mt-4 text-sm text-gray-700">Ez a lehetőség lezárt (archivált) – nyilvánosan nem látható.</p>
      )}
    </div>
  )
}
