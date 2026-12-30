/**
 * Védett Karrier – Munkalehetőségek: keresés, összetett szűrés, mentés, összehasonlítás (F18; alap: Sprint 6)
 * W3/F32: stabil rendezésű lapozás (?oldal=), külön üres állapot és nulla találat; a teljes szűrőállapot az URL-ben.
 *
 * Publikusan elérhető (anon is láthatja). Csak aktív, nyilvános lehetőségek.
 *
 * KRITIKUS:
 * - Nincs suitability score, ranking, AI matching, automatikus „ajánlott” sorrend; a sorrendet a felhasználó választja
 * - Ismeretlen adat ≠ nem felel meg: az ilyen lehetőség külön csoportban marad látható
 * - Nincs user profil összehasonlítás ezen az oldalon
 * - Employer NEM látja a user interakciókat (keresés, mentés)
 * - Jelentkezés: a munkáltató külső csatornáján (nincs ATS)
 */

import Link from 'next/link'
import { karrierPublicMetadata } from '@/lib/vedett-karrier/seo'
import { loadOpportunityCatalog, loadOpportunityViewer } from '@/lib/vedett-karrier/discovery/opportunity-data'
import {
  parseOpportunityFilters, searchOpportunities, hasActiveFilters, filtersToSearch, freshnessOf, formatDateHu, parsePage, paginateOutcome,
  LOCATION_OPTIONS, SCHEDULE_OPTIONS, CONDITION_PRESETS, SORT_LABEL_HU, EMPLOYMENT_LABEL_HU,
  type OpportunityCatalogItem, type SortKey,
} from '@/lib/vedett-karrier/discovery/opportunity-search'
import { VKMM_SUB_DIMENSIONS } from '@/lib/vedett-karrier/seed/vkmm-seed'
import SaveOpportunityForm from '@/components/vedett-karrier/discovery/SaveOpportunityForm'
import { KarrierFlowNav, KarrierNextStep } from '@/components/vedett-karrier/KarrierFlowNav'

export const dynamic = 'force-dynamic'
export const metadata = karrierPublicMetadata({
  title: 'Munkalehetőségek',
  description: 'Munkáltatók által feltöltött munkalehetőségek a Védett Karrierben, a munkakörnyezet valódi körülményeivel. Nincs rangsorolás, sem összesített értékelés.',
  path: '/vedett-karrier/lehetosegek',
})

const SUB = new Map(VKMM_SUB_DIMENSIONS.map(s => [s.code, s]))
const locLabel = (v: string) => SUB.get('location_type')?.categorical_labels?.[v] ?? v
const schedLabel = (v: string) => SUB.get('time_schedule_type')?.categorical_labels?.[v] ?? v

const APPLICATION_LABEL: Record<string, string> = {
  EXTERNAL_URL: 'Külső jelentkezési oldal', EMAIL: 'E-mail', CONTACT_INSTRUCTIONS: 'Kapcsolatfelvételi útmutató',
}

interface Props { searchParams?: Promise<Record<string, string | string[] | undefined>> }

