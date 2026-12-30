/**
 * F17 – Karrieriránytű-kártya (szerverkomponens, JavaScript nélkül is teljes értékű).
 * Nincs pontszám, százalék, ranghely vagy „legjobb találat”; a képességhiány „fejleszthető”, nem alkalmatlanság;
 * az ismeretlen adat semleges „bizonytalan” blokkban jelenik meg. Minden blokk jelöli az adat eredetét.
 */
import Link from 'next/link'
import type { CompassFamilyView, SkillItem } from '@/lib/vedett-karrier/discovery/compass'
import ProvenanceBadge from './ProvenanceBadge'

function SkillList({ items, empty }: { items: SkillItem[]; empty: string }) {
  if (items.length === 0) return <p className="text-xs text-gray-600">{empty}</p>
  return (
    <ul className="flex flex-wrap gap-1.5">
      {items.map(s => (
        <li key={s.code} className="rounded-full border border-gray-200 bg-gray-50 px-2.5 py-0.5 text-xs text-gray-800">
          {s.name}{s.enjoys ? <span className="text-gray-600"> · szívesen csinálod</span> : null}
        </li>
      ))}
    </ul>
  )
}

function Block({ title, badge, children }: { title: string; badge?: React.ReactNode; children: React.ReactNode }) {
  return (
    <div className="space-y-1.5">
      <h4 className="flex flex-wrap items-center gap-2 text-xs font-semibold uppercase tracking-wide text-gray-700">{title}{badge}</h4>
      {children}
    </div>
  )
}

