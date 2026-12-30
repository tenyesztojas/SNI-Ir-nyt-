/**
 * F16 – Védett Karrier: „Hol tartok? / Mi a következő lépés? / Ki láthatja az adataimat?” közös jelzések.
 * Szerverkomponens, állapot nélkül. Ikon mindig szöveggel; a jelenlegi lépés aria-current="step".
 * Nem pontoz, nem rangsorol: csak a lépések sorrendjét mutatja; bármelyik lépés bármikor megnyitható.
 */
import Link from 'next/link'
import { ClipboardList, Wrench, Compass, LayoutGrid, Search, FileText, Lock, ArrowRight, type LucideIcon } from 'lucide-react'


/** A sebességkorlátozott útvonalakat (middleware: compat 20/perc/IP) nem töltjük elő: a prefetch elhasználná a felhasználó keretét (429). */
const noPrefetch = (href: string) => (href.startsWith('/vedett-karrier/kompatibilitas/') || href.startsWith('/vedett-karrier/preferencialap/megosztas/') ? false : undefined)

export type KarrierStepKey = 'munkaprofil' | 'kepessegek' | 'karrieriranytu' | 'munkakorcsaladok' | 'lehetosegek' | 'preferencialap'

export const KARRIER_STEPS: { key: KarrierStepKey; label: string; href: string; icon: LucideIcon; why: string }[] = [
  { key: 'munkaprofil', label: 'Munkaprofil', href: '/vedett-karrier/munkaprofil', icon: ClipboardList,
    why: 'Ebből látod később, mennyire illenek hozzád egy munka körülményei.' },
  { key: 'kepessegek', label: 'Képességek', href: '/vedett-karrier/kepessegek', icon: Wrench,
    why: 'Ebből készül a Karrieriránytű: milyen munkákat érdemes megnézned.' },
  { key: 'karrieriranytu', label: 'Karrieriránytű', href: '/vedett-karrier/karrieriranytu', icon: Compass,
    why: 'Munkakörtípusokat mutat a képességeid és az érdeklődésed alapján.' },
  { key: 'munkakorcsaladok', label: 'Munkakörtípusok', href: '/vedett-karrier/munkakorcsaladok', icon: LayoutGrid,
    why: 'Megnézheted, milyen feladatok tartoznak egy munkához.' },
  { key: 'lehetosegek', label: 'Lehetőségek', href: '/vedett-karrier/lehetosegek', icon: Search,
    why: 'Konkrét munkák, amelyek körülményeit összevetheted a Munkaprofiloddal.' },
  { key: 'preferencialap', label: 'Munkakörülményeim', href: '/vedett-karrier/preferencialap', icon: FileText,
    why: 'Ha szeretnéd, egy rövid összefoglalót oszthatsz meg arról, mi segít a munkában.' },
]

/**
 * `sub`: az aktuális lépésen belüli aloldal neve (pl. „Mentett lehetőségeim”) – a „Hol tartok?” sorban jelenik meg,
 * a lépésjelzőben a szülőlépés kapja az aria-current="step" jelölést (egy oldalon pontosan egy).
 */
export function KarrierFlowNav({ current, sub }: { current: KarrierStepKey; sub?: string }) {
  const idx = KARRIER_STEPS.findIndex(s => s.key === current)
  return (
    <nav aria-label="Védett Karrier lépései" className="mb-6">
      <p className="mb-2 text-xs font-semibold text-gray-600">
        Hol tartok? {idx + 1}. lépés a {KARRIER_STEPS.length}-ból{sub ? <>: {KARRIER_STEPS[idx].label} › <span className="text-gray-800">{sub}</span></> : null}. A lépéseket bármilyen sorrendben megnyithatod.
      </p>
      <ol className="flex flex-wrap gap-1.5">
        {KARRIER_STEPS.map((s, i) => {
          const Icon = s.icon
          const active = s.key === current
          return (
            <li key={s.key}>
              <Link
                href={s.href}
                aria-current={active ? 'step' : undefined}
                className={`inline-flex min-h-[36px] items-center gap-1.5 rounded-full border px-3 py-1 text-xs font-medium focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-teal-700 ${
                  active ? 'border-teal-700 bg-teal-50 text-teal-900' : 'border-gray-300 bg-white text-gray-700 hover:border-teal-600'
                }`}
              >
                <Icon size={14} aria-hidden="true" focusable="false" />
                <span>{i + 1}. {s.label}</span>
              </Link>
            </li>
          )
        })}
      </ol>
      <p className="mt-2 text-xs">
        <Link href="/vedett-karrier/hozzajarulas#adataim" className="inline-flex min-h-[24px] items-center gap-1 font-medium text-teal-800 underline focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-teal-700">
          <Lock size={12} aria-hidden="true" focusable="false" /> Adataim és hozzájárulás (visszavonás, törlés)
        </Link>
      </p>
    </nav>
  )
}

