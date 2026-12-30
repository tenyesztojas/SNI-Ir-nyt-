/**
 * Védett Karrier – Karrieriránytű 2.0 (F17)
 * /vedett-karrier/karrieriranytu
 * Server Component (auth guard: page-szintű getUser() redirect + személyre szabási hozzájárulás)
 *
 * Felfedezés érdeklődés és képességek alapján, munkakörnyezeti preferenciák, erősségek és fejleszthető képességek,
 * bizonytalan információk, tisztázandó kérdések, alternatívák, következő lépések, 2–3 munkatípus összehasonlítása,
 * opcionális fejlődési terv. Minden blokk jelöli az adat eredetét (dokumentált / előzetes / saját válasz /
 * bizonytalan következtetés).
 *
 * NEM jelenít: százalék, csillagos score, ranghely, "legjobb találat", alkalmassági minősítés, diagnózis,
 * elhelyezkedési ígéret.
 */

import Link from 'next/link'
import { Suspense } from 'react'
import { redirect } from 'next/navigation'
import { getCurrentUser } from '@/lib/vedett-karrier/discovery/session'
import { loadCompassData } from '@/lib/vedett-karrier/discovery/data'
import { runCareerDiscovery } from '@/lib/vedett-karrier/discovery/engine'
import { buildCompassFamilyView, summarizePreferences, COMPARE_MIN, COMPARE_MAX } from '@/lib/vedett-karrier/discovery/compass'
import { VKMM_SUB_DIMENSIONS } from '@/lib/vedett-karrier/seed/vkmm-seed'
import CompassFamilyCard from '@/components/vedett-karrier/discovery/CompassFamilyCard'
import ProvenanceBadge, { ProvenanceLegend } from '@/components/vedett-karrier/discovery/ProvenanceBadge'
import InsufficientDataBanner from '@/components/vedett-karrier/discovery/InsufficientDataBanner'
import { requireKarrierPersonalization } from '@/lib/vedett-karrier/legal/consent'
import { KarrierFlowNav, KarrierNextStep, KarrierPrivacyNote } from '@/components/vedett-karrier/KarrierFlowNav'
import { KarrierLoading } from '@/components/vedett-karrier/KarrierStatus'

export const dynamic = 'force-dynamic'
export const metadata = { title: 'Karrieriránytű' }

const VIEWS = [
  { key: 'osszes', label: 'Minden javaslat' },
  { key: 'erdeklodes', label: 'Érdeklődésed alapján' },
  { key: 'kepessegek', label: 'Képességeid alapján' },
] as const
type ViewKey = typeof VIEWS[number]['key']

interface Props { searchParams?: Promise<{ nezet?: string; hiba?: string }> }

export default async function KarrieriranytuPage(props: Props) {
  const user = await getCurrentUser()
  if (!user) redirect('/belepes?next=/vedett-karrier/karrieriranytu')
  await requireKarrierPersonalization(user.id, '/vedett-karrier/karrieriranytu')   // F5: hozzájárulás nélkül nincs személyre szabott adat

  const sp = (await props.searchParams) ?? {}
  const view: ViewKey = VIEWS.some(v => v.key === sp.nezet) ? (sp.nezet as ViewKey) : 'osszes'

  // F16: a kapu (bejelentkezés, hozzájárulás) a Suspense ELŐTT dönt, így az átirányítás valódi HTTP-átirányítás marad;
  // a számításigényes rész betöltési állapottal streamel (loading.tsx itt a gyermekoldalak átirányítási státuszát rontaná).
  return (
    <div className="max-w-4xl mx-auto px-4 py-8 space-y-6">
      <KarrierFlowNav current="karrieriranytu" />
      <Suspense fallback={<KarrierLoading label="Karrieriránytű betöltése…" />}>
        <CompassBody userId={user.id} view={view} hiba={sp.hiba} />
      </Suspense>
      <KarrierPrivacyNote />
      <KarrierNextStep from="karrieriranytu" extra={[
        { href: '/vedett-karrier/lehetosegek', label: 'Munkalehetőségek böngészése' },
        { href: '/vedett-karrier/karrieriranytu/mentett-lehetosegek', label: 'Mentett lehetőségeim' },
        { href: '/vedett-karrier/karrieriranytu/fejlodesi-terv', label: 'Fejlődési tervem' },
      ]} />
    </div>
  )
}

