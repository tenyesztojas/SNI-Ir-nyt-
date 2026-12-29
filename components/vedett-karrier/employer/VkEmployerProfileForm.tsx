'use client'
/**
 * Védett Karrier – F12: jóváhagyott munkáltató szervezeti adatainak szerkesztése (Client Component)
 *
 * Csak a szerveroldali auth- és státuszellenőrzés után renderelődik (app/vedett-karrier/munkaltato/profil/page.tsx).
 * Beküldés előtt megmutatja, mi fog történni (azonnali módosítás vagy adminisztrátori ellenőrzési kérelem); a végső
 * döntést a szerver és az adatbázis hozza. Státuszt, tulajdonost vagy admin-mezőt ez az űrlap nem küld.
 */

import { useMemo, useState, useTransition } from 'react'
import { useRouter } from 'next/navigation'
import { updateVkEmployerProfile, withdrawVkEmployerProfileRequest } from '../../../lib/vedett-karrier/employer/profile-actions'
import { planProfileChange, PROFILE_FIELD_LABEL_HU, type ProfileFields } from '../../../lib/vedett-karrier/employer/profile'

const inputClass =
  'w-full rounded-xl border border-gray-300 px-4 py-2.5 text-sm focus:outline-none focus:ring-2 focus:ring-sni-brand-teal'

