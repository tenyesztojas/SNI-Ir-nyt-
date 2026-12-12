'use client'
/**
 * Munkalehetőség-űrlap kerete: a szerveroldali validációs hibát érthetően megjeleníti (role="alert"),
 * a beírt adatok megmaradnak (a mezők nem kontrolláltak, hiba esetén nincs átirányítás).
 * Korábban hibás adatnál az űrlap visszajelzés nélkül nem csinált semmit.
 */
import { useFormState, useFormStatus } from 'react-dom'
import type { ReactNode } from 'react'

type State = { error: string } | null

function SubmitButton({ label }: { label: string }) {
  const { pending } = useFormStatus()
  return (
    <button type="submit" disabled={pending} aria-disabled={pending}
      className="px-5 py-2 bg-teal-600 text-white text-sm font-medium rounded hover:bg-teal-700 transition-colors focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-teal-700 disabled:opacity-60">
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
  return (
    <form action={formAction} className="space-y-5" noValidate={false}>
      {state?.error && (
        <div role="alert" className="rounded-lg border border-red-200 bg-red-50 p-3 text-sm text-red-800">
          <strong>Nem sikerült menteni.</strong> {state.error} A beírt adatok megmaradtak, javítsd és mentsd újra.
        </div>
      )}
      {children}
      <div className="pt-2"><SubmitButton label={submitLabel} /></div>
    </form>
  )
}