function Card({ item, missing, viewer, returnTo }: { item: OpportunityCatalogItem; missing?: string[]; viewer: Awaited<ReturnType<typeof loadOpportunityViewer>>; returnTo: string }) {
  const f = freshnessOf(item)
  const loc = item.env.location_type?.categorical_value, sched = item.env.time_schedule_type?.categorical_value
  const headingId = `opp-${item.id}`
  return (
    <li className="rounded-lg border border-gray-200 bg-white p-5" aria-labelledby={headingId}>
      <div className="flex flex-wrap items-start justify-between gap-3">
        <h3 id={headingId} className="text-base font-medium text-gray-900">
          <Link href={`/vedett-karrier/lehetosegek/${item.id}`} className="hover:underline">{item.title}</Link>
        </h3>
        <label className="inline-flex items-center gap-2 text-xs font-medium text-gray-800">
          <input type="checkbox" name="id" value={item.id} form="vk-opp-compare" className="h-4 w-4 accent-teal-700" />
          Összehasonlításhoz<span className="sr-only">: {item.title}</span>
        </label>
      </div>
      <ul className="mt-2 flex flex-wrap gap-2 text-xs text-gray-700" aria-label="Fő jellemzők">
        {item.role?.familyName && <li className="rounded-full bg-gray-100 px-2 py-0.5">{item.role.familyName}</li>}
        <li className="rounded-full bg-gray-100 px-2 py-0.5">{loc ? locLabel(loc) : 'Munkavégzés helye: nincs adat'}</li>
        <li className="rounded-full bg-gray-100 px-2 py-0.5">{sched ? schedLabel(sched) : 'Munkarend: nincs adat'}</li>
        <li className="rounded-full bg-gray-100 px-2 py-0.5">{item.role?.employmentType ? EMPLOYMENT_LABEL_HU[item.role.employmentType] ?? item.role.employmentType : 'Munkaidő: nincs adat'}</li>
      </ul>
      <p className="mt-2 text-sm text-gray-700 line-clamp-3">{item.description}</p>
      {missing && missing.length > 0 && (
        <p className="mt-2 text-xs text-amber-900">Nincs adat erről: {missing.join(', ')}. Érdemes rákérdezni.</p>
      )}
      <div className="mt-3 flex flex-wrap items-center gap-x-4 gap-y-2 text-xs text-gray-600">
        <span>{APPLICATION_LABEL[item.applicationMethod] ?? 'Kapcsolatfelvétel'}</span>
        {item.validUntil && <span>Határidő: {item.validUntil}</span>}
        <span>Utolsó frissítés: {formatDateHu(f.lastUpdated)}{f.stale ? ' (régebbi adat – kérdezz rá, hogy még érvényes-e)' : ''}</span>
      </div>
      <div className="mt-3 flex flex-wrap items-center gap-3">
        <Link href={`/vedett-karrier/lehetosegek/${item.id}`} className="text-sm font-medium text-blue-700 hover:underline" aria-label={`Részletek: ${item.title}`}>Részletek →</Link>
        <SaveOpportunityForm opportunityId={item.id} title={item.title} saved={viewer.savedIds.has(item.id)} canSave={viewer.canSave} loggedIn={viewer.loggedIn} returnTo={returnTo} />
      </div>
    </li>
  )
}

export default async function LehetosegekPage(props: Props) {
  const sp = (await props.searchParams) ?? {}
  // F16: itt szándékosan nincs Suspense-es betöltési állapot és loading.tsx sem: a lista mentés-űrlapjai ugyanerre az oldalra
  // irányítanak vissza (?ok=mentve), és Suspense-határon belül a szerverművelet-átirányítás időnként nem véglegesült
  // (mérve: a POST 303-at adott, a kliens nem navigált); a loading.tsx pedig a [id] 404-ét rontaná 200-ra.
  return (
    <div className="max-w-4xl mx-auto px-4 py-10 space-y-6">
      <KarrierFlowNav current="lehetosegek" />
      <OpportunityList sp={sp} />
      <KarrierNextStep from="lehetosegek" extra={[
        { href: '/vedett-karrier/karrieriranytu/mentett-lehetosegek', label: 'Mentett lehetőségeim' },
        { href: '/vedett-karrier/karrieriranytu', label: 'Karrieriránytű' },
      ]} />
    </div>
  )
}

