/**
 * Védett Karrier – F17 opcionális fejlődési terv
 * /vedett-karrier/karrieriranytu/fejlodesi-terv
 * Személyes (bejelentkezés + hozzájárulási kapu). A felhasználó saját, szerkeszthető kis lépései.
 * Nem kötelező, bármikor megszakítható, törölhető. Nem minősít (nincs haladási százalék vagy pontszám),
 * nem diagnosztizál, nem ígér elhelyezkedést. JavaScript nélkül is használható (szerverműveletes űrlapok).
 */
import Link from 'next/link'
import { redirect } from 'next/navigation'
import { createClient } from '@/lib/supabase/server'
import { getCurrentUser } from '@/lib/vedett-karrier/discovery/session'
import { loadCompassData } from '@/lib/vedett-karrier/discovery/data'
import { buildCompassFamilyView, resultForFamily } from '@/lib/vedett-karrier/discovery/compass'
import { PLAN_STATUSES, PLAN_STATUS_LABEL_HU, PLAN_MAX_STEPS, PLAN_TITLE_MAX, PLAN_NOTE_MAX, suggestPlanStepsWithReasons, parsePlanFilter, filterPlanSteps, countPlanByStatus, toggleDoneTarget, type PlanStatus, type PlanSuggestion } from '@/lib/vedett-karrier/discovery/plan'
import { addPlanStep, updatePlanStep, setPlanStepStatus, movePlanStep, deletePlanStep, clearPlan } from '@/lib/vedett-karrier/discovery/actions'
import { VKMM_SUB_DIMENSIONS } from '@/lib/vedett-karrier/seed/vkmm-seed'
import { requireKarrierPersonalization } from '@/lib/vedett-karrier/legal/consent'
import { KarrierFlowNav, KarrierNextStep } from '@/components/vedett-karrier/KarrierFlowNav'

export const dynamic = 'force-dynamic'
export const metadata = { title: 'Fejlődési terv' }

interface Step { id: string; title_hu: string; note_hu: string | null; job_family_slug: string | null; status: PlanStatus; position: number; updated_at: string }
interface Props { searchParams?: Promise<{ csalad?: string; ok?: string; hiba?: string; allapot?: string }> }

const OK_TEXT: Record<string, string> = {
  hozzaadva: 'A lépést elmentettük.', modositva: 'A módosítást elmentettük.', allapot: 'Az állapotot elmentettük.',
  sorrend: 'A sorrendet elmentettük.', torolve: 'A lépést töröltük.', 'mind-torolve': 'A teljes tervet töröltük.',
  kesz: 'Késznek jelölted a lépést. Bármikor visszaállíthatod.',
}

const SELF = '/vedett-karrier/karrieriranytu/fejlodesi-terv'
const btn = 'rounded-full border px-3 py-1.5 text-xs font-semibold focus:outline-none focus-visible:ring-2 focus-visible:ring-teal-600'

