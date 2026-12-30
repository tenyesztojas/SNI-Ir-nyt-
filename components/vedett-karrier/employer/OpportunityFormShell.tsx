'use client'
/**
 * Munkalehetőség-űrlap kerete: a szerveroldali validációs hibát érthetően megjeleníti (role="alert"),
 * a beírt adatok megmaradnak (a mezők nem kontrolláltak, hiba esetén nincs átirányítás).
 * Korábban hibás adatnál az űrlap visszajelzés nélkül nem csinált semmit.
 */
import { useFormState, useFormStatus } from 'react-dom'
import { useEffect, useRef, type ReactNode } from 'react'

type State = { error: string } | null

function SubmitButton({ label }: { label: string }) {
  const { pending } = useFormStatus()
  return (
    <button type="submit" disabled={pending} aria-disabled={pending}
      className="px-5 py-2 bg-teal-700 text-white text-sm font-medium rounded hover:bg-teal-800 transition-colors focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-teal-700 disabled:opacity-60">
      {pending ? 'Mentés…' : label}
    </button>
  )
}

export default function OpportunityFormShell({ action, submitLabel, children }: {
  action: (prev: State, formData: FormData) => Promise<State>
  submitLabel: string
  children: ReactNode
}) {
  const [state, formAction] = useFormState(action, null)
  // W4: az App Router a szerverművelet után alaphelyzetbe állítja a nem kontrollált űrlapot – hiba esetén
  // visszaírjuk a beküldött értékeket, hogy a felhasználó ne veszítse el, amit beírt.
  const formRef = useRef<HTMLFormElement>(null)
  const snapshot = useRef<[string, string][] | null>(null)
  useEffect(() => {
    if (!state?.error || !snapshot.current) return
    const restore = () => {
      const f = formRef.current; if (!f) return
      for (const [name, value] of snapshot.current ?? []) {
        const el = f.elements.namedItem(name) as unknown as { value: string } | null
        if (el && 'value' in el && el.value !== value) el.value = value
      }
    }
    restore(); const t = setTimeout(restore, 0)
    return () => clearTimeout(t)
  }, [state])
  return (
    <form ref={formRef} action={formAction} className="space-y-5" noValidate={false}
      onSubmit={e => {
        snapshot.current = [...e.currentTarget.elements]
          .filter((el): el is HTMLInputElement => 'name' in el && !!(el as HTMLInputElement).name && (el as HTMLInputElement).type !== 'submit')
          .map(el => [el.name, el.value])
      }}>
      {state?.error && (
        <div role="alert" data-testid="vk-opp-form-error" className="rounded-lg border border-red-200 bg-red-50 p-3 text-sm text-red-800">
          <strong>Nem sikerült menteni.</strong> {state.error} A beírt adatok megmaradtak, javítsd és mentsd újra.
        </div>
      )}
      {children}
      <div className="pt-2"><SubmitButton label={submitLabel} /></div>
    </form>
  )
}
