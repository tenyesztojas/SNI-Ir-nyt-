'use client'
/**
 * Védett Karrier – Family Discovery Card
 * Sprint 3
 *
 * NEM jelenít: százalék, csillag, ranghely, "legjobb találat", score.
 */

import Link from 'next/link'
import VkmmIcon from '@/components/vedett-karrier/VkmmIcon'
import type { CareerDiscoveryResult, DiscoveryReasonCode } from '@/lib/vedett-karrier/types/discovery'
import { VKMM_SUB_DIMENSIONS } from '@/lib/vedett-karrier/seed/vkmm-seed'

const SUB_NAME = new Map(VKMM_SUB_DIMENSIONS.map(s => [s.code, s.name_user_hu]))
const names = (codes: string[]) => codes.map(c => SUB_NAME.get(c) ?? c).join(', ')

const REASON_LABELS: Record<DiscoveryReasonCode, string> = {
  has_skills:      'Több készséged használható ebben a munkában.',
  interest_match:  'Kapcsolódik ahhoz, ami érdekel.',
  env_overlap:     'A munkakörülmények, amiket megadtál, illenek ide.',
  trainable_skills:'A hiányzó készségeket könnyen megtanulhatod.',
}

interface Props {
  result: CareerDiscoveryResult
}

export default function FamilyDiscoveryCard({ result }: Props) {
  const { jobFamily: family, reason_codes } = result

  return (
    <div className="rounded-xl border border-gray-200 bg-white p-5 shadow-sm">
      <div className="flex items-start justify-between gap-3 mb-3">
        <h2 className="text-base font-semibold text-gray-800">{family.name_hu}</h2>
      </div>

      <p className="text-sm text-gray-600 mb-3">{family.task_pattern_summary}</p>

      {/* Tipikus feladatok – max 3 */}
      <ul className="mb-4 space-y-1">
        {family.typical_tasks_json.slice(0, 3).map((task, i) => (
          <li key={i} className="flex gap-2 text-xs text-gray-500">
            <span className="text-teal-400 flex-shrink-0">•</span>
            {task}
          </li>
        ))}
      </ul>

      {/* Miért mutatjuk? */}
      <div className="mb-4">
        <p className="text-xs font-semibold text-gray-500 uppercase tracking-wide mb-1">Miért mutatjuk ezt?</p>
        <div className="flex flex-wrap gap-1.5">
          {reason_codes.map(code => (
            <span
              key={code}
              className="rounded-full bg-teal-50 border border-teal-100 px-2.5 py-0.5 text-xs text-teal-700"
            >
              {code === 'has_skills' && <VkmmIcon code="skills" className="inline-block align-text-bottom" />}{code === 'interest_match' && <VkmmIcon code="interest" className="inline-block align-text-bottom" />} {REASON_LABELS[code]}
            </span>
          ))}
        </div>
      </div>

      {/* Munkakörülmények – általános (munkakörcsalád-szintű) összevetés, nem konkrét munkahely */}
      {result.envComparison && (
        <div className="mb-4 rounded-lg bg-gray-50 p-3 text-xs text-gray-600 space-y-1.5">
          <p className="font-semibold text-gray-500">Munkakörülmények – általános kép erről a munkatípusról</p>
          {result.envComparison.fits.length > 0 && (
            <p><span aria-hidden="true">✓ </span><strong>Ami illeszkedik hozzád:</strong> {names(result.envComparison.fits)}</p>
          )}
          {result.envComparison.mayBeHard.length > 0 && (
            <p><span aria-hidden="true">! </span><strong>Ami nehézséget jelenthet:</strong> {names(result.envComparison.mayBeHard)}</p>
          )}
          <p>
            <span aria-hidden="true">? </span><strong>Amiről még nincs elegendő információ:</strong>{' '}
            {result.envComparison.unknown.length} szempont
          </p>
          <p className="text-gray-500">
            Ellenőrzött általános adat {result.envComparison.validatedReferences ?? 0} szempontról van.
            Ez tájékoztatás, nem befolyásolja, mely munkákat mutatjuk.
          </p>
          {result.envComparison.unvalidated.length > 0 && (
            <p className="text-amber-700">Ez előzetes, még nem ellenőrzött általános adat.</p>
          )}
          <p className="text-gray-500">Egy konkrét munkahelyen mások lehetnek a körülmények. Ott a munkáltató adatai számítanak.</p>
        </div>
      )}

      <Link
        href={`/vedett-karrier/munkakorcsaladok/${family.slug}`}
        className="inline-block rounded-full bg-sni-brand-teal px-5 py-2 text-xs font-semibold text-gray-900 hover:opacity-90 transition-opacity"
      >
        Megnézem →
      </Link>
    </div>
  )
}
