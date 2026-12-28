/**
 * Védett Karrier – álláslehetőség űrlapmezői (létrehozás és módosítás közös mezői, F12).
 * Nem kontrollált mezők alapértékkel: a szerveroldali hiba után a beírt adatok megmaradnak (OpportunityFormShell).
 */
import type { JobOpportunityRow } from '../../../lib/vedett-karrier/types/opportunity'

const INPUT = 'w-full border border-gray-300 rounded px-3 py-2 text-sm'

export type OpportunityDefaults = Partial<Pick<JobOpportunityRow,
  'title_override_hu' | 'description_hu' | 'requirements_hu' | 'application_method' | 'application_url' | 'application_email'
  | 'application_instructions_hu' | 'contact_person_name' | 'contact_person_title' | 'valid_from' | 'valid_until'>>

/** FormData → a createJobOpportunity / updateJobOpportunity bemenete (üres mező = null). */
export function opportunityInputFromForm(formData: FormData) {
  const str = (k: string) => ((formData.get(k) as string | null) ?? '').trim() || null
  return {
    title_override_hu: str('title_override_hu'),
    description_hu: ((formData.get('description_hu') as string | null) ?? '').trim(),
    requirements_hu: str('requirements_hu'),
    application_method: (formData.get('application_method') as string) as 'EXTERNAL_URL' | 'EMAIL' | 'CONTACT_INSTRUCTIONS',
    application_url: str('application_url'),
    application_email: str('application_email'),
    application_instructions_hu: str('application_instructions_hu'),
    contact_person_name: str('contact_person_name'),
    contact_person_title: str('contact_person_title'),
    valid_from: str('valid_from'),
    valid_until: str('valid_until'),
  }
}

export default function OpportunityFields({ roleTitle, d = {} }: { roleTitle: string; d?: OpportunityDefaults }) {
  return (
    <>
      <div>
        <label htmlFor="title_override_hu" className="block text-sm font-medium text-gray-700 mb-1">
          Cím (opcionális – ha eltér a munkakör nevétől)
        </label>
        <input id="title_override_hu" name="title_override_hu" type="text" maxLength={300} placeholder={roleTitle}
          defaultValue={d.title_override_hu ?? ''} className={INPUT} />
      </div>

      <div>
        <label htmlFor="description_hu" className="block text-sm font-medium text-gray-700 mb-1">
          Leírás <span className="text-red-500">*</span>
        </label>
        <textarea id="description_hu" name="description_hu" required rows={5} maxLength={5000}
          placeholder="Miről szól ez a lehetőség? Mit kínáltok?" defaultValue={d.description_hu ?? ''} className={INPUT} />
      </div>

      <div>
        <label htmlFor="requirements_hu" className="block text-sm font-medium text-gray-700 mb-1">
          Elvárások / megjegyzések (opcionális)
        </label>
        <textarea id="requirements_hu" name="requirements_hu" rows={3} maxLength={3000} defaultValue={d.requirements_hu ?? ''} className={INPUT} />
      </div>

      <div>
        <label htmlFor="application_method" className="block text-sm font-medium text-gray-700 mb-1">
          Kapcsolatfelvétel módja <span className="text-red-500">*</span>
        </label>
        <select id="application_method" name="application_method" required defaultValue={d.application_method ?? ''} className={INPUT}>
          <option value="">Válassz…</option>
          <option value="EXTERNAL_URL">Külső weboldal (URL)</option>
          <option value="EMAIL">E-mail cím</option>
          <option value="CONTACT_INSTRUCTIONS">Leírt útmutató</option>
        </select>
      </div>

      <div>
        <label htmlFor="application_url" className="block text-sm font-medium text-gray-700 mb-1">Külső URL (ha „Külső weboldal&quot;)</label>
        <input id="application_url" name="application_url" type="url" maxLength={2000} defaultValue={d.application_url ?? ''} className={INPUT} />
      </div>

      <div>
        <label htmlFor="application_email" className="block text-sm font-medium text-gray-700 mb-1">E-mail cím (ha „E-mail&quot;)</label>
        <input id="application_email" name="application_email" type="email" maxLength={300} defaultValue={d.application_email ?? ''} className={INPUT} />
      </div>

      <div>
        <label htmlFor="application_instructions_hu" className="block text-sm font-medium text-gray-700 mb-1">Útmutató szövege (ha „Leírt útmutató&quot;)</label>
        <textarea id="application_instructions_hu" name="application_instructions_hu" rows={3} maxLength={2000}
          defaultValue={d.application_instructions_hu ?? ''} className={INPUT} />
      </div>

      <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
        <div>
          <label htmlFor="contact_person_name" className="block text-sm font-medium text-gray-700 mb-1">Kapcsolattartó neve</label>
          <input id="contact_person_name" name="contact_person_name" type="text" maxLength={200} defaultValue={d.contact_person_name ?? ''} className={INPUT} />
        </div>
        <div>
          <label htmlFor="contact_person_title" className="block text-sm font-medium text-gray-700 mb-1">Beosztása</label>
          <input id="contact_person_title" name="contact_person_title" type="text" maxLength={200} defaultValue={d.contact_person_title ?? ''} className={INPUT} />
        </div>
      </div>

      <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
        <div>
          <label htmlFor="valid_from" className="block text-sm font-medium text-gray-700 mb-1">Érvényesség kezdete</label>
          <input id="valid_from" name="valid_from" type="date" defaultValue={d.valid_from ?? ''} className={INPUT} />
        </div>
        <div>
          <label htmlFor="valid_until" className="block text-sm font-medium text-gray-700 mb-1">Határidő</label>
          <input id="valid_until" name="valid_until" type="date" defaultValue={d.valid_until ?? ''} className={INPUT} />
        </div>
      </div>
    </>
  )
}
