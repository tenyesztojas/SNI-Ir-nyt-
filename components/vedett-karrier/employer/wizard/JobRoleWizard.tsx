'use client'
/**
 * Védett Karrier – Job Role Wizard Controller
 * Sprint 4
 *
 * 7 lépéses UX grouping. Az adatmodell (10 VKMM dimenzió) érintetlen.
 * Mentés lépésváltásnál + explicit Mentés gombbal.
 * Nincs: suitability, score, autizmusbarát, neurodivergens-barát.
 */

import { useState, useCallback, useEffect, useRef } from 'react'
import { saveWizardStep } from '../../../../lib/vedett-karrier/employer/actions'
import type { JobRoleRow, WorkplaceRow, EmployerDimensionValue } from '../../../../lib/vedett-karrier/types/employer'
import type { VkmmSubDimension } from '../../../../lib/vedett-karrier/types/index'
import type { JobFamilyRow } from '../../../../lib/vedett-karrier/types/discovery'
import Step1Basics from './Step1Basics'
import StepDimensions from './StepDimensions'
import Step7Review from './Step7Review'
import { WIZARD_STEP_LABELS, WIZARD_STEP_DIMENSIONS } from '../../../../lib/vedett-karrier/types/employer'
import type { JobRoleEnvValueRow } from '../../../../lib/vedett-karrier/types/employer'

interface Props {
  role: JobRoleRow
  workplaces: WorkplaceRow[]
  allFamilies: JobFamilyRow[]
  allSubDimensions: VkmmSubDimension[]
  savedEnvValues: JobRoleEnvValueRow[]
  savedUnknowns?: { code: string; reason: 'dont_know' | 'varies' }[]
}

