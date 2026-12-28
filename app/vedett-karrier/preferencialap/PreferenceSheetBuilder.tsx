'use client'
/**
 * F19 – Preferencialap 2.0 szerkesztő: témánként kiválasztható elemek, szerkeszthető saját szöveg,
 * teljes előnézet mentés (és később megosztás) előtt. Egyszerű / részletes nézet a felhasználó választása szerint
 * (nem diagnózis alapján). A mentést a szerver az adatbázisból újraszámolja (a kliens sorait nem hiszi el).
 */
import { useEffect, useMemo, useRef, useState } from 'react'
import { useRouter } from 'next/navigation'
import { Eye, Pencil, Save, AlertTriangle } from 'lucide-react'
import { savePreferenceSheet } from '@/lib/vedett-karrier/preferencialap/actions'
import { assembleSheet, detectSensitiveTerms, SHEET_LIMITS, type TopicPreview } from '@/lib/vedett-karrier/preferencialap/sheet'
import PreferenceSheetText from '@/components/vedett-karrier/PreferenceSheetText'

export interface BuilderInitial { id: string; title: string; intro: string; topics: string[]; ownTexts: Record<string, string>; isShared: boolean }
type ViewMode = 'egyszeru' | 'reszletes'
const VIEW_KEY = 'vk-nezet'

const FOCUS = 'focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-teal-700'

