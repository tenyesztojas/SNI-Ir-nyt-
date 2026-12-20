'use client'
/**
 * Védett Karrier – telephely felvétele a munkáltatói felületen (Client Component)
 * F1.3 – a munkakör-varázsló telephelyet kér, és „a munkáltatói dashboardon” való
 * létrehozásra utal, de ott eddig nem volt űrlap. A meglévő createWorkplace
 * server actiont használja (auth → jóváhagyott munkáltató → validáció → RLS).
 */

import { useState, useTransition } from 'react'
import { useRouter } from 'next/navigation'
import { createWorkplace } from '../../../lib/vedett-karrier/employer/actions'

const inputClass =
  'w-full rounded-xl border border-gray-200 px-4 py-2.5 text-sm focus:outline-none focus:ring-2 focus:ring-sni-brand-teal'

export default function VkWorkplaceForm() {
  const router = useRouter()
  const [name, setName] = useState('')
  const [city, setCity] = useState('')
  const [error, setError] = useState<string | null>(null)
  const [saved, setSaved] = useState<string | null>(null)
  const [isPending, startTransition] = useTransition()

  function handleSubmit(e: React.FormEvent) {
    e.preventDefault()
    setError(null)
    setSaved(null)
    if (name.trim().length < 2) { setError('Add meg a telephely nevét (legalább 2 karakter).'); return }
    startTransition(async () => {
      const result = await createWorkplace({ name_hu: name.trim(), city: city.trim() || undefined })
      if (!result.ok) { setError(result.error); return }
      setSaved(result.data.name_hu)
      setName('')
      setCity('')
      router.refresh()
    })
  }

  return (
    <form onSubmit={handleSubmit} className="rounded-xl border border-gray-200 bg-white p-5 space-y-4" noValidate>
      <div className="grid gap-4 sm:grid-cols-2">
        <div>
          <label className="block text-sm font-semibold text-gray-700 mb-1" htmlFor="vk-workplace-name">
            Telephely neve <span className="text-red-500">*</span>
          </label>
          <input
            id="vk-workplace-name"
            type="text"
            value={name}
            onChange={e => setName(e.target.value)}
            maxLength={200}
            required
            placeholder="pl. Budaörsi raktár"
            className={inputClass}
          />
        </div>
        <div>
          <label className="block text-sm font-semibold text-gray-700 mb-1" htmlFor="vk-workplace-city">
            Település (nem kötelező)
          </label>
          <input
            id="vk-workplace-city"
            type="text"
            value={city}
            onChange={e => setCity(e.target.value)}
            maxLength={100}
            className={inputClass}
          />
        </div>
      </div>
      {error && <p className="text-sm text-red-700 rounded-lg bg-red-50 px-3 py-2" role="alert">{error}</p>}
      {saved && <p className="text-sm text-teal-800 rounded-lg bg-teal-50 px-3 py-2" role="status">Telephely mentve: {saved}</p>}
      <button
        type="submit"
        disabled={isPending}
        className="rounded-full bg-sni-brand-teal px-5 py-2 text-sm font-semibold text-gray-900 hover:opacity-90 disabled:opacity-50"
      >
        {isPending ? 'Mentés…' : '+ Telephely hozzáadása'}
      </button>
    </form>
  )
}
