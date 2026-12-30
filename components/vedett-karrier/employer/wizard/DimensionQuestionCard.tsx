'use client'
/**
 * Védett Karrier – Employer Dimension Question Card
 * Sprint 4
 *
 * Egy sub_dimension kérdés + typed input. Mentor szöveg + mentés.
 * NEM tartalmaz: alkalmas, autizmusbarát, ADHD-barát, suitability, score.
 */

import { useState, useTransition } from 'react'
import OrdinalInput from '../inputs/OrdinalInput'
import CategoricalInput from '../inputs/CategoricalInput'
import BooleanInput from '../inputs/BooleanInput'
import FrequencyInput from '../inputs/FrequencyInput'
import { saveJobRoleDimension, markJobRoleDimensionUnknown, saveJobRoleDimensionDetails } from '../../../../lib/vedett-karrier/employer/actions'
import type { EmployerDimensionValue } from '../../../../lib/vedett-karrier/types/employer'
import type { VkmmSubDimension } from '../../../../lib/vedett-karrier/types/index'
import { questionHelp, UNKNOWN_OPTION_HU, type EmployerUnknownOption } from '../../../../lib/vedett-karrier/employer/help-texts'

interface Props {
  roleId: string
  sub: VkmmSubDimension
  initialValue: EmployerDimensionValue | null
  onSaved?: (code: string, value: EmployerDimensionValue, completionPct: number) => void
  initialUnknown?: 'dont_know' | 'varies' | null
  onUnknownChange?: (code: string, reason: 'dont_know' | 'varies' | null, completionPct: number) => void
  /** F12: a mentett érték kiegészítő adatai (a belső megjegyzés csak a tulajdonosi szerkesztőben érkezik) */
  initialDetails?: { publicContextNote: string | null; employerNote: string | null }
  onDetailsSaved?: (code: string, details: { dataSource?: 'SELF_REPORTED' | 'CONFIRMED'; publicContextNote?: string | null; employerNote?: string | null }) => void
}

// Helper to build initial local state from an EmployerDimensionValue
function extractRawValue(val: EmployerDimensionValue | null): {
  ordinal: number | null
  categorical: string | null
  boolean: boolean | null
  frequency: string | null
} {
  if (!val) return { ordinal: null, categorical: null, boolean: null, frequency: null }
  return {
    ordinal:      val.type === 'ordinal'      ? val.value : null,
    categorical:  val.type === 'categorical'  ? val.value : null,
    boolean:      val.type === 'boolean'      ? val.value : null,
    frequency:    val.type === 'frequency'    ? val.value : null,
  }
}

