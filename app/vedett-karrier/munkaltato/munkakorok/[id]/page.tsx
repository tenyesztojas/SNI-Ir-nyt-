/**
 * Védett Karrier – Munkakör-Térkép nyilvános oldal
 * Sprint 4
 *
 * Publikusan elérhető, ha role.status === 'active'.
 * Employer saját piszkozatát is megtekintheti.
 * NEM mutat: suitability, score, badge, compatibility, autizmusbarát.
 * NEM mutat: user profilt, career_profile_dimensions-t.
 */

import { notFound, redirect } from 'next/navigation'
import Link from 'next/link'
import { createClient } from '../../../../../lib/supabase/server'
import { getJobRoleById, getEmployerByUserId, getEnvValuesByJobRoleId, getEnvUnknownsByJobRoleId, getOpportunitiesForOwnerRole, isEmployerApproved } from '../../../../../lib/vedett-karrier/employer/data'
import { activateJobRole, pauseJobRole, archiveJobRole } from '../../../../../lib/vedett-karrier/employer/actions'
import { checkActivationGate } from '../../../../../lib/vedett-karrier/employer/activation'
import { jobRoleLifecycle, JOB_ROLE_LIFECYCLE_HU } from '../../../../../lib/vedett-karrier/employer/lifecycle'
import { ConfirmSubmitButton } from '@/components/vedett-karrier/employer/ConfirmSubmitButton'
import { VKMM_DIMENSIONS, VKMM_SUB_DIMENSIONS } from '../../../../../lib/vedett-karrier/seed/vkmm-seed'
import type { JobRoleEnvValueRow } from '../../../../../lib/vedett-karrier/types/employer'
import type { VkmmSubDimension } from '../../../../../lib/vedett-karrier/types'
import VkmmIcon from '@/components/vedett-karrier/VkmmIcon'
import { getJobFamilyBySlug } from '../../../../../lib/vedett-karrier/families/data'
import { familyLabelHu, employmentLabelHu } from '../../../../../lib/vedett-karrier/employer/labels'
import { getModerationState, getModerationStates, getModerationHistory } from '../../../../../lib/vedett-karrier/employer/moderation'
import { requestModerationReview } from '../../../../../lib/vedett-karrier/employer/moderation-actions'
import { opportunityLifecycle, MODERATION_EVENT_HU, MODERATION_REVIEW_NOTE_MAX } from '../../../../../lib/vedett-karrier/employer/opportunity-lifecycle'
import VkLifecycleBadge from '@/components/vedett-karrier/employer/VkLifecycleBadge'

interface Props {
  params: Promise<{ id: string }>
  searchParams?: Promise<{ elonezet?: string; ok?: string; hiba?: string }>
}

// F12 életciklus-visszajelzések: csak rögzített kódok (az URL-ből nem jelenik meg tetszőleges szöveg)
const OK_HU: Record<string, string> = {
  szunetel: 'A munkakör szüneteltetve. A Munkakör-Térkép és a lehetőségei most nem nyilvánosak.',
  aktiv: 'A munkakör újra aktív. A lehetőségeket egyenként aktiválhatod.',
  archiv: 'A munkakör archiválva. A lehetőségei lezárultak.',
  ujrakuldve: 'Újraküldted moderációra. Most nincs teendőd – a döntésről itt értesülsz.',
}
const ERR_HU: Record<string, string> = {
  szunetel: 'A szüneteltetés nem sikerült.',
  aktiv: 'Az újraaktiválás nem sikerült.',
  archiv: 'Az archiválás nem sikerült.',
  ujrakuld: 'Az újraküldés nem sikerült. Ellenőrizd, hogy a munkakör valóban vissza van-e küldve.',
}

export async function generateMetadata(props: Props) {
  const params = await props.params;
  const supabase = await createClient()
  const role = await getJobRoleById(params.id).catch(() => null)
  return {
    title: role ? `${role.title_hu} – Munkakör-Térkép` : 'Munkakör-Térkép – Védett Karrier',
  }
}

function getValueLabel(sub: VkmmSubDimension, row: JobRoleEnvValueRow): string | null {
  if (sub.value_type === 'ordinal' && row.ordinal_value !== null) {
    const label = sub.ordinal_labels?.find(l => l.v === row.ordinal_value)
    return label ? `${row.ordinal_value} – ${label.label}` : String(row.ordinal_value)
  }
  if (sub.value_type === 'categorical' && row.categorical_value !== null) {
    return sub.categorical_labels?.[row.categorical_value] ?? row.categorical_value
  }
  if (sub.value_type === 'boolean' && row.boolean_value !== null) {
    return row.boolean_value ? 'Igen' : 'Nem'
  }
  if (sub.value_type === 'frequency' && row.frequency_value !== null) {
    return sub.frequency_labels?.[row.frequency_value] ?? row.frequency_value
  }
  return null
}

