/**
 * Védett Karrier – F18 munkalehetőségek összehasonlítása (2–3 egymás mellett)
 * /vedett-karrier/lehetosegek/osszehasonlitas?id=…&id=…
 * Nyilvános adat (nem használ személyes profilt). Nincs „győztes”, pontszám vagy rangsor.
 * Hiányzó adat: „Nincs adat” / „a munkáltató szerint helyzettől függ” – semleges, nem negatív.
 */
import Link from 'next/link'
import { loadOpportunitiesByIds } from '@/lib/vedett-karrier/discovery/opportunity-data'
import { parseCompareIds, comparisonRows, freshnessOf, formatDateHu, missingInfoOf, EMPLOYMENT_LABEL_HU } from '@/lib/vedett-karrier/discovery/opportunity-search'
import { VKMM_SUB_DIMENSIONS } from '@/lib/vedett-karrier/seed/vkmm-seed'
import { KarrierFlowNav, KarrierNextStep } from '@/components/vedett-karrier/KarrierFlowNav'

export const dynamic = 'force-dynamic'
export const metadata = { title: 'Munkalehetőségek összehasonlítása – Védett Karrier' }

interface Props { searchParams?: Promise<{ id?: string | string[] }> }

const cellCls = { value: 'text-gray-900', employer_unknown: 'text-amber-900', none: 'text-gray-600 italic' } as const

export default async function OppComparePage(props: Props) {
  const sp = (await props.searchParams) ?? {}
  const ids = parseCompareIds(sp.id)
  const found = ids.length >= 2 ? await loadOpportunitiesByIds(ids).catch(() => []) : []
  const items = ids.map(id => found.find(f => f.id === id)).filter((x): x is NonNullable<typeof x> => !!x)

  if (items.length < 2) {
    return (
      <div className="max-w-3xl mx-auto px-4 py-10 space-y-4">
        <KarrierFlowNav current="lehetosegek" sub="Összehasonlítás" />
        <h1 className="text-2xl font-semibold text-gray-900">Munkalehetőségek összehasonlítása</h1>
        <p role="alert" className="text-sm text-gray-800">Az összehasonlításhoz legalább 2 (legfeljebb 3) elérhető lehetőséget jelölj ki a listában.</p>
        <Link href="/vedett-karrier/lehetosegek" className="text-sm font-medium text-teal-800 underline">← Vissza a munkalehetőségekhez</Link>
        <KarrierNextStep from="lehetosegek" primary={{ href: '/vedett-karrier/lehetosegek', label: 'Lehetőségek kijelölése' }}
          extra={{ href: '/vedett-karrier/karrieriranytu/mentett-lehetosegek', label: 'Mentett lehetőségeim' }} />
      </div>
    )
  }

  const basics: { label: string; cell: (i: typeof items[number]) => string }[] = [
    { label: 'Munkatípus', cell: i => i.role?.familyName ?? 'Nincs adat' },
    { label: 'Munkaidő', cell: i => (i.role?.employmentType ? EMPLOYMENT_LABEL_HU[i.role.employmentType] ?? i.role.employmentType : 'Nincs adat') },
    { label: 'Határidő', cell: i => i.validUntil ?? 'Nincs megadva' },
    { label: 'Utolsó frissítés', cell: i => formatDateHu(freshnessOf(i).lastUpdated) },
    { label: 'Adat van', cell: i => { const m = missingInfoOf(i, VKMM_SUB_DIMENSIONS); return `${m.withValue} körülményről (${m.total}-ból)` } },
  ]
  const rows = comparisonRows(items, VKMM_SUB_DIMENSIONS)

  return (
    <div className="max-w-5xl mx-auto px-4 py-10 space-y-6">
      <KarrierFlowNav current="lehetosegek" sub="Összehasonlítás" />
      <p className="text-sm"><Link href="/vedett-karrier/lehetosegek" className="font-medium text-teal-800 underline">← Vissza a munkalehetőségekhez</Link></p>
      <header className="space-y-2">
        <h1 className="text-2xl font-semibold text-gray-900">Munkalehetőségek egymás mellett</h1>
        <p className="text-sm text-gray-700">Az összehasonlítás nem választ helyetted és nem rangsorol. A „Nincs adat” nem jelent nehézséget – érdemes rákérdezni.</p>
      </header>

      <div className="hidden md:block">
        <table className="w-full table-fixed border-collapse text-sm">
          <caption className="sr-only">{items.map(i => i.title).join(', ')} összehasonlítása</caption>
          <thead>
            <tr>
              <th scope="col" className="w-56 border-b border-gray-200 p-2 text-left text-xs font-semibold uppercase tracking-wide text-gray-700">Szempont</th>
              {items.map(i => <th key={i.id} scope="col" className="border-b border-gray-200 p-2 text-left"><Link href={`/vedett-karrier/lehetosegek/${i.id}`} className="font-semibold text-teal-800 underline">{i.title}</Link></th>)}
            </tr>
          </thead>
          <tbody>
            {basics.map(b => (
              <tr key={b.label}><th scope="row" className="border-b border-gray-100 p-2 text-left text-xs font-semibold text-gray-700">{b.label}</th>
                {items.map(i => <td key={i.id} className="border-b border-gray-100 p-2 text-xs text-gray-900">{b.cell(i)}</td>)}</tr>
            ))}
            {rows.map(r => (
              <tr key={r.code}><th scope="row" className="border-b border-gray-100 p-2 text-left text-xs font-semibold text-gray-700">{r.name}</th>
                {r.cells.map((c, k) => <td key={k} className={`border-b border-gray-100 p-2 text-xs ${cellCls[c.kind]}`}>{c.text}</td>)}</tr>
            ))}
          </tbody>
        </table>
      </div>

      <div className="space-y-4 md:hidden">
        {items.map((i, idx) => (
          <section key={i.id} aria-labelledby={`oc-${i.id}`} className="rounded-xl border border-gray-200 bg-white p-4">
            <h2 id={`oc-${i.id}`} className="text-base font-semibold"><Link href={`/vedett-karrier/lehetosegek/${i.id}`} className="text-teal-800 underline">{i.title}</Link></h2>
            <dl className="mt-2 space-y-2">
              {basics.map(b => <div key={b.label}><dt className="text-xs font-semibold text-gray-700">{b.label}</dt><dd className="text-xs text-gray-900">{b.cell(i)}</dd></div>)}
              {rows.map(r => <div key={r.code}><dt className="text-xs font-semibold text-gray-700">{r.name}</dt><dd className={`text-xs ${cellCls[r.cells[idx].kind]}`}>{r.cells[idx].text}</dd></div>)}
            </dl>
          </section>
        ))}
      </div>

      <KarrierNextStep from="lehetosegek" extra={[
        { href: '/vedett-karrier/karrieriranytu/mentett-lehetosegek', label: 'Mentett lehetőségeim' },
        { href: '/vedett-karrier/lehetosegek', label: 'Vissza a munkalehetőségekhez' },
      ]} />
    </div>
  )
}
