'use client'
import { KarrierError } from '@/components/vedett-karrier/KarrierStatus'

export default function Error({ reset }: { error: Error & { digest?: string }; reset: () => void }) {
  return <KarrierError reset={reset} what="a megosztott összefoglalót" note="Ez átmeneti hiba lehet. Próbáld újra egy kis idő múlva. Ha a link lejárt, kérj újat attól, aki küldte." />
}
