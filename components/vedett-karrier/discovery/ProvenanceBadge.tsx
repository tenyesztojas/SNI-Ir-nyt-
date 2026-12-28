/**
 * F17 – adateredet-jelölés: dokumentált (validált) referencia / előzetes referencia / a felhasználó saját válasza /
 * bizonytalan következtetés. A jelölés szöveges (nem csak szín), így képernyőolvasóval és színtévesztéssel is érthető.
 */
import { PROVENANCE_LABEL_HU, type Provenance } from '@/lib/vedett-karrier/discovery/compass'

const STYLE: Record<Provenance, { cls: string; mark: string }> = {
  reference:   { cls: 'border-teal-200 bg-teal-50 text-teal-800', mark: '✓' },
  preliminary: { cls: 'border-amber-200 bg-amber-50 text-amber-800', mark: '◔' },
  own:         { cls: 'border-blue-200 bg-blue-50 text-blue-800', mark: '✎' },
  inference:   { cls: 'border-purple-200 bg-purple-50 text-purple-800', mark: '?' },
}

export default function ProvenanceBadge({ kind, className = '' }: { kind: Provenance; className?: string }) {
  const s = STYLE[kind]
  return (
    <span
      className={`inline-flex items-center gap-1 rounded-full border px-2 py-0.5 text-[11px] font-semibold leading-4 ${s.cls} ${className}`}
      title={PROVENANCE_LABEL_HU[kind].long}
      data-provenance={kind}
    >
      <span aria-hidden="true">{s.mark}</span>
      {PROVENANCE_LABEL_HU[kind].short}
    </span>
  )
}

/** Jelmagyarázat – az oldal tetején egyszer. */
export function ProvenanceLegend() {
  return (
    <section aria-labelledby="vk-provenance-legend" className="rounded-xl border border-gray-200 bg-white p-4">
      <h2 id="vk-provenance-legend" className="text-sm font-semibold text-gray-800 mb-2">Honnan származik az információ?</h2>
      <dl className="grid gap-2 sm:grid-cols-2">
        {(['reference', 'preliminary', 'own', 'inference'] as Provenance[]).map(k => (
          <div key={k} className="flex flex-col gap-1">
            <dt><ProvenanceBadge kind={k} /></dt>
            <dd className="text-xs text-gray-600">{PROVENANCE_LABEL_HU[k].long}</dd>
          </div>
        ))}
      </dl>
    </section>
  )
}
