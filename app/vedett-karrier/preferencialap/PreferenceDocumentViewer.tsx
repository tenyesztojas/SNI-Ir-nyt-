'use client'
/**
 * Védett Karrier – PreferenceDocumentViewer (Client Component)
 * Sprint 6 → F19 (Preferencialap 2.0)
 *
 * Megjelenít egy mentett preferencialapot.
 * - PDF: szerveroldali, biztonságos PDF (no-store, noindex, általános fájlnév, minimális metaadat; magyar ékezetek).
 * - Megosztás: teljes előnézet + minden új linkhez külön, kifejezett hozzájárulás; választható lejárat (1/3/7 nap,
 *   alapértelmezés és maximum 7); bármikor visszavonható; „Új link” = tokenrotáció (a régi link azonnal megszűnik).
 * - W3/F34: a token csak lenyomatként tárolódik, ezért a linket CSAK a létrehozáskor látja a felhasználó (újratöltés után nem).
 *
 * KRITIKUS:
 * - NEM küld user adatot munkáltatónak
 * - User explicit dönt a megosztásról
 * - Employer NEM fér hozzá (server-side RLS garantálja)
 */

import { useEffect, useState } from 'react'
import Link from 'next/link'
import { useRouter } from 'next/navigation'
import { Download, FileText, Pencil, Share2, Link2Off, RefreshCw, Trash2, Copy, ChevronDown } from 'lucide-react'
import { shareDocument, unshareDocument, deletePreferenceDocument } from '../../../lib/vedett-karrier/preferencialap/actions'
import type { PreferenceDocumentRow } from '../../../lib/vedett-karrier/types/preferencialap'
import PreferenceSheetText from '@/components/vedett-karrier/PreferenceSheetText'
import { SHARE_EXPIRY_DAYS } from '@/lib/vedett-karrier/preferencialap/share'

interface Props {
  doc: PreferenceDocumentRow
  highlight?: boolean
}

const FOCUS = 'focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-teal-700'
const BTN = `inline-flex min-h-[40px] items-center gap-1.5 rounded-full border px-3 py-1.5 text-sm ${FOCUS}`
// rögzített időzóna: a szerver (UTC) és a böngésző ugyanazt a napot írja ki – különben éjfél körül hidratációs eltérés (React #418)
const fmt = (iso: string) => new Date(iso).toLocaleDateString('hu-HU', { year: 'numeric', month: 'long', day: 'numeric', timeZone: 'Europe/Budapest' })