async function CompassBody({ userId, view, hiba }: { userId: string; view: ViewKey; hiba?: string }) {
  const sp = { hiba }
  const data = await loadCompassData(userId)
  const output = runCareerDiscovery(data.input)
  const ctx = { families: data.input.families, skills: data.skills, userSkills: data.input.userSkills, savedRows: data.savedRows, subDimensions: VKMM_SUB_DIMENSIONS, familySkillSets: data.input.familySkillSets }
  const shown = output.results.filter(r => view === 'osszes' || (view === 'erdeklodes' ? r.reason_codes.includes('interest_match') : r.reason_codes.includes('has_skills')))
  const views = shown.map(r => buildCompassFamilyView(r, ctx))
  const prefs = summarizePreferences(data.savedRows, VKMM_SUB_DIMENSIONS)
  const interests = data.input.careerInterests.filter(i => i.interest_level !== 'curious')
  const famName = new Map(data.input.families.map(f => [f.slug, f.name_hu]))

  return (
    <>
      <header className="space-y-2">
        <h1 className="text-2xl font-bold text-gray-900">Karrieriránytű</h1>
        <p className="text-sm text-gray-700">
          Ötleteket mutatunk, milyen munkatípusokat érdemes lehet megnézned. A válaszaidból indulunk ki.
          Ez segítség a kereséshez: nem értékel, nem diagnosztizál, és nem ígér állást. Más munkákat is bármikor megnézhetsz.
        </p>
        <nav aria-label="Karrieriránytű részei" className="flex flex-wrap gap-2 text-sm">
          <Link href="/vedett-karrier/karrieriranytu/fejlodesi-terv" className="rounded-full border border-gray-300 bg-white px-3 py-1.5 font-medium text-gray-800 hover:bg-gray-50">Fejlődési tervem (nem kötelező)</Link>
          <Link href="/vedett-karrier/karrieriranytu/mentett-lehetosegek" className="rounded-full border border-gray-300 bg-white px-3 py-1.5 font-medium text-gray-800 hover:bg-gray-50">Mentett lehetőségeim</Link>
          <Link href="/vedett-karrier/munkakorcsaladok" className="rounded-full border border-gray-300 bg-white px-3 py-1.5 font-medium text-gray-800 hover:bg-gray-50">Összes munkatípus</Link>
        </nav>
      </header>

      <ProvenanceLegend />

      <section aria-labelledby="vk-own-answers" className="rounded-xl border border-gray-200 bg-white p-4 space-y-3">
        <h2 id="vk-own-answers" className="flex flex-wrap items-center gap-2 text-base font-semibold text-gray-900">Amit eddig megadtál <ProvenanceBadge kind="own" /></h2>
        <div className="grid gap-4 sm:grid-cols-3 text-sm text-gray-800">
          <div>
            <h3 className="text-xs font-semibold uppercase tracking-wide text-gray-700 mb-1">Érdeklődés</h3>
            {interests.length === 0 ? <p className="text-xs text-gray-600">Még nem jelöltél érdeklődést. A munkatípusok oldalán megteheted.</p> : (
              <ul className="list-disc pl-5 text-xs space-y-0.5">{interests.map(i => <li key={i.id}>{famName.get(i.job_family_slug) ?? i.job_family_slug}</li>)}</ul>
            )}
          </div>
          <div>
            <h3 className="text-xs font-semibold uppercase tracking-wide text-gray-700 mb-1">Képességek</h3>
            <p className="text-xs">{data.input.userSkills.length} képességet jelöltél.</p>
            <Link href="/vedett-karrier/kepessegek" className="inline-flex min-h-6 items-center text-xs font-medium text-teal-800 underline">Képességtérkép</Link>
          </div>
          <div>
            <h3 className="text-xs font-semibold uppercase tracking-wide text-gray-700 mb-1">Munkakörnyezeti preferenciák</h3>
            {prefs.length === 0 ? <p className="text-xs text-gray-600">Még nincs kitöltve.</p> : (
              <ul className="space-y-0.5 text-xs">{prefs.map(p => (
                <li key={p.code}><strong className="font-semibold">{p.name}:</strong> {p.text}{p.important ? ' (fontos neked)' : ''}</li>
              ))}</ul>
            )}
            <Link href="/vedett-karrier/munkaprofil" className="inline-flex min-h-6 items-center text-xs font-medium text-teal-800 underline">Munkaprofil</Link>
          </div>
        </div>
      </section>

      {!output.hasEnoughData ? (
        <InsufficientDataBanner allFamilies={data.input.families} />
      ) : (
        <section aria-labelledby="vk-discovery" className="space-y-4">
          <h2 id="vk-discovery" className="text-lg font-semibold text-gray-900">Munkatípusok, amelyeket érdemes lehet megnézned</h2>
          <nav aria-label="Felfedezési nézet" className="flex flex-wrap gap-2">
            {VIEWS.map(v => (
              <Link key={v.key} href={v.key === 'osszes' ? '/vedett-karrier/karrieriranytu' : `/vedett-karrier/karrieriranytu?nezet=${v.key}`}
                aria-current={view === v.key ? 'page' : undefined}
                className={`rounded-full px-3 py-1.5 text-sm font-medium border ${view === v.key ? 'border-teal-700 bg-teal-700 text-white' : 'border-gray-300 bg-white text-gray-800 hover:bg-gray-50'}`}>
                {v.label}
              </Link>
            ))}
          </nav>
          <p className="text-xs text-gray-600">A sorrend nem rangsor: előbb azokat mutatjuk, amelyeket érdeklődésként jelöltél, utána a képességeid alapján talált munkatípusokat.</p>

          <form id="vk-compare-form" method="get" action="/vedett-karrier/karrieriranytu/osszehasonlitas" className="rounded-xl border border-teal-200 bg-teal-50 p-3 text-sm text-gray-800 flex flex-wrap items-center gap-3">
            <span>Jelölj ki {COMPARE_MIN}–{COMPARE_MAX} munkatípust az „Összehasonlításhoz” jelölőnégyzettel, és nézd meg őket egymás mellett.</span>
            <button type="submit" className="rounded-full bg-teal-700 px-4 py-1.5 text-sm font-semibold text-white hover:bg-teal-800">Összehasonlítás</button>
          </form>
          {sp.hiba === 'osszehasonlitas' && <p role="alert" className="text-sm text-amber-800">Az összehasonlításhoz legalább {COMPARE_MIN} munkatípust jelölj ki (legfeljebb {COMPARE_MAX}-at).</p>}

          {views.length === 0 ? (
            <p className="text-sm text-gray-700">Ebben a nézetben most nincs javaslat. Nézd meg a „Minden javaslat” nézetet.</p>
          ) : (
            <div className="space-y-4">
              {views.map(v => <CompassFamilyCard key={v.slug} view={v} compareFormId="vk-compare-form" />)}
            </div>
          )}
        </section>
      )}
    </>
  )
}
