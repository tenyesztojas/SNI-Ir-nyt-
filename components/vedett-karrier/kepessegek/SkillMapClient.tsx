'use client'
/**
 * Védett Karrier – SkillMapClient
 * Sprint 3
 *
 * Kategória-alapú, kereshetű készséglista.
 * NEM egy végtelen checklist.
 * Mobilon is használható.
 */

import { useState, useTransition, useMemo, useEffect } from 'react'
import Link from 'next/link'
import { Plus, Pencil, X, Compass } from 'lucide-react'
import type { SkillRow, UserSkillRow, SkillProficiency } from '@/lib/vedett-karrier/types/discovery'
import { saveUserSkill, removeUserSkill } from '@/lib/vedett-karrier/skills/actions'

const CATEGORY_LABELS: Record<string, string> = {
  digital:       'Digitális',
  manual:        'Kézi / fizikai',
  cognitive:     'Gondolkodási',
  interpersonal: 'Kapcsolati',
  physical:      'Testi',
}

const PROFICIENCY_LABELS: Record<SkillProficiency, string> = {
  learning:     'Még tanulom',
  basic:        'Segítséggel meg tudom csinálni',
  intermediate: 'Egyedül meg tudom csinálni',
  advanced:     'Jól megy, sokszor csináltam',
}

interface Props {
  allSkills: SkillRow[]
  initialUserSkills: UserSkillRow[]
}

