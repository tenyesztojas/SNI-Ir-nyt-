/**
 * Védett Karrier – Új álláslehetőség létrehozása (Employer)
 * Sprint 6
 *
 * Csak jóváhagyott employer érheti el.
 * A munkakörnek aktívnak kell lennie.
 * Létrehozás után a lehetőség draft státuszban van;
 * az employer külön aktiválja.
 *
 * KRITIKUS:
 * - Nincs belső ATS / jelöltpipeline
 * - Csak külső kapcsolatfelvétel (URL / email / utasítás)
 * - Nincs jelöltszűrés, -rangsorolás, -értékelés
 */

import { redirect, notFound } from 'next/navigation'
import Link from 'next/link'
import { createClient } from '../../../../../lib/supabase/server'
import { getEmployerByUserId, isEmployerApproved, getJobRoleByIdForEmployer } from '../../../../../lib/vedett-karrier/employer/data'
import { createJobOpportunity } from '../../../../../lib/vedett-karrier/opportunity/actions'
import { buildLoginRedirect } from '../../../../../lib/vedett-karrier/returnTo'
import OpportunityFormShell from '../../../../../components/vedett-karrier/employer/OpportunityFormShell'
import OpportunityFields, { opportunityInputFromForm } from '../../../../../components/vedett-karrier/employer/OpportunityFields'

export const metadata = {
  title: 'Új álláslehetőség – Védett Karrier',
}

interface Props {
  searchParams: Promise<{ jobRoleId?: string }>
}

export default async function NewOpportunityPage(props: Props) {
  const searchParams = await props.searchParams;
  const supabase = await createClient()
  const { data: { user } } = await supabase.auth.getUser()
  if (!user) {
    // jobRoleId query paramétert is megőrizzük a return target-ben
    const base = '/vedett-karrier/munkaltato/lehetosegek/new'
    const jobRoleId = searchParams.jobRoleId
    const returnPath = jobRoleId ? `${base}?jobRoleId=${encodeURIComponent(jobRoleId)}` : base
    redirect(buildLoginRedirect(returnPath))
  }

  const employer = await getEmployerByUserId(user.id).catch(() => null)
  if (!employer || !isEmployerApproved(employer)) {
    return (
      <div className="max-w-xl mx-auto px-4 py-12">
        <p className="text-red-600">A munkáltatói profil nem jóváhagyott. Lehetőséget csak jóváhagyott munkáltató hozhat létre.</p>
        <Link href="/vedett-karrier/munkaltato" className="mt-4 inline-flex min-h-[24px] items-center text-sm text-blue-700 hover:underline">← Vissza a dashboardra</Link>
      </div>
    )
  }

  const jobRoleId = searchParams.jobRoleId
  if (!jobRoleId) notFound()

  const role = await getJobRoleByIdForEmployer(jobRoleId, employer.id).catch(() => null)
  if (!role || role.status !== 'active') {
    return (
      <div className="max-w-xl mx-auto px-4 py-12">
        <p className="text-red-600">A megadott munkakör nem található, nem a tiéd, vagy nem aktív.</p>
        <Link href="/vedett-karrier/munkaltato" className="mt-4 inline-flex min-h-[24px] items-center text-sm text-blue-700 hover:underline">← Vissza</Link>
      </div>
    )
  }

  return (
    <div className="max-w-2xl mx-auto px-4 py-10">
      <Link
        href={`/vedett-karrier/munkaltato/munkakorok/${jobRoleId}`}
        className="text-sm text-blue-700 hover:underline mb-6 inline-flex min-h-[24px] items-center"
      >
        ← Vissza a munkakörre
      </Link>

      <h1 className="text-2xl font-semibold text-gray-900 mb-1">Új álláslehetőség</h1>
      <p className="text-sm text-gray-500 mb-6">
        Munkakör: <strong className="text-gray-700">{role.title_hu}</strong>
      </p>

      <div className="mb-6 p-3 bg-amber-50 border border-amber-200 rounded text-xs text-amber-800">
        A lehetőség piszkozatként jön létre. Ellenőrzés után te aktiválod – ettől válik nyilvánosan láthatóvá.
        A Védett Karrier nem kezeli a jelölteket: a kapcsolatfelvétel külső csatornán történik.
      </div>

      <OpportunityFormShell
        submitLabel="Lehetőség mentése (piszkozatként)"
        action={async (_prev: { error: string } | null, formData: FormData) => {
          'use server'
          const result = await createJobOpportunity({ job_role_id: jobRoleId, ...opportunityInputFromForm(formData) })
          if (result.ok && result.data) {
            redirect(`/vedett-karrier/munkaltato/lehetosegek/${result.data.id}`)
          }
          return { error: result.ok ? 'Ismeretlen hiba.' : (result.error ?? 'Ismeretlen hiba.') }
        }}
      >
        <OpportunityFields roleTitle={role.title_hu} />
      </OpportunityFormShell>
    </div>
  )
}
