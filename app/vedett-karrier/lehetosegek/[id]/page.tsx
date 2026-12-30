/**
 * Védett Karrier – Álláslehetőség részletes oldal
 * Sprint 6
 *
 * Publikusan elérhető aktív lehetőség.
 * Lezárt (closed) lehetőség: 404.
 * Piszkozat (draft): csak employer saját dashboard-ján látható, itt 404.
 *
 * Kapcsolatfelvétel KÜLSŐ (EXTERNAL_URL / EMAIL / CONTACT_INSTRUCTIONS).
 * NEM küld user profiladatot a munkáltatónak.
 * Nincs belső ATS, nincs jelöltpipeline.
 *
 * Ha bejelentkezve van a user → link a Kompatibilitási Térképre
 * (ez user-oldali önértékelés, NEM munkáltatói szűrőeszköz).
 */

import { notFound } from 'next/navigation'
import Link from 'next/link'
import { getCurrentUser } from '@/lib/vedett-karrier/discovery/session'
import { getOpportunityById } from '../../../../lib/vedett-karrier/opportunity/data'
import { getJobRoleById } from '../../../../lib/vedett-karrier/employer/data'
import type { JobOpportunityRow } from '../../../../lib/vedett-karrier/types/opportunity'
import { loadOpportunitiesByIds, loadOpportunityViewer } from '@/lib/vedett-karrier/discovery/opportunity-data'
import { describeEnvValue, freshnessOf, formatDateHu, missingInfoOf, clarifyingQuestionsOf, DATA_SOURCE_LABEL_HU, EMPLOYMENT_LABEL_HU, STALE_AFTER_DAYS } from '@/lib/vedett-karrier/discovery/opportunity-search'
import { VKMM_DIMENSIONS, VKMM_SUB_DIMENSIONS } from '@/lib/vedett-karrier/seed/vkmm-seed'
import SaveOpportunityForm from '@/components/vedett-karrier/discovery/SaveOpportunityForm'
import ReportOpportunityForm from '@/components/vedett-karrier/discovery/ReportOpportunityForm'
import { KarrierFlowNav, KarrierNextStep } from '@/components/vedett-karrier/KarrierFlowNav'

interface Props {
  params: Promise<{ id: string }>
  searchParams?: Promise<{ ok?: string; hiba?: string; bejelentes?: string; 'bejelentes-hiba'?: string }>
}

export const dynamic = 'force-dynamic'

export async function generateMetadata(props: Props) {
  const params = await props.params;
  const opp = await getOpportunityById(params.id).catch(() => null)
  const title = opp?.title_override_hu ?? 'Munkalehetőség'
  return {
    title: `${title} – Védett Karrier`,
  }
}

function ContactSection({ opp }: { opp: JobOpportunityRow }) {
  if (opp.application_method === 'EXTERNAL_URL' && opp.application_url) {
    return (
      <div className="mt-6">
        <h2 className="text-sm font-medium text-gray-700 mb-2">Kapcsolatfelvétel</h2>
        <a
          href={opp.application_url}
          target="_blank"
          rel="noopener noreferrer"
          className="inline-block px-4 py-2 bg-blue-600 text-white text-sm rounded hover:bg-blue-700 transition-colors"
        >
          Tovább a jelentkezési oldalra ↗
        </a>
        <p className="mt-2 text-xs text-gray-500">
          Ez külső webhelyre mutat. A Védett Karrier nem kezeli a jelentkezési folyamatot.
        </p>
      </div>
    )
  }

  if (opp.application_method === 'EMAIL' && opp.application_email) {
    return (
      <div className="mt-6">
        <h2 className="text-sm font-medium text-gray-700 mb-2">Kapcsolatfelvétel e-mailben</h2>
        <p className="text-sm text-gray-800 font-mono bg-gray-50 border border-gray-200 rounded px-3 py-2 inline-block">
          {opp.application_email}
        </p>
        <p className="mt-2 text-xs text-gray-500">
          Másolj és küldj e-mailt közvetlenül a munkáltatónak. A Védett Karrier nem közvetíti az üzenetet.
        </p>
      </div>
    )
  }

  if (opp.application_method === 'CONTACT_INSTRUCTIONS' && opp.application_instructions_hu) {
    return (
      <div className="mt-6">
        <h2 className="text-sm font-medium text-gray-700 mb-2">Kapcsolatfelvétel módja</h2>
        <p className="text-sm text-gray-800 whitespace-pre-wrap bg-gray-50 border border-gray-200 rounded px-3 py-2">
          {opp.application_instructions_hu}
        </p>
      </div>
    )
  }

  return (
    <p className="mt-6 text-sm text-gray-500">
      A kapcsolatfelvétel módja egyelőre nem elérhető. Keresd a munkáltatót közvetlen úton.
    </p>
  )
}