export default async function FejlodesiTervPage(props: Props) {
  const user = await getCurrentUser()
  if (!user) redirect('/belepes?next=/vedett-karrier/karrieriranytu/fejlodesi-terv')
  await requireKarrierPersonalization(user.id, '/vedett-karrier/karrieriranytu/fejlodesi-terv')

  const sp = (await props.searchParams) ?? {}
  const supabase = await createClient()
  const [stepsRes, famRes] = await Promise.all([
    supabase.from('vk_development_steps').select('id, title_hu, note_hu, job_family_slug, status, position, updated_at').eq('user_id', user.id).order('position').order('created_at'),
    supabase.from('job_families').select('slug, name_hu').eq('is_active', true).order('display_order'),
  ])
  const steps = (stepsRes.data ?? []) as Step[]
  const families = (famRes.data ?? []) as { slug: string; name_hu: string }[]
  const famName = new Map(families.map(f => [f.slug, f.name_hu]))
  const prefillFamily = sp.csalad && famName.has(sp.csalad) ? sp.csalad : null

  const filter = parsePlanFilter(sp.allapot)
  const counts = countPlanByStatus(steps)
  const visibleSteps = filterPlanSteps(steps, filter)
  let suggestions: PlanSuggestion[] = []
  if (prefillFamily) {
    const data = await loadCompassData(user.id)
    const fam = data.input.families.find(f => f.slug === prefillFamily)
    if (fam) {
      const v = buildCompassFamilyView(resultForFamily(fam, data.input), { families: data.input.families, skills: data.skills, userSkills: data.input.userSkills, savedRows: data.savedRows, subDimensions: VKMM_SUB_DIMENSIONS, familySkillSets: data.input.familySkillSets })
      suggestions = suggestPlanStepsWithReasons({ familyName: v.name, developableSkillNames: v.developable.map(d => d.name), questions: v.questions, skillLinkPreliminary: v.skillProvenance === 'preliminary' })
    }
  }
  const full = steps.length >= PLAN_MAX_STEPS
  const keep = filter === 'osszes' ? null : <input type="hidden" name="allapot" value={filter} />

  return (
    <div className="max-w-3xl mx-auto px-4 py-8 space-y-6">
      <KarrierFlowNav current="karrieriranytu" sub="Fejlődési tervem" />
      <p className="text-sm"><Link href="/vedett-karrier/karrieriranytu" className="inline-flex min-h-6 items-center font-medium text-teal-800 underline">← Vissza a Karrieriránytűhöz</Link></p>
      <header className="space-y-2">
        <h1 className="text-2xl font-bold text-gray-900">Fejlődési tervem</h1>
        <p className="text-sm text-gray-700">
          Ez a te jegyzeted kis lépésekről. Nem kötelező. Bármikor szüneteltetheted, átírhatod vagy törölheted.
          Nem értékel, nem hasonlít össze másokkal, és nem ígér állást. Csak te látod.
        </p>
      </header>

      {sp.ok && OK_TEXT[sp.ok] && <p role="status" className="rounded-lg border border-teal-200 bg-teal-50 px-3 py-2 text-sm text-teal-900">{OK_TEXT[sp.ok]}</p>}
      {sp.hiba && <p role="alert" className="rounded-lg border border-amber-300 bg-amber-50 px-3 py-2 text-sm text-amber-900">{sp.hiba.slice(0, 200)}</p>}

      <section aria-labelledby="vk-plan-add" className="rounded-xl border border-gray-200 bg-white p-4 space-y-3">
        <h2 id="vk-plan-add" className="text-base font-semibold text-gray-900">Új kis lépés</h2>
        {suggestions.length > 0 && (
          <div className="space-y-2">
            <p className="text-xs text-gray-700">Ötletek a(z) „{famName.get(prefillFamily!)}” munkatípushoz. Választhatsz közülük, vagy írhatsz sajátot:</p>
            <ul className="flex flex-col gap-3">
              {suggestions.map(s => (
                <li key={s.title} className="rounded-lg border border-gray-200 p-3">
                  <form action={addPlanStep} className="flex flex-wrap items-center gap-2">
                    <input type="hidden" name="title" value={s.title} />
                    <input type="hidden" name="family" value={prefillFamily ?? ''} />
                    <span className="text-sm font-medium text-gray-900">{s.title}</span>
                    <button type="submit" disabled={full} className={`${btn} border-teal-700 text-teal-800 hover:bg-teal-50 disabled:opacity-50`}>Hozzáadom<span className="sr-only">: {s.title}</span></button>
                  </form>
                  <p className="mt-1 text-xs text-gray-700"><span className="font-semibold">Miért javasoljuk?</span> {s.why}</p>
                </li>
              ))}
            </ul>
            <p className="text-xs text-gray-600">Ezek ötletek, nem feladatok. Nem értékelünk vele, és nem kell egyiket sem választanod.</p>
          </div>
        )}
        {suggestions.length === 0 && (
          <p className="text-xs text-gray-700">
            Ötleteket is kaphatsz indoklással: a <Link href="/vedett-karrier/karrieriranytu" className="font-medium text-teal-800 underline">Karrieriránytűben</Link> egy
            munkatípusnál válaszd a „Kis lépés a tervembe” gombot.
          </p>
        )}
        <form action={addPlanStep} className="space-y-3">
          <div>
            <label htmlFor="vk-plan-title" className="block text-sm font-semibold text-gray-800">Mi legyen a lépés?</label>
            <input id="vk-plan-title" name="title" required maxLength={PLAN_TITLE_MAX} disabled={full}
              className="mt-1 w-full rounded-lg border border-gray-400 px-3 py-2 text-sm text-gray-900" placeholder="Például: megnézek egy rövid videót az adatrögzítésről" />
          </div>
          <div>
            <label htmlFor="vk-plan-note" className="block text-sm font-semibold text-gray-800">Megjegyzés (nem kötelező)</label>
            <textarea id="vk-plan-note" name="note" maxLength={PLAN_NOTE_MAX} rows={2} disabled={full} className="mt-1 w-full rounded-lg border border-gray-400 px-3 py-2 text-sm text-gray-900" />
          </div>
          <div>
            <label htmlFor="vk-plan-family" className="block text-sm font-semibold text-gray-800">Kapcsolódó munkatípus (nem kötelező)</label>
            <select id="vk-plan-family" name="family" defaultValue={prefillFamily ?? ''} disabled={full} className="mt-1 w-full rounded-lg border border-gray-400 px-3 py-2 text-sm text-gray-900">
              <option value="">Nincs</option>
              {families.map(f => <option key={f.slug} value={f.slug}>{f.name_hu}</option>)}
            </select>
          </div>
          <button type="submit" disabled={full} className="rounded-full bg-teal-700 px-5 py-2 text-sm font-semibold text-white hover:bg-teal-800 disabled:opacity-50">Lépés mentése</button>
          {full && <p className="text-xs text-gray-700">Legfeljebb {PLAN_MAX_STEPS} lépést menthetsz. Törölj egy korábbit, ha újat szeretnél.</p>}
        </form>
      </section>

      <section aria-labelledby="vk-plan-list" className="space-y-3">
        <h2 id="vk-plan-list" className="text-base font-semibold text-gray-900">A lépéseid ({steps.length})</h2>
        {steps.length > 0 && (
          <nav aria-label="Lépések szűrése állapot szerint" className="flex flex-wrap gap-2 text-xs">
            {(['osszes', ...PLAN_STATUSES] as const).map(f => (
              <Link key={f} href={f === 'osszes' ? SELF : `${SELF}?allapot=${f}`} aria-current={filter === f ? 'page' : undefined}
                className={`inline-flex min-h-[32px] items-center rounded-full border px-3 py-1 font-semibold ${filter === f ? 'border-teal-700 bg-teal-700 text-white' : 'border-gray-300 bg-white text-gray-800 hover:bg-gray-50'}`}>
                {f === 'osszes' ? `Mind (${steps.length})` : `${PLAN_STATUS_LABEL_HU[f]} (${counts[f]})`}
              </Link>
            ))}
          </nav>
        )}
        {steps.length === 0 ? (
          <p className="text-sm text-gray-700">Még nincs lépés a tervedben. Ez teljesen rendben van.</p>
        ) : visibleSteps.length === 0 ? (
          <p className="text-sm text-gray-700">Ebben az állapotban most nincs lépésed. <Link href={SELF} className="font-medium text-teal-800 underline">Az összes lépés</Link></p>
        ) : (
          <ol className="space-y-3">
            {visibleSteps.map((s, i) => (
              <li key={s.id} className="rounded-xl border border-gray-200 bg-white p-4 space-y-3" aria-labelledby={`step-${s.id}`}>
                <div className="flex flex-wrap items-start justify-between gap-2">
                  <div>
                    <h3 id={`step-${s.id}`} className={`text-sm font-semibold text-gray-900 ${s.status === 'done' ? 'line-through decoration-gray-500' : ''}`}>{s.title_hu}</h3>
                    {s.job_family_slug && <p className="text-xs text-gray-600">Munkatípus: {famName.get(s.job_family_slug) ?? s.job_family_slug}</p>}
                    {s.note_hu && <p className="mt-1 whitespace-pre-wrap text-xs text-gray-700">{s.note_hu}</p>}
                  </div>
                  <p className="rounded-full bg-gray-100 px-2.5 py-0.5 text-xs font-semibold text-gray-800">Állapot: {PLAN_STATUS_LABEL_HU[s.status]}</p>
                </div>
                <div className="flex flex-wrap gap-2" role="group" aria-label={`Állapot módosítása: ${s.title_hu}`}>
                  <form action={setPlanStepStatus}>
                    <input type="hidden" name="id" value={s.id} /><input type="hidden" name="status" value={toggleDoneTarget(s.status)} />{keep}
                    <button type="submit" className={`${btn} ${s.status === 'done' ? 'border-gray-400 text-gray-800 hover:bg-gray-50' : 'border-teal-700 bg-teal-700 text-white hover:bg-teal-800'}`}>
                      {s.status === 'done' ? 'Mégsem kész' : 'Megjelölöm késznek'}<span className="sr-only">: {s.title_hu}</span>
                    </button>
                  </form>
                  {PLAN_STATUSES.filter(st => st !== s.status && st !== 'done' && st !== toggleDoneTarget(s.status)).map(st => (
                    <form key={st} action={setPlanStepStatus}>
                      <input type="hidden" name="id" value={s.id} /><input type="hidden" name="status" value={st} />{keep}
                      <button type="submit" className={`${btn} border-gray-300 text-gray-800 hover:bg-gray-50`}>{PLAN_STATUS_LABEL_HU[st]}<span className="sr-only">: {s.title_hu}</span></button>
                    </form>
                  ))}
                </div>
                <div className="flex flex-wrap gap-2">
                  {filter === 'osszes' && (<>
                  <form action={movePlanStep}><input type="hidden" name="id" value={s.id} /><input type="hidden" name="dir" value="up" />{keep}
                    <button type="submit" disabled={i === 0} className={`${btn} border-gray-300 text-gray-800 hover:bg-gray-50 disabled:opacity-40`}>↑ Feljebb<span className="sr-only">: {s.title_hu}</span></button></form>
                  <form action={movePlanStep}><input type="hidden" name="id" value={s.id} /><input type="hidden" name="dir" value="down" />{keep}
                    <button type="submit" disabled={i === visibleSteps.length - 1} className={`${btn} border-gray-300 text-gray-800 hover:bg-gray-50 disabled:opacity-40`}>↓ Lejjebb<span className="sr-only">: {s.title_hu}</span></button></form>
                  </>)}
                  <form action={deletePlanStep}><input type="hidden" name="id" value={s.id} />{keep}
                    <button type="submit" className={`${btn} border-red-300 text-red-800 hover:bg-red-50`}>Törlés<span className="sr-only">: {s.title_hu}</span></button></form>
                </div>
                <details className="rounded-lg border border-gray-200">
                  <summary className="cursor-pointer px-3 py-2 text-xs font-semibold text-teal-800">Szerkesztés<span className="sr-only">: {s.title_hu}</span></summary>
                  <form action={updatePlanStep} className="space-y-2 px-3 pb-3">
                    <input type="hidden" name="id" value={s.id} />{keep}
                    <label htmlFor={`t-${s.id}`} className="block text-xs font-semibold text-gray-800">Lépés</label>
                    <input id={`t-${s.id}`} name="title" defaultValue={s.title_hu} required maxLength={PLAN_TITLE_MAX} className="w-full rounded-lg border border-gray-400 px-3 py-2 text-sm text-gray-900" />
                    <label htmlFor={`n-${s.id}`} className="block text-xs font-semibold text-gray-800">Megjegyzés</label>
                    <textarea id={`n-${s.id}`} name="note" defaultValue={s.note_hu ?? ''} maxLength={PLAN_NOTE_MAX} rows={2} className="w-full rounded-lg border border-gray-400 px-3 py-2 text-sm text-gray-900" />
                    <label htmlFor={`f-${s.id}`} className="block text-xs font-semibold text-gray-800">Kapcsolódó munkatípus</label>
                    <select id={`f-${s.id}`} name="family" defaultValue={s.job_family_slug ?? ''} className="w-full rounded-lg border border-gray-400 px-3 py-2 text-sm text-gray-900">
                      <option value="">Nincs</option>
                      {families.map(f => <option key={f.slug} value={f.slug}>{f.name_hu}</option>)}
                    </select>
                    <label htmlFor={`st-${s.id}`} className="block text-xs font-semibold text-gray-800">Állapot</label>
                    <select id={`st-${s.id}`} name="status" defaultValue={s.status} className="w-full rounded-lg border border-gray-400 px-3 py-2 text-sm text-gray-900">
                      {PLAN_STATUSES.map(st => <option key={st} value={st}>{PLAN_STATUS_LABEL_HU[st]}</option>)}
                    </select>
                    <button type="submit" className="rounded-full bg-teal-700 px-4 py-1.5 text-xs font-semibold text-white hover:bg-teal-800">Módosítás mentése</button>
                  </form>
                </details>
              </li>
            ))}
          </ol>
        )}
      </section>

      {steps.length > 0 && (
        <section aria-labelledby="vk-plan-clear" className="rounded-xl border border-gray-200 bg-white p-4 space-y-2">
          <h2 id="vk-plan-clear" className="text-sm font-semibold text-gray-900">A teljes terv törlése</h2>
          <form action={clearPlan} className="flex flex-wrap items-center gap-3">
            <label className="inline-flex items-center gap-2 text-sm text-gray-800"><input type="checkbox" name="confirm" value="1" required className="h-5 w-5" /> Igen, minden lépést törölni szeretnék.</label>
            <button type="submit" className={`${btn} border-red-300 text-red-800 hover:bg-red-50`}>Teljes terv törlése</button>
          </form>
        </section>
      )}

      <KarrierNextStep from="karrieriranytu"
        primary={{ href: prefillFamily ? `/vedett-karrier/lehetosegek?csalad=${encodeURIComponent(prefillFamily)}` : '/vedett-karrier/lehetosegek', label: 'Tovább: Lehetőségek' }}
        extra={[{ href: '/vedett-karrier/karrieriranytu', label: 'Vissza a Karrieriránytűhöz' }, { href: '/vedett-karrier/kepessegek', label: 'Képességtérkép' }]} />
    </div>
  )
}