async function OpportunityList({ sp }: { sp: Record<string, string | string[] | undefined> }) {
  const [catalog, viewer] = await Promise.all([loadOpportunityCatalog().catch(() => []), loadOpportunityViewer()])
  const families = new Map<string, string>()
  for (const i of catalog) if (i.role?.familySlug) families.set(i.role.familySlug, i.role.familyName ?? i.role.familySlug)
  const filters = parseOpportunityFilters(sp)
  const outcome = searchOpportunities(catalog, filters)
  const paged = paginateOutcome(outcome, parsePage(sp))
  const active = hasActiveFilters(filters)
  const returnTo = `/vedett-karrier/lehetosegek${filtersToSearch(filters, paged.page)}`
  const pageHref = (n: number) => `/vedett-karrier/lehetosegek${filtersToSearch(filters, n)}`
  const ok = typeof sp.ok === 'string' ? sp.ok : null, err = typeof sp.hiba === 'string' ? sp.hiba : null
  const checkbox = 'h-4 w-4 accent-teal-700'

  return (
    <>
      <header>
        <h1 className="text-2xl font-semibold text-gray-900 mb-2">Munkalehetőségek</h1>
        <p className="text-gray-700 text-sm">Itt olyan munkákat találsz, amelyeket munkáltatók töltöttek fel a Védett Karrierbe.</p>
        <p className="text-gray-700 text-sm mt-2">
          A szűrők abban segítenek, hogy te döntsd el, mit nézel meg. Nem rangsorolunk és nem választunk helyetted.
          Ha egy szempontról nincs adat, a lehetőséget nem rejtjük el: külön mutatjuk.
        </p>
        <p className="mt-2 text-sm">
          {viewer.canSave
            ? <Link href="/vedett-karrier/karrieriranytu/mentett-lehetosegek" className="font-medium text-teal-800 underline">Mentett lehetőségeim ({viewer.savedIds.size})</Link>
            : <span className="text-gray-700">Ha bejelentkezel, elmentheted a lehetőségeket, és megnézheted, mennyire illenek hozzád a körülmények.</span>}
        </p>
      </header>

      {ok === 'mentve' && <p role="status" className="rounded-lg border border-teal-200 bg-teal-50 px-3 py-2 text-sm text-teal-900">Elmentettük a lehetőséget. Csak te látod. <Link href="/vedett-karrier/karrieriranytu/mentett-lehetosegek" className="font-medium underline">Mentett lehetőségeim</Link></p>}
      {ok === 'eltavolitva' && <p role="status" className="rounded-lg border border-teal-200 bg-teal-50 px-3 py-2 text-sm text-teal-900">Eltávolítottuk a mentett lehetőségek közül.</p>}
      {err && <p role="alert" className="rounded-lg border border-amber-300 bg-amber-50 px-3 py-2 text-sm text-amber-900">{err.slice(0, 200)}</p>}

      <form method="get" action="/vedett-karrier/lehetosegek" role="search" aria-label="Munkalehetőségek keresése és szűrése" className="rounded-xl border border-gray-200 bg-white p-4 space-y-4">
        <div>
          <label htmlFor="vk-q" className="block text-sm font-semibold text-gray-800">Keresés</label>
          <input id="vk-q" name="q" type="search" defaultValue={filters.q} maxLength={100} className="mt-1 w-full rounded-lg border border-gray-400 px-3 py-2 text-sm text-gray-900" placeholder="Például: adatrögzítés, raktár, irodai" />
        </div>
        <div className="grid gap-4 sm:grid-cols-2">
          <fieldset>
            <legend className="text-sm font-semibold text-gray-800">Munkavégzés helye</legend>
            <div className="mt-1 space-y-1">
              {LOCATION_OPTIONS.map(v => (
                <label key={v} className="flex items-center gap-2 text-sm text-gray-800"><input type="checkbox" name="hely" value={v} defaultChecked={filters.locations.includes(v)} className={checkbox} />{locLabel(v)}</label>
              ))}
            </div>
          </fieldset>
          <fieldset>
            <legend className="text-sm font-semibold text-gray-800">Munkarend</legend>
            <div className="mt-1 space-y-1">
              {SCHEDULE_OPTIONS.map(v => (
                <label key={v} className="flex items-center gap-2 text-sm text-gray-800"><input type="checkbox" name="munkarend" value={v} defaultChecked={filters.schedules.includes(v)} className={checkbox} />{schedLabel(v)}</label>
              ))}
            </div>
          </fieldset>
          <fieldset>
            <legend className="text-sm font-semibold text-gray-800">Munkaidő és távmunka</legend>
            <div className="mt-1 space-y-1">
              <label className="flex items-center gap-2 text-sm text-gray-800"><input type="checkbox" name="tavmunka" value="1" defaultChecked={filters.remote} className={checkbox} />Távmunka vagy részben távmunka</label>
              <label className="flex items-center gap-2 text-sm text-gray-800"><input type="checkbox" name="reszmunkaido" value="1" defaultChecked={filters.partTime} className={checkbox} />Részmunkaidő</label>
            </div>
          </fieldset>
          <fieldset>
            <legend className="text-sm font-semibold text-gray-800">Környezeti feltételek</legend>
            <div className="mt-1 space-y-1">
              {CONDITION_PRESETS.map(p => (
                <label key={p.key} className="flex items-center gap-2 text-sm text-gray-800"><input type="checkbox" name="kornyezet" value={p.key} defaultChecked={filters.conditions.includes(p.key)} className={checkbox} />{p.label}</label>
              ))}
            </div>
          </fieldset>
        </div>
        <div className="grid gap-4 sm:grid-cols-2">
          <div>
            <label htmlFor="vk-csalad" className="block text-sm font-semibold text-gray-800">Munkatípus</label>
            <select id="vk-csalad" name="csalad" defaultValue={filters.family ?? ''} className="mt-1 w-full rounded-lg border border-gray-400 px-3 py-2 text-sm text-gray-900">
              <option value="">Bármelyik</option>
              {filters.family && !families.has(filters.family) && <option value={filters.family}>{filters.family}</option>}
              {[...families].sort((a, b) => a[1].localeCompare(b[1], 'hu')).map(([slug, name]) => <option key={slug} value={slug}>{name}</option>)}
            </select>
          </div>
          <div>
            <label htmlFor="vk-rendezes" className="block text-sm font-semibold text-gray-800">Sorrend</label>
            <select id="vk-rendezes" name="rendezes" defaultValue={filters.sort} className="mt-1 w-full rounded-lg border border-gray-400 px-3 py-2 text-sm text-gray-900">
              {(Object.keys(SORT_LABEL_HU) as SortKey[]).map(k => <option key={k} value={k}>{SORT_LABEL_HU[k]}</option>)}
            </select>
          </div>
        </div>
        <div className="flex flex-wrap gap-3">
          <button type="submit" className="rounded-full bg-teal-700 px-5 py-2 text-sm font-semibold text-white hover:bg-teal-800">Szűrés</button>
          {active && <Link href="/vedett-karrier/lehetosegek" className="rounded-full border border-gray-300 px-5 py-2 text-sm font-semibold text-gray-800 hover:bg-gray-50">Szűrők törlése</Link>}
        </div>
      </form>

      <form id="vk-opp-compare" method="get" action="/vedett-karrier/lehetosegek/osszehasonlitas" className="rounded-xl border border-teal-200 bg-teal-50 p-3 text-sm text-gray-800 flex flex-wrap items-center gap-3">
        <span>Jelölj ki 2–3 lehetőséget, és nézd meg őket egymás mellett.</span>
        <button type="submit" className="rounded-full bg-teal-700 px-4 py-1.5 text-sm font-semibold text-white hover:bg-teal-800">Összehasonlítás</button>
      </form>

      {catalog.length === 0 ? (
        <div className="rounded-xl border border-gray-200 bg-white px-4 py-10 text-center" data-testid="vk-opp-empty">
          <h2 className="text-lg font-semibold text-gray-900">Jelenleg nincs elérhető munkalehetőség</h2>
          <p className="mt-2 text-sm text-gray-700">Még egyetlen munkáltató sem tett közzé lehetőséget, vagy a korábbiak lezárultak. Nézz vissza később.</p>
          <p className="mt-3 text-sm"><Link href="/vedett-karrier/munkakorcsaladok" className="font-medium text-teal-800 underline">Addig is: munkakörtípusok áttekintése</Link></p>
        </div>
      ) : paged.shownTotal === 0 ? (
        <div className="rounded-xl border border-gray-200 bg-white px-4 py-8 text-center" data-testid="vk-opp-noresult">
          <h2 className="text-lg font-semibold text-gray-900">Nincs a keresésnek megfelelő lehetőség</h2>
          <p role="status" className="mt-2 text-sm text-gray-700">
            {catalog.length} lehetőség közül egyik sem felel meg a megadott szövegnek és szempontoknak. Próbálj kevesebb szempontot vagy másik keresőszót.
          </p>
          {active && <p className="mt-3 text-sm"><Link href="/vedett-karrier/lehetosegek" className="font-medium text-teal-800 underline">Szűrők törlése</Link></p>}
        </div>
      ) : (
        <>
          <p role="status" className="text-sm text-gray-800">
            {active
              ? `${outcome.matching.length} lehetőség felel meg minden kiválasztott szempontnak, ${outcome.partlyUnknown.length} lehetőségnél egy vagy több szempontról nincs adat, ${outcome.excludedCount} nem felel meg.`
              : `${catalog.length} lehetőség. Sorrend: ${SORT_LABEL_HU[filters.sort].toLowerCase()}.`}
            {paged.pageCount > 1 && ` Ezen az oldalon: ${paged.from}–${paged.to}. (${paged.page}. oldal / ${paged.pageCount})`}
          </p>
          {(paged.matching.length > 0 || paged.page === 1) && (
            <section aria-labelledby="vk-opp-match" className="space-y-3">
              <h2 id="vk-opp-match" className="text-lg font-semibold text-gray-900">{active ? 'Megfelel a kiválasztott szempontoknak' : 'Lehetőségek'}</h2>
              {paged.matching.length === 0
                ? <p className="text-sm text-gray-700">Nincs olyan lehetőség, amely minden szempontnak bizonyítottan megfelel.</p>
                : <ul className="space-y-4" data-testid="vk-opp-list">{paged.matching.map(i => <Card key={i.id} item={i} viewer={viewer} returnTo={returnTo} />)}</ul>}
            </section>
          )}
          {paged.partlyUnknown.length > 0 && (
            <section aria-labelledby="vk-opp-unknown" className="space-y-3">
              <h2 id="vk-opp-unknown" className="text-lg font-semibold text-gray-900">Néhány szempontról nincs adat</h2>
              <p className="text-sm text-gray-700">Ezek a lehetőségek egyik szempontnak sem mondanak ellent, de valamelyikről nem adott meg információt a munkáltató. A hiányzó adat nem jelent nehézséget.</p>
              <ul className="space-y-4" data-testid="vk-opp-list-unknown">{paged.partlyUnknown.map(p => <Card key={p.item.id} item={p.item} missing={p.missing} viewer={viewer} returnTo={returnTo} />)}</ul>
            </section>
          )}
          {paged.pageCount > 1 && (
            <nav aria-label="Lapozás" className="flex flex-wrap items-center justify-between gap-3 border-t border-gray-200 pt-4 text-sm" data-testid="vk-opp-pager">
              {paged.page > 1
                ? <Link href={pageHref(paged.page - 1)} rel="prev" className="rounded-full border border-gray-300 px-4 py-2 font-semibold text-gray-800 hover:bg-gray-50">← Előző oldal</Link>
                : <span aria-hidden="true" />}
              <span className="text-gray-800" aria-current="page">{paged.page}. oldal / {paged.pageCount}</span>
              {paged.page < paged.pageCount
                ? <Link href={pageHref(paged.page + 1)} rel="next" className="rounded-full border border-gray-300 px-4 py-2 font-semibold text-gray-800 hover:bg-gray-50">Következő oldal →</Link>
                : <span aria-hidden="true" />}
            </nav>
          )}
        </>
      )}
    </>
  )
}
