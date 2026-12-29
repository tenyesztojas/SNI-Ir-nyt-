import Link from 'next/link'

/**
 * F16 – Védett Karrier: nem található (lezárt lehetőség, nem létező munkakörtípus vagy munkakör).
 * A HTTP-állapot 404 marad; zsákutca helyett mindig van továbblépés. A megosztott preferencialapnak saját not-found-ja van.
 */
export default function KarrierNotFound() {
  return (
    <div className="mx-auto max-w-xl px-4 py-12">
      <h1 className="text-xl font-semibold text-gray-900">Ez az oldal nem található</h1>
      <p className="mt-2 text-sm text-gray-700">
        Lehet, hogy a munkáltató lezárta ezt a lehetőséget, vagy a link hibás. A mentett adataidat ez nem érinti.
      </p>
      <ul className="mt-4 flex flex-wrap gap-2 text-sm">
        <li><Link href="/vedett-karrier/lehetosegek" className="inline-flex min-h-[44px] items-center rounded-full bg-teal-700 px-4 py-2 font-semibold text-white hover:bg-teal-800">Munkalehetőségek</Link></li>
        <li><Link href="/vedett-karrier/munkakorcsaladok" className="inline-flex min-h-[44px] items-center rounded-full border border-teal-700 bg-white px-4 py-2 font-semibold text-teal-800 hover:bg-teal-50">Munkakörtípusok</Link></li>
        <li><Link href="/vedett-karrier" className="inline-flex min-h-[44px] items-center rounded-full border border-gray-300 bg-white px-4 py-2 text-gray-700 hover:bg-gray-50">Védett Karrier kezdőoldal</Link></li>
      </ul>
    </div>
  )
}
