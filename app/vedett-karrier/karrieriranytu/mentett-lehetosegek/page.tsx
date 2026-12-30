/**
 * Védett Karrier – F18 mentett lehetőségek (privát)
 * /vedett-karrier/karrieriranytu/mentett-lehetosegek
 * Bejelentkezés + hozzájárulási kapu. Csak a felhasználó látja (RLS); a munkáltató nem tud a mentésről.
 * A már nem elérhető (lezárt) lehetőség jelölve marad, és eltávolítható. Nincs jelentkezés-közvetítés.
 */
import Link from 'next/link'
import { redirect } from 'next/navigation'
import { getCurrentUser } from '@/lib/vedett-karrier/discovery/session'
import { loadSavedOpportunities, loadOpportunitiesByIds } from '@/lib/vedett-karrier/discovery/opportunity-data'
import { freshnessOf, formatDateHu, missingInfoOf } from '@/lib/vedett-karrier/discovery/opportunity-search'
import { updateSavedNote, unsaveOpportunity, removeUnavailableSaved } from '@/lib/vedett-karrier/discovery/actions'
import { VKMM_SUB_DIMENSIONS } from '@/lib/vedett-karrier/seed/vkmm-seed'
import { requireKarrierPersonalization } from '@/lib/vedett-karrier/legal/consent'
import { KarrierFlowNav, KarrierNextStep } from '@/components/vedett-karrier/KarrierFlowNav'

export const dynamic = 'force-dynamic'
export const metadata = { title: 'Mentett lehetőségeim' }

interface Props { searchParams?: Promise<{ ok?: string; hiba?: string }> }
const SELF = '/vedett-karrier/karrieriranytu/mentett-lehetosegek'

