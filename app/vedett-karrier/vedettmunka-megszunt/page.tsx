import Link from 'next/link'
import type { Metadata } from 'next'

export const metadata: Metadata = {
  title: 'A régi VédettMunka megszűnt – Védett Karrier',
  robots: { index: false, follow: true },
}

/** F2 – tájékoztató a régi VédettMunka azon funkcióihoz, amelyeknek nincs közvetlen Védett Karrier megfelelője. */
export default function VedettmunkaMegszuntPage() {
  return (
    <main className="max-w-2xl mx-auto px-4 py-12">
      <h1 className="text-2xl font-bold text-gray-900">A régi VédettMunka megszűnt</h1>
      <p className="mt-4 text-gray-700">
        Ez az oldal a korábbi VédettMunka szolgáltatáshoz tartozott. A szolgáltatás megszűnt, új adatot már nem fogad.
      </p>
      <p className="mt-3 text-gray-700">
        A karriertámogatás a <strong>Védett Karrierben</strong> érhető el: munkaprofil, Karrieriránytű, preferencialap
        és munkalehetőségek.
      </p>
      <div className="mt-6 flex flex-wrap gap-3">
        <Link href="/vedett-karrier" className="rounded-full bg-sni-brand-teal px-5 py-2 text-sm font-semibold text-gray-900">
          Tovább a Védett Karrierhez
        </Link>
        <Link href="/kapcsolat" className="rounded-full border border-gray-300 px-5 py-2 text-sm font-semibold text-gray-700">
          Kérdésem van a korábbi adataimról
        </Link>
      </div>
    </main>
  )
}