export default function CompassFamilyCard({ view, compareFormId, headingLevel = 3 }: { view: CompassFamilyView; compareFormId?: string; headingLevel?: 2 | 3 }) {
  const H = headingLevel === 2 ? 'h2' : 'h3'
  const id = `vk-family-${view.slug}`
  return (
    <article aria-labelledby={id} className="rounded-xl border border-gray-200 bg-white p-5 shadow-sm">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <H id={id} className="text-base font-semibold text-gray-900">{view.name}</H>
        {compareFormId && (
          <label className="inline-flex items-center gap-2 rounded-lg border border-gray-300 px-3 py-1.5 text-xs font-medium text-gray-800 hover:bg-gray-50">
            <input type="checkbox" name="csaladok" value={view.slug} form={compareFormId} className="h-5 w-5 accent-teal-700" />
            Összehasonlításhoz
          </label>
        )}
      </div>

      <p className="mt-2 text-sm text-gray-700">{view.summary}</p>
      <p className="mt-1"><ProvenanceBadge kind={view.descriptionProvenance} /></p>

      {view.typicalTasks.length > 0 && (
        <ul className="mt-3 space-y-1">
          {view.typicalTasks.map((t, i) => (
            <li key={i} className="flex gap-2 text-xs text-gray-700"><span aria-hidden="true" className="text-teal-700">•</span>{t}</li>
          ))}
        </ul>
      )}

      <div className="mt-4 space-y-1.5">
        <h4 className="text-xs font-semibold uppercase tracking-wide text-gray-700">Miért mutatjuk?</h4>
        <ul className="space-y-1">
          {view.whyShown.map((w, i) => (
            <li key={i} className="flex flex-wrap items-center gap-2 text-sm text-gray-800">{w.text} <ProvenanceBadge kind={w.provenance} /></li>
          ))}
        </ul>
        <p className="text-xs text-gray-600"><ProvenanceBadge kind="inference" /> A javaslat csak egy lehetőség a kereséshez, nem értékel téged.</p>
      </div>

      <div className="mt-4 grid gap-4 sm:grid-cols-2">
        <Block title="Erősségeid ehhez" badge={<ProvenanceBadge kind="own" />}>
          <SkillList items={view.strengths} empty="Még nem jelöltél ide kapcsolódó képességet. Ez nem jelenti, hogy nem menne." />
        </Block>
        <Block title="Fejleszthető képességek" badge={<ProvenanceBadge kind={view.skillProvenance} />}>
          <SkillList items={view.developable} empty="Nincs ide jelölt tanulható képesség." />
          <p className="text-xs text-gray-600">Ezek tanulhatók. Ha valami még nincs meg, az nem jelenti, hogy nem lennél alkalmas.</p>
        </Block>
      </div>

      {view.environment && (
        <div className="mt-4 rounded-lg bg-gray-50 p-3 text-xs text-gray-700 space-y-1.5">
          <h4 className="flex flex-wrap items-center gap-2 font-semibold text-gray-800">Munkakörülmények – általános kép <ProvenanceBadge kind="inference" /> <ProvenanceBadge kind={view.environment.provenance} /></h4>
          {view.environment.fits.length > 0 && <p><span aria-hidden="true">✓ </span><strong>Ami illeszkedhet a válaszaidhoz:</strong> {view.environment.fits.join(', ')}</p>}
          {view.environment.mayBeHard.length > 0 && <p><span aria-hidden="true">! </span><strong>Amire érdemes rákérdezni:</strong> {view.environment.mayBeHard.join(', ')}</p>}
          <p className="text-gray-600">Általános adat {view.environment.coverage.withReference} körülményről van ({view.environment.coverage.total}-ból). Egy konkrét munkahelyen mások lehetnek a körülmények.</p>
        </div>
      )}

      <details className="mt-4 group rounded-lg border border-gray-200">
        <summary className="cursor-pointer select-none rounded-lg px-3 py-2 text-sm font-semibold text-teal-800 hover:bg-gray-50 focus:outline-none focus-visible:ring-2 focus-visible:ring-teal-600">
          Részletek: bizonytalanságok, kérdések, alternatívák, következő lépések
        </summary>
        <div className="space-y-4 px-3 pb-3 pt-1">
          {view.related.length > 0 && (
            <Block title="Kapcsolódó képességek" badge={<ProvenanceBadge kind={view.skillProvenance} />}>
              <SkillList items={view.related} empty="" />
              <p className="text-xs text-gray-600">Ezeket gyakran használják ebben a munkatípusban. Nem feltételek.</p>
            </Block>
          )}
          <Block title="Bizonytalan információk">
            <ul className="list-disc space-y-1 pl-5 text-xs text-gray-700">{view.uncertain.map((u, i) => <li key={i}>{u}</li>)}</ul>
          </Block>
          <Block title="Tisztázandó kérdések" badge={view.questions.length ? <ProvenanceBadge kind="inference" /> : undefined}>
            {view.questions.length === 0
              ? <p className="text-xs text-gray-600">Most nincs javasolt kérdés. Bármit megkérdezhetsz, ami fontos neked.</p>
              : <ul className="list-disc space-y-1 pl-5 text-xs text-gray-700">{view.questions.map((q, i) => <li key={i}>{q}</li>)}</ul>}
          </Block>
          {view.alternatives.length > 0 && (
            <Block title="Alternatív munkakörök">
              <ul className="space-y-1 text-xs text-gray-700">
                {view.alternatives.map((a, i) => (
                  <li key={i} className="flex flex-wrap items-center gap-2">
                    {a.kind === 'family' && a.slug
                      ? <Link className="inline-flex min-h-6 items-center font-medium text-teal-800 underline" href={`/vedett-karrier/munkakorcsaladok/${a.slug}`}>{a.name}</Link>
                      : <span>{a.name}</span>}
                    <ProvenanceBadge kind={a.provenance} />
                    {a.why ? <span className="text-gray-600">{a.why}</span> : null}
                  </li>
                ))}
              </ul>
            </Block>
          )}
          {view.entryThreshold && (
            <Block title="Belépési szint" badge={<ProvenanceBadge kind={view.descriptionProvenance} />}>
              <p className="text-xs text-gray-700">{view.entryThreshold}</p>
            </Block>
          )}
          <Block title="Lehetséges következő lépések">
            <ol className="list-decimal space-y-1 pl-5 text-xs text-gray-700">{view.nextSteps.map((s, i) => <li key={i}>{s}</li>)}</ol>
          </Block>
        </div>
      </details>

      <div className="mt-4 flex flex-wrap gap-2">
        <Link href={`/vedett-karrier/munkakorcsaladok/${view.slug}`} className="rounded-full bg-sni-brand-teal px-4 py-2 text-xs font-semibold text-gray-900 hover:opacity-90">
          A munkatípus leírása<span className="sr-only">: {view.name}</span>
        </Link>
        <Link href={`/vedett-karrier/lehetosegek?csalad=${encodeURIComponent(view.slug)}`} className="rounded-full border border-teal-700 px-4 py-2 text-xs font-semibold text-teal-800 hover:bg-teal-50">
          Munkalehetőségek ebben<span className="sr-only">: {view.name}</span>
        </Link>
        <Link href={`/vedett-karrier/karrieriranytu/fejlodesi-terv?csalad=${encodeURIComponent(view.slug)}`} className="rounded-full border border-gray-300 px-4 py-2 text-xs font-semibold text-gray-800 hover:bg-gray-50">
          Kis lépés a tervembe<span className="sr-only">: {view.name}</span>
        </Link>
      </div>
    </article>
  )
}
