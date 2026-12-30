/**
 * Védett Karrier – F12: szervezeti profil szerkesztése (jóváhagyott munkáltató)
 *
 * Auth kötelező; csak a saját munkáltatói fiók (RLS). Felfüggesztett, függő vagy elutasított fióknál nincs űrlap
 * (a DB is elutasítja). A név és a weboldal módosítása adminisztrátori ellenőrzési kérelem; a kapcsolattartó e-mail azonnali.
 * A módosítások naplója a tulajdonosnak is látható (átláthatóság).
 */

import { redirect } from 'next/navigation'
import Link from 'next/link'
import { createClient } from '../../../../lib/supabase/server'
import { getEmployerByUserId } from '../../../../lib/vedett-karrier/employer/data'
import { getPendingProfileRequest, getProfileEvents } from '../../../../lib/vedett-karrier/employer/profile-data'
import { profileEditBlock, PROFILE_EVENT_LABEL_HU, PROFILE_FIELD_LABEL_HU, PROFILE_WITHDRAW_REASON_HU, type ProfileField } from '../../../../lib/vedett-karrier/employer/profile'
import VkEmployerProfileForm from '../../../../components/vedett-karrier/employer/VkEmployerProfileForm'
import VkEmployerStatusBadge from '../../../../components/vedett-karrier/employer/VkEmployerStatusBadge'

export const dynamic = 'force-dynamic'
export const metadata = { title: 'Szervezeti adatok – Védett Karrier', robots: { index: false, follow: false } }

const fmt = (iso: string) => new Date(iso).toLocaleString('hu-HU', { timeZone: 'Europe/Budapest', dateStyle: 'short', timeStyle: 'short' })

const BLOCK_TEXT: Record<string, string> = {
  suspended: 'A munkáltatói fiók fel van függesztve: a felfüggesztés idején a szervezeti adatok nem módosíthatók.',
  pending: 'A fiók jóváhagyásra vár. Jóváhagyás előtt az adatokat az adminisztrátor a regisztráció alapján bírálja el.',
  rejected: 'A regisztrációt nem hagytuk jóvá. Az adatokat a javítás és újrabeküldés során módosíthatod.',
  unknown: 'A szervezeti adatok most nem módosíthatók.',
}

export default async function VkEmployerProfilePage() {
  const supabase = await createClient()
  const { data: { user } } = await supabase.auth.getUser()
  if (!user) redirect('/belepes?next=/vedett-karrier/munkaltato/profil')

  const employer = await getEmployerByUserId(user.id)
  if (!employer) redirect('/vedett-karrier/munkaltato')

  const block = profileEditBlock(employer.status)
  const [pending, events] = await Promise.all([getPendingProfileRequest(employer.id), getProfileEvents(employer.id)])

  return (
    <div className="min-h-screen bg-gray-50">
      <div className="max-w-2xl mx-auto px-4 py-8 sm:py-12 space-y-6">
        <div>
          <p className="text-xs text-gray-600 uppercase tracking-wide mb-1">Védett Karrier – Munkáltatói felület</p>
          <h1 className="text-xl font-bold text-gray-900">Szervezeti adatok</h1>
          <p className="text-sm text-gray-700 mt-2 flex flex-wrap items-center gap-2">Státusz: <VkEmployerStatusBadge status={employer.status} /></p>
        </div>

        <section className="rounded-xl border border-gray-200 bg-white px-5 py-4" aria-labelledby="vk-profile-current-heading" data-testid="vk-org-profile-current">
          <h2 id="vk-profile-current-heading" className="text-sm font-bold text-gray-800 mb-2">Jelenleg érvényes adatok</h2>
          <dl className="grid grid-cols-1 gap-x-4 gap-y-1 text-sm sm:grid-cols-[12rem_1fr]">
            <dt className="text-gray-700">Szervezet neve</dt><dd className="text-gray-900 break-words">{employer.organization_name}</dd>
            <dt className="text-gray-700">Kapcsolattartó (nem nyilvános)</dt><dd className="text-gray-900 break-all">{employer.contact_email}</dd>
            <dt className="text-gray-700">Weboldal</dt><dd className="text-gray-900 break-all">{employer.website_url ?? '–'}</dd>
          </dl>
        </section>

        {pending && (
          <section className="rounded-xl border border-amber-300 bg-amber-50 px-5 py-4" aria-labelledby="vk-profile-pending-heading" data-testid="vk-org-profile-pending">
            <h2 id="vk-profile-pending-heading" className="text-sm font-bold text-amber-900">Adminisztrátori ellenőrzésre vár</h2>
            <p className="text-sm text-amber-900 mt-1">Beküldve: {fmt(pending.created_at)}. Jóváhagyásig a fenti adatok érvényesek.</p>
            <dl className="mt-2 grid grid-cols-1 gap-x-4 gap-y-1 text-sm sm:grid-cols-[12rem_1fr]">
              <dt className="text-amber-900">Javasolt név</dt><dd className="text-gray-900 break-words">{pending.proposed_organization_name}</dd>
              <dt className="text-amber-900">Javasolt weboldal</dt><dd className="text-gray-900 break-all">{pending.proposed_website_url ?? '–'}</dd>
            </dl>
          </section>
        )}

        {block ? (
          <p className="rounded-xl border border-amber-300 bg-amber-50 px-5 py-4 text-sm font-semibold text-amber-900" role="status" data-testid="vk-org-profile-blocked">
            {BLOCK_TEXT[block]}
          </p>
        ) : (
          <VkEmployerProfileForm
            current={{ organization_name: employer.organization_name, contact_email: employer.contact_email, website_url: employer.website_url }}
            pending={pending ? { organization_name: pending.proposed_organization_name, website_url: pending.proposed_website_url } : null}
          />
        )}

        <section aria-labelledby="vk-profile-history-heading" className="rounded-xl border border-gray-200 bg-white px-5 py-4" data-testid="vk-org-profile-history">
          <h2 id="vk-profile-history-heading" className="text-sm font-bold text-gray-800 mb-2">Módosítások naplója ({events.length})</h2>
          {events.length === 0 ? <p className="text-sm text-gray-700">Még nincs módosítás.</p> : (
            <ol className="space-y-2 text-sm">
              {events.map(ev => (
                <li key={ev.id} className="break-words text-gray-900">
                  <time dateTime={ev.created_at}>{fmt(ev.created_at)}</time> · {PROFILE_EVENT_LABEL_HU[ev.event] ?? ev.event} ({ev.actor_kind === 'admin' ? 'adminisztrátor' : 'munkáltató'})
                  {ev.changed_fields.length > 0 && (
                    <span className="block text-xs text-gray-700">
                      {ev.changed_fields.map(f => `${PROFILE_FIELD_LABEL_HU[f as ProfileField] ?? f}: ${ev.old_values[f] ?? '–'} → ${ev.new_values[f] ?? '–'}`).join(' · ')}
                    </span>
                  )}
                  {ev.reason && <span className="block text-xs text-gray-700">Indoklás: {PROFILE_WITHDRAW_REASON_HU[ev.reason] ?? ev.reason}</span>}
                </li>
              ))}
            </ol>
          )}
        </section>

        <p className="text-sm"><Link href="/vedett-karrier/munkaltato" className="underline text-blue-700 inline-flex min-h-[24px] items-center">← Vissza a munkáltatói felületre</Link></p>
      </div>
    </div>
  )
}
