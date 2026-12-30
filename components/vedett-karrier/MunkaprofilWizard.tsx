'use client'
/**
 * Védett Karrier – MunkaprofilWizard
 * Fő kliens komponens. 10 lépéses wizard (1 fődimenzió / lépés).
 *
 * Autosave: lépésváltáskor menti a dirty dimenziókat, és (F29) a változtatás után pár másodperc szünettel is
 * (debounce – NEM ment minden slider mozdulatnál; sikertelen mentést nem ismétel automatikusan, amíg a válasz nem változik).
 * F29: az aktuális rész az URL horgonyában (`#resz=`; a szerver a `?resz=` paramétert is elfogadja), így frissítés / megszakítás után ott folytatódik; „Később folytatom”.
 * Adatvesztés védelem: unsaved changes figyelmeztetés; a mentés közbeni újabb módosítás nem vész el (revízió-számláló).
 */

import { useState, useCallback, useTransition, useEffect, useRef } from 'react'
import { useRouter } from 'next/navigation'
import type { WizardInitData, SubDimState, DimensionValueInput, SavedDimensionRow } from '@/lib/vedett-karrier/profile/types'
import type { VkmmSubDimension } from '@/lib/vedett-karrier/types/index'
import { saveDimensionPreference } from '@/lib/vedett-karrier/profile/actions'
import { generateProfileSummary } from '@/lib/vedett-karrier/profile/summary'
import DimensionStep from './wizard/DimensionStep'
import ProfileSummary from './ProfileSummary'
import { dimensionAnswered } from '@/lib/vedett-karrier/onboarding/progress'

// ─────────────────────────────────────────────────────────────────────────────
// State initialization from saved DB rows
// ─────────────────────────────────────────────────────────────────────────────

function initStateFromRow(row: SavedDimensionRow, sub: VkmmSubDimension): SubDimState {
  let value: DimensionValueInput

  const ct = sub.comparison_type
  if (ct === 'HIGHER_IS_MORE_DEMANDING') {
    value = { type: 'hi', preferred_max_value: row.preferred_max_value, acceptable_max_value: row.acceptable_max_value }
  } else if (ct === 'RANGE_PREFERENCE') {
    value = { type: 'rp', preferred_min_value: row.preferred_min_value, preferred_max_value: row.preferred_max_value, acceptable_min_value: row.acceptable_min_value, acceptable_max_value: row.acceptable_max_value }
  } else if (ct === 'SET_MEMBERSHIP') {
    value = { type: 'sm', preferred_categories: row.preferred_categories_json ?? [], acceptable_categories: row.acceptable_categories_json ?? [] }
  } else if (ct === 'BOOLEAN_PREFERENCE') {
    value = { type: 'bp', preferred_boolean: row.preferred_boolean, acceptable_boolean_values: row.acceptable_boolean_json ?? [true, false] }
  } else {
    value = { type: 'fr', preferred_min_frequency: row.preferred_min_frequency, preferred_max_frequency: row.preferred_max_frequency, acceptable_min_frequency: row.acceptable_min_frequency, acceptable_max_frequency: row.acceptable_max_frequency }
  }

  return {
    subDimensionCode: row.sub_dimension_code,
    importanceLevel: row.importance_level,
    unknown: row.is_unknown,
    unknownReason: row.unknown_reason ?? null,
    userNote: row.user_note ?? '',
    value,
    dirty: false,
    saved: true,
    saveError: null,
  }
}

function initDefaultState(sub: VkmmSubDimension): SubDimState {
  const ct = sub.comparison_type
  let value: DimensionValueInput
  if (ct === 'HIGHER_IS_MORE_DEMANDING') value = { type: 'hi', preferred_max_value: null, acceptable_max_value: null }
  else if (ct === 'RANGE_PREFERENCE') value = { type: 'rp', preferred_min_value: null, preferred_max_value: null, acceptable_min_value: null, acceptable_max_value: null }
  else if (ct === 'SET_MEMBERSHIP') value = { type: 'sm', preferred_categories: [], acceptable_categories: [] }
  else if (ct === 'BOOLEAN_PREFERENCE') value = { type: 'bp', preferred_boolean: null, acceptable_boolean_values: [true, false] }
  else value = { type: 'fr', preferred_min_frequency: null, preferred_max_frequency: null, acceptable_min_frequency: null, acceptable_max_frequency: null }

  return {
    subDimensionCode: sub.code,
    importanceLevel: 'medium',
    unknown: false,
    unknownReason: null,
    userNote: '',
    value,
    dirty: false,
    saved: false,
    saveError: null,
  }
}

