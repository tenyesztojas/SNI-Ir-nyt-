/**
 * F9 – tétel részletei: eredeti forrásérték, transzformáció és transzformált érték, indoklás/megjegyzés, teljes döntési és
 * módosítási előzmény (minden verzió), valamint a döntési űrlap (elfogadás, módosítás, elutasítás, ismeretlenként meghagyás,
 * további vizsgálat). JavaScript nélkül működő POST-űrlap (303).
 */
import { DECISIONS, DECISION_LABEL_HU, STATE_LABEL_HU, itemState, type CurrentDecision, type Decision, type ValidationItem } from '../../../lib/vedett-karrier/validation/model'
import type { DecisionHistoryRow } from '../../../lib/vedett-karrier/validation/data'
import { DIM, KIND_HU, UNC_HU, dimOf, formatValue, itemName, valueLabel, valueOptions, fmtTime, BASE } from './labels'

const HINT: Partial<Record<Decision, string>> = {
  MODOSIT: 'új érték és indoklás kötelező',
  NEM_MEGHATAROZHATO: 'a tétel ismeretlen marad (nem nehézség, nem nulla)',
  TOVABBI_INFO: 'később újra átnézendő',
  ELUTASIT: 'indoklás kötelező',
}

export function ItemDetail({ item, batchId, history, mine, userId, canDecide }: {
  item: ValidationItem; batchId: string; history: DecisionHistoryRow[]; mine: CurrentDecision | undefined; userId: string; canDecide: boolean
}) {
  const opts = valueOptions(item)
  return (
    <section aria-labelledby="h-item" className="rounded-xl border-2 border-blue-300 p-4 space-y-3" data-testid="vk-val-item">
      <h2 id="h-item" className="text-lg font-semibold break-words">{itemName(item)} <span className="text-sm font-normal">· {item.job_family_slug}</span></h2>
      <dl className="grid grid-cols-1 gap-x-6 gap-y-1 text-sm sm:grid-cols-2">
        <div><dt className="font-medium inline">Tételazonosító (munkaszám): </dt><dd className="inline font-mono text-xs">{item.item_key}</dd></div>
        <div><dt className="font-medium inline">Fődimenzió: </dt><dd className="inline">{DIM.get(dimOf(item.sub_dimension_code))?.name_hu ?? 'Képességkapcsolat'}</dd></div>
        <div className="sm:col-span-2"><dt className="font-medium inline">Eredeti forrásérték: </dt><dd className="inline break-words font-mono text-xs">{item.source_value !== null && item.source_value !== undefined ? JSON.stringify(item.source_value) : '–'}</dd></div>
        <div><dt className="font-medium inline">Transzformáció: </dt><dd className="inline break-words">{item.transformation ?? 'nincs'}</dd></div>
        <div><dt className="font-medium inline">Transzformált (javasolt) érték: </dt><dd className="inline">{valueLabel(item)}</dd></div>
        <div><dt className="font-medium inline">Eredet: </dt><dd className="inline">{KIND_HU[item.provenance_kind] ?? item.provenance_kind}</dd></div>
        <div><dt className="font-medium inline">Bizonytalanság: </dt><dd className="inline">{item.uncertainty ? UNC_HU[item.uncertainty] : '–'}</dd></div>
        <div className="sm:col-span-2"><dt className="font-medium inline">Forrás: </dt><dd className="inline break-words">{item.source_id ?? '–'} · {item.source_element ?? '–'}</dd></div>
        <div><dt className="font-medium inline">Módszertani kategória: </dt><dd className="inline">{item.method_category ?? '–'}</dd></div>
        <div><dt className="font-medium inline">Saját állapot: </dt><dd className="inline">{STATE_LABEL_HU[itemState(mine)]}{mine ? ` (v${mine.version})` : ''}</dd></div>
        <div className="sm:col-span-2"><dt className="font-medium inline">Indoklás / megjegyzés a forrásadathoz: </dt><dd className="inline break-words">{item.notes ?? '–'}</dd></div>
      </dl>

      <details data-testid="vk-val-history">
        <summary className="cursor-pointer text-sm font-medium">Korábbi döntések – teljes döntési és módosítási előzmény ({history.length})</summary>
        {history.length ? (
          <ol className="mt-2 space-y-2 text-sm">
            {history.map(h => (
              <li key={h.id} className="rounded border p-2 break-words">
                {h.expert_user_id === userId ? 'Saját' : 'Másik szakértő'} · v{h.version} · {DECISION_LABEL_HU[h.decision as Decision] ?? h.decision}{h.via_bulk ? ' (tömeges)' : ''}{h.rationale ? ` – ${h.rationale}` : ''}
                <span className="block text-xs text-gray-700">
                  <time dateTime={h.created_at}>{fmtTime(h.created_at)}</time>
                  {h.decision === 'MODOSIT' ? ` · módosítás: ${valueLabel(item)} → ${formatValue(item.sub_dimension_code, h.proposed_value)}` : ''}
                  {h.source_note ? ` · forrásmegjegyzés: ${h.source_note}` : ''}
                </span>
              </li>
            ))}
          </ol>
        ) : <p className="mt-2 text-sm">Erről a tételről még nincs döntés.</p>}
      </details>

      {canDecide ? (
        <form method="post" action={`${BASE}/muvelet`} className="space-y-3">
          <input type="hidden" name="op" value="decide" />
          <input type="hidden" name="batch" value={batchId} /><input type="hidden" name="itemId" value={item.id} />
          <fieldset className="min-w-0 space-y-1"><legend className="font-medium">Döntés</legend>
            {DECISIONS.map(d => (
              <label key={d} className="flex min-h-11 items-center gap-2">
                <input type="radio" name="decision" value={d} required /> {DECISION_LABEL_HU[d]}{HINT[d] ? <span className="text-xs text-gray-700">({HINT[d]})</span> : null}
              </label>
            ))}
          </fieldset>
          {opts ? (
            <label className="block text-sm">Javasolt új érték (csak „Módosítom” esetén)
              <select name="proposedValue" className="mt-1 block w-full rounded border p-2" defaultValue="">
                <option value="">– nincs (nem módosítok) –</option>
                {opts.map(o => <option key={o.value} value={o.value}>{o.label}</option>)}
              </select>
            </label>
          ) : (
            <label className="block text-sm">Javasolt új érték (csak „Módosítom” esetén)<input name="proposedValue" className="mt-1 block w-full rounded border p-2" inputMode="text" maxLength={40} /></label>
          )}
          <label className="block text-sm">Indoklás (az elfogadás kivételével kötelező – elutasításnál mindig)<textarea name="rationale" className="mt-1 block w-full rounded border p-2" rows={3} maxLength={2000} /></label>
          <label className="block text-sm">Forrásmegjegyzés (magas bizonytalanságú tétel elfogadásához kötelező)<input name="sourceNote" className="mt-1 block w-full rounded border p-2" maxLength={1000} /></label>
          <button type="submit" className="min-h-11 rounded bg-blue-700 px-4 py-2 font-medium text-white focus-visible:outline focus-visible:outline-2">Döntés mentése</button>
        </form>
      ) : <p className="text-sm">Döntés ebben a csomagban nem rögzíthető (lezárt csomag vagy nincs szakértői jogosultság).</p>}
    </section>
  )
}