export default function SkillMapClient({ allSkills, initialUserSkills }: Props) {
  const [userSkills, setUserSkills] = useState<UserSkillRow[]>(initialUserSkills)
  const [search, setSearch] = useState('')
  const [activeCategory, setActiveCategory] = useState<string | 'all'>('all')
  const [editingCode, setEditingCode] = useState<string | null>(null)
  const [editProficiency, setEditProficiency] = useState<SkillProficiency>('basic')
  const [editConfident, setEditConfident] = useState(false)
  const [editEnjoys, setEditEnjoys] = useState(false)
  const [saveError, setSaveError] = useState<string | null>(null)
  const [isPending, startTransition] = useTransition()
  const [status, setStatus] = useState<string | null>(null)
  // F11: egyszerű / részletes nézet – a felhasználó választja (nem diagnózis alapján), a böngészőben megmarad
  const [view, setView] = useState<'egyszeru' | 'reszletes'>('egyszeru')
  useEffect(() => { const v = window.localStorage.getItem('vk-nezet'); if (v === 'egyszeru' || v === 'reszletes') setView(v) }, [])
  const chooseView = (v: 'egyszeru' | 'reszletes') => { setView(v); try { window.localStorage.setItem('vk-nezet', v) } catch { /* privát mód */ } }

  const userSkillMap = useMemo(
    () => new Map(userSkills.map(s => [s.skill_code, s])),
    [userSkills]
  )

  const categories = useMemo(
    () => ['all', ...Array.from(new Set(allSkills.map(s => s.category)))],
    [allSkills]
  )

  const filteredSkills = useMemo(() => {
    return allSkills.filter(skill => {
      const matchesCategory = activeCategory === 'all' || skill.category === activeCategory
      const matchesSearch = search.trim() === '' ||
        skill.name_hu.toLowerCase().includes(search.toLowerCase())
      return matchesCategory && matchesSearch && skill.is_active
    })
  }, [allSkills, activeCategory, search])

  function openEdit(code: string) {
    const existing = userSkillMap.get(code)
    setEditingCode(code)
    setEditProficiency(existing?.proficiency ?? 'basic')
    setEditConfident(existing?.is_confident ?? false)
    setEditEnjoys(existing?.enjoys_it ?? false)
    setSaveError(null)
  }

  function handleSave(skillCode: string) {
    setSaveError(null)
    startTransition(async () => {
      const result = await saveUserSkill({
        skillCode,
        proficiency: editProficiency,
        isConfident: editConfident,
        enjoysIt: editEnjoys,
      })
      if (!result.ok) {
        setSaveError(result.error ?? 'Hiba')
        return
      }
      // Optimistic update
      const skill = allSkills.find(s => s.code === skillCode)!
      setUserSkills(prev => {
        const filtered = prev.filter(s => s.skill_code !== skillCode)
        return [...filtered, {
          id: '',
          user_id: '',
          skill_id: '',
          skill_code: skillCode,
          skill_name_hu: skill.name_hu,
          skill_category: skill.category,
          proficiency: editProficiency,
          is_confident: editConfident,
          enjoys_it: editEnjoys,
          experience_years: null,
          acquisition_note: null,
        }]
      })
      setEditingCode(null)
      setStatus(`Mentve: ${skill.name_hu}.`)
    })
  }

  function handleRemove(skillCode: string) {
    startTransition(async () => {
      const result = await removeUserSkill(skillCode).catch(() => ({ ok: false }))
      const name = allSkills.find(s => s.code === skillCode)?.name_hu ?? 'A készség'
      if (result.ok) {
        setUserSkills(prev => prev.filter(s => s.skill_code !== skillCode))
        if (editingCode === skillCode) setEditingCode(null)
        setStatus(`Eltávolítva: ${name}.`)
      } else setStatus(`Nem sikerült eltávolítani: ${name}. Próbáld újra.`)
    })
  }

  const selectedCount = userSkills.length

  return (
    <div>
      {/* Summary bar + nézetválasztó */}
      <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-wrap items-center gap-3">
          <span className="text-sm font-semibold text-teal-800">
            {selectedCount} készség megjelölve
          </span>
          {selectedCount > 0 && (
            <Link href="/vedett-karrier/karrieriranytu" className="inline-flex items-center gap-1 text-sm text-teal-800 underline">
              <Compass size={14} aria-hidden="true" focusable="false" /> Karrieriránytű megtekintése
            </Link>
          )}
        </div>
        <fieldset className="flex flex-wrap items-center gap-2 text-sm">
          <legend className="sr-only">Nézet</legend>
          {([['egyszeru', 'Egyszerű nézet'], ['reszletes', 'Részletes nézet']] as const).map(([v, l]) => (
            <label key={v} className={`inline-flex min-h-[40px] cursor-pointer items-center gap-2 rounded-full border px-3 py-1 focus-within:ring-2 focus-within:ring-teal-700 ${view === v ? 'border-teal-700 bg-teal-50 text-teal-900' : 'border-gray-300 text-gray-700'}`}>
              <input type="radio" name="kepesseg-nezet" value={v} checked={view === v} onChange={() => chooseView(v)} className="accent-teal-700" /> {l}
            </label>
          ))}
        </fieldset>
      </div>
      <p className="mb-4 text-sm text-gray-600">
        Csak azt jelöld meg, amit szeretnél. Amit kihagysz, az nem számít hátránynak – a rendszer nem von le belőle következtetést.
      </p>
      <p role="status" aria-live="polite" className="mb-2 min-h-[1.25rem] text-sm text-teal-800">{status}</p>

      {/* Search */}
      <input
        type="search"
        value={search}
        onChange={e => setSearch(e.target.value)}
        placeholder="Például: számítógép, főzés, szerelés"
        className="mb-4 w-full rounded-lg border border-gray-300 px-3 py-2 text-sm focus:outline-none focus-visible:ring-2 focus-visible:ring-teal-700"
        aria-label="Keresés a készségek között"
      />

      {/* Category filter */}
      <div className="mb-4 flex gap-2 flex-wrap">
        {categories.map(cat => (
          <button
            key={cat}
            type="button"
            onClick={() => setActiveCategory(cat)}
            aria-pressed={activeCategory === cat}
            className={`min-h-[36px] rounded-full px-3 py-1.5 text-sm font-medium transition-colors focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-teal-700 ${
              activeCategory === cat
                ? 'bg-sni-brand-teal text-gray-900'
                : 'bg-gray-100 text-gray-700 hover:bg-gray-200'
            }`}
          >
            {cat === 'all' ? 'Összes' : CATEGORY_LABELS[cat] ?? cat}
          </button>
        ))}
      </div>

      {/* Skill list */}
      {filteredSkills.length === 0 ? (
        <div className="py-4 text-sm text-gray-700">
          <p>Erre a keresésre nincs találat.</p>
          {(search || activeCategory !== 'all') && (
            <button type="button" onClick={() => { setSearch(''); setActiveCategory('all') }} className="mt-2 rounded-full border border-gray-300 px-3 py-1.5 text-sm underline focus-visible:outline focus-visible:outline-2 focus-visible:outline-teal-700">
              Szűrés törlése, minden készség mutatása
            </button>
          )}
        </div>
      ) : (
        <div className="space-y-2">
          {filteredSkills.map(skill => {
            const existing = userSkillMap.get(skill.code)
            const isEditing = editingCode === skill.code

            return (
              <div
                key={skill.code}
                className={`rounded-xl border px-4 py-3 transition-all ${
                  existing
                    ? 'border-teal-200 bg-teal-50'
                    : 'border-gray-200 bg-white hover:border-gray-300'
                }`}
              >
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="min-w-0">
                    <span className="text-sm font-medium text-gray-800">{skill.name_hu}</span>
                    {skill.description_hu && (
                      <span className="block text-xs text-gray-500" data-testid="skill-description">{skill.description_hu}</span>
                    )}
                    {existing && (
                      <span className="ml-2 text-xs text-teal-800">
                        {PROFICIENCY_LABELS[existing.proficiency]}
                        {existing.is_confident && ' · Magabiztos'}
                        {existing.enjoys_it && ' · Szeretem'}
                      </span>
                    )}
                  </div>
                  <div className="flex gap-1">
                    <button
                      type="button"
                      onClick={() => isEditing ? setEditingCode(null) : openEdit(skill.code)}
                      disabled={isPending}
                      aria-expanded={isEditing}
                      className={`inline-flex min-h-[40px] items-center gap-1 rounded-full px-3 py-1 text-sm font-medium transition-colors focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-teal-700 ${
                        existing
                          ? 'bg-teal-100 text-teal-900 hover:bg-teal-200'
                          : 'bg-gray-100 text-gray-800 hover:bg-gray-200'
                      }`}
                    >
                      {existing ? <Pencil size={14} aria-hidden="true" focusable="false" /> : <Plus size={14} aria-hidden="true" focusable="false" />}
                      {/* WCAG 2.5.3: a név a látható szöveggel kezdődik („Hozzáadom – Adatbevitel”), a képesség neve képernyőolvasónak egészíti ki */}
                      {existing ? 'Szerkesztés' : 'Hozzáadom'}<span className="sr-only"> – {skill.name_hu}</span>
                    </button>
                    {existing && (
                      <button
                        type="button"
                        onClick={() => handleRemove(skill.code)}
                        disabled={isPending}
                        className="inline-flex min-h-[40px] items-center gap-1 rounded-full px-2 py-1 text-sm text-gray-700 hover:bg-red-50 hover:text-red-700 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-teal-700"
                      >
                        <X size={14} aria-hidden="true" focusable="false" /> <span className="sr-only sm:not-sr-only">Eltávolítás</span><span className="sr-only"> – {skill.name_hu}</span>
                      </button>
                    )}
                  </div>
                </div>

                {/* Inline edit panel */}
                {isEditing && (
                  <div className="mt-3 border-t border-teal-100 pt-3 space-y-3">
                    {/* Proficiency */}
                    <fieldset>
                      <legend className="mb-1 text-sm font-semibold text-gray-800">Mennyire megy?</legend>
                      <div className="flex flex-wrap gap-2">
                        {(['learning','basic','intermediate','advanced'] as SkillProficiency[]).map(level => (
                          <label key={level} className="cursor-pointer">
                            <input
                              type="radio"
                              name={`proficiency-${skill.code}`}
                              value={level}
                              checked={editProficiency === level}
                              onChange={() => setEditProficiency(level)}
                              className="peer sr-only"
                            />
                            <span className={`inline-block rounded-full border px-3 py-1.5 text-sm font-medium peer-focus-visible:ring-2 peer-focus-visible:ring-teal-700 peer-focus-visible:ring-offset-2 ${
                              editProficiency === level
                                ? 'border-sni-brand-teal bg-sni-brand-teal text-gray-900'
                                : 'border-gray-300 text-gray-700 hover:border-gray-500'
                            }`}>
                              {PROFICIENCY_LABELS[level]}
                            </span>
                          </label>
                        ))}
                      </div>
                    </fieldset>

                    {/* Confident + Enjoys – részletes nézetben (egyszerű nézetben a korábbi érték megmarad) */}
                    {view === 'reszletes' && <div className="flex flex-wrap gap-4">
                      <label className="flex min-h-[40px] cursor-pointer items-center gap-2 text-sm text-gray-800">
                        <input
                          type="checkbox"
                          checked={editConfident}
                          onChange={e => setEditConfident(e.target.checked)}
                          className="rounded accent-sni-brand-teal"
                        />
                        Magabiztos vagyok benne
                      </label>
                      <label className="flex min-h-[40px] cursor-pointer items-center gap-2 text-sm text-gray-800">
                        <input
                          type="checkbox"
                          checked={editEnjoys}
                          onChange={e => setEditEnjoys(e.target.checked)}
                          className="rounded accent-sni-brand-teal"
                        />
                        Szeretem csinálni
                      </label>
                    </div>}

                    {saveError && (
                      <p className="text-sm text-red-700" role="alert">{saveError}</p>
                    )}

                    <button
                      type="button"
                      onClick={() => handleSave(skill.code)}
                      disabled={isPending}
                      className="min-h-[40px] rounded-full bg-sni-brand-teal px-5 py-1.5 text-sm font-semibold text-gray-900 hover:opacity-90 disabled:opacity-60 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-teal-700"
                    >
                      {isPending ? 'Mentés…' : 'Mentés'}
                    </button>
                  </div>
                )}
              </div>
            )
          })}
        </div>
      )}
    </div>
  )
}
