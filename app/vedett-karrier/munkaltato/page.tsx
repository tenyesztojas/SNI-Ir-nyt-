/**
 * Védett Karrier – Munkáltatói Dashboard
 * Sprint 4
 *
 * Auth-only: employer kell.
 * Főoldal: MUNKAKÖREIM + „Új munkakör feltérképezése" CTA.
 * NEM: „Álláshirdetés feladása", „Pozíció meghirdetése".
 */

import { redirect } from 'next/navigation'
import Link from 'next/link'
import { createClient } from '../../../lib/supabase/server'
import { getEmployerByUserId, getJobRolesByEmployerId, getWorkplacesByEmployerId, getOpportunitiesOverviewForEmployer } from '../../../lib/vedett-karrier/employer/data'
import { getAllJobFamilies } from '../../../lib/vedett-karrier/families/data'
import { getModerationStates } from '../../../lib/vedett-karrier/employer/moderation'
import { opportunityLifecycle } from '../../../lib/vedett-karrier/employer/opportunity-lifecycle'
import VkLifecycleBadge from '../../../components/vedett-karrier/employer/VkLifecycleBadge'
import { isEmployerApproved } from '../../../lib/vedett-karrier/employer/status'
import { getPendingProfileRequest } from '../../../lib/vedett-karrier/employer/profile-data'
import { EMPLOYER_REGISTRATION_CLOSED_MESSAGE, isEmployerRegistrationOpen } from '../../../lib/vedett-karrier/employer/registration-gate'
import VkEmployerStatusBadge from '../../../components/vedett-karrier/employer/VkEmployerStatusBadge'
import JobRoleCard from '../../../components/vedett-karrier/employer/JobRoleCard'
import VkWorkplaceForm from '../../../components/vedett-karrier/employer/VkWorkplaceForm'

export const metadata = { title: 'Munkáltatói felület – Védett Karrier' }