export default function PreferenceDocumentViewer({ doc, highlight = false }: Props) {
  const router = useRouter()
  const [expanded, setExpanded] = useState(highlight)
  // W3/F34: a nyers token csak a létrehozás válaszában létezik (a DB lenyomatot tárol) – újratöltés után nincs
  const [shareToken, setShareToken] = useState<string | null>(null)
  const [sharedFlag, setSharedFlag] = useState<boolean>(doc.is_shared)
  const [shareExpiresAt, setShareExpiresAt] = useState<string | null>(doc.share_expires_at ?? null)
  const [shareDays, setShareDays] = useState<number>(SHARE_EXPIRY_DAYS.default)
  const [loading, setLoading] = useState(false)
  const [deleted, setDeleted] = useState(false)
  const [askShare, setAskShare] = useState(false)
  const [askDelete, setAskDelete] = useState(false)
  const [shareConsent, setShareConsent] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [status, setStatus] = useState<string | null>(null)
  const [origin, setOrigin] = useState('')
  useEffect(() => { setOrigin(window.location.origin) }, [])

  if (deleted) return null

  const expired = !!shareExpiresAt && new Date(shareExpiresAt).getTime() <= Date.now()
  const isShared = sharedFlag && !!shareExpiresAt && !expired
  const shareUrl = shareToken ? `${origin}/vedett-karrier/preferencialap/megosztas/${shareToken}` : null
  const titleId = `lap-cim-${doc.id}`

  // F5/F19: előnézet + külön, kifejezett hozzájárulás minden új linkhez (új link = a régi token azonnal megszűnik)
  const handleShare = async () => {
    setLoading(true); setError(null); setStatus(null)
    const result = await shareDocument(doc.id, shareConsent, shareDays).catch(() => ({ ok: false, error: 'Hálózati hiba. Próbáld újra.' } as { ok: boolean; error?: string; shareToken?: string; shareExpiresAt?: string }))
    if (result.ok && result.shareToken) {
      const rotated = isShared
      setShareToken(result.shareToken)
      setSharedFlag(true)
      setShareExpiresAt(result.shareExpiresAt ?? null)
      setAskShare(false); setShareConsent(false)
      setStatus(rotated ? 'Új link készült. A korábbi link már nem működik.' : 'A megosztási link elkészült.')
    } else setError(result.error ?? 'Nem sikerült megosztani.')
    setLoading(false)
  }

  const handleUnshare = async () => {
    setLoading(true); setError(null); setStatus(null)
    const result = await unshareDocument(doc.id).catch(() => ({ ok: false, error: 'Hálózati hiba. Próbáld újra.' }))
    if (result.ok) { setShareToken(null); setSharedFlag(false); setShareExpiresAt(null); setStatus('A megosztást visszavontad. A link már nem működik.') }
    else setError(result.error ?? 'Nem sikerült visszavonni.')
    setLoading(false)
  }

  const handleDelete = async () => {
    setLoading(true); setError(null)
    const result = await deletePreferenceDocument(doc.id).catch(() => ({ ok: false, error: 'Hálózati hiba. Próbáld újra.' }))
    if (result.ok) { setDeleted(true); router.refresh() }
    else { setError(result.error ?? 'A törlés nem sikerült.'); setAskDelete(false) }
    setLoading(false)
  }

  const copy = async () => {
    if (!shareUrl) return
    try { await navigator.clipboard.writeText(shareUrl); setStatus('A link a vágólapra került.') } catch { setStatus('Nem sikerült másolni. Jelöld ki a linket és másold kézzel.') }
  }

  return (
    <li id={`lap-${doc.id}`} className={`scroll-mt-24 rounded-xl border bg-white p-4 ${highlight ? 'border-teal-600 ring-2 ring-teal-100' : 'border-gray-200'}`} aria-labelledby={titleId}>
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="min-w-0 flex-1">
          <h3 id={titleId} className="break-words text-base font-semibold text-gray-900">{doc.title_hu}</h3>
          <p className="mt-0.5 text-xs text-gray-600">
            Frissítve: {fmt(doc.updated_at)} · {doc.template_version === 2 ? `${doc.share_items?.length ?? 0} téma` : `${doc.selected_dimension_codes.length} munkakörülmény`}
            {' · '}
            {isShared ? <span className="font-semibold text-teal-800">Megosztva{shareExpiresAt ? ` ${fmt(shareExpiresAt)}-ig` : ''}</span>
              : expired ? <span className="font-semibold text-amber-800">A link lejárt</span>
              : <span>Csak te látod</span>}
          </p>
        </div>
      </div>

      <div className="mt-3 flex flex-wrap gap-2">
        <button type="button" onClick={() => setExpanded(v => !v)} aria-expanded={expanded} aria-controls={`lap-szoveg-${doc.id}`}
          className={`${BTN} border-gray-300 text-gray-800 hover:bg-gray-50`}>
          <ChevronDown size={16} className={expanded ? 'rotate-180' : ''} aria-hidden="true" focusable="false" /> {expanded ? 'Tartalom elrejtése' : 'Tartalom megnézése'}
        </button>
        <a href={`/vedett-karrier/preferencialap/pdf/${doc.id}`} className={`${BTN} border-gray-300 text-gray-800 hover:bg-gray-50`} download>
          <Download size={16} aria-hidden="true" focusable="false" /> PDF letöltése
        </a>
        <a href={`/vedett-karrier/preferencialap/pdf/${doc.id}?megnyitas=1`} target="_blank" rel="noopener noreferrer" className={`${BTN} border-gray-300 text-gray-800 hover:bg-gray-50`}>
          <FileText size={16} aria-hidden="true" focusable="false" /> PDF megnyitása nyomtatáshoz<span className="sr-only"> (új lapon)</span>
        </a>
        <Link href={`/vedett-karrier/preferencialap?szerkeszt=${doc.id}#szerkeszto`} className={`${BTN} border-gray-300 text-gray-800 hover:bg-gray-50`}>
          <Pencil size={16} aria-hidden="true" focusable="false" /> Szerkesztés
        </Link>
        {isShared ? (
          <>
            <button type="button" onClick={() => { setAskShare(true); setExpanded(true) }} disabled={loading} aria-expanded={askShare}
              className={`${BTN} border-teal-600 text-teal-800 hover:bg-teal-50`}>
              <RefreshCw size={16} aria-hidden="true" focusable="false" /> Új link (a régi megszűnik)
            </button>
            <button type="button" onClick={handleUnshare} disabled={loading} className={`${BTN} border-amber-500 text-amber-900 hover:bg-amber-50`}>
              <Link2Off size={16} aria-hidden="true" focusable="false" /> Megosztás visszavonása
            </button>
          </>
        ) : (
          <button type="button" onClick={() => { setAskShare(true); setExpanded(true) }} disabled={loading} aria-expanded={askShare}
            className={`${BTN} border-teal-600 text-teal-800 hover:bg-teal-50`}>
            <Share2 size={16} aria-hidden="true" focusable="false" /> {expired ? 'Új megosztási link…' : 'Megosztás…'}
          </button>
        )}
        <button type="button" onClick={() => setAskDelete(true)} disabled={loading} aria-expanded={askDelete} className={`${BTN} border-red-300 text-red-800 hover:bg-red-50`}>
          <Trash2 size={16} aria-hidden="true" focusable="false" /> Törlés
        </button>
      </div>

      {status && <p role="status" className="mt-3 text-sm text-teal-800">{status}</p>}
      {error && <p role="alert" className="mt-3 text-sm text-red-700">{error}</p>}

      {askDelete && (
        <div className="mt-3 rounded-lg border border-red-200 bg-red-50 p-3 text-sm text-red-900">
          <p>Biztosan törlöd ezt az összefoglalót? A megosztási link is megszűnik. Ez nem vonható vissza.</p>
          <div className="mt-2 flex flex-wrap gap-2">
            <button type="button" onClick={handleDelete} disabled={loading} className={`${BTN} border-red-700 bg-red-700 text-white hover:bg-red-800`}>Igen, törlöm</button>
            <button type="button" onClick={() => setAskDelete(false)} className={`${BTN} border-gray-300 bg-white text-gray-800`}>Mégse</button>
          </div>
        </div>
      )}

      {askShare && (
        <div className="mt-3 rounded-lg border border-teal-200 bg-white p-3 text-sm" data-testid="share-consent">
          <p className="mb-2 text-gray-800"><strong>Előnézet:</strong> a link pontosan az alább látható lapot mutatja. Ellenőrizd, mielőtt létrehozod.</p>
          <label className="flex items-start gap-2 text-gray-800">
            <input type="checkbox" checked={shareConsent} onChange={e => setShareConsent(e.target.checked)} className="mt-0.5 h-5 w-5 shrink-0 accent-teal-700" />
            <span>Kifejezetten hozzájárulok a most előnézetben látható adatok – köztük az esetleg egészségi állapotra utaló információk –
              megosztásához a link birtokosaival. A link a választott ideig (legfeljebb hét napig) érvényes, korábban visszavonható. A már elmentett másolatokat nem lehet visszahívni.</span>
          </label>
          <label className="mt-2 flex flex-wrap items-center gap-2 text-gray-800">
            <span>A link érvényessége:</span>
            <select value={shareDays} onChange={e => setShareDays(Number(e.target.value))} data-testid="share-days"
              className="rounded-lg border border-gray-400 bg-white px-2 py-1 text-sm text-gray-900">
              {SHARE_EXPIRY_DAYS.options.map(d => <option key={d} value={d}>{d} nap{d === SHARE_EXPIRY_DAYS.default ? ' (alapértelmezés, legfeljebb ennyi)' : ''}</option>)}
            </select>
          </label>
          <div className="mt-2 flex flex-wrap gap-2">
            <button type="button" onClick={handleShare} disabled={loading || !shareConsent}
              className={`${BTN} border-teal-700 bg-teal-700 text-white hover:bg-teal-800 disabled:opacity-50`}>{isShared ? 'Új link létrehozása' : 'Link létrehozása'}</button>
            <button type="button" onClick={() => { setAskShare(false); setShareConsent(false) }} className={`${BTN} border-gray-300 text-gray-800`}>Mégse</button>
          </div>
        </div>
      )}

      {isShared && !shareUrl && (
        <p className="mt-3 rounded-lg border border-teal-200 bg-teal-50 p-3 text-sm text-teal-900" data-testid="share-active-no-link">
          A megosztás aktív{shareExpiresAt ? ` ${fmt(shareExpiresAt)}-ig` : ''}. Biztonsági okból a linket csak a létrehozáskor mutatjuk meg
          (nálunk csak egy nem visszafejthető lenyomata van). Ha elvesztetted, hozz létre új linket – a régi akkor megszűnik.
        </p>
      )}

      {isShared && shareUrl && (
        <div className="mt-3 rounded-lg border border-teal-200 bg-teal-50 p-3 text-sm">
          <p className="font-medium text-teal-900">Megosztási link:</p>
          <p className="mt-1 break-all"><a href={shareUrl} target="_blank" rel="noopener noreferrer" referrerPolicy="no-referrer" className="text-teal-800 underline">{shareUrl}</a></p>
          <button type="button" onClick={copy} className={`${BTN} mt-2 border-teal-700 bg-white text-teal-900`}>
            <Copy size={16} aria-hidden="true" focusable="false" /> Link másolása
          </button>
          <p className="mt-2 text-teal-900">
            Akivel megosztod, megnyithatja{shareExpiresAt ? ` ${fmt(shareExpiresAt)}-ig` : ''} (legfeljebb 7 napig). A munkáltató NEM kap automatikus hozzáférést.
            Másold ki most: az oldal újratöltése után a linket már nem tudjuk újra megmutatni.
          </p>
        </div>
      )}

      {expanded && (
        <div id={`lap-szoveg-${doc.id}`} className="mt-4 rounded-lg border border-gray-200 bg-gray-50 p-3">
          <PreferenceSheetText text={doc.generated_text_hu} omitTitleIfEquals={doc.title_hu} headingLevel={3} />
        </div>
      )}
    </li>
  )
}