export default function VkEmployerProfileForm({ current, pending }: {
  current: ProfileFields
  pending: { organization_name: string; website_url: string | null } | null
}) {
  const router = useRouter()
  const [organizationName, setOrganizationName] = useState(pending?.organization_name ?? current.organization_name)
  const [contactEmail, setContactEmail] = useState(current.contact_email)
  const [websiteUrl, setWebsiteUrl] = useState(pending ? (pending.website_url ?? '') : (current.website_url ?? ''))
  const [error, setError] = useState<string | null>(null)
  const [notice, setNotice] = useState<string | null>(null)
  const [isPending, startTransition] = useTransition()

  const plan = useMemo(() => planProfileChange(current, {
    organization_name: organizationName.trim(),
    contact_email: contactEmail.trim().toLowerCase(),
    website_url: websiteUrl.trim() || null,
  }, pending), [current, pending, organizationName, contactEmail, websiteUrl])

  function handleSubmit(e: React.FormEvent) {
    e.preventDefault()
    setError(null); setNotice(null)
    startTransition(async () => {
      const r = await updateVkEmployerProfile({ organization_name: organizationName, contact_email: contactEmail, website_url: websiteUrl })
      if (!r.ok) { setError(r.error); return }
      const parts: string[] = []
      if (r.contactUpdated) parts.push('A kapcsolattartó e-mail-cím módosult.')
      if (r.reviewRequested) parts.push('A szervezet nevének / weboldalának módosítását ellenőrzésre küldtük; jóváhagyásig a korábbi adatok érvényesek.')
      else if (r.reviewWithdrawn) parts.push('A korábbi ellenőrzési kérelmet visszavontuk.')
      setNotice(parts.join(' ') || 'Mentve.')
      router.refresh()
    })
  }

  function handleWithdraw() {
    setError(null); setNotice(null)
    startTransition(async () => {
      const r = await withdrawVkEmployerProfileRequest()
      if (!r.ok) { setError(r.error); return }
      setOrganizationName(current.organization_name)
      setWebsiteUrl(current.website_url ?? '')
      setNotice('Az ellenőrzési kérelmet visszavontad; a jelenlegi adatok maradnak érvényben.')
      router.refresh()
    })
  }

  return (
    <form onSubmit={handleSubmit} className="rounded-xl border border-gray-200 bg-white p-5 sm:p-6 space-y-5" noValidate data-testid="vk-org-profile-form">
      <div>
        <label className="block text-sm font-semibold text-gray-800 mb-1" htmlFor="vk-profile-org-name">
          Szervezet neve <span aria-hidden="true">*</span>
        </label>
        <input id="vk-profile-org-name" type="text" value={organizationName} onChange={e => setOrganizationName(e.target.value)}
          maxLength={200} required autoComplete="organization" aria-describedby="vk-profile-org-name-hint" className={inputClass} />
        <p id="vk-profile-org-name-hint" className="text-xs text-gray-600 mt-1">Módosítását adminisztrátor ellenőrzi; addig a jelenlegi név marad érvényben.</p>
      </div>

      <div>
        <label className="block text-sm font-semibold text-gray-800 mb-1" htmlFor="vk-profile-contact-email">
          Kapcsolattartó e-mail-cím <span aria-hidden="true">*</span>
        </label>
        <input id="vk-profile-contact-email" type="email" value={contactEmail} onChange={e => setContactEmail(e.target.value)}
          maxLength={254} required autoComplete="email" aria-describedby="vk-profile-contact-email-hint" className={inputClass} />
        <p id="vk-profile-contact-email-hint" className="text-xs text-gray-600 mt-1">Nem nyilvános. A módosítás azonnal érvényes, és naplózzuk.</p>
      </div>

      <div>
        <label className="block text-sm font-semibold text-gray-800 mb-1" htmlFor="vk-profile-website">Weboldal (nem kötelező)</label>
        <input id="vk-profile-website" type="url" value={websiteUrl} onChange={e => setWebsiteUrl(e.target.value)}
          maxLength={300} placeholder="https://" autoComplete="url" aria-describedby="vk-profile-website-hint" className={inputClass} />
        <p id="vk-profile-website-hint" className="text-xs text-gray-600 mt-1">Csak https:// kezdetű cím. Módosítását adminisztrátor ellenőrzi.</p>
      </div>

      <div className="rounded-lg border border-gray-200 bg-gray-50 px-4 py-3 text-sm text-gray-800" aria-live="polite" data-testid="vk-org-profile-plan">
        <p className="font-semibold">Mentéskor:</p>
        <ul className="mt-1 list-disc pl-5 space-y-0.5">
          {plan.noChanges && <li>Nincs változás.</li>}
          {plan.contactChanged && <li>{PROFILE_FIELD_LABEL_HU.contact_email}: azonnal módosul.</li>}
          {plan.reviewFields.length > 0 && (
            <li>{plan.reviewFields.map(f => PROFILE_FIELD_LABEL_HU[f]).join(', ')}: adminisztrátori ellenőrzésre kerül{pending ? ' (a korábbi függő kérelem helyett)' : ''}.</li>
          )}
          {plan.samePendingProposal && <li>A név és a weboldal javaslata már ellenőrzésre vár – nem küldjük újra.</li>}
          {plan.withdrawsPending && <li>A függő ellenőrzési kérelem visszavonódik (a javaslat megegyezik a jelenlegi adatokkal).</li>}
        </ul>
      </div>

      {error && <p className="text-sm text-red-800 rounded-lg bg-red-50 px-3 py-2" role="alert">{error}</p>}
      {notice && <p className="text-sm text-green-900 rounded-lg bg-green-50 px-3 py-2" role="status">{notice}</p>}

      <div className="flex flex-col gap-3 sm:flex-row">
        <button type="submit" disabled={isPending || plan.noChanges}
          className="rounded-full bg-sni-brand-teal px-6 py-3 text-sm font-semibold text-gray-900 hover:opacity-90 disabled:opacity-50">
          {isPending ? 'Mentés…' : 'Szervezeti adatok mentése'}
        </button>
        {pending && (
          <button type="button" onClick={handleWithdraw} disabled={isPending}
            className="rounded-full border border-gray-400 px-6 py-3 text-sm font-semibold text-gray-800 hover:bg-gray-50 disabled:opacity-50">
            Ellenőrzési kérelem visszavonása
          </button>
        )}
      </div>
    </form>
  )
}
