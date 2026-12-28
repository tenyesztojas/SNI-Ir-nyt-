'use client'
import { KarrierError } from '@/components/vedett-karrier/KarrierStatus'

export default function Error({ reset }: { error: Error & { digest?: string }; reset: () => void }) {
  return <KarrierError reset={reset} what="a Munkakörülményeim oldalt" />
}
