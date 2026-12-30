/**
 * Védett Karrier – Munkakör szerkesztése (7-lépéses wizard)
 * Sprint 4
 *
 * Server Component: betölti az adatokat, majd átadja a JobRoleWizard client komponensnek.
 * Auth: bejelentkezés + jóváhagyott employer + saját role.
 */

import { redirect, notFound } from 'next/navigation'
import Link from 'next/link'
import { createClient } from '../../../../../../lib/supabase/server'
import { getEmployerByUserId, getJobRoleByIdForEmployer, getWorkplacesByEmployerId, getEnvValuesForOwner, getEnvUnknownsByJobRoleId } from '../../../../../../lib/vedett-karrier/employer/data'
import { getAllJobFamilies } from '../../../../../../lib/vedett-karrier/families/data'
import { VKMM_SUB_DIMENSIONS } from '../../../../../../lib/vedett-karrier/seed/vkmm-seed'
import JobRoleWizard from '../../../../../../components/vedett-karrier/employer/wizard/JobRoleWizard'
import type { VkmmSubDimension } from '../../../../../../lib/vedett-karrier/types'

interface Props {
  params: Promise<{ id: string }>
}

export async function generateMetadata({ params }: Props) {
  return { title: 'Munkakör szerkesztése – Védett Karrier' }
}

export default async function JobRoleEditPage(props: Props) {
  const params = await props.params;
  const supabase = await createClient()
  const { data: { user } } = await supabase.auth.getUser()
  if (!user) redirect(`/belepes?next=/vedett-karrier/munkaltato/munkakorok/${params.id}/szerkesztes`)

  const employer = await getEmployerByUserId(user.id)
  if (!employer || employer.status !== 'approved') {
    redirect('/vedett-karrier/munkaltato')
  }

  // Előbb a tulajdonjog (idegen vagy nem létező azonosítónál semmit nem kérünk le) – F12: URL-manipuláció
  const role = await getJobRoleByIdForEmployer(params.id, employer.id).catch(() => null)
  if (!role) notFound()

  // Archivált munkakör csak olvasható (a szerveroldali műveletek is elutasítják az írást)
  if (role.status === 'archived') {
    return (
      <div className="max-w-xl mx-auto px-4 py-16">
        <h1 className="text-xl font-bold text-gray-900 mb-2">{role.title_hu}</h1>
        <p className="text-sm text-gray-700" role="status">Ez a munkakör archivált, ezért nem szerkeszthető.</p>
        <Link href={`/vedett-karrier/munkaltato/munkakorok/${role.id}`} className="mt-4 inline-flex min-h-[24px] items-center text-sm font-semibold text-teal-800 underline">Munkakör-Térkép megtekintése</Link>
      </div>
    )
  }

  const [workplaces, allFamilies, savedEnvValues, savedUnknowns] = await Promise.all([
    getWorkplacesByEmployerId(employer.id),
    getAllJobFamilies(),
    getEnvValuesForOwner(params.id),
    getEnvUnknownsByJobRoleId(params.id),
  ])

  // Piszkozat, aktív és szüneteltetett munkakör a varázslóban szerkeszthető; aktiváláskor a kapu újra ellenőriz
  const allSubDimensions = VKMM_SUB_DIMENSIONS.filter((s: VkmmSubDimension) => s.is_active)

  return (
    <JobRoleWizard
      role={role}
      workplaces={workplaces}
      allFamilies={allFamilies}
      allSubDimensions={allSubDimensions}
      savedEnvValues={savedEnvValues}
      savedUnknowns={savedUnknowns.map(u => ({ code: u.sub_dimension_code, reason: u.reason }))}
    />
  )
}