// ─────────────────────────────────────────────────────────────────────────────
// Build server action payload from SubDimState
// ─────────────────────────────────────────────────────────────────────────────

function buildPayload(careerProfileId: string, code: string, state: SubDimState, sub: VkmmSubDimension) {
  const base = {
    careerProfileId,
    subDimensionCode: code,
    importanceLevel: state.importanceLevel,
    unknown: state.unknown,
    unknownReason: state.unknown ? (state.unknownReason ?? null) : null,
    userNote: state.userNote || null,
    comparisonType: sub.comparison_type,
    frequencyOptions: sub.frequency_options ?? [],
  }
  const v = state.value
  if (v.type === 'hi') return { ...base, preferred_max_value: v.preferred_max_value, acceptable_max_value: v.acceptable_max_value }
  if (v.type === 'rp') return { ...base, preferred_min_value: v.preferred_min_value, preferred_max_value: v.preferred_max_value, acceptable_min_value: v.acceptable_min_value, acceptable_max_value: v.acceptable_max_value }
  if (v.type === 'sm') return { ...base, preferred_categories_json: v.preferred_categories, acceptable_categories_json: v.acceptable_categories }
  if (v.type === 'bp') return { ...base, preferred_boolean: v.preferred_boolean, acceptable_boolean_json: v.acceptable_boolean_values }
  return { ...base, preferred_min_frequency: v.preferred_min_frequency, preferred_max_frequency: v.preferred_max_frequency, acceptable_min_frequency: v.acceptable_min_frequency, acceptable_max_frequency: v.acceptable_max_frequency }
}

// ─────────────────────────────────────────────────────────────────────────────
// Main component
// ─────────────────────────────────────────────────────────────────────────────

interface Props {
  initData: WizardInitData
}