/** „Miért kell?” rövid magyarázat az aktuális lépéshez. */
export function KarrierWhy({ step }: { step: KarrierStepKey }) {
  const s = KARRIER_STEPS.find(x => x.key === step)!
  return <p className="text-sm text-gray-600"><span className="font-semibold text-gray-800">Miért hasznos?</span> {s.why}</p>
}

type StepLink = { href: string; label: string }

/**
 * „Mi a következő lépés?” kártya – zsákutca helyett mindig van továbblépés.
 * Alapból a sorrend szerinti következő lépés; `primary` felülírja (pl. aloldalakon), `extra` egy vagy több további link.
 */
export function KarrierNextStep({ from, extra, primary }: { from: KarrierStepKey; extra?: StepLink | StepLink[]; primary?: StepLink }) {
  const idx = KARRIER_STEPS.findIndex(s => s.key === from)
  const following = KARRIER_STEPS[idx + 1]
  const next: StepLink | undefined = primary ?? (following ? { href: following.href, label: `Tovább: ${following.label}` } : undefined)
  const extras = (Array.isArray(extra) ? extra : extra ? [extra] : []).filter(e => e.href !== next?.href)
  return (
    <section aria-labelledby="vk-next-step" className="mt-10 rounded-xl border border-teal-200 bg-teal-50 p-4">
      <h2 id="vk-next-step" className="text-sm font-semibold text-teal-900">Mi a következő lépés?</h2>
      <ul className="mt-2 flex flex-wrap gap-2">
        {next && (
          <li>
            <Link href={next.href} prefetch={noPrefetch(next.href)} className="inline-flex min-h-[44px] items-center gap-1.5 rounded-full bg-teal-700 px-4 py-2 text-sm font-semibold text-white hover:bg-teal-800 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-teal-900">
              <span>{next.label}</span><ArrowRight size={16} aria-hidden="true" focusable="false" />
            </Link>
          </li>
        )}
        {extras.map(e => (
          <li key={e.href}>
            <Link href={e.href} prefetch={noPrefetch(e.href)} className="inline-flex min-h-[44px] items-center rounded-full border border-teal-700 bg-white px-4 py-2 text-sm font-semibold text-teal-800 hover:bg-teal-100 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-teal-900">
              {e.label}
            </Link>
          </li>
        ))}
        <li>
          <Link href="/vedett-karrier" className="inline-flex min-h-[44px] items-center rounded-full border border-gray-300 bg-white px-4 py-2 text-sm text-gray-700 hover:bg-gray-50 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-teal-900">
            Vissza a Védett Karrier kezdőoldalára
          </Link>
        </li>
      </ul>
    </section>
  )
}

/** „Ki láthatja az adataimat?” – lenyitható, rövid, konkrét. */
export function KarrierPrivacyNote({ shareable = false }: { shareable?: boolean }) {
  return (
    <details className="mb-6 rounded-xl border border-gray-200 bg-white px-4 py-3 text-sm text-gray-700">
      <summary className="flex min-h-6 cursor-pointer items-center gap-2 font-semibold text-gray-800">
        <Lock size={16} aria-hidden="true" focusable="false" /> Ki láthatja az adataimat?
      </summary>
      <ul className="mt-2 list-disc space-y-1 pl-5">
        <li>Alapból csak te látod.</li>
        <li>A munkáltatók nem böngészhetik a profilodat.</li>
        <li>Nem kell diagnózist vagy egészségügyi adatot megadnod.</li>
        {shareable
          ? <li>Megosztani csak te tudsz: előtte mindent látsz, a link 7 nap után lejár, és bármikor visszavonhatod.</li>
          : <li>Ha később megosztasz valamit, előtte pontosan látod, mi kerül bele.</li>}
        <li>A hozzájárulásodat a <Link href="/vedett-karrier/hozzajarulas" className="underline">Hozzájárulás</Link> oldalon bármikor visszavonhatod.</li>
      </ul>
    </details>
  )
}
