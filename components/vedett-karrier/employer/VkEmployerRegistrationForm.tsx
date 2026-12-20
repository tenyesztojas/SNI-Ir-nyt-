'use client'
/**
 * Védett Karrier – munkáltatói regisztrációs / újrabeküldési űrlap (Client Component)
 * F1 – önálló munkáltatói rendszer
 *
 * Csak a szerveroldali auth-ellenőrzés után renderelődik (lásd a page.tsx-et).
 * A szerver a munkamenetből állapítja meg a tulajdonost; státuszt ez az űrlap nem küld.
 */

import { useState, useTransition } from 'react'
import { useRouter } from 'next/navigation'
import { registerVkEmployer, resubmitVkEmployer } from '../../../lib/vedett-karrier/employer/registration-actions'

interface Props {
  mode: 'register' | 'resubmit'
  initial?: { organization_name?: string; contact_email?: string; website_url?: string | null }
}

const inputClass =
  'w-full rounded-xl border border-gray-200 px-4 py-2.5 text-sm focus:outline-none focus:ring-2 focus:ring-sni-brand-teal'

export default function VkEmployerRegistrationForm({ mode, initial }: Props) {
  const router = useRouter()
  const [organizationName, setOrganizationName] = useState(initial?.organization_name ?? '')
  const [contactEmail, setContactEmail] = useState(initial?.contact_email ?? '')
  const [websiteUrl, setWebsiteUrl] = useState(initial?.website_url ?? '')
  const [termsAccepted, setTermsAccepted] = useState(false)   // F5: nincs előre bejelölve
  const [error, setError] = useState<string | null>(null)
  const [isPending, startTransition] = useTransition()

  function handleSubmit(e: React.FormEvent) {
    e.preventDefault()
    setError(null)
    const payload = {
      organization_name: organizationName,
      contact_email: contactEmail,
      website_url: websiteUrl,
      ...(mode === 'register' ? { terms_accepted: termsAccepted } : {}),
    }
    startTransition(async () => {
      const result = mode === 'register'
        ? await registerVkEmployer(payload)
        : await resubmitVkEmployer(payload)
      if (!result.ok) { setError(result.error); return }
      router.push('/vedett-karrier/munkaltato')
      router.refresh()
    })
  }

  return (
    <form onSubmit={handleSubmit} className="rounded-xl border border-gray-200 bg-white p-6 space-y-5" noValidate>
      <div>
        <label className="block text-sm font-semibold text-gray-700 mb-1" htmlFor="vk-org-name">
          Szervezet neve <span className="text-red-500">*</span>
        </label>
        <input
          id="vk-org-name"
          type="text"
          value={organizationName}
          onChange={e => setOrganizationName(e.target.value)}
          maxLength={200}
          required
          autoComplete="organization"
          className={inputClass}
        />
      </div>

      <div>
        <label className="block text-sm font-semibold text-gray-700 mb-1" htmlFor="vk-contact-email">
          Kapcsolattartó e-mail-cím <span className="text-red-500">*</span>
        </label>
        <input
          id="vk-contact-email"
          type="email"
          value={contactEmail}
          onChange={e => setContactEmail(e.target.value)}
          maxLength={254}
          required
          autoComplete="email"
          aria-describedby="vk-contact-email-hint"
          className={inputClass}
        />
        <p id="vk-contact-email-hint" className="text-xs text-gray-500 mt-1">
          Ezen a címen kereshetünk az elbírálással kapcsolatban. Munkavállalók nem látják.
        </p>
      </div>

      <div>
        <label className="block text-sm font-semibold text-gray-700 mb-1" htmlFor="vk-website">
          Weboldal (nem kötelező)
        </label>
        <input
          id="vk-website"
          type="url"
          value={websiteUrl ?? ''}
          onChange={e => setWebsiteUrl(e.target.value)}
          maxLength={300}
          placeholder="https://"
          autoComplete="url"
          aria-describedby="vk-website-hint"
          className={inputClass}
        />
        <p id="vk-website-hint" className="text-xs text-gray-500 mt-1">Az ellenőrzést segíti. Csak https:// kezdetű cím adható meg.</p>
      </div>

      {mode === 'register' && (
        <label className="flex items-start gap-3 text-sm text-gray-800">
          <input type="checkbox" name="terms_accepted" checked={termsAccepted} onChange={e => setTermsAccepted(e.target.checked)} required className="mt-1 h-5 w-5 shrink-0" />
          <span>Jogosult vagyok a szervezet képviseletére, elfogadom a Védett Karrier{' '}
            <a href="/aszf#vedett-karrier" className="underline" target="_blank" rel="noopener noreferrer">feltételeit</a>, és vállalom a valós, jogszerű,
            diszkriminációmentes közzétételt.</span>
        </label>
      )}

      {error && <p className="text-sm text-red-700 rounded-lg bg-red-50 px-3 py-2" role="alert">{error}</p>}

      <button
        type="submit"
        disabled={isPending}
        className="w-full rounded-full bg-sni-brand-teal py-3 text-sm font-semibold text-gray-900 hover:opacity-90 disabled:opacity-50"
      >
        {isPending
          ? 'Küldés…'
          : mode === 'register' ? 'Regisztráció beküldése jóváhagyásra' : 'Javított adatok újrabeküldése'}
      </button>

      <p className="text-xs text-gray-500">
        A munkáltatói fiókot egy adminisztrátor hagyja jóvá. Jóváhagyás előtt munkakört,
        telephelyet vagy lehetőséget nem lehet létrehozni.
      </p>
    </form>
  )
}
