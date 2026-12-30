/**
 * Védett Karrier – F17 munkatípusok összehasonlítása (2–3 egymás mellett)
 * /vedett-karrier/karrieriranytu/osszehasonlitas?csaladok=a&csaladok=b[&csaladok=c]
 * Személyre szabott (saját válaszok) → bejelentkezés + hozzájárulási kapu.
 * Nincs „győztes”, pontszám vagy rangsor: a táblázat csak egymás mellé teszi az információt.
 */
import Link from 'next/link'
import { redirect } from 'next/navigation'
import { getCurrentUser } from '@/lib/vedett-karrier/discovery/session'
import { loadCompassData } from '@/lib/vedett-karrier/discovery/data'
import { buildCompassFamilyView, parseCompareSlugs, resultForFamily, COMPARE_MIN, type CompassFamilyView } from '@/lib/vedett-karrier/discovery/compass'
import { VKMM_SUB_DIMENSIONS } from '@/lib/vedett-karrier/seed/vkmm-seed'
import ProvenanceBadge from '@/components/vedett-karrier/discovery/ProvenanceBadge'
import { requireKarrierPersonalization } from '@/lib/vedett-karrier/legal/consent'
import type { Provenance } from '@/lib/vedett-karrier/discovery/compass'
import { KarrierFlowNav, KarrierNextStep } from '@/components/vedett-karrier/KarrierFlowNav'

export const dynamic = 'force-dynamic'
export const metadata = { title: 'Munkatípusok összehasonlítása' }

interface Props { searchParams?: Promise<{ csaladok?: string | string[] }> }

type Row = { label: string; provenance?: (v: CompassFamilyView) => Provenance | null; render: (v: CompassFamilyView) => React.ReactNode }
const list = (items: string[], empty: string) => items.length === 0
  ? <span className="text-gray-600">{empty}</span>
  : <ul className="list-disc space-y-0.5 pl-4">{items.map((x, i) => <li key={i}>{x}</li>)}</ul>

const ROWS: Row[] = [
  { label: 'Röviden', provenance: v => v.descriptionProvenance, render: v => v.summary },
  { label: 'Tipikus feladatok', provenance: v => v.descriptionProvenance, render: v => list(v.typicalTasks, 'Nincs megadva.') },
  { label: 'Miért lehet érdekes neked?', provenance: () => 'own', render: v => list(v.whyShown.map(w => w.text), 'Ezt te választottad összehasonlításra.') },
  { label: 'Erősségeid ehhez', provenance: () => 'own', render: v => list(v.strengths.map(s => s.name), 'Még nem jelöltél ide kapcsolódó képességet.') },
  { label: 'Fejleszthető képességek', provenance: v => v.skillProvenance, render: v => list(v.developable.map(s => s.name), 'Nincs ide jelölt tanulható képesség.') },
  { label: 'Kapcsolódó képességek', provenance: v => v.skillProvenance, render: v => list(v.related.map(s => s.name), '–') },
  { label: 'Munkakörülmények: ami illeszkedhet', provenance: v => (v.environment ? 'inference' : null), render: v => v.environment ? list(v.environment.fits, 'Nincs ilyen adat.') : <span className="text-gray-600">Nincs általános adat.</span> },
  { label: 'Munkakörülmények: amire érdemes rákérdezni', provenance: v => (v.environment ? 'inference' : null), render: v => v.environment ? list(v.environment.mayBeHard, 'Nincs ilyen adat.') : <span className="text-gray-600">Nincs általános adat.</span> },
  { label: 'Bizonytalan információk', render: v => list(v.uncertain, '–') },
  { label: 'Tisztázandó kérdések', render: v => list(v.questions, 'Most nincs javasolt kérdés.') },
  { label: 'Belépési szint', provenance: v => v.descriptionProvenance, render: v => v.entryThreshold || '–' },
  { label: 'Továbblépési lehetőségek', provenance: v => v.descriptionProvenance, render: v => list(v.growthPaths, '–') },
]