export default async function EmployerDashboardPage() {
  const supabase = await createClient()
  const { data: { user } } = await supabase.auth.getUser()
  if (!user) redirect('/belepes?next=/vedett-karrier/munkaltato')

  const employer = await getEmployerByUserId(user.id)
  if (!employer) {
    return (
      <div className="min-h-screen bg-gray-50">
        <div className="max-w-2xl mx-auto px-4 py-16 text-center">
          <h1 className="text-xl font-bold text-gray-800 mb-4">Nincs munkáltatói fiók</h1>
          <p className="text-sm text-gray-600 mb-6">
            A Védett Karrier munkáltatói felületéhez jóváhagyott munkáltatói fiók szükséges.
            A regisztrációt egy adminisztrátor bírálja el.
          </p>
          {isEmployerRegistrationOpen() ? (
            <Link
              href="/vedett-karrier/munkaltato/regisztracio"
              className="inline-flex min-h-[44px] items-center rounded-full bg-sni-brand-teal px-6 py-3 text-sm font-semibold text-gray-900 hover:opacity-90"
            >
              Munkáltatói regisztráció
            </Link>
          ) : (
            <p className="text-sm font-semibold text-gray-700" role="status">{EMPLOYER_REGISTRATION_CLOSED_MESSAGE}</p>
          )}
        </div>
      </div>
    )
  }

  const isPending = employer.status === 'pending'
  const isRejected = employer.status === 'rejected'
  const isSuspended = employer.status === 'suspended'
  const isApproved = isEmployerApproved(employer)

  const [roles, workplaces, pendingProfileRequest, opps, families] = await Promise.all([
    isApproved ? getJobRolesByEmployerId(employer.id) : Promise.resolve([]),
    isApproved ? getWorkplacesByEmployerId(employer.id) : Promise.resolve([]),
    getPendingProfileRequest(employer.id),
    isApproved ? getOpportunitiesOverviewForEmployer(employer.id).catch(() => []) : Promise.resolve([]),
    isApproved ? getAllJobFamilies().catch(() => []) : Promise.resolve([]),
  ])
  const oppMods = opps.length ? await getModerationStates('opportunity', opps.map(o => o.id)).catch(() => new Map()) : new Map()
  const familyNames = Object.fromEntries(families.map(f => [f.slug, f.name_hu]))
  const roleTitle = new Map(roles.map(r => [r.id, r.title_hu]))

  const workplaceMap = new Map(workplaces.map(w => [w.id, w]))

  return (
    <div className="min-h-screen bg-gray-50">
      <div className="max-w-4xl mx-auto px-4 py-8">

        {/* Header */}
        <div className="mb-8">
          <p className="text-xs text-gray-500 uppercase tracking-wide mb-1">Védett Karrier – Munkáltatói felület</p>
          <h1 className="text-2xl font-bold text-gray-900">{employer.organization_name}</h1>
          <p className="text-sm text-gray-500 mt-2 flex items-center gap-2">
            Státusz: <VkEmployerStatusBadge status={employer.status} />
          </p>
        </div>

        {/* F12: szervezeti profil – a regisztrációkor megadott adatok (a kapcsolattartói cím nem nyilvános) */}
        <section className="mb-8 rounded-xl border border-gray-200 bg-white px-5 py-4" aria-labelledby="vk-org-profile-heading" data-testid="vk-org-profile">
          <h2 id="vk-org-profile-heading" className="text-sm font-bold text-gray-800 mb-2">Szervezeti profil</h2>
          <dl className="grid grid-cols-1 gap-x-4 gap-y-1 text-sm sm:grid-cols-[12rem_1fr]">
            <dt className="text-gray-600">Szervezet neve</dt><dd className="text-gray-900 break-words">{employer.organization_name}</dd>
            <dt className="text-gray-600">Kapcsolattartó (nem nyilvános)</dt><dd className="text-gray-900 break-all">{employer.contact_email}</dd>
            <dt className="text-gray-600">Weboldal</dt><dd className="text-gray-900 break-all">{employer.website_url ?? '–'}</dd>
          </dl>
          {pendingProfileRequest && (
            <p className="mt-2 text-xs font-semibold text-amber-900" data-testid="vk-org-profile-pending-note">
              A szervezet nevének / weboldalának módosítása adminisztrátori ellenőrzésre vár.
            </p>
          )}
          <p className="mt-2 text-xs text-gray-600">
            {isRejected ? 'Az adatokat a javítás és újrabeküldés során módosíthatod.'
              : isApproved ? 'A kapcsolattartó e-mail-cím azonnal módosítható; a név és a weboldal módosítását adminisztrátor ellenőrzi.'
              : isSuspended ? 'A felfüggesztés idején a szervezeti adatok nem módosíthatók.'
              : 'Jóváhagyás után a szervezeti adatokat itt módosíthatod.'}
          </p>
          {isApproved && (
            <Link href="/vedett-karrier/munkaltato/profil" className="mt-2 inline-flex min-h-[24px] items-center text-sm font-semibold text-blue-700 underline">
              Szervezeti adatok szerkesztése
            </Link>
          )}
        </section>

        {/* Pending state */}
        {isPending && (
          <div className="rounded-xl border border-amber-200 bg-amber-50 px-5 py-4 mb-8">
            <p className="text-sm font-semibold text-amber-800">A munkáltatói fiókod jóváhagyásra vár.</p>
            <p className="text-sm text-amber-700 mt-1">
              Most nincs teendőd. Amint az adminisztrátor jóváhagyja, elkezdheted a munkakörök feltérképezését.
              Ha kérdésünk van, a megadott kapcsolattartói címen keresünk.
            </p>
          </div>
        )}

        {isRejected && (
          <div className="rounded-xl border border-red-200 bg-red-50 px-5 py-4 mb-8">
            <p className="text-sm font-semibold text-red-800">A munkáltatói regisztrációt nem hagytuk jóvá.</p>
            {employer.status_reason && (
              <p className="text-sm text-red-700 mt-1">Indoklás: {employer.status_reason}</p>
            )}
            <Link
              href="/vedett-karrier/munkaltato/regisztracio"
              className="mt-3 inline-flex min-h-[24px] items-center text-sm font-semibold text-red-800 underline"
            >
              Adatok javítása és újrabeküldése
            </Link>
          </div>
        )}

        {isSuspended && (
          <div className="rounded-xl border border-amber-200 bg-amber-50 px-5 py-4 mb-8">
            <p className="text-sm font-semibold text-amber-800">A munkáltatói fiók fel van függesztve.</p>
            {employer.status_reason && (
              <p className="text-sm text-amber-700 mt-1">Indoklás: {employer.status_reason}</p>
            )}
            <p className="text-sm text-amber-700 mt-1">
              A felfüggesztés idején a munkakörök és lehetőségek nem láthatók nyilvánosan, és nem módosíthatók.
            </p>
          </div>
        )}

        {isApproved && (
          <>
            {/* Telephelyek – a munkakör-varázsló ezek közül választ */}
            <section className="mb-10" aria-labelledby="vk-workplaces-heading">
              <h2 id="vk-workplaces-heading" className="text-lg font-bold text-gray-800 mb-3">Telephelyeim</h2>
              {workplaces.length === 0 ? (
                <p className="text-sm text-gray-600 mb-4">
                  Még nincs telephely. Munkakör feltérképezése előtt vegyél fel legalább egyet.
                </p>
              ) : (
                <ul className="mb-4 space-y-1 text-sm text-gray-700">
                  {workplaces.map(w => (
                    <li key={w.id}>{w.name_hu}{w.city ? ` – ${w.city}` : ''}</li>
                  ))}
                </ul>
              )}
              <VkWorkplaceForm />
            </section>

            {/* CTA */}
            <div className="flex flex-wrap items-center justify-between gap-3 mb-6">
              <h2 className="text-lg font-bold text-gray-800">Munkaköreim</h2>
              <Link
                href="/vedett-karrier/munkaltato/munkakorok/new"
                className="inline-flex min-h-[44px] items-center rounded-full bg-sni-brand-teal px-5 py-2 text-sm font-semibold text-gray-900 hover:opacity-90"
              >
                + Új munkakör feltérképezése
              </Link>
            </div>

            {roles.length === 0 ? (
              <div className="rounded-xl border border-dashed border-gray-300 bg-white p-10 text-center">
                <p className="text-sm font-semibold text-gray-600 mb-2">Még nincs feltérképezett munkakör.</p>
                <p className="text-xs text-gray-500 mb-6">
                  A Védett Karrier rendszerében a munkáltató elsőként a munkakört térképezi fel –
                  nem hirdetést ad fel.
                </p>
                <Link
                  href="/vedett-karrier/munkaltato/munkakorok/new"
                  className="inline-flex min-h-[44px] items-center rounded-full bg-sni-brand-teal px-6 py-2.5 text-sm font-semibold text-gray-900 hover:opacity-90"
                >
                  Munkakör feltérképezése
                </Link>
              </div>
            ) : (
              <div className="grid gap-4 sm:grid-cols-2">
                {roles.map(role => (
                  <JobRoleCard
                    key={role.id}
                    role={role}
                    workplace={role.workplace_id ? (workplaceMap.get(role.workplace_id) ?? null) : null}
                    familyNames={familyNames}
                  />
                ))}
              </div>
            )}

            {/* W4/F35: lehetőségek állapota egy helyen (piszkozat, közzétéve, visszaküldve, moderációra vár, archivált) */}
            <section className="mt-10" aria-labelledby="vk-opps-heading" data-testid="vk-employer-opps">
              <h2 id="vk-opps-heading" className="text-lg font-bold text-gray-800 mb-1">Lehetőségeim</h2>
              <p className="text-xs text-gray-700 mb-3">Új lehetőséget egy aktív munkakör oldaláról hozhatsz létre.</p>
              {opps.length === 0 ? (
                <p className="text-sm text-gray-600">Még nincs lehetőség.</p>
              ) : (
                <ul className="divide-y divide-gray-100 rounded-xl border border-gray-200 bg-white">
                  {opps.map(o => (
                    <li key={o.id} className="flex flex-wrap items-center justify-between gap-2 px-4 py-2" data-testid={`vk-employer-opp-${o.id}`}>
                      <Link href={`/vedett-karrier/munkaltato/lehetosegek/${o.id}`} className="inline-flex min-h-[44px] min-w-0 items-center break-words text-sm text-teal-800 underline">
                        {o.title_override_hu ?? roleTitle.get(o.job_role_id) ?? 'Lehetőség'}
                      </Link>
                      <VkLifecycleBadge state={opportunityLifecycle(o, oppMods.get(o.id) ?? null)} />
                    </li>
                  ))}
                </ul>
              )}
            </section>
          </>
        )}
      </div>
    </div>
  )
}
