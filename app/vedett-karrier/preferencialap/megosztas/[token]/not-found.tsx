import Link from 'next/link'

/** F19 – lejárt, visszavont vagy nem létező megosztási link. Az okot szándékosan nem különbözteti meg (nincs tokenfelderítés). */
export default function SharedNotFound() {
  return (
    <div className="mx-auto max-w-xl px-4 py-12">
      <h1 className="text-xl font-semibold text-gray-900">Ez a link már nem érvényes</h1>
      <p className="mt-2 text-sm text-gray-700">
        A megosztási link lejárt, a készítője visszavonta, vagy hibás. A linkek legfeljebb 7 napig érvényesek.
        Ha szükséged van az összefoglalóra, kérj új linket attól, aki küldte.
      </p>
      <p className="mt-4 text-sm"><Link href="/vedett-karrier" className="underline">A Védett Karrierről</Link></p>
    </div>
  )
}