export default async function OsszehasonlitasPage(props: Props) {
  const user = await getCurrentUser()
  if (!user) redirect('/belepes?next=/vedett-karrier/karrieriranytu/osszehasonlitas')
  await requireKarrierPersonalization(user.id, '/vedett-karrier/karrieriranytu/osszehasonlitas')

  const sp = (await props.searchParams) ?? {}
  const data = await loadCompassData(user.id)
  const bySlug = new Map(data.input.families.map(f => [f.slug, f]))
  const slugs = parseCompareSlugs(sp.csaladok, new Set(bySlug.keys()))
  if (slugs.length < COMPARE_MIN) redirect('/vedett-karrier/karrieriranytu?hiba=osszehasonlitas')

  const ctx = { families: data.input.families, skills: data.skills, userSkills: data.input.userSkills, savedRows: data.savedRows, subDimensions: VKMM_SUB_DIMENSIONS, familySkillSets: data.input.familySkillSets }
  const views = slugs.map(s => buildCompassFamilyView(resultForFamily(bySlug.get(s)!, data.input), ctx))

  return (
    <div className="max-w-5xl mx-auto px-4 py-8 space-y-6">
      <KarrierFlowNav current="karrieriranytu" sub="Munkatípusok összehasonlítása" />
      <p className="text-sm"><Link href="/vedett-karrier/karrieriranytu" className="inline-flex min-h-6 items-center font-medium text-teal-800 underline">← Vissza a Karrieriránytűhöz</Link></p>
      <header className="space-y-2">
        <h1 className="text-2xl font-bold text-gray-900">Munkatípusok egymás mellett</h1>
        <p className="text-sm text-gray-700">Az összehasonlítás nem választ helyetted, és nem állít sorrendet. Azt mutatja meg, miben hasonlítanak és miben térnek el.</p>
      </header>

      {/* Asztali nézet: táblázat oszlopfejlécekkel és sorfejlécekkel */}
      <div className="hidden md:block">
        <table className="w-full table-fixed border-collapse text-sm text-gray-800">
          <caption className="sr-only">{views.map(v => v.name).join(', ')} összehasonlítása</caption>
          <thead>
            <tr>
              <th scope="col" className="w-48 border-b border-gray-200 p-2 text-left text-xs font-semibold uppercase tracking-wide text-gray-700">Szempont</th>
              {views.map(v => (
                <th key={v.slug} scope="col" className="border-b border-gray-200 p-2 text-left align-bottom">
                  <Link href={`/vedett-karrier/munkakorcsaladok/${v.slug}`} className="text-base font-semibold text-teal-800 underline">{v.name}</Link>
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {ROWS.map(r => (
              <tr key={r.label} className="align-top">
                <th scope="row" className="border-b border-gray-100 p-2 text-left text-xs font-semibold text-gray-700">{r.label}</th>
                {views.map(v => {
                  const p = r.provenance?.(v)
                  return (
                    <td key={v.slug} className="border-b border-gray-100 p-2 text-xs">
                      {p ? <div className="mb-1"><ProvenanceBadge kind={p} /></div> : null}
                      {r.render(v)}
                    </td>
                  )
                })}
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      {/* Mobil nézet: munkatípusonként egymás alatt, ugyanazokkal a szempontokkal */}
      <div className="space-y-4 md:hidden">
        {views.map(v => (
          <section key={v.slug} aria-labelledby={`cmp-${v.slug}`} className="rounded-xl border border-gray-200 bg-white p-4">
            <h2 id={`cmp-${v.slug}`} className="text-base font-semibold text-gray-900">{v.name}</h2>
            <dl className="mt-2 space-y-3">
              {ROWS.map(r => {
                const p = r.provenance?.(v)
                return (
                  <div key={r.label}>
                    <dt className="flex flex-wrap items-center gap-2 text-xs font-semibold text-gray-700">{r.label}{p ? <ProvenanceBadge kind={p} /> : null}</dt>
                    <dd className="mt-0.5 text-xs text-gray-800">{r.render(v)}</dd>
                  </div>
                )
              })}
            </dl>
          </section>
        ))}
      </div>

      <KarrierNextStep from="karrieriranytu"
        primary={{ href: `/vedett-karrier/lehetosegek?csalad=${encodeURIComponent(views[0].slug)}`, label: `Munkalehetőségek: ${views[0].name}` }}
        extra={[
          ...views.slice(1).map(v => ({ href: `/vedett-karrier/lehetosegek?csalad=${encodeURIComponent(v.slug)}`, label: `Munkalehetőségek: ${v.name}` })),
          { href: `/vedett-karrier/karrieriranytu/fejlodesi-terv?csalad=${encodeURIComponent(views[0].slug)}`, label: 'Fejlődési terv készítése' },
          { href: '/vedett-karrier/karrieriranytu', label: 'Vissza a Karrieriránytűhöz' },
        ]} />
    </div>
  )
}
