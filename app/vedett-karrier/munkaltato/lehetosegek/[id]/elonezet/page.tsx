/**
 * Védett Karrier – W4/F35: álláslehetőség előnézete a munkáltatónak (közzététel előtt is).
 * Csak a tulajdonos látja (idegen / nem létező → 404; anon → bejelentkezés). Nem nyilvános oldal (noindex).
 * A nyilvános részletes oldal fő tartalmát mutatja (cím, munkakör, érvényesség, leírás, elvárások, kapcsolatfelvétel);
 * a kapcsolattartó személy neve – ahogy a nyilvános oldalon sem – itt sem jelenik meg.
 */
import { redirect, notFound } from 'next/navigation'
import Link from 'next/link'
import { createClient } from '../../../../../../lib/supabase/server'
import { getEmployerByUserId, getJobRoleByIdForEmployer } from '../../../../../../lib/vedett-karrier/employer/data'
import { getOpportunityByIdForEmployer } from '../../../../../../lib/vedett-karrier/opportunity/data'
import { getModerationState } from '../../../../../../lib/vedett-karrier/employer/moderation'
import { opportunityLifecycle, OPPORTUNITY_LIFECYCLE_HU } from '../../../../../../lib/vedett-karrier/employer/opportunity-lifecycle'
import { buildLoginRedirect } from '../../../../../../lib/vedett-karrier/returnTo'
import VkLifecycleBadge from '@/components/vedett-karrier/employer/VkLifecycleBadge'

export const metadata = { title: 'Lehetőség előnézete – Védett Karrier', robots: { index: false, follow: false } }

export default async function OpportunityPreviewPage(props: { params: Promise<{ id: string }> }) {
  const { id } = await props.params
  const supabase = await createClient()
  const { data: { user } } = await supabase.auth.getUser()
  if (!user) redirect(buildLoginRedirect(`/vedett-karrier/munkaltato/lehetosegek/${id}/elonezet`))
  const employer = await getEmployerByUserId(user.id).catch(() => null)
  if (!employer) notFound()
  const opp = await getOpportunityByIdForEmployer(id, employer.id).catch(() => null)
  if (!opp) notFound()
  const [role, mod] = await Promise.all([getJobRoleByIdForEmployer(opp.job_role_id, employer.id).catch(() => null), getModerationState('opportunity', opp.id).catch(() => null)])
  const lc = opportunityLifecycle(opp, mod)
  const title = opp.title_override_hu ?? role?.title_hu ?? 'Munkalehetőség'

  return (
    <div className="max-w-2xl mx-auto px-4 py-10">
      <div className="mb-6 rounded-xl border border-gray-300 bg-white px-4 py-3" role="note" data-testid="vk-opp-preview-note">
        <p className="text-sm font-semibold text-gray-900">Előnézet: így látják az álláskeresők a lehetőséget.</p>
        <p className="mt-1 text-sm text-gray-800">
          Jelenlegi állapot: <VkLifecycleBadge state={lc} /> {lc === 'published' ? 'A lehetőség most nyilvános.' : 'A lehetőség most NEM nyilvános – ezt az oldalt csak te látod.'}
        </p>
        <p className="mt-1 text-xs text-gray-700">{OPPORTUNITY_LIFECYCLE_HU[lc].text}</p>
        <Link href={`/vedett-karrier/munkaltato/lehetosegek/${opp.id}`} className="mt-2 inline-flex min-h-[44px] items-center text-sm font-semibold text-teal-800 underline">
          ← Vissza a lehetőség kezeléséhez
        </Link>
      </div>

      <article aria-labelledby="vk-prev-title" data-testid="vk-opp-preview">
        <h1 id="vk-prev-title" className="text-2xl font-semibold text-gray-900 mb-1 break-words">{title}</h1>
        <div className="flex flex-wrap gap-4 text-sm text-gray-700 mb-6">
          <span className="break-words">Munkáltató: <strong className="text-gray-900">{employer.organization_name}</strong></span>
          {role && <span className="break-words">Munkakör: <strong className="text-gray-900">{role.title_hu}</strong></span>}
          {opp.valid_from && <span>Elérhető: <strong className="text-gray-900">{opp.valid_from}</strong></span>}
          {opp.valid_until && <span>Határidő: <strong className="text-gray-900">{opp.valid_until}</strong></span>}
        </div>
        <section>
          <h2 className="text-sm font-medium text-gray-700 mb-2">A lehetőségről</h2>
          <p className="text-sm text-gray-800 whitespace-pre-wrap break-words">{opp.description_hu}</p>
        </section>
        {opp.requirements_hu && (
          <section className="mt-6">
            <h2 className="text-sm font-medium text-gray-700 mb-2">Elvárások / megjegyzések</h2>
            <p className="text-sm text-gray-800 whitespace-pre-wrap break-words">{opp.requirements_hu}</p>
          </section>
        )}
        <section className="mt-6">
          <h2 className="text-sm font-medium text-gray-700 mb-2">Kapcsolatfelvétel</h2>
          {opp.application_method === 'EXTERNAL_URL' && opp.application_url ? (
            <p className="text-sm text-gray-800 break-all">Jelentkezési oldal (külső webhely): {opp.application_url}</p>
          ) : opp.application_method === 'EMAIL' && opp.application_email ? (
            <p className="text-sm text-gray-800 break-all">E-mail: {opp.application_email}</p>
          ) : opp.application_method === 'CONTACT_INSTRUCTIONS' && opp.application_instructions_hu ? (
            <p className="text-sm text-gray-800 whitespace-pre-wrap break-words">{opp.application_instructions_hu}</p>
          ) : (
            <p className="text-sm text-amber-900" data-testid="vk-opp-preview-missing-contact">A kapcsolatfelvétel módja hiányos – az álláskereső nem tudna jelentkezni. Pótold a „Módosítás” oldalon.</p>
          )}
          <p className="mt-2 text-xs text-gray-700">A Védett Karrier nem kezeli a jelentkezést: a kapcsolatfelvétel közvetlenül a munkáltatóval történik.</p>
        </section>
        <p className="mt-6 text-xs text-gray-700">A nyilvános oldalon ezen felül a munkakör környezeti adatai (Munkakör-Térkép) is megjelennek.</p>
      </article>
    </div>
  )
}
