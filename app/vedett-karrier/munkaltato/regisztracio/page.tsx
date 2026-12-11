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

export const metadata = { title: 'Munkáltatói regisztráció – Védett Karrier' }

export default async function VkEmployerRegistrationPage() {
  const supabase = createClient()
  const { data: { user } } = await supabase.auth.getUser()
  if (!user) redirect('/belepes?next=/vedett-karrier/munkaltato/regisztracio')

  const employer = await getEmployerByUserId(user.id)
  if (employer && employer.status !== 'rejected') redirect('/vedett-karrier/munkaltato')

  const isResubmit = employer?.status === 'rejected'

  return (
    <main className="min-h-screen bg-gray-50">
      <div className="max-w-xl mx-auto px-4 py-12">
        <p className="text-xs text-gray-400 uppercase tracking-wide mb-2">Védett Karrier – Munkáltatóknak</p>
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

        <VkEmployerRegistrationForm
          mode={isResubmit ? 'resubmit' : 'register'}
          initial={isResubmit && employer ? {
            organization_name: employer.organization_name,
            contact_email: employer.contact_email,
            website_url: employer.website_url,
          } : undefined}
        />

        <p className="text-xs text-gray-400 text-center mt-6">
          <Link href="/vedett-karrier" className="underline">Vissza a Védett Karrier főoldalára</Link>
        </p>
      </div>
    </main>
  )
}