export default async function JobRoleMapPage(props: Props) {
  const params = await props.params;
  const sp = (await props.searchParams) ?? {}
  const preview = sp.elonezet === '1'
  const supabase = await createClient()
  const { data: { user } } = await supabase.auth.getUser()

  const role = await getJobRoleById(params.id)
  if (!role) notFound()

  // Draft: only owner employer can view
  if (role.status !== 'active') {
    if (!user) notFound()
    const employer = await getEmployerByUserId(user.id)
    if (!employer || employer.id !== role.vk_employer_id) notFound()
  }

  const [savedEnvValues, unknowns] = await Promise.all([getEnvValuesByJobRoleId(params.id), getEnvUnknownsByJobRoleId(params.id)])
  const unknownByCode = new Map(unknowns.map(u => [u.sub_dimension_code, u]))
  const activeSubs = VKMM_SUB_DIMENSIONS.filter(s => s.is_active)

  // Check if current user is the employer owner
  let isOwner = false
  let ownerApproved = false
  if (user) {
    const employer = await getEmployerByUserId(user.id).catch(() => null)
    isOwner = !!employer && employer.id === role.vk_employer_id
    ownerApproved = isOwner && !!employer && isEmployerApproved(employer)
  }
  // Előnézet: a tulajdonos a nyilvános nézetet látja (tulajdonosi elemek nélkül). Belső megjegyzés egyik nézetben sincs.
  const showOwner = isOwner && !preview
  const lifecycle = jobRoleLifecycle(role)
  const opportunities = showOwner ? await getOpportunitiesForOwnerRole(role.id, role.vk_employer_id!).catch(() => []) : []
  // W4/F35: moderációs állapot (csak a tulajdonos látja – RLS), F40: családnév a slug helyett
  const [roleMod, roleHistory, oppMods, family] = await Promise.all([
    showOwner ? getModerationState('job_role', role.id).catch(() => null) : Promise.resolve(null),
    showOwner ? getModerationHistory('job_role', role.id).catch(() => []) : Promise.resolve([]),
    showOwner ? getModerationStates('opportunity', opportunities.map(o => o.id)).catch(() => new Map()) : Promise.resolve(new Map()),
    role.job_family_slug ? getJobFamilyBySlug(role.job_family_slug).catch(() => null) : Promise.resolve(null),
  ])
  const familyName = familyLabelHu(role.job_family_slug, family ? { [family.slug]: family.name_hu } : undefined)
  const employmentName = employmentLabelHu(role.employment_type)
  const gate = checkActivationGate(role)
  const self = `/vedett-karrier/munkaltato/munkakorok/${role.id}`

  return (
    <div className="min-h-screen bg-gray-50">
      <div className="max-w-3xl mx-auto px-4 py-8">

        {/* Header */}
        <div className="mb-2">
          <p className="text-xs text-gray-500 uppercase tracking-wide mb-1">Védett Karrier</p>
          <div className="flex flex-wrap items-start justify-between gap-4">
            <h1 className="text-2xl font-bold text-gray-900 break-words min-w-0">{role.title_hu}</h1>
            {role.status !== 'active' && (
              <span className="flex-shrink-0 rounded-full bg-amber-100 text-amber-800 px-3 py-1 text-xs font-semibold">
                {JOB_ROLE_LIFECYCLE_HU[lifecycle].label}
              </span>
            )}
            {role.status === 'active' && (
              <span className="flex-shrink-0 rounded-full bg-teal-50 text-teal-700 px-3 py-1 text-xs font-semibold">
                Aktív
              </span>
            )}
          </div>
        </div>

        {familyName && (
          <p className="text-sm text-teal-700 mb-1 break-words">Munkakörcsalád: {familyName}</p>
        )}
        {employmentName && (
          <p className="text-sm text-gray-600 mb-4">Foglalkoztatás: {employmentName}</p>
        )}

        {isOwner && preview && (
          <div className="mb-6 rounded-xl border border-gray-300 bg-white px-4 py-3" role="note">
            <p className="text-sm font-semibold text-gray-900">Előnézet: így látják az álláskeresők.</p>
            <p className="text-xs text-gray-700 mt-1">A belső megjegyzések itt sem jelennek meg.{role.status !== 'active' ? ' A munkakör most nem nyilvános.' : ''}</p>
            <Link href={`/vedett-karrier/munkaltato/munkakorok/${role.id}/szerkesztes`} className="mt-2 inline-flex min-h-[24px] items-center text-xs font-semibold text-teal-800 underline">Vissza a szerkesztéshez</Link>
          </div>
        )}

        {showOwner && sp.ok && OK_HU[sp.ok] && (
          <p className="mb-4 rounded-lg bg-teal-50 px-4 py-2 text-sm text-teal-900" role="status">{OK_HU[sp.ok]}</p>
        )}
        {showOwner && sp.hiba && ERR_HU[sp.hiba] && (
          <div className="mb-4 rounded-lg bg-red-50 px-4 py-2 text-sm text-red-800" role="alert">
            <p>{ERR_HU[sp.hiba]}</p>
            {sp.hiba === 'aktiv' && !gate.canActivate && <p className="mt-1 text-xs">Még hiányzik: {gate.missingItems.join(', ')}</p>}
          </div>
        )}

        {showOwner && (
          <div className="mb-6 flex flex-wrap gap-3">
            {role.status !== 'archived' && (
            <Link
              href={`/vedett-karrier/munkaltato/munkakorok/${role.id}/szerkesztes`}
              className="inline-flex min-h-[44px] items-center rounded-full border border-sni-brand-teal px-4 py-1.5 text-xs font-semibold text-teal-700 hover:bg-teal-50"
            >
              ← Szerkesztés folytatása
            </Link>
            )}
            <Link
              href={`/vedett-karrier/munkaltato/munkakorok/${role.id}?elonezet=1`}
              className="inline-flex min-h-[44px] items-center rounded-full border border-gray-300 px-4 py-1.5 text-xs font-semibold text-gray-800 hover:bg-gray-50"
            >
              Előnézet
            </Link>
            {role.status === 'active' && (
              <Link
                href={`/vedett-karrier/munkaltato/lehetosegek/new?jobRoleId=${role.id}`}
                className="inline-flex min-h-[44px] items-center rounded-full bg-teal-700 px-4 py-1.5 text-xs font-semibold text-white hover:bg-teal-800"
              >
                + Új álláslehetőség ehhez a munkakörhez
              </Link>
            )}
          </div>
        )}

        {showOwner && (
          <section className="mb-6 rounded-xl border border-gray-200 bg-white p-5" aria-labelledby="vk-lifecycle-heading" data-testid="vk-role-lifecycle">
            <h2 id="vk-lifecycle-heading" className="text-sm font-bold text-gray-800">Állapot: {JOB_ROLE_LIFECYCLE_HU[lifecycle].label}</h2>
            <p className="mt-1 text-xs text-gray-700">{JOB_ROLE_LIFECYCLE_HU[lifecycle].text}</p>
            {ownerApproved && role.status !== 'archived' && (
              <div className="mt-3 flex flex-wrap gap-3">
                {lifecycle === 'active' && (
                  <form action={async () => {
                    'use server'
                    const r = await pauseJobRole(params.id)
                    redirect(`${self}?${r.ok ? 'ok' : 'hiba'}=szunetel`)
                  }}>
                    <button type="submit" className="min-h-[44px] rounded-full border border-gray-400 px-4 text-xs font-semibold text-gray-800 hover:bg-gray-50">Szüneteltetés</button>
                  </form>
                )}
                {lifecycle === 'paused' && (
                  <form action={async () => {
                    'use server'
                    const r = await activateJobRole(params.id)
                    redirect(`${self}?${r.ok ? 'ok' : 'hiba'}=aktiv`)
                  }}>
                    <button type="submit" className="min-h-[44px] rounded-full bg-teal-700 px-4 text-xs font-semibold text-white hover:bg-teal-800">Újraaktiválás</button>
                  </form>
                )}
                <form action={async () => {
                  'use server'
                  const r = await archiveJobRole(params.id)
                  redirect(`${self}?${r.ok ? 'ok' : 'hiba'}=archiv`)
                }}>
                  <ConfirmSubmitButton message="Biztosan archiválod ezt a munkakört? Végleges: a munkakör csak olvasható lesz, a lehetőségei lezárulnak."
                    className="min-h-[44px] rounded-full border border-red-300 px-4 text-xs font-semibold text-red-700 hover:bg-red-50">
                    Archiválás
                  </ConfirmSubmitButton>
                </form>
              </div>
            )}
            {roleMod && (
              <div className="mt-3 rounded-lg border border-red-200 bg-red-50 p-3" data-testid="vk-role-moderation" data-state={roleMod.reviewRequestedAt ? 'pending_review' : 'rejected'}>
                <p className="text-sm font-semibold text-red-950">{roleMod.reviewRequestedAt ? 'Moderációra vár' : 'A moderátor visszaküldte javításra'}</p>
                <p className="mt-1 text-sm text-red-950 whitespace-pre-wrap break-words">Indoklás: {roleMod.holdReason}</p>
                <p className="mt-1 text-xs text-gray-800">{roleMod.reviewRequestedAt ? 'Újraküldted; a döntésig a munkakör és lehetőségei nem tehetők közzé.' : 'Javítsd a munkakört, majd küldd újra moderációra. Addig a munkakör és lehetőségei nem tehetők közzé.'}</p>
                {!roleMod.reviewRequestedAt && ownerApproved && role.status !== 'archived' && (
                  <form className="mt-2 space-y-2" action={async (fd: FormData) => {
                    'use server'
                    const note = String(fd.get('note') ?? '')
                    const r = await requestModerationReview({ kind: 'job_role', targetId: params.id, ...(note.trim() ? { note } : {}) })
                    redirect(`${self}?${r.ok ? 'ok=ujrakuldve' : 'hiba=ujrakuld'}`)
                  }}>
                    <label htmlFor="vk-role-review-note" className="block text-xs font-semibold text-gray-800">Mit javítottál? (nem kötelező)</label>
                    <textarea id="vk-role-review-note" name="note" rows={2} maxLength={MODERATION_REVIEW_NOTE_MAX} className="w-full rounded-lg border border-gray-300 bg-white px-3 py-2 text-sm" />
                    <button type="submit" className="min-h-[44px] rounded-full bg-teal-700 px-4 text-xs font-semibold text-white hover:bg-teal-800">Újraküldés moderációra</button>
                  </form>
                )}
              </div>
            )}
            {roleHistory.length > 0 && (
              <details className="mt-3 text-sm" data-testid="vk-role-moderation-history">
                <summary className="inline-flex min-h-[44px] cursor-pointer items-center text-xs font-semibold text-gray-800">Moderációs előzmények ({roleHistory.length})</summary>
                <ol className="mt-1 space-y-1">
                  {roleHistory.map(h => (
                    <li key={h.id} className="text-xs text-gray-800 break-words">
                      <time dateTime={h.created_at}>{new Date(h.created_at).toLocaleString('hu-HU', { timeZone: 'Europe/Budapest' })}</time> · {MODERATION_EVENT_HU[h.event] ?? h.event}{h.reason ? ` – ${h.reason}` : ''}
                    </li>
                  ))}
                </ol>
              </details>
            )}
            {lifecycle === 'paused' && !gate.canActivate && (
              <p className="mt-2 text-xs text-gray-700">Az újraaktiváláshoz még hiányzik: {gate.missingItems.join(', ')}</p>
            )}
            <h3 className="mt-5 text-xs font-bold text-gray-700 uppercase tracking-wide">Lehetőségek ehhez a munkakörhöz</h3>
            {opportunities.length === 0 ? (
              <p className="mt-1 text-xs text-gray-600">Még nincs lehetőség.</p>
            ) : (
              <ul className="mt-2 space-y-1">
                {opportunities.map(o => (
                  <li key={o.id} className="flex flex-wrap items-center gap-2 text-sm">
                    <Link href={`/vedett-karrier/munkaltato/lehetosegek/${o.id}`} className="inline-flex min-h-[24px] items-center text-teal-800 underline break-words min-w-0">{o.title_override_hu ?? role.title_hu}</Link>
                    <VkLifecycleBadge state={opportunityLifecycle(o, oppMods.get(o.id) ?? null)} />
                  </li>
                ))}
              </ul>
            )}
          </section>
        )}

        {/* Context note */}
        <div className="rounded-xl border border-blue-100 bg-blue-50 px-4 py-3 mb-6">
          <p className="text-xs text-blue-700">
            <strong>Mi ez?</strong> A Munkakör-Térkép a munkakör tényleges működési körülményeit írja le objektíven –
            nem minősítés, nem rangsor. Célja, hogy mindenki tájékozottan dönthessen.
          </p>
        </div>

        {/* Summary */}
        {role.summary_hu && (
          <section className="rounded-xl border border-gray-200 bg-white p-5 mb-4">
            <h2 className="text-sm font-bold text-gray-700 mb-2">Összefoglaló</h2>
            <p className="text-sm text-gray-700">{role.summary_hu}</p>
          </section>
        )}

        {/* Main tasks */}
        {role.main_tasks_json?.length > 0 && (
          <section className="rounded-xl border border-gray-200 bg-white p-5 mb-4">
            <h2 className="text-sm font-bold text-gray-700 mb-3">Fő feladatok</h2>
            <ul className="space-y-1.5">
              {role.main_tasks_json.map((task, i) => (
                <li key={i} className="flex gap-2 text-sm text-gray-700">
                  <span className="text-teal-400 flex-shrink-0 mt-0.5">•</span>
                  {task}
                </li>
              ))}
            </ul>
          </section>
        )}

        {/* Completion indicator (owner only) – a leírás teljessége, nem minősítés */}
        {showOwner && (
          <div className="rounded-xl border border-gray-200 bg-white px-5 py-3 mb-4 flex flex-wrap items-center gap-x-4 gap-y-2">
            <div className="flex-1 min-w-[6rem] bg-gray-100 rounded-full h-2">
              <div
                className="bg-sni-brand-teal h-2 rounded-full"
                style={{ width: `${role.profile_completion_pct}%` }}
              />
            </div>
            <span className="text-xs text-gray-600 min-w-0">{role.profile_completion_pct}% VKMM kitöltve (a leírás teljessége, nem minősítés)</span>
          </div>
        )}

        {/* VKMM Dimensions */}
        <section>
          <h2 className="text-base font-bold text-gray-800 mb-1">VKMM Munkakör-Térkép</h2>
          <p className="text-xs text-gray-500 mb-4">
            A 10 dimenzió a munkakör tényleges körülményeit írja le. Nem értékelés – tényszerű leírás.
          </p>

          {VKMM_DIMENSIONS.filter(d => d.is_active).map(dim => {
            const subs = activeSubs.filter(s => s.dimension_code === dim.code)
            if (subs.length === 0) return null

            const filledCount = subs.filter(s => {
              const row = savedEnvValues.find(v => v.sub_dimension_code === s.code)
              return row && getValueLabel(s, row) !== null
            }).length

            return (
              <div key={dim.code} className="mb-4 rounded-xl border border-gray-200 bg-white overflow-hidden">
                <div className="bg-gray-50 px-4 py-2.5 border-b border-gray-200 flex items-center justify-between gap-2">
                  <p className="text-xs font-bold text-gray-600 uppercase tracking-wide"><VkmmIcon code={dim.code} /> {dim.name_hu}</p>
                  <p className="text-xs text-gray-500">{filledCount}/{subs.length}</p>
                </div>
                <div className="divide-y divide-gray-100">
                  {subs.map(sub => {
                    const row = savedEnvValues.find(v => v.sub_dimension_code === sub.code)
                    const valueLabel = row ? getValueLabel(sub, row) : null

                    return (
                      <div key={sub.code} className="px-4 py-3 flex items-start gap-3">
                        <div className="flex-1 min-w-0">
                          <p className="text-xs text-gray-500">{sub.name_employer_hu}</p>
                          {row?.public_context_note && (
                            <p className="text-xs text-gray-500 italic mt-0.5">{row.public_context_note}</p>
                          )}
                        </div>
                        <div className="text-right min-w-0 max-w-[55%] ml-2 break-words">
                          {valueLabel !== null ? (
                            <span className="text-xs text-gray-800 font-medium">{valueLabel}</span>
                          ) : unknownByCode.has(sub.code) ? (
                            <span className="text-xs text-gray-800">
                              {unknownByCode.get(sub.code)!.reason === 'varies' ? 'Helyzettől függ' : 'A munkáltató nem tudja'} – érdemes rákérdezni
                            </span>
                          ) : (
                            <span className="text-xs text-gray-500">Nincs adat</span>
                          )}
                        </div>
                      </div>
                    )
                  })}
                </div>
              </div>
            )
          })}
        </section>

        {/* Version hash (owner only) */}
        {showOwner && role.profile_version_hash && (
          <p className="text-xs text-gray-500 text-center mt-6">
            Verzió: {role.profile_version_hash.slice(0, 16)}…
          </p>
        )}

        {/* Footer disclaimer */}
        <p className="text-xs text-gray-500 text-center mt-8 pb-8">
          Ez az oldal a munkáltató által megadott adatokat tükrözi. Az SNI nem ellenőrzi az adatok pontosságát.
        </p>
      </div>
    </div>
  )
}