export default async function OpportunityDetailPage(props: Props) {
  const params = await props.params;
  const opp = await getOpportunityById(params.id).catch(() => null)

  // 404 ha nem létezik, lezárt, vagy piszkozat
  if (!opp || opp.status !== 'active') notFound()

  const user = await getCurrentUser()   // kérésen belül deduplikált (a mentés-állapot ugyanazt használja)

  const [role, catalog, viewer] = await Promise.all([
    getJobRoleById(opp.job_role_id).catch(() => null),
    loadOpportunitiesByIds([opp.id]).catch(() => []),
    loadOpportunityViewer(),
  ])
  const item = catalog[0] ?? null
  const sp = (await props.searchParams) ?? {}
  const fresh = item ? freshnessOf(item) : null
  const missing = item ? missingInfoOf(item, VKMM_SUB_DIMENSIONS) : null
  const questions = item ? clarifyingQuestionsOf(item, VKMM_SUB_DIMENSIONS) : []
  const envGroups = item ? VKMM_DIMENSIONS.map(d => ({
    dim: d,
    rows: VKMM_SUB_DIMENSIONS.filter(s => s.is_active && s.dimension_code === d.code && item.env[s.code])
      .map(s => ({ sub: s, v: item.env[s.code], text: describeEnvValue(s, item.env[s.code]) }))
      .filter(r => r.text != null),
  })).filter(g => g.rows.length > 0) : []
  const selfPath = `/vedett-karrier/lehetosegek/${opp.id}`

  return (
    <div className="max-w-2xl mx-auto px-4 py-10">
      <KarrierFlowNav current="lehetosegek" sub="Részletek" />
      {/* Vissza */}
      <Link
        href="/vedett-karrier/lehetosegek"
        className="text-sm text-blue-600 hover:underline mb-6 inline-block"
      >
        ← Vissza az összes lehetőséghez
      </Link>

      {/* Cím */}
      <h1 className="text-2xl font-semibold text-gray-900 mb-1">
        {opp.title_override_hu ?? role?.title_hu ?? 'Munkalehetőség'}
      </h1>

      {/* Meta */}
      <div className="flex flex-wrap gap-4 text-sm text-gray-500 mb-6">
        {role?.job_family_slug && (
          <span>Munkakörtípus: <strong className="text-gray-700">{item?.role?.familyName ?? role.job_family_slug}</strong></span>
        )}
        {item?.role?.employmentType && (
          <span>Munkaidő: <strong className="text-gray-700">{EMPLOYMENT_LABEL_HU[item.role.employmentType] ?? item.role.employmentType}</strong></span>
        )}
        {fresh && (
          <span>Utolsó frissítés: <strong className="text-gray-700">{formatDateHu(fresh.lastUpdated)}</strong></span>
        )}
        {opp.valid_from && (
          <span>Elérhető: <strong className="text-gray-700">{opp.valid_from}</strong></span>
        )}
        {opp.valid_until && (
          <span>Határidő: <strong className="text-gray-700">{opp.valid_until}</strong></span>
        )}
      </div>

      {/* Leírás */}
      <section>
        <h2 className="text-sm font-medium text-gray-700 mb-2">A lehetőségről</h2>
        <p className="text-sm text-gray-800 whitespace-pre-wrap">{opp.description_hu}</p>
      </section>

      {/* Elvárások */}
      {opp.requirements_hu && (
        <section className="mt-6">
          <h2 className="text-sm font-medium text-gray-700 mb-2">Elvárások / megjegyzések</h2>
          <p className="text-sm text-gray-800 whitespace-pre-wrap">{opp.requirements_hu}</p>
        </section>
      )}

      <div className="mt-4">
        <SaveOpportunityForm opportunityId={opp.id} title={opp.title_override_hu ?? role?.title_hu ?? 'Munkalehetőség'} saved={viewer.savedIds.has(opp.id)} canSave={viewer.canSave} loggedIn={viewer.loggedIn} returnTo={selfPath} />
        {sp.ok === 'mentve' && <p role="status" className="mt-2 text-sm text-teal-900">Elmentettük. Csak te látod, a munkáltató nem. <Link href="/vedett-karrier/karrieriranytu/mentett-lehetosegek" className="font-medium underline">Mentett lehetőségeim</Link></p>}
        {sp.ok === 'eltavolitva' && <p role="status" className="mt-2 text-sm text-teal-900">Eltávolítottuk a mentett lehetőségek közül.</p>}
        {sp.hiba && <p role="alert" className="mt-2 text-sm text-amber-900">{sp.hiba.slice(0, 200)}</p>}
      </div>

      {fresh?.stale && (
        <p className="mt-4 rounded border border-amber-200 bg-amber-50 p-3 text-xs text-amber-900">
          Az adatok több mint {STALE_AFTER_DAYS} napja nem frissültek. Érdemes megkérdezni a munkáltatót, hogy még érvényesek-e.
        </p>
      )}

      {/* F18: részletes munkakörnyezeti információ (nyilvános értékek; a belső munkáltatói megjegyzés nem jelenik meg) */}
      <section className="mt-8" aria-labelledby="vk-env-details">
        <h2 id="vk-env-details" className="text-base font-semibold text-gray-900 mb-1">Munkakörnyezet</h2>
        <p className="text-xs text-gray-600 mb-3">
          Ezeket a munkáltató adta meg erről a munkakörről.
          {fresh?.lastReviewed ? ` Utoljára átnézve: ${formatDateHu(fresh.lastReviewed)}.` : ''}
        </p>
        {envGroups.length === 0 ? (
          <p className="text-sm text-gray-700">A munkáltató még nem adott meg munkakörnyezeti információt.</p>
        ) : (
          <div className="space-y-4">
            {envGroups.map(g => (
              <div key={g.dim.code}>
                <h3 className="text-sm font-semibold text-gray-800">{g.dim.name_hu}</h3>
                <dl className="mt-1 divide-y divide-gray-100 rounded border border-gray-200">
                  {g.rows.map(r => (
                    <div key={r.sub.code} className="grid gap-1 px-3 py-2 sm:grid-cols-3">
                      <dt className="text-xs font-medium text-gray-700">{r.sub.name_user_hu}</dt>
                      <dd className="text-sm text-gray-900 sm:col-span-2">
                        {r.text}
                        <span className="block text-xs text-gray-600">{DATA_SOURCE_LABEL_HU[r.v.data_source] ?? 'A munkáltató adta meg'}{r.v.public_context_note ? ` – ${r.v.public_context_note}` : ''}</span>
                      </dd>
                    </div>
                  ))}
                </dl>
              </div>
            ))}
          </div>
        )}
      </section>

      {missing && (
        <section className="mt-8" aria-labelledby="vk-missing-info">
          <h2 id="vk-missing-info" className="text-base font-semibold text-gray-900 mb-1">Hiányzó információ</h2>
          <p className="text-sm text-gray-700">
            {missing.withValue} körülményről van adat ({missing.total}-ból). A hiányzó adat nem jelent nehézséget, csak azt, hogy erről érdemes kérdezni.
          </p>
          {missing.employerMarked.length > 0 && (
            <div className="mt-2">
              <h3 className="text-sm font-semibold text-gray-800">A munkáltató jelezte</h3>
              <ul className="list-disc pl-5 text-sm text-gray-700">
                {missing.employerMarked.map(m => <li key={m.code}>{m.name}: {m.reason === 'varies' ? 'helyzettől függ' : 'nem tudja megadni'}</li>)}
              </ul>
            </div>
          )}
          {missing.noData.length > 0 && (
            <details className="mt-2">
              <summary className="cursor-pointer text-sm font-medium text-teal-800">Amiről nincs adat ({missing.noData.length})</summary>
              <ul className="mt-1 list-disc pl-5 text-xs text-gray-700">{missing.noData.map(m => <li key={m.code}>{m.name}</li>)}</ul>
            </details>
          )}
        </section>
      )}

      {questions.length > 0 && (
        <section className="mt-8" aria-labelledby="vk-questions">
          <h2 id="vk-questions" className="text-base font-semibold text-gray-900 mb-1">Tisztázandó kérdések</h2>
          <p className="text-xs text-gray-600 mb-2">Ezeket megkérdezheted a munkáltatótól a kapcsolatfelvételkor. Te döntöd el, mit kérdezel és mit osztasz meg.</p>
          <ul className="list-disc pl-5 text-sm text-gray-800 space-y-1">{questions.map(q => <li key={q}>{q}</li>)}</ul>
        </section>
      )}

      {/* Kapcsolattartó */}
      {(opp.contact_person_name || opp.contact_person_title) && (
        <section className="mt-6">
          <h2 className="text-sm font-medium text-gray-700 mb-1">Kapcsolattartó</h2>
          {opp.contact_person_name && (
            <p className="text-sm text-gray-800">{opp.contact_person_name}</p>
          )}
          {opp.contact_person_title && (
            <p className="text-sm text-gray-500">{opp.contact_person_title}</p>
          )}
        </section>
      )}

      {/* Kapcsolatfelvétel */}
      <ContactSection opp={opp} />

      {/* Adatvédelmi tájékoztató */}
      <div className="mt-8 p-4 bg-amber-50 border border-amber-200 rounded text-xs text-amber-800">
        <strong>Fontos:</strong> A Védett Karrier nem közvetíti a profiladatodat a munkáltatónak.
        A kapcsolatfelvétel teljesen a tiéd – maga döntöd el, mit osztasz meg.
      </div>

      {/* W3/F32: hirdetés bejelentése (moderációs jelzés; a munkáltató nem látja, ki jelezte) */}
      <ReportOpportunityForm opportunityId={opp.id} loggedIn={!!user}
        outcome={typeof sp.bejelentes === 'string' ? sp.bejelentes : undefined}
        error={typeof sp['bejelentes-hiba'] === 'string' ? sp['bejelentes-hiba'] : undefined} />

      {/* Ha be van jelentkezve: link a kompatibilitási térképre */}
      {user && role && (
        <div className="mt-6 p-4 bg-blue-50 border border-blue-200 rounded">
          <p className="text-sm text-blue-800 mb-2">
            Be vagy jelentkezve. Ha szeretnéd, megnézheted, mennyire illenek hozzád ennek a munkának a körülményei.
          </p>
          <Link
            href={`/vedett-karrier/kompatibilitas/${opp.job_role_id}`}
            prefetch={false} /* sebességkorlátozott útvonal: a prefetch elhasználná a keretet */
            className="text-sm font-medium text-blue-700 hover:underline"
          >
            Kompatibilitási Térkép megtekintése →
          </Link>
          <p className="mt-1 text-xs text-blue-600">
            Ezt csak te látod. A munkáltató nem fér hozzá.
          </p>
        </div>
      )}

      {/* Ha nincs bejelentkezve: CTA a regisztrációhoz */}
      {!user && (
        <div className="mt-6 p-4 bg-gray-50 border border-gray-200 rounded">
          <p className="text-sm text-gray-700 mb-2">
            Ha bejelentkezel, megnézheted a Kompatibilitási Térképet. Megmutatja, mennyire illenek hozzád ennek a munkának a körülményei.
          </p>
          <Link
            href="/belepes"
            className="text-sm font-medium text-blue-700 hover:underline"
          >
            Bejelentkezés vagy regisztráció →
          </Link>
        </div>
      )}

      <KarrierNextStep from="lehetosegek"
        primary={user && role ? { href: `/vedett-karrier/kompatibilitas/${opp.job_role_id}`, label: 'Tovább: Kompatibilitási Térkép' } : undefined}
        extra={[
          ...(viewer.canSave ? [{ href: '/vedett-karrier/karrieriranytu/mentett-lehetosegek', label: 'Mentett lehetőségeim' }] : []),
          { href: '/vedett-karrier/preferencialap', label: 'Munkakörülményeim összefoglaló' },
          { href: '/vedett-karrier/lehetosegek', label: 'Összes lehetőség' },
        ]} />
    </div>
  )
}
