/**
 * F12 – 12 SZINTETIKUS munkahely (tesztadat, nem valós cég és nem szakmai referencia).
 * Minden munkahelyhez: néhány explicit, jellegadó érték + determinisztikus kitöltési minta (lefedettség).
 * Az értékek csak a tesztelt logika (adatminőség, aktiválási kitöltöttség, kompatibilitás) bemenetei.
 */
import { VKMM_SUB_DIMENSIONS } from '../../../lib/vedett-karrier/seed/vkmm-seed.ts'

type V = number | string | boolean
export interface SyntheticWorkplace { key: string; title: string; coverage: number; confirmedShare: number; explicit: Record<string, V>; expectLevel: 'detailed' | 'usable' | 'thin' }

// expectLevel a quality.ts szabálya szerint (≥90% részletes, ≥60% használható; a seedben jelenleg nincs kulcskörülmény)
export const SYNTHETIC_WORKPLACES: SyntheticWorkplace[] = [
  { key: 'raktar', title: 'Szintetikus raktár', coverage: 1, confirmedShare: 0.5, expectLevel: 'detailed', explicit: { env_noise: 4, physical_posture: 'standing' } },
  { key: 'iroda-csendes', title: 'Szintetikus csendes iroda', coverage: 1, confirmedShare: 1, expectLevel: 'detailed', explicit: { env_noise: 1 } },
  { key: 'ugyfelszolgalat', title: 'Szintetikus ügyfélszolgálat', coverage: 0.95, confirmedShare: 0.2, expectLevel: 'detailed', explicit: { env_noise: 3 } },
  { key: 'kertészet', title: 'Szintetikus kertészet', coverage: 0.9, confirmedShare: 0, expectLevel: 'detailed', explicit: {} },
  { key: 'konyha', title: 'Szintetikus konyha', coverage: 0.8, confirmedShare: 0.3, expectLevel: 'usable', explicit: { env_noise: 4 } },
  { key: 'konyvtar', title: 'Szintetikus könyvtár', coverage: 1, confirmedShare: 0.7, expectLevel: 'detailed', explicit: { env_noise: 1 } },
  { key: 'labor', title: 'Szintetikus laboratórium', coverage: 0.7, confirmedShare: 0.5, expectLevel: 'usable', explicit: {} },
  { key: 'it-tamogatas', title: 'Szintetikus IT-támogatás', coverage: 1, confirmedShare: 0.1, expectLevel: 'detailed', explicit: { env_noise: 2 } },
  { key: 'gyartosor', title: 'Szintetikus gyártósor', coverage: 0.5, confirmedShare: 0, expectLevel: 'thin', explicit: { env_noise: 5 } },
  { key: 'bolt', title: 'Szintetikus bolt', coverage: 0.3, confirmedShare: 0, expectLevel: 'thin', explicit: {} },
  { key: 'takaritas', title: 'Szintetikus takarítás', coverage: 0.15, confirmedShare: 0, expectLevel: 'thin', explicit: {} },
  { key: 'ures', title: 'Szintetikus üres leírás', coverage: 0, confirmedShare: 0, expectLevel: 'thin', explicit: {} },
]

const SUBS = VKMM_SUB_DIMENSIONS.filter(s => s.is_active)
const domain = (s: (typeof SUBS)[number]): V[] => s.value_type === 'ordinal' ? [1, 2, 3, 4, 5] : s.value_type === 'categorical' ? (s.categorical_options ?? [])
  : s.value_type === 'boolean' ? [true, false] : (s.frequency_options ?? [])
const hash = (t: string) => { let h = 2166136261; for (const c of t) h = Math.imul(h ^ c.charCodeAt(0), 16777619) >>> 0; return h }

/** Determinisztikus env-sorok: a kulcsfontosságú aldimenziók a lefedettség végén esnek ki elsőként (a „thin” leírásoknál). */
export function envRowsFor(w: SyntheticWorkplace) {
  const order = [...SUBS].sort((a, b) => hash(w.key + a.code) - hash(w.key + b.code))
  const keep = order.slice(0, Math.round(SUBS.length * w.coverage))
  return keep.map((s, i) => {
    const dom = domain(s)
    const v = w.explicit[s.code] ?? dom[hash(w.key + s.code + 'v') % dom.length]
    return { id: `wp-${w.key}-${s.code}`, job_role_id: `jr-${w.key}`, sub_dimension_code: s.code,
      ordinal_value: s.value_type === 'ordinal' ? v as number : null, categorical_value: s.value_type === 'categorical' ? v as string : null,
      boolean_value: s.value_type === 'boolean' ? v as boolean : null, frequency_value: s.value_type === 'frequency' ? v as string : null,
      data_source: (i / keep.length < w.confirmedShare ? 'CONFIRMED' : 'SELF_REPORTED') as 'CONFIRMED' | 'SELF_REPORTED',
      employer_note: `BELSO-${w.key}`, public_context_note: i % 3 === 0 ? 'nyilvános szintetikus magyarázat' : null,
      last_reviewed_at: null, created_at: '', updated_at: '' }
  })
}
