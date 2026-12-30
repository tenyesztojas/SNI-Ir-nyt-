/**
 * Munkakörcsalád adatlap – általános (foglalkozási) munkakörülmény-referencia, minden értéktípussal.
 * Nem konkrét munkahely: azt a munkáltató adja meg (munkakör-adatlap, kompatibilitási oldal).
 * Hiányzó érték: „Még nincs adat” (nem nulla). Nem validált referencia: „Előzetes” jelölés.
 * W3/F31: a „nincs adat” szám MINDEN aktív aldimenzióra vonatkozik (a profilból teljesen hiányzó bejegyzés is ismeretlen,
 * nem tűnhet el csendben), és a jelölések jelentését a felület kimondja (nem szakértőileg ellenőrzött, gépi előzetes adat).
 */
import { VKMM_SUB_DIMENSIONS } from '@/lib/vedett-karrier/seed/vkmm-seed'
import type { FamilyEnvEntry } from '@/lib/vedett-karrier/types/discovery'
import { formatFamilyEnvValue, summarizeFamilyEnv, VALIDATED_REFERENCE_STATUSES as VALIDATED } from '@/lib/vedett-karrier/discovery/family-env-summary'

export { formatFamilyEnvValue, summarizeFamilyEnv }
import VkmmIcon from '@/components/vedett-karrier/VkmmIcon'

const SUB = new Map(VKMM_SUB_DIMENSIONS.map(s => [s.code, s]))

export default function FamilyEnvProfileSection({ entries }: { entries: FamilyEnvEntry[] }) {
  const known = entries.filter(e => SUB.has(e.sub_dimension_code))
  if (known.length === 0) return null
  // Áttekinthetőség: csak az értékkel bíró szempontok listája; a hiányzók összecsukva, összesítve.
  const sum = summarizeFamilyEnv(known)
  const withValue = sum.withValue
  const unknown = sum.unknownCodes
  return (
    <section className="mb-6" data-testid="family-env-profile">
      <h2 className="text-base font-semibold text-gray-800 mb-1">Munkakörülmények – általános kép</h2>
      <p className="text-xs text-gray-500 mb-3">
        Ez a munkatípusra jellemző általános adat, nem egy konkrét munkahelyé. Egy adott munkahelyen
        a munkáltató saját adatai számítanak.
      </p>
      {withValue.length > 0 ? (
        <ul className="divide-y divide-gray-100 rounded-xl border border-gray-200 bg-white">
          {withValue.map(({ e, value }) => (
            <li key={e.sub_dimension_code} className="flex flex-wrap items-baseline justify-between gap-x-3 gap-y-1 px-4 py-2 text-sm">
              <span className="text-gray-600"><VkmmIcon code={e.sub_dimension_code} /> {SUB.get(e.sub_dimension_code)!.name_user_hu}</span>
              <span className="text-right text-gray-800">
                {value}
                {!VALIDATED.has(e.provenance?.validation_status ?? '') && (
                  <span className="ml-2 rounded-full border border-amber-200 bg-amber-50 px-2 py-0.5 text-xs text-amber-700">Előzetes</span>
                )}
              </span>
            </li>
          ))}
        </ul>
      ) : (
        <p className="text-sm text-gray-500">Erről a munkatípusról még nincs általános munkakörülmény-adat.</p>
      )}
      <p className="mt-2 text-xs text-gray-600" data-testid="family-env-legend">
        {sum.total} szempontból {withValue.length} szempontról van általános adat
        {sum.provisional > 0 ? `, ebből ${sum.provisional} előzetes` : ''}; {unknown.length} szempontról még nincs adat.
        {sum.provisional > 0 && ' Az „Előzetes” jelölésű értéket szakértő még nem ellenőrizte, ezért csak tájékoztató jellegű.'}
        {' '}A „nincs adat” nem azt jelenti, hogy az adott körülmény nincs jelen vagy nem fontos – csak azt, hogy még nem ismerjük.
      </p>
      {unknown.length > 0 && (
        <details className="mt-2 text-sm text-gray-600">
          <summary className="cursor-pointer">{unknown.length} szempontról még nincs adat</summary>
          <p className="mt-1 text-xs">{unknown.map(c => SUB.get(c)!.name_user_hu).join(', ')}</p>
        </details>
      )}
    </section>
  )
}
