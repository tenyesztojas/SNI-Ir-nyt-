'use client'
/**
 * F16 – Védett Karrier közös betöltési és hibaállapot (loading.tsx / error.tsx). Rövid, konkrét, nem infantilizáló.
 * A hibaüzenet nem jelenít meg technikai részletet; mindig van továbblépés (újrapróbálás, kezdőoldal).
 */
import Link from 'next/link'
import { useRouter } from 'next/navigation'
import { startTransition, useEffect, useRef } from 'react'
import { AlertTriangle, Loader2, RotateCcw } from 'lucide-react'

export function KarrierLoading({ label = 'Betöltés…' }: { label?: string }) {
  return (
    <div className="mx-auto max-w-3xl px-4 py-12" role="status" aria-live="polite">
      <p className="flex items-center gap-2 text-sm text-gray-700">
        <Loader2 size={18} className="animate-spin motion-reduce:animate-none" aria-hidden="true" focusable="false" />
        <span>{label}</span>
      </p>
      <div className="mt-6 space-y-3" aria-hidden="true">
        <div className="h-6 w-2/3 rounded bg-gray-200" />
        <div className="h-4 w-full rounded bg-gray-100" />
        <div className="h-4 w-5/6 rounded bg-gray-100" />
      </div>
    </div>
  )
}

export function KarrierError({ reset, what = 'az oldal', note }: { reset: () => void; what?: string; note?: string }) {
  const ref = useRef<HTMLHeadingElement>(null)
  const router = useRouter()
  useEffect(() => { ref.current?.focus() }, [])
  // A szerverkomponens hibájánál a reset() önmagában csak a kliensoldali részfát rajzolja újra: előbb friss szerveradat kell.
  const retry = () => startTransition(() => { router.refresh(); reset() })
  return (
    <div className="mx-auto max-w-xl px-4 py-12">
      <div role="alert" className="rounded-xl border border-red-200 bg-red-50 p-5">
        <h1 ref={ref} tabIndex={-1} className="flex items-center gap-2 text-lg font-semibold text-red-900 focus:outline-none">
          <AlertTriangle size={20} aria-hidden="true" focusable="false" /> Nem sikerült betölteni {what}.
        </h1>
        <p className="mt-2 text-sm text-red-900">
          {note ?? 'Ez átmeneti hiba lehet. A korábban elmentett adataid megmaradtak. Próbáld újra, vagy térj vissza később.'}
        </p>
        <div className="mt-4 flex flex-wrap gap-2">
          <button type="button" onClick={retry}
            className="inline-flex min-h-[44px] items-center gap-1.5 rounded-full bg-teal-700 px-4 py-2 text-sm font-semibold text-white hover:bg-teal-800 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-teal-900">
            <RotateCcw size={16} aria-hidden="true" focusable="false" /> Újrapróbálom
          </button>
          <Link href="/vedett-karrier"
            className="inline-flex min-h-[44px] items-center rounded-full border border-gray-300 bg-white px-4 py-2 text-sm text-gray-800 hover:bg-gray-50 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-teal-900">
            Védett Karrier kezdőoldal
          </Link>
          <Link href="/vedett-karrier/lehetosegek"
            className="inline-flex min-h-[44px] items-center rounded-full border border-gray-300 bg-white px-4 py-2 text-sm text-gray-800 hover:bg-gray-50 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-teal-900">
            Munkalehetőségek
          </Link>
        </div>
      </div>
    </div>
  )
}