export default function PreferenceSheetBuilder({ previews, initial }: { previews: TopicPreview[]; initial?: BuilderInitial }) {
  const router = useRouter()
  const [view, setView] = useState<ViewMode>('egyszeru')
  useEffect(() => { const v = window.localStorage.getItem(VIEW_KEY); if (v === 'egyszeru' || v === 'reszletes') setView(v) }, [])
  const chooseView = (v: ViewMode) => { setView(v); try { window.localStorage.setItem(VIEW_KEY, v) } catch { /* privát mód */ } }

  const [title, setTitle] = useState(initial?.title ?? 'Munkakörülményeim')
  const [intro, setIntro] = useState(initial?.intro ?? '')
  const [topics, setTopics] = useState<string[]>(initial?.topics ?? previews.filter(p => p.lines.length).slice(0, 3).map(p => p.code))
  const [ownTexts, setOwnTexts] = useState<Record<string, string>>(initial?.ownTexts ?? {})
  const [step, setStep] = useState<'edit' | 'preview'>('edit')
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const previewHeading = useRef<HTMLHeadingElement>(null)
  const editHeading = useRef<HTMLHeadingElement>(null)
  const firstRender = useRef(true)
  useEffect(() => {
    if (firstRender.current) { firstRender.current = false; return }
    ;(step === 'preview' ? previewHeading : editHeading).current?.focus()
  }, [step])

  const sheet = useMemo(() => assembleSheet({ title, intro, topics, ownTexts }, previews), [title, intro, topics, ownTexts, previews])
  const sensitive = useMemo(() => detectSensitiveTerms([title, intro, ...Object.values(ownTexts)].join('\n')), [title, intro, ownTexts])

  const toggle = (code: string) => setTopics(t => (t.includes(code) ? t.filter(c => c !== code) : [...t, code]))

  function goPreview() {
    setError(null)
    if (!sheet.sections.length) { setError('Válassz legalább egy témát, amelyhez van adat a Munkaprofilban vagy saját szöveg.'); return }
    setStep('preview')
  }

  async function save() {
    setSaving(true); setError(null)
    const r = await savePreferenceSheet({ id: initial?.id, title, intro, topics, ownTexts }).catch(() => ({ ok: false, error: 'Hálózati hiba. A szöveged megmaradt, próbáld újra.' } as const))
    setSaving(false)
    if (!r.ok || !('data' in r) || !r.data) { setError(r.error ?? 'A mentés nem sikerült.'); return }
    const q = new URLSearchParams({ mentve: r.data.id })
    if ('shareRevoked' in r && r.shareRevoked) q.set('link', 'megszunt')
    // teljes újratöltés: a mentett lap biztosan a friss, szerveren számolt tartalommal jelenik meg
    window.location.assign(`/vedett-karrier/preferencialap?${q.toString()}#lap-${r.data.id}`)
  }

  if (step === 'preview') {
    return (
      <section aria-labelledby="pl-preview-h" className="rounded-xl border border-teal-200 bg-white p-4 sm:p-5">
        <h3 id="pl-preview-h" ref={previewHeading} tabIndex={-1} className="flex items-center gap-2 text-base font-semibold text-gray-900 focus:outline-none">
          <Eye size={18} aria-hidden="true" focusable="false" /> Előnézet – pontosan ez kerül a lapra
        </h3>
        <p className="mt-1 text-sm text-gray-600">Mentés után is csak te látod. Megosztani külön lépésben, újabb jóváhagyással tudod.</p>
        {sensitive.length > 0 && (
          <div role="note" className="mt-3 flex gap-2 rounded-lg border border-amber-300 bg-amber-50 p-3 text-sm text-amber-900">
            <AlertTriangle size={18} className="mt-0.5 shrink-0" aria-hidden="true" focusable="false" />
            <p>A saját szövegedben egészségügyi vagy diagnózisra utaló szó szerepel. Ilyet nem kötelező leírni. Ha nem szeretnéd, hogy a lapon legyen, javítsd ki.</p>
          </div>
        )}
        <div className="mt-4 rounded-lg border border-gray-200 bg-gray-50 p-4" data-testid="sheet-preview">
          <PreferenceSheetText text={sheet.text} headingLevel={3} />
        </div>
        {error && <p role="alert" className="mt-3 text-sm text-red-700">{error}</p>}
        <div className="mt-4 flex flex-wrap gap-2">
          <button type="button" onClick={save} disabled={saving}
            className={`inline-flex min-h-[44px] items-center gap-1.5 rounded-full bg-teal-700 px-5 py-2 text-sm font-semibold text-white hover:bg-teal-800 disabled:opacity-60 ${FOCUS}`}>
            <Save size={16} aria-hidden="true" focusable="false" /> {saving ? 'Mentés…' : initial ? 'Módosítás mentése' : 'Mentés'}
          </button>
          <button type="button" onClick={() => setStep('edit')} disabled={saving}
            className={`inline-flex min-h-[44px] items-center gap-1.5 rounded-full border border-gray-300 bg-white px-5 py-2 text-sm text-gray-800 hover:bg-gray-50 ${FOCUS}`}>
            <Pencil size={16} aria-hidden="true" focusable="false" /> Vissza a szerkesztéshez
          </button>
        </div>
        {initial?.isShared && (
          <p className="mt-3 text-sm text-amber-900">Ez a lap most meg van osztva. Ha a tartalom változik, a régi link megszűnik, és újat kell létrehoznod.</p>
        )}
      </section>
    )
  }

  return (
    <section aria-labelledby="pl-edit-h" className="rounded-xl border border-gray-200 bg-white p-4 sm:p-5">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <h3 id="pl-edit-h" ref={editHeading} tabIndex={-1} className="text-base font-semibold text-gray-900 focus:outline-none">
          {initial ? `Szerkesztés: ${initial.title}` : 'Mit szeretnél megosztani?'}
        </h3>
        <fieldset className="flex flex-wrap items-center gap-2 text-sm">
          <legend className="sr-only">Nézet</legend>
          {([['egyszeru', 'Egyszerű nézet'], ['reszletes', 'Részletes nézet']] as const).map(([v, l]) => (
            <label key={v} className={`inline-flex min-h-[40px] cursor-pointer items-center gap-2 rounded-full border px-3 py-1 focus-within:ring-2 focus-within:ring-teal-700 ${view === v ? 'border-teal-700 bg-teal-50 text-teal-900' : 'border-gray-300 text-gray-700'}`}>
              <input type="radio" name="pl-nezet" value={v} checked={view === v} onChange={() => chooseView(v)} className="accent-teal-700" /> {l}
            </label>
          ))}
        </fieldset>
      </div>
      <p className="mt-1 text-sm text-gray-600">
        Pipáld be a témákat. {view === 'egyszeru' ? 'A részletes nézetben látod a pontos mondatokat, és saját szöveget is írhatsz.' : 'Minden témához írhatsz saját szöveget is.'}
      </p>

      <div className="mt-4">
        <label htmlFor="pl-title" className="block text-sm font-medium text-gray-800">A lap címe</label>
        <input id="pl-title" type="text" value={title} maxLength={SHEET_LIMITS.title} onChange={e => setTitle(e.target.value)}
          className={`mt-1 w-full rounded-lg border border-gray-300 px-3 py-2 text-sm ${FOCUS}`} />
      </div>

      <div className="mt-4">
        <label htmlFor="pl-intro" className="block text-sm font-medium text-gray-800">Bemutatkozás <span className="font-normal text-gray-600">(nem kötelező)</span></label>
        <p id="pl-intro-help" className="text-xs text-gray-600">Pár mondat, amit a lap elejére szeretnél. Diagnózist nem kell megadnod.</p>
        <textarea id="pl-intro" aria-describedby="pl-intro-help" value={intro} maxLength={SHEET_LIMITS.intro} rows={view === 'egyszeru' ? 2 : 3}
          onChange={e => setIntro(e.target.value)} className={`mt-1 w-full rounded-lg border border-gray-300 px-3 py-2 text-sm ${FOCUS}`} />
      </div>

      <fieldset className="mt-5">
        <legend className="text-sm font-medium text-gray-800">Témák</legend>
        <ul className="mt-2 space-y-2">
          {previews.map(p => {
            const checked = topics.includes(p.code)
            const id = `pl-topic-${p.code}`
            return (
              <li key={p.code} className={`rounded-lg border p-3 ${checked ? 'border-teal-600 bg-teal-50/40' : 'border-gray-200'}`}>
                <label htmlFor={id} className="flex cursor-pointer items-start gap-3">
                  <input id={id} type="checkbox" checked={checked} onChange={() => toggle(p.code)} className="mt-1 h-5 w-5 shrink-0 accent-teal-700" aria-describedby={`${id}-hint`} />
                  <span>
                    <span className="block text-sm font-semibold text-gray-900">{p.label_hu}</span>
                    <span id={`${id}-hint`} className="block text-xs text-gray-600">
                      {p.hint_hu} {p.lines.length ? `${p.lines.length} válasz a Munkaprofilodból.` : 'Ehhez még nincs válasz a Munkaprofilban – saját szöveget írhatsz.'}
                    </span>
                  </span>
                </label>
                {checked && view === 'reszletes' && (
                  <div className="mt-2 pl-8">
                    {p.lines.length > 0 && (
                      <ul className="list-disc space-y-0.5 pl-5 text-xs text-gray-700" aria-label={`${p.label_hu}: a lapra kerülő mondatok`}>
                        {p.lines.map((l, i) => <li key={i}>{l}</li>)}
                      </ul>
                    )}
                    <label htmlFor={`${id}-own`} className="mt-2 block text-xs font-medium text-gray-800">Saját szöveg ehhez a témához <span className="font-normal text-gray-600">(nem kötelező)</span></label>
                    <textarea id={`${id}-own`} value={ownTexts[p.code] ?? ''} maxLength={SHEET_LIMITS.topicText} rows={2}
                      onChange={e => setOwnTexts(o => ({ ...o, [p.code]: e.target.value }))}
                      className={`mt-1 w-full rounded-lg border border-gray-300 px-3 py-2 text-sm ${FOCUS}`} />
                  </div>
                )}
              </li>
            )
          })}
        </ul>
      </fieldset>

      {error && <p role="alert" className="mt-3 text-sm text-red-700">{error}</p>}
      <div className="mt-4 flex flex-wrap gap-2">
        <button type="button" onClick={goPreview}
          className={`inline-flex min-h-[44px] items-center gap-1.5 rounded-full bg-teal-700 px-5 py-2 text-sm font-semibold text-white hover:bg-teal-800 ${FOCUS}`}>
          <Eye size={16} aria-hidden="true" focusable="false" /> Előnézet
        </button>
        {initial && (
          <button type="button" onClick={() => router.replace('/vedett-karrier/preferencialap')}
            className={`inline-flex min-h-[44px] items-center rounded-full border border-gray-300 bg-white px-5 py-2 text-sm text-gray-800 hover:bg-gray-50 ${FOCUS}`}>
            Mégse
          </button>
        )}
      </div>
    </section>
  )
}