export default async function MentettPage(props: Props) {
  const user = await getCurrentUser()
  if (!user) redirect('/belepes?next=/vedett-karrier/karrieriranytu/mentett-lehetosegek')
  await requireKarrierPersonalization(user.id, SELF)

  const sp = (await props.searchParams) ?? {}
  const saved = await loadSavedOpportunities(user.id)
  const items = await loadOpportunitiesByIds(saved.map(s => s.opportunity_id))
  const byId = new Map(items.map(i => [i.id, i]))
  const unavailable = saved.filter(s => !byId.has(s.opportunity_id)).length

  return (
    <div className="max-w-3xl mx-auto px-4 py-8 space-y-6">
      <KarrierFlowNav current="lehetosegek" sub="Mentett lehetőségeim" />
      <p className="text-sm"><Link href="/vedett-karrier/lehetosegek" className="inline-flex min-h-6 items-center font-medium text-teal-800 underline">← Munkalehetőségek</Link></p>
      <header className="space-y-2">
        <h1 className="text-2xl font-bold text-gray-900">Mentett lehetőségeim</h1>
        <p className="text-sm text-gray-700">Ezt a listát csak te látod. A munkáltató nem tudja, hogy elmentetted. Jelentkezni a munkáltató saját elérhetőségén tudsz.</p>
      </header>
      {sp.ok && <p role="status" className="rounded-lg border border-teal-200 bg-teal-50 px-3 py-2 text-sm text-teal-900">{sp.ok === 'megjegyzes' ? 'A megjegyzést elmentettük.' : sp.ok === 'eltavolitva' ? 'Eltávolítottuk a listáról.' : sp.ok === 'nem-elerhetok-torolve' ? 'A már nem elérhető lehetőségeket eltávolítottuk a listádról.' : 'Kész.'}</p>}
      {sp.hiba && <p role="alert" className="rounded-lg border border-amber-300 bg-amber-50 px-3 py-2 text-sm text-amber-900">{sp.hiba.slice(0, 200)}</p>}

      {saved.length === 0 ? (
        <p className="text-sm text-gray-700">Még nincs mentett lehetőséged. A <Link href="/vedett-karrier/lehetosegek" className="font-medium text-teal-800 underline">munkalehetőségek</Link> között a „Mentés” gombbal tehetsz ide egyet.</p>
      ) : (
        <>
          <p className="text-sm text-gray-700">
            {saved.length} mentett lehetőség{unavailable > 0 ? `; ebből ${unavailable} már nem elérhető` : ''}. A lista a mentés ideje szerint rendezett (legújabb elöl), nem rangsor.
          </p>
          {unavailable > 0 && (
            <form action={removeUnavailableSaved} className="flex flex-wrap items-center gap-3 rounded-xl border border-gray-200 bg-white p-3 text-sm">
              <label className="inline-flex items-center gap-2 text-gray-800"><input type="checkbox" name="confirm" value="1" required className="h-5 w-5" /> Igen, eltávolítom a már nem elérhető lehetőségeket ({unavailable}).</label>
              <button type="submit" className="rounded-full border border-red-300 px-3 py-1.5 text-xs font-semibold text-red-800 hover:bg-red-50">A már nem elérhető lehetőségek eltávolítása</button>
            </form>
          )}
          <form id="vk-saved-compare" method="get" action="/vedett-karrier/lehetosegek/osszehasonlitas" className="rounded-xl border border-teal-200 bg-teal-50 p-3 text-sm text-gray-800 flex flex-wrap items-center gap-3">
            <span>Jelölj ki 2–3 mentett lehetőséget az összehasonlításhoz (legfeljebb 3-at).</span>
            <button type="submit" className="rounded-full bg-teal-700 px-4 py-1.5 text-sm font-semibold text-white hover:bg-teal-800">Összehasonlítás</button>
          </form>
          <ul className="space-y-4">
            {saved.map(s => {
              const item = byId.get(s.opportunity_id)
              const title = item?.title ?? 'Már nem elérhető lehetőség'
              return (
                <li key={s.opportunity_id} className="rounded-xl border border-gray-200 bg-white p-4 space-y-2" aria-labelledby={`sv-${s.opportunity_id}`}>
                  <div className="flex flex-wrap items-start justify-between gap-2">
                    <h2 id={`sv-${s.opportunity_id}`} className="text-base font-semibold text-gray-900">
                      {item ? <Link href={`/vedett-karrier/lehetosegek/${item.id}`} className="hover:underline">{title}</Link> : title}
                    </h2>
                    {item && (
                      <label className="inline-flex items-center gap-2 text-xs font-medium text-gray-800">
                        <input type="checkbox" name="id" value={item.id} form="vk-saved-compare" className="h-5 w-5 accent-teal-700" />Összehasonlításhoz<span className="sr-only">: {title}</span>
                      </label>
                    )}
                  </div>
                  {item ? (() => {
                    const mi = missingInfoOf(item, VKMM_SUB_DIMENSIONS)
                    const fr = freshnessOf(item)
                    return (
                      <>
                        <p className="text-xs text-gray-700">Mentve: {formatDateHu(s.created_at)} · Utolsó frissítés: {formatDateHu(fr.lastUpdated)}{item.role?.familyName ? ` · Munkatípus: ${item.role.familyName}` : ''}</p>
                        <p className="text-xs text-gray-700">
                          A munkáltató {mi.withValue} munkakörülményről adott meg adatot ({mi.total}-ból).
                          {mi.noData.length > 0 && ` ${mi.noData.length} körülményről nincs adat.`}
                          {mi.employerMarked.length > 0 && ` ${mi.employerMarked.length} körülménynél jelezte, hogy nem tudja vagy helyzettől függ.`}
                          {' '}Ami hiányzik, az nem jelent sem előnyt, sem hátrányt – érdemes rákérdezni.
                          {fr.stale && ' Az adatok több mint fél éve frissültek utoljára.'}
                        </p>
                        <ul className="flex flex-wrap gap-2 text-xs">
                          {item.role && <li><Link href={`/vedett-karrier/kompatibilitas/${item.role.id}`} prefetch={false} className="inline-flex min-h-6 items-center font-medium text-teal-800 underline">Kompatibilitási Térkép<span className="sr-only">: {title}</span></Link></li>}
                          {item.role?.familySlug && <li><Link href={`/vedett-karrier/karrieriranytu/fejlodesi-terv?csalad=${encodeURIComponent(item.role.familySlug)}`} className="inline-flex min-h-6 items-center font-medium text-teal-800 underline">Kis lépés a tervembe<span className="sr-only">: {title}</span></Link></li>}
                        </ul>
                      </>
                    )
                  })() : (
                    <p className="text-xs text-gray-700">A munkáltató lezárta vagy visszavonta ezt a lehetőséget. Eltávolíthatod a listádról.</p>
                  )}
                  <form action={updateSavedNote} className="space-y-1">
                    <input type="hidden" name="opportunityId" value={s.opportunity_id} />
                    <label htmlFor={`note-${s.opportunity_id}`} className="block text-xs font-semibold text-gray-800">Saját megjegyzés (csak te látod)</label>
                    <textarea id={`note-${s.opportunity_id}`} name="note" defaultValue={s.note_hu ?? ''} maxLength={500} rows={2} className="w-full rounded-lg border border-gray-400 px-3 py-2 text-sm text-gray-900" />
                    <button type="submit" className="rounded-full border border-teal-700 px-3 py-1.5 text-xs font-semibold text-teal-800 hover:bg-teal-50">Megjegyzés mentése<span className="sr-only">: {title}</span></button>
                  </form>
                  <form action={unsaveOpportunity}>
                    <input type="hidden" name="opportunityId" value={s.opportunity_id} />
                    <input type="hidden" name="returnTo" value={SELF} />
                    <button type="submit" className="rounded-full border border-red-300 px-3 py-1.5 text-xs font-semibold text-red-800 hover:bg-red-50">Eltávolítás<span className="sr-only">: {title}</span></button>
                  </form>
                </li>
              )
            })}
          </ul>
        </>
      )}

      <KarrierNextStep from="lehetosegek" extra={[{ href: '/vedett-karrier/lehetosegek', label: 'Munkalehetőségek böngészése' }, { href: '/vedett-karrier/karrieriranytu', label: 'Karrieriránytű' }]} />
    </div>
  )
}