export default function MunkaprofilWizard({ initData }: Props) {
  const { careerProfileId, dimensions, subDimensions, savedRows } = initData

  const subDimMap = new Map(subDimensions.map(s => [s.code, s]))

  // Initial state from saved rows
  const [subStates, setSubStates] = useState<Record<string, SubDimState>>(() => {
    const map: Record<string, SubDimState> = {}
    for (const sub of subDimensions) {
      const row = savedRows.find(r => r.sub_dimension_code === sub.code)
      map[sub.code] = row ? initStateFromRow(row, sub) : initDefaultState(sub)
    }
    return map
  })

  const router = useRouter()
  const [currentDimIdx, setCurrentDimIdx] = useState(() => Math.min(Math.max(0, initData.initialDimIdx ?? 0), dimensions.length - 1))
  const [resumeNote, setResumeNote] = useState(!!initData.resumed)
  // F29: a legalább egyszer elmentett kérdések (a lépésjelző pipájához)
  const [everSaved, setEverSaved] = useState<Set<string>>(() => new Set(savedRows.map(r => r.sub_dimension_code)))
  // revízió-számláló kérdésenként: a mentés alatt történt újabb módosítás „dirty” marad
  const revRef = useRef<Record<string, number>>({})
  const [completionPct, setCompletionPct] = useState(initData.completionPct)
  const [showSummary, setShowSummary] = useState(false)
  const [isSaving, startSaving] = useTransition()
  const [globalSaveError, setGlobalSaveError] = useState<string | null>(null)
  const [lastSavedAt, setLastSavedAt] = useState<Date | null>(null)
  // F11: egyszerű / részletes nézet – a felhasználó választja (nem diagnózis alapján); a böngészőben megmarad
  const [view, setView] = useState<'egyszeru' | 'reszletes'>('egyszeru')
  useEffect(() => { const v = window.localStorage.getItem('vk-nezet'); if (v === 'egyszeru' || v === 'reszletes') setView(v) }, [])
  const chooseView = (v: 'egyszeru' | 'reszletes') => { setView(v); try { window.localStorage.setItem('vk-nezet', v) } catch { /* privát mód */ } }

  const hasDirty = Object.values(subStates).some(s => s.dirty)

  // Unsaved changes warning on navigate away
  useEffect(() => {
    function handler(e: BeforeUnloadEvent) {
      if (hasDirty) { e.preventDefault(); e.returnValue = '' }
    }
    window.addEventListener('beforeunload', handler)
    return () => window.removeEventListener('beforeunload', handler)
  }, [hasDirty])

  // ── Save dirty dimensions in current dimension ──────────────────────────

  const saveDirtyForCurrentDim = useCallback(async (opts?: { auto?: boolean }): Promise<boolean> => {
    const dim = dimensions[currentDimIdx]
    const dimSubs = subDimensions.filter(s => s.dimension_code === dim.code)
    // automatikus mentésnél a már sikertelen (hibaüzenetes) választ nem próbáljuk újra, amíg a felhasználó nem módosítja
    const dirtyStates = dimSubs.filter(sub => subStates[sub.code]?.dirty && !(opts?.auto && subStates[sub.code]?.saveError))
    if (dirtyStates.length === 0) return !dimSubs.some(sub => subStates[sub.code]?.dirty)

    setGlobalSaveError(null)
    let anyError = false

    await Promise.all(
      dirtyStates.map(async sub => {
        const state = subStates[sub.code]
        if (!state) return
        const payload = buildPayload(careerProfileId, sub.code, state, sub)
        const rev = revRef.current[sub.code] ?? 0
        // hálózati hiba: a válasz a böngészőben megmarad (dirty), semmi nem vész el
        const result = await saveDimensionPreference(payload).catch(() => ({ ok: false as const, error: 'Hálózati hiba', completionPct: undefined }))

        const changedMeanwhile = (revRef.current[sub.code] ?? 0) !== rev
        setSubStates(prev => ({
          ...prev,
          [sub.code]: {
            ...prev[sub.code],
            dirty: !result.ok || changedMeanwhile,
            saved: result.ok && !changedMeanwhile,
            saveError: result.ok ? null : (result.error ?? 'Hiba'),
          },
        }))
        if (result.ok) setEverSaved(prev => (prev.has(sub.code) ? prev : new Set(prev).add(sub.code)))

        if (!result.ok) anyError = true
        if (result.ok && result.completionPct !== undefined) {
          setCompletionPct(result.completionPct)
        }
      })
    )

    if (!anyError) {
      setLastSavedAt(new Date())
    } else {
      setGlobalSaveError('Néhány válasz mentése nem sikerült. A válaszaid megmaradtak ezen az oldalon. Nézd meg a pirossal jelölt kérdést, vagy próbáld újra a „Mentés” gombbal.')
    }
    return !anyError
  }, [careerProfileId, currentDimIdx, dimensions, subDimensions, subStates])

  // ── F29: automatikus mentés (debounce) ─────────────────────────────────
  const AUTOSAVE_MS = 2500
  useEffect(() => {
    if (!Object.values(subStates).some(st => st.dirty && !st.saveError)) return
    const t = window.setTimeout(() => { void saveDirtyForCurrentDim({ auto: true }) }, AUTOSAVE_MS)
    return () => window.clearTimeout(t)
  }, [subStates, saveDirtyForCurrentDim])

  // ── F29: az aktuális rész az URL-ben (frissítés / visszatérés után ott folytatódik) ──
  // A horgonyban (#resz=N) tartjuk, NEM a lekérdezési részben: a keresési paraméter cseréje az App Routerben a
  // szegmenskulcsot is érinti (az oldal újrarenderelését kockáztatná); a horgony a szerver felé sem megy ki.
  const hashRead = useRef(false)
  useEffect(() => {
    if (hashRead.current) return
    hashRead.current = true
    const m = /^#resz=(\d{1,3})$/.exec(window.location.hash)
    const n = m ? Number(m[1]) : NaN
    if (n >= 1 && n <= dimensions.length && n - 1 !== currentDimIdx) { setCurrentDimIdx(n - 1); setResumeNote(false) }
  }, [dimensions.length, currentDimIdx])
  useEffect(() => {
    if (!hashRead.current) return
    const want = showSummary ? '' : `#resz=${currentDimIdx + 1}`
    if (window.location.hash === want) return
    try {
      const u = new URL(window.location.href)
      u.hash = want
      window.history.replaceState(window.history.state, '', u.toString())
    } catch { /* régi böngésző: nincs URL-szinkron, a mentés ettől független */ }
  }, [currentDimIdx, showSummary])

  // ── Navigation ──────────────────────────────────────────────────────────

  // csökkentett mozgás tisztelete + fókusz a lépés címére (képernyőolvasó és billentyűzet)
  const stepHeadingRef = useRef<HTMLHeadingElement>(null)
  const [focusPending, setFocusPending] = useState(false)
  useEffect(() => { if (focusPending) { stepHeadingRef.current?.focus(); setFocusPending(false) } }, [focusPending, currentDimIdx, showSummary])
  function scrollTop() {
    const reduce = typeof window !== 'undefined' && window.matchMedia?.('(prefers-reduced-motion: reduce)').matches
    window.scrollTo({ top: 0, behavior: reduce ? 'auto' : 'smooth' })
  }

  async function continueLater() {
    // „Később folytatom”: a nem mentett válaszok mentése, utána vissza a kezdőlapra (sikertelen mentésnél itt maradunk)
    if (!(await saveDirtyForCurrentDim())) return
    router.push('/vedett-karrier?mentve=1')
  }

  async function goToNext() {
    // sikertelen mentésnél nem lépünk tovább: a hibaüzenet és a nem mentett válaszok a helyükön maradnak
    if (!(await saveDirtyForCurrentDim())) return
    if (currentDimIdx < dimensions.length - 1) {
      setCurrentDimIdx(i => i + 1)
    } else {
      // Last dim → show summary
      setShowSummary(true)
    }
    scrollTop(); setFocusPending(true)
  }

  async function goToPrev() {
    // visszalépés mentési hiba esetén is megengedett: a nem mentett válaszok a memóriában maradnak (dirty)
    await saveDirtyForCurrentDim()
    if (currentDimIdx > 0) {
      setCurrentDimIdx(i => i - 1)
      scrollTop(); setFocusPending(true)
    }
  }

  async function handleExplicitSave() {
    startSaving(async () => {
      // nincs mit menteni → a „Mentve” visszajelzés akkor is megjelenik (a gomb mindig használható)
      if (await saveDirtyForCurrentDim()) setLastSavedAt(new Date())
    })
  }

  function handleStateChange(code: string, state: SubDimState) {
    revRef.current[code] = (revRef.current[code] ?? 0) + 1
    setResumeNote(false)
    // a módosított válasz korábbi mentési hibája elavult: az automatikus mentés újra megpróbálja
    setSubStates(prev => ({ ...prev, [code]: state.dirty ? { ...state, saveError: null } : state }))
  }

  // ── Summary ──────────────────────────────────────────────────────────────

  const summaryData = generateProfileSummary(
    Object.values(subStates).map(s => ({
      sub_dimension_code: s.subDimensionCode,
      importance_level: s.importanceLevel,
      is_unknown: s.unknown,
      unknown_reason: s.unknown ? (s.unknownReason ?? null) : null,
      user_note: s.userNote || null,
      preferred_max_value: s.value.type === 'hi' || s.value.type === 'rp' ? s.value.preferred_max_value : null,
      acceptable_max_value: s.value.type === 'hi' || s.value.type === 'rp' ? s.value.acceptable_max_value : null,
      preferred_min_value: s.value.type === 'rp' ? s.value.preferred_min_value : null,
      acceptable_min_value: s.value.type === 'rp' ? s.value.acceptable_min_value : null,
      preferred_categories_json: s.value.type === 'sm' ? s.value.preferred_categories : null,
      acceptable_categories_json: s.value.type === 'sm' ? s.value.acceptable_categories : null,
      preferred_boolean: s.value.type === 'bp' ? s.value.preferred_boolean : null,
      acceptable_boolean_json: s.value.type === 'bp' ? s.value.acceptable_boolean_values : null,
      preferred_min_frequency: s.value.type === 'fr' ? s.value.preferred_min_frequency : null,
      preferred_max_frequency: s.value.type === 'fr' ? s.value.preferred_max_frequency : null,
      acceptable_min_frequency: s.value.type === 'fr' ? s.value.acceptable_min_frequency : null,
      acceptable_max_frequency: s.value.type === 'fr' ? s.value.acceptable_max_frequency : null,
    })),
    dimensions,
    subDimensions
  )

  // ── Summary view ─────────────────────────────────────────────────────────

  if (showSummary) {
    return (
      <div>
        <button
          type="button"
          onClick={() => setShowSummary(false)}
          className="mb-4 inline-flex min-h-6 items-center rounded py-1 text-sm text-gray-600 hover:text-gray-800 focus-visible:ring-2 focus-visible:ring-sni-brand-teal"
        >
          ← Vissza a kitöltéshez
        </button>
        <ProfileSummary summary={summaryData} onBack={() => setShowSummary(false)} />
      </div>
    )
  }

  // ── Wizard view ──────────────────────────────────────────────────────────

  const dim = dimensions[currentDimIdx]
  const dimSubs = subDimensions.filter(s => s.dimension_code === dim.code)
  const isLast = currentDimIdx === dimensions.length - 1
  const dimDone = (code: string) => dimensionAnswered(code, subDimensions, everSaved)

  return (
    <div>
      {/* Progress bar */}
      <div className="mb-6">
        <div className="flex items-center justify-between text-xs text-gray-500 mb-1">
          <span>{currentDimIdx + 1} / {dimensions.length}. rész</span>
          <span className="font-medium">{completionPct}% kitöltve</span>
        </div>
        <div className="h-2 rounded-full bg-gray-200 overflow-hidden">
          <div
            className="h-full rounded-full bg-sni-brand-teal transition-all"
            style={{ width: `${((currentDimIdx) / dimensions.length) * 100}%` }}
            role="progressbar"
            aria-valuenow={currentDimIdx}
            aria-valuemin={0}
            aria-valuemax={dimensions.length}
            aria-label="Haladás"
          />
        </div>
        {/* Dimension tabs */}
        <div className="mt-2 flex gap-1 flex-wrap">
          {dimensions.map((d, i) => (
            <button
              key={d.code}
              type="button"
              onClick={async () => {
                await saveDirtyForCurrentDim()
                setCurrentDimIdx(i)
                setFocusPending(true)
              }}
              className={`inline-flex min-h-[32px] min-w-[32px] items-center justify-center gap-0.5 rounded-full px-2 py-0.5 text-xs transition-colors focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-teal-700 ${
                i === currentDimIdx
                  ? 'bg-sni-brand-teal text-gray-900'
                  : 'bg-gray-100 text-gray-700 hover:bg-gray-200'
              }`}
              aria-label={`${i + 1}. ${d.name_hu}${dimDone(d.code) ? ' (kitöltve)' : ''}`}
              aria-current={i === currentDimIdx ? 'step' : undefined}
            >
              {i + 1}{dimDone(d.code) && <span aria-hidden="true">✓</span>}
            </button>
          ))}
        </div>
      </div>

      {resumeNote && (
        <p role="status" className="mb-4 rounded-lg border border-teal-200 bg-teal-50 px-4 py-3 text-sm text-teal-900">
          Ott folytatod, ahol legutóbb abbahagytad: {currentDimIdx + 1}. rész ({dim.name_hu}). A korábbi válaszaid megvannak; bármelyik részhez visszaléphetsz.
        </p>
      )}

      {/* Nézetválasztó */}
      <fieldset className="mb-4 flex flex-wrap items-center gap-2 text-sm">
        <legend className="mb-1 w-full text-xs font-semibold text-gray-700">Nézet</legend>
        {([['egyszeru', 'Egyszerű nézet'], ['reszletes', 'Részletes nézet (fontosság, megjegyzés)']] as const).map(([v, l]) => (
          <label key={v} className={`inline-flex min-h-[40px] cursor-pointer items-center gap-2 rounded-full border px-3 py-1 focus-within:ring-2 focus-within:ring-teal-700 ${view === v ? 'border-teal-700 bg-teal-50 text-teal-900' : 'border-gray-300 text-gray-700'}`}>
            <input type="radio" name="munkaprofil-nezet" value={v} checked={view === v} onChange={() => chooseView(v)} className="accent-teal-700" /> {l}
          </label>
        ))}
      </fieldset>

      {/* Save feedback */}
      {globalSaveError && (
        <div role="alert" className="mb-4 rounded-lg bg-red-50 border border-red-200 px-4 py-3 text-sm text-red-700">
          {globalSaveError}
        </div>
      )}
      {lastSavedAt && !hasDirty && (
        <div className="mb-2 text-xs text-green-800" role="status">
          ✓ Mentve: {lastSavedAt.toLocaleTimeString('hu-HU')}
        </div>
      )}
      {hasDirty && (
        <div className="mb-2 text-xs text-amber-800" role="status">
          Nem mentett változás – lépés váltásakor automatikusan menti.
        </div>
      )}

      {/* Current dimension */}
      {/* F29: mindig látható (nem csak fókuszkor): a fókuszkor megjelenő, kattintáskor eltűnő címsor elcsúsztatta a tartalmat,
          így részváltás után az első kattintás rossz elemre esett (mért hiba) */}
      <h2 ref={stepHeadingRef} tabIndex={-1} className="mb-2 text-sm font-semibold text-gray-700 rounded focus:outline-none focus-visible:ring-2 focus-visible:ring-sni-brand-teal">
        {currentDimIdx + 1}. rész: {dim.name_hu}
      </h2>
      <DimensionStep
        dimension={dim}
        subDimensions={dimSubs}
        states={subStates}
        onStateChange={handleStateChange}
        isSaving={isSaving}
        detailed={view === 'reszletes'}
      />

      {/* Navigation */}
      <div className="mt-6 flex flex-wrap items-center justify-between gap-3">
        <div className="flex gap-2">
          <button
            type="button"
            onClick={goToPrev}
            disabled={currentDimIdx === 0 || isSaving}
            className="rounded-full border border-gray-300 px-5 py-2 text-sm text-gray-600 hover:bg-gray-50 disabled:opacity-40 focus-visible:ring-2 focus-visible:ring-sni-brand-teal"
            aria-label="Előző rész"
          >
            ← Előző
          </button>
          <button
            type="button"
            onClick={handleExplicitSave}
            disabled={isSaving}
            className="rounded-full border border-sni-brand-teal px-5 py-2 text-sm text-teal-700 hover:bg-teal-50 disabled:opacity-40 focus-visible:ring-2 focus-visible:ring-sni-brand-teal"
            aria-label="Mentés és folytatás"
          >
            {isSaving ? 'Mentés…' : 'Mentés'}
          </button>
          <button
            type="button"
            onClick={continueLater}
            disabled={isSaving}
            className="rounded-full border border-gray-300 px-5 py-2 text-sm text-gray-700 hover:bg-gray-50 disabled:opacity-40 focus-visible:ring-2 focus-visible:ring-sni-brand-teal"
          >
            Később folytatom
          </button>
        </div>
        <div className="flex gap-2">
          <button
            type="button"
            onClick={() => setShowSummary(true)}
            className="rounded-full border border-gray-200 px-4 py-2 text-sm text-gray-500 hover:bg-gray-50 focus-visible:ring-2 focus-visible:ring-sni-brand-teal"
          >
            Összefoglaló
          </button>
          <button
            type="button"
            onClick={goToNext}
            disabled={isSaving}
            className="rounded-full bg-sni-brand-teal px-6 py-2 text-sm font-semibold text-gray-900 hover:opacity-90 disabled:opacity-60 focus-visible:ring-2 focus-visible:ring-sni-brand-teal"
            aria-label={isLast ? 'Összefoglaló megtekintése' : 'Következő rész'}
          >
            {isLast ? 'Összefoglaló →' : 'Következő →'}
          </button>
        </div>
      </div>
    </div>
  )
}