export default function DimensionQuestionCard({ roleId, sub, initialValue, onSaved, initialUnknown = null, onUnknownChange, initialDetails, onDetailsSaved }: Props) {
  const raw = extractRawValue(initialValue)
  const [ordinal, setOrdinal] = useState<number | null>(raw.ordinal)
  const [categorical, setCategorical] = useState<string | null>(raw.categorical)
  const [boolVal, setBoolVal] = useState<boolean | null>(raw.boolean)
  const [frequency, setFrequency] = useState<string | null>(raw.frequency)
  const [error, setError] = useState<string | null>(null)
  const [saved, setSaved] = useState(false)
  const [isPending, startTransition] = useTransition()
  const [unknown, setUnknown] = useState<'dont_know' | 'varies' | null>(initialValue ? null : initialUnknown)
  // F12: adatforrás (becsült / helyszínen ellenőrzött) – értékmódosításkor megmarad, nem áll vissza becsültre
  const [dataSource, setDataSource] = useState<'SELF_REPORTED' | 'CONFIRMED'>(initialValue?.dataSource ?? 'SELF_REPORTED')
  const [publicNote, setPublicNote] = useState(initialDetails?.publicContextNote ?? '')
  const [internalNote, setInternalNote] = useState(initialDetails?.employerNote ?? '')
  const [notesState, setNotesState] = useState<'idle' | 'saving' | 'saved' | 'error'>('idle')
  const [notesError, setNotesError] = useState<string | null>(null)

  function saveDetails(details: { dataSource?: 'SELF_REPORTED' | 'CONFIRMED'; publicContextNote?: string; employerNote?: string }) {
    setNotesError(null)
    setNotesState('saving')
    startTransition(async () => {
      const result = await saveJobRoleDimensionDetails({ roleId, subDimensionCode: sub.code, ...details })
        .catch(() => ({ ok: false as const, error: 'Hálózati hiba: a mentés nem sikerült. Próbálja újra.' }))
      if (!result.ok) { setNotesError(result.error); setNotesState('error'); return }
      setNotesState('saved')
      onDetailsSaved?.(sub.code, {
        ...(details.dataSource !== undefined && { dataSource: details.dataSource }),
        ...(details.publicContextNote !== undefined && { publicContextNote: details.publicContextNote.trim() || null }),
        ...(details.employerNote !== undefined && { employerNote: details.employerNote.trim() || null }),
      })
    })
  }

  function handleUnknown(reason: 'dont_know' | 'varies' | null) {
    setError(null)
    startTransition(async () => {
      const result = await markJobRoleDimensionUnknown({ roleId, subDimensionCode: sub.code, reason })
        .catch(() => ({ ok: false as const, error: 'Hálózati hiba: a jelölés nem mentődött. Próbálja újra.' }))
      if (!result.ok) { setError(result.error); return }
      setUnknown(reason)
      if (reason) { setOrdinal(null); setCategorical(null); setBoolVal(null); setFrequency(null) }
      onUnknownChange?.(sub.code, reason, result.data.completionPct)
    })
  }

  function getCurrentValue(): EmployerDimensionValue | null {
    if (sub.value_type === 'ordinal' && ordinal !== null)
      return { type: 'ordinal', value: ordinal, dataSource }
    if (sub.value_type === 'categorical' && categorical !== null)
      return { type: 'categorical', value: categorical, dataSource }
    if (sub.value_type === 'boolean' && boolVal !== null)
      return { type: 'boolean', value: boolVal, dataSource }
    if (sub.value_type === 'frequency' && frequency !== null)
      return { type: 'frequency', value: frequency, dataSource }
    return null
  }

  // F12 egyszerűsítés: a választás azonnal mentődik (aldimenziónként egy interakció a korábbi kettő helyett)
  function persist(value: EmployerDimensionValue) {
    setError(null)
    startTransition(async () => {
      const result = await saveJobRoleDimension({
        roleId,
        subDimensionCode: sub.code,
        value,
      }).catch(() => ({ ok: false as const, error: 'Hálózati hiba: a mentés nem sikerült. A választás megmaradt, próbálja újra.' }))
      if (!result.ok) { setError(result.error); return }
      setUnknown(null)
      setSaved(true)
      setTimeout(() => setSaved(false), 2000)
      onSaved?.(sub.code, value, result.data.completionPct)
    })
  }

  function handleSave() {
    const value = getCurrentValue()
    if (!value) { setError('Kérjük, válassz egy értéket.'); return }
    persist(value)
  }

  // Parse ordinal labels from seed
  const ordinalLabels = sub.ordinal_labels ?? []
  const catOptions = sub.categorical_options ?? []
  const catLabels = sub.categorical_labels ?? {}
  const freqOptions = sub.frequency_options ?? []
  const freqLabels = sub.frequency_labels ?? {}
  // W4/F36: súgó (magyarázat + példa) és a szakmailag indokolt „ha nem tudja megadni” válaszok.
  // Egy korábban mentett, a listában nem szereplő jelölés is látható marad (visszavonható).
  const help = questionHelp(sub.code)
  // mindkét gomb mindig elérhető (F11-szerződés); ha a „Helyzettől függ” helyett van pontosabb beépített válasz, tippet adunk
  const unknownOptions: EmployerUnknownOption[] = ['dont_know', 'varies']
  const variesHasBuiltIn = !help.unknown.includes('varies')
  const helpId = `vk-help-${sub.code}`

  return (
    <div className="rounded-xl border border-gray-200 bg-white p-5 mb-4" data-testid="vk-dimension-card" data-subdimension={sub.code}>
      <p className="text-xs font-semibold text-gray-500 uppercase tracking-wide mb-1">
        {sub.name_employer_hu}
      </p>
      <p className="text-sm font-medium text-gray-800 mb-1" aria-describedby={helpId}>
        {sub.employer_question_hu}
      </p>
      <div id={helpId} className="mb-4 rounded-lg bg-gray-50 px-3 py-2 text-xs text-gray-800" data-testid="vk-question-help">
        <p data-testid="vk-question-help-explain">{help.explain}</p>
        {help.example && <p className="mt-1" data-testid="vk-question-help-example"><span className="font-semibold">Példa: </span>{help.example}</p>}
      </div>

      {sub.value_type === 'ordinal' && (
        <OrdinalInput
          code={sub.code}
          value={ordinal}
          min={sub.ordinal_min ?? 1}
          max={sub.ordinal_max ?? 5}
          labels={ordinalLabels}
          onChange={v => { setOrdinal(v); setSaved(false); if (v !== null) persist({ type: 'ordinal', value: v, dataSource }) }}
          disabled={isPending}
        />
      )}

      {sub.value_type === 'categorical' && (
        <CategoricalInput
          code={sub.code}
          value={categorical}
          options={catOptions}
          labels={catLabels}
          onChange={v => { setCategorical(v); setSaved(false); if (v !== null) persist({ type: 'categorical', value: v, dataSource }) }}
          disabled={isPending}
        />
      )}

      {sub.value_type === 'boolean' && (
        <BooleanInput
          code={sub.code}
          value={boolVal}
          onChange={v => { setBoolVal(v); setSaved(false); if (v !== null) persist({ type: 'boolean', value: v, dataSource }) }}
          disabled={isPending}
        />
      )}

      {sub.value_type === 'frequency' && (
        <FrequencyInput
          code={sub.code}
          value={frequency}
          options={freqOptions}
          labels={freqLabels}
          onChange={v => { setFrequency(v); setSaved(false); if (v !== null) persist({ type: 'frequency', value: v, dataSource }) }}
          disabled={isPending}
        />
      )}

      <div className="mt-3 flex flex-wrap items-center gap-2 text-xs" role="group" aria-label="Ha nem tudja megadni" aria-describedby={`${helpId}-unk`}>
        <span className="text-gray-700">Ha nem tudja megadni:</span>
        {unknownOptions.map(opt => (
          <button key={opt} type="button" onClick={() => handleUnknown(unknown === opt ? null : opt)} disabled={isPending} aria-pressed={unknown === opt}
            data-unknown-option={opt} title={UNKNOWN_OPTION_HU[opt].hint}
            className={`min-h-[44px] rounded-full border px-3 py-1 ${unknown === opt ? 'border-gray-800 bg-gray-100 text-gray-900' : 'border-gray-300 text-gray-700'}`}>{UNKNOWN_OPTION_HU[opt].label}</button>
        ))}
      </div>
      <p id={`${helpId}-unk`} className="mt-1 text-xs text-gray-700">
        Ismeretlenként tároljuk – nem nulla és nem „nincs”; az álláskereső ilyenkor azt látja, hogy erről érdemes kérdezni.
        {variesHasBuiltIn && <span data-testid="vk-question-varies-tip"> Ha ez változó, a fenti válaszok között erre külön lehetőség van – az pontosabb, mint a „Helyzettől függ”.</span>}
      </p>
      {unknown && <p className="mt-2 text-xs text-gray-700" aria-live="polite">Jelölve. Az álláskeresők azt látják, hogy erről érdemes kérdezni. Később értékkel pótolhatja.</p>}

      {error && <p className="text-xs text-red-600 mt-2" role="alert">{error}</p>}

      {/* F12: kiegészítés – csak mentett értékhez (a megjegyzés az értékhez tartozik). Nem befolyásolja a kitöltöttséget. */}
      {!unknown && getCurrentValue() !== null && (
        <details className="mt-3 rounded-lg border border-gray-200 px-3 py-2" data-testid="vk-dimension-details"
          open={Boolean(publicNote || internalNote) || undefined}>
          <summary className="cursor-pointer min-h-[44px] flex items-center text-xs font-semibold text-gray-700">
            Kiegészítés: ellenőrzés és megjegyzések (nem kötelező)
          </summary>
          <div className="mt-2 space-y-3">
            <label className="flex items-start gap-2 text-xs text-gray-800">
              <input type="checkbox" checked={dataSource === 'CONFIRMED'} disabled={isPending}
                onChange={e => { const ds = e.target.checked ? 'CONFIRMED' : 'SELF_REPORTED'; setDataSource(ds); saveDetails({ dataSource: ds }) }}
                className="mt-0.5 h-4 w-4 shrink-0" />
              <span>A helyszínen ellenőriztük (ellenőrzött adat). Ha nem jelölöd, becsült adatként jelenik meg.</span>
            </label>
            <div>
              <label htmlFor={`pub-note-${sub.code}`} className="block text-xs font-semibold text-gray-700">
                Nyilvános magyarázat – az álláskeresők is látják
              </label>
              <textarea id={`pub-note-${sub.code}`} value={publicNote} maxLength={500} rows={2}
                onChange={e => { setPublicNote(e.target.value); setNotesState('idle') }}
                className="mt-1 w-full rounded-lg border border-gray-300 px-3 py-2 text-xs" placeholder="pl. fülvédő kérhető" />
            </div>
            <div>
              <label htmlFor={`int-note-${sub.code}`} className="block text-xs font-semibold text-gray-700">
                Belső megjegyzés – csak a szervezeted látja, soha nem jelenik meg nyilvánosan
              </label>
              <textarea id={`int-note-${sub.code}`} value={internalNote} maxLength={500} rows={2}
                onChange={e => { setInternalNote(e.target.value); setNotesState('idle') }}
                className="mt-1 w-full rounded-lg border border-gray-300 px-3 py-2 text-xs" />
            </div>
            <div className="flex flex-wrap items-center gap-3">
              <button type="button" disabled={isPending}
                onClick={() => saveDetails({ publicContextNote: publicNote, employerNote: internalNote })}
                className="min-h-[44px] rounded-full border border-gray-400 px-4 py-1 text-xs font-semibold text-gray-800 hover:bg-gray-50 disabled:opacity-50">
                Megjegyzések mentése
              </button>
              <span className="text-xs text-gray-700" aria-live="polite" data-testid="vk-details-status">
                {notesState === 'saving' ? 'Mentés…' : notesState === 'saved' ? '✓ Kiegészítés mentve' : ''}
              </span>
            </div>
            {notesError && <p className="text-xs text-red-600" role="alert">{notesError}</p>}
          </div>
        </details>
      )}

      <div className="mt-4 flex items-center gap-3">
        <span className="text-xs text-gray-700" role="status" aria-live="polite">
          {isPending ? 'Mentés…' : saved ? '✓ Mentve' : error ? '' : 'A választás automatikusan mentődik.'}
        </span>
        {error && (
          <button type="button" onClick={handleSave} disabled={isPending || getCurrentValue() === null}
            className="min-h-[44px] rounded-full bg-sni-brand-teal px-5 py-2 text-xs font-semibold text-gray-900 hover:opacity-90 disabled:opacity-50">
            Újrapróbálás
          </button>
        )}
      </div>
    </div>
  )
}
