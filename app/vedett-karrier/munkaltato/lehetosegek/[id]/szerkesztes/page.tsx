/**
 * Védett Karrier – álláslehetőség módosítása (F12).
 * Csak a saját, nem lezárt lehetőség, jóváhagyott munkáltatói fiókkal (a szerveroldali művelet és az RLS is ellenőrzi).
 * Idegen vagy nem létező azonosító: 404 (URL-manipuláció).
 */
import { redirect, notFound } from 'next/navigation'
import Link from 'next/link'
import { createClient } from '../../../../../../lib/supabase/server'
import { getEmployerByUserId, isEmployerApproved, getJobRoleByIdForEmployer } from '../../../../../../lib/vedett-karrier/employer/data'
import { getOpportunityByIdForEmployer } from '../../../../../../lib/vedett-karrier/opportunity/data'
import { updateJobOpportunity } from '../../../../../../lib/vedett-karrier/opportunity/actions'
import { buildLoginRedirect } from '../../../../../../lib/vedett-karrier/returnTo'
import OpportunityFormShell from '../../../../../../components/vedett-karrier/employer/OpportunityFormShell'
import OpportunityFields, { opportunityInputFromForm } from '../../../../../../components/vedett-karrier/employer/OpportunityFields'

export const metadata = { title: 'Lehetőség módosítása – Védett Karrier' }

interface Props { params: Promise<{ id: string }> }

export default async function EditOpportunityPage(props: Props) {
  const { id } = await props.params
  const supabase = await createClient()
  const { data: { user } } = await supabase.auth.getUser()
  if (!user) redirect(buildLoginRedirect(`/vedett-karrier/munkaltato/lehetosegek/${id}/szerkesztes`))

  const employer = await getEmployerByUserId(user.id).catch(() => null)
  if (!employer) notFound()
  const opp = await getOpportunityByIdForEmployer(id, employer.id).catch(() => null)
  if (!opp) notFound()

  if (!isEmployerApproved(employer) || opp.status === 'closed') {
    return (
      <div className="max-w-xl mx-auto px-4 py-12">
        <h1 className="text-xl font-semibold text-gray-900 mb-2">A lehetőség nem módosítható</h1>
        <p className="text-sm text-gray-700" role="status">
          {opp.status === 'closed' ? 'Lezárt lehetőség nem módosítható.' : 'Csak jóváhagyott munkáltatói fiókkal lehet módosítani.'}
        </p>
        <Link href={`/vedett-karrier/munkaltato/lehetosegek/${id}`} className="mt-4 inline-flex min-h-[24px] items-center text-sm text-blue-700 hover:underline">← Vissza a lehetőséghez</Link>
      </div>
    )
  }
  const role = await getJobRoleByIdForEmployer(opp.job_role_id, employer.id).catch(() => null)

  return (
    <div className="max-w-2xl mx-auto px-4 py-10">
      <Link href={`/vedett-karrier/munkaltato/lehetosegek/${id}`} className="text-sm text-blue-700 hover:underline mb-6 inline-flex min-h-[24px] items-center">
        ← Vissza a lehetőséghez
      </Link>
      <h1 className="text-2xl font-semibold text-gray-900 mb-1">Lehetőség módosítása</h1>
      <p className="text-sm text-gray-600 mb-6">
        {opp.status === 'active' ? 'A lehetőség aktív: a mentett módosítások azonnal nyilvánosak.' : 'A lehetőség most nem nyilvános.'}
      </p>
      <OpportunityFormShell
        submitLabel="Módosítások mentése"
        action={async (_prev: { error: string } | null, formData: FormData) => {
          'use server'
          const result = await updateJobOpportunity(id, opportunityInputFromForm(formData))
          if (result.ok) redirect(`/vedett-karrier/munkaltato/lehetosegek/${id}?ok=mentve`)
          return { error: result.error ?? 'Ismeretlen hiba.' }
        }}
      >
        <OpportunityFields roleTitle={role?.title_hu ?? ''} d={opp} />
      </OpportunityFormShell>
    </div>
  )
}