export default function JobRoleWizard({ role: initialRole, workplaces, allFamilies, allSubDimensions, savedEnvValues, savedUnknowns = [] }: Props) {
  // A mentett alapadatok helyi másolata: az ellenőrző és aktiváló lépés ne a betöltéskori állapotot lássa.
  const [role, setRole] = useState<JobRoleRow>(initialRole)
  const [currentStep, setCurrentStep] = useState<number>(Math.max(1, role.last_saved_step || 1))
  const [completionPct, setCompletionPct] = useState<number>(role.profile_completion_pct)
  // Track saved env values locally for review step
  const [localEnvValues, setLocalEnvValues] = useState<JobRoleEnvValueRow[]>(savedEnvValues)
  const [localUnknowns, setLocalUnknowns] = useState<Record<string, 'dont_know' | 'varies'>>(() => Object.fromEntries(savedUnknowns.map(u => [u.code, u.reason])))
  const handleUnknownChange = useCallback((code: string, reason: 'dont_know' | 'varies' | null, pct: number) => {
    setCompletionPct(pct)
    setLocalUnknowns(prev => { const n = { ...prev }; if (reason) n[code] = reason; else delete n[code]; return n })
    if (reason) setLocalEnvValues(prev => prev.filter(v => v.sub_dimension_code !== code))
  }, [])

  // F12: kiegészítő adatok (adatforrás, nyilvános magyarázat, belső megjegyzés) a helyi állapotban is frissülnek
  const handleDetailsSaved = useCallback((code: string, d: { dataSource?: 'SELF_REPORTED' | 'CONFIRMED'; publicContextNote?: string | null; employerNote?: string | null }) => {
    setLocalEnvValues(prev => prev.map(v => v.sub_dimension_code !== code ? v : {
      ...v,
      ...(d.dataSource !== undefined && { data_source: d.dataSource }),
      ...(d.publicContextNote !== undefined && { public_context_note: d.publicContextNote }),
      ...(d.employerNote !== undefined && { employer_note: d.employerNote }),
    }))
  }, [])

  const handleDimensionSaved = useCallback((code: string, value: EmployerDimensionValue, pct: number) => {
    setCompletionPct(pct)
    setLocalUnknowns(prev => { if (!(code in prev)) return prev; const n = { ...prev }; delete n[code]; return n })
    // Update local env values for review step display
    setLocalEnvValues(prev => {
      const existing = prev.findIndex(v => v.sub_dimension_code === code)
      const newRow: JobRoleEnvValueRow = {
        id: existing >= 0 ? prev[existing].id : '',
        job_role_id: role.id,
        sub_dimension_code: code,
        ordinal_value: value?.type === 'ordinal' ? value.value : null,
        categorical_value: value?.type === 'categorical' ? value.value : null,
        boolean_value: value?.type === 'boolean' ? value.value : null,
        frequency_value: value?.type === 'frequency' ? value.value : null,
        data_source: (value?.dataSource as 'SELF_REPORTED' | 'CONFIRMED') ?? 'SELF_REPORTED',
        // értékmódosítás nem törli a megjegyzéseket (a szerver sem írja felül őket)
        employer_note: existing >= 0 ? prev[existing].employer_note : null,
        public_context_note: existing >= 0 ? prev[existing].public_context_note : null,
        last_reviewed_at: new Date().toISOString(),
        created_at: existing >= 0 ? prev[existing].created_at : new Date().toISOString(),
        updated_at: new Date().toISOString(),
      }
      if (existing >= 0) {
        const next = [...prev]; next[existing] = newRow; return next
      }
      return [...prev, newRow]
    })
  }, [role.id])

  const steps = Object.keys(WIZARD_STEP_LABELS).map(Number).sort((a, b) => a - b)

  // F12 navigáció: lépésváltáskor a lap tetejére ugrunk és a címre visszük a fókuszt (korábban a lap alján maradt a nézet,
  // mobilon az új lépés eleje nem látszott); a lépést elmentjük, hogy a szerkesztés ott folytatódjon, ahol abbamaradt.
  const headingRef = useRef<HTMLHeadingElement>(null)
  const firstRender = useRef(true)
  useEffect(() => {
    if (firstRender.current) { firstRender.current = false; return }
    // azonnali (nem animált) ugrás: a globális sima görgetés közben a kattintások rossz helyre eshettek
    window.scrollTo({ top: 0, behavior: 'instant' as ScrollBehavior })
    headingRef.current?.focus({ preventScroll: true })
    if (role.status !== 'archived') void saveWizardStep(role.id, currentStep).catch(() => {})
  }, [currentStep, role.id, role.status])

  return (
    <div className="min-h-screen bg-gray-50">
      {/* Step indicator */}
      <div className="bg-white border-b border-gray-200 px-4 py-3">
        <div className="max-w-3xl mx-auto">
          <div className="flex items-center gap-1 overflow-x-auto pb-1">
            {steps.map(step => (
              <button
                key={step}
                type="button"
                onClick={() => setCurrentStep(step)}
                className={`flex-shrink-0 flex items-center gap-1.5 rounded-full px-3 py-1.5 text-xs font-medium transition-colors ${
                  step === currentStep
                    ? 'bg-sni-brand-teal text-gray-900'
                    : step < currentStep
                    ? 'bg-teal-50 text-teal-700'
                    : 'bg-gray-100 text-gray-600'
                }`}
                aria-current={step === currentStep ? 'step' : undefined}
              >
                {/* WCAG 2.5.3 (label in name): az akadálymentes név a látható szövegből áll („1. Környezet”), nincs eltérő aria-label;
                    mobilon a lépés neve vizuálisan rejtett, de a névben benne marad */}
                <span className="font-bold">{step}.</span>
                <span className="sr-only sm:not-sr-only sm:inline">{WIZARD_STEP_LABELS[step]}</span>
              </button>
            ))}
          </div>

          {/* Completion bar */}
          <div className="mt-2 flex items-center gap-3">
            <div className="flex-1 bg-gray-200 rounded-full h-1.5">
              <div
                className="bg-sni-brand-teal h-1.5 rounded-full transition-all"
                style={{ width: `${completionPct}%` }}
              />
            </div>
            <span className="text-xs text-gray-500 flex-shrink-0">{completionPct}% kitöltve</span>
          </div>
          <p className="mt-1 text-xs text-gray-500">A kitöltöttség a leírás teljességét mutatja – nem a munkahely minőségét és nem alkalmasságot.</p>
        </div>
      </div>

      {/* Step content */}
      <div className="max-w-3xl mx-auto px-4 py-6">
        <h1 ref={headingRef} tabIndex={-1} className="text-xl font-bold text-gray-900 mb-1 focus:outline-none">
          {currentStep}. {WIZARD_STEP_LABELS[currentStep]}
        </h1>

        {currentStep === 1 && (
          <Step1Basics
            role={role}
            workplaces={workplaces}
            allFamilies={allFamilies}
            onSaved={(basics, andContinue) => {
              setRole(prev => ({ ...prev, ...basics }))
              if (andContinue) setCurrentStep(2)
            }}
          />
        )}

        {currentStep >= 2 && currentStep <= 6 && (
          <StepDimensions
            stepNumber={currentStep}
            roleId={role.id}
            allSubDimensions={allSubDimensions}
            savedEnvValues={localEnvValues}
            unknowns={localUnknowns}
            onUnknownChange={handleUnknownChange}
            onDetailsSaved={handleDetailsSaved}
            dimensionCodes={WIZARD_STEP_DIMENSIONS[currentStep] ?? []}
            onSaved={handleDimensionSaved}
            onNext={() => setCurrentStep(prev => Math.min(7, prev + 1))}
            onBack={() => setCurrentStep(prev => Math.max(1, prev - 1))}
          />
        )}

        {currentStep === 7 && (
          <Step7Review
            role={{ ...role, profile_completion_pct: completionPct }}
            workplaces={workplaces}
            allSubDimensions={allSubDimensions}
            savedEnvValues={localEnvValues}
            unknownCodes={Object.keys(localUnknowns)}
            familyNames={Object.fromEntries(allFamilies.map(f => [f.slug, f.name_hu]))}
            onBack={() => setCurrentStep(6)}
          />
        )}

        {/* Navigáció: a 2–6. lépés gombjai a StepDimensions-ben vannak (korábban duplikálva jelentek meg) */}
      </div>
    </div>
  )
}
