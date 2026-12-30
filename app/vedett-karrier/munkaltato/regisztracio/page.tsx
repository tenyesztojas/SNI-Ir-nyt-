/**
 * Védett Karrier – munkáltatói regisztráció
 * F1 – önálló munkáltatói rendszer (vk_employers)
 *
 * Auth kötelező. Ha már van munkáltatói fiók, csak elutasított állapotban
 * jelenik meg az újrabeküldés; egyébként vissza a munkáltatói felületre.
 */

import { redirect } from 'next/navigation'
import Link from 'next/link'
import { createClient } from '../../../../lib/supabase/server'
import { getEmployerByUserId } from '../../../../lib/vedett-karrier/employer/data'
import VkEmployerRegistrationForm from '../../../../components/vedett-karrier/employer/VkEmployerRegistrationForm'
import { EMPLOYER_REGISTRATION_CLOSED_MESSAGE, isEmployerRegistrationOpen } from '../../../../lib/vedett-karrier/employer/registration-gate'

export const metadata = { title: 'Munkáltatói regisztráció – Védett Karrier' }

export default async function VkEmployerRegistrationPage() {
  const supabase = await createClient()
  const { data: { user } } = await supabase.auth.getUser()
  if (!user) redirect('/belepes?next=/vedett-karrier/munkaltato/regisztracio')

  const employer = await getEmployerByUserId(user.id)
  if (employer && employer.status !== 'rejected') redirect('/vedett-karrier/munkaltato')

  const isResubmit = employer?.status === 'rejected'
  const isOpen = isEmployerRegistrationOpen()

  return (
    <div className="min-h-screen bg-gray-50">
      <div className="max-w-xl mx-auto px-4 py-12">
        <p className="text-xs text-gray-500 uppercase tracking-wide mb-2">Védett Karrier – Munkáltatóknak</p>
        <h1 className="text-xl font-bold text-gray-900 mb-2">
          {isResubmit ? 'Regisztráció javítása' : 'Munkáltatói regisztráció'}
        </h1>
        <p className="text-sm text-gray-600 mb-6">
          A Védett Karrierben a munkáltató a munkakörnyezetet mutatja be a munkavállalóknak.
          A regisztrációhoz csak a legszükségesebb adatokat kérjük.
        </p>

        {isResubmit && employer?.status_reason && (
          <div className="rounded-xl border border-amber-200 bg-amber-50 px-5 py-4 mb-6">
            <p className="text-sm font-semibold text-amber-800">Az előző regisztrációt nem hagytuk jóvá.</p>
            <p className="text-sm text-amber-700 mt-1">Indoklás: {employer.status_reason}</p>
          </div>
        )}

        {isOpen ? (
          <>
            <ol className="mb-6 space-y-1 text-sm text-gray-700 list-decimal list-inside">
              <li>Kitöltöd és beküldöd az adatokat.</li>
              <li>Egy adminisztrátor ellenőrzi a regisztrációt.</li>
              <li>Jóváhagyás után feltérképezheted a munkaköreidet.</li>
            </ol>
            <VkEmployerRegistrationForm
              mode={isResubmit ? 'resubmit' : 'register'}
              initial={isResubmit && employer ? {
                organization_name: employer.organization_name,
                contact_email: employer.contact_email,
                website_url: employer.website_url,
              } : undefined}
            />
          </>
        ) : (
          <div className="rounded-xl border border-gray-200 bg-white px-5 py-4" role="status">
            <p className="text-sm font-semibold text-gray-800">{EMPLOYER_REGISTRATION_CLOSED_MESSAGE}</p>
          </div>
        )}

        <p className="text-xs text-gray-500 text-center mt-6">
          <Link href="/vedett-karrier" className="underline inline-flex min-h-[24px] items-center">Vissza a Védett Karrier főoldalára</Link>
        </p>
      </div>
    </div>
  )
}
