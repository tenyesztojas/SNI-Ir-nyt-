'use client'
/**
 * F20 – állandó helyű művelet-visszajelzés az adminfelületen.
 * A műveletgomb a sikeres művelet után router.refresh()-t hív; ha a frissítés a gombot tartalmazó sort áthelyezi
 * (pl. a visszavont meghívó a „visszavont” listába kerül), a gomb saját üzenete eltűnne. Ez a komponens a keretben
 * marad, így a visszajelzés a frissítés után is látható és képernyőolvasóval felolvasott (role=status).
 */
import { useEffect, useState } from 'react'

export const VK_ADMIN_FLASH_EVENT = 'vk-admin-flash'

export function vkAdminFlash(message: string) {
  if (typeof window !== 'undefined') window.dispatchEvent(new CustomEvent<string>(VK_ADMIN_FLASH_EVENT, { detail: message }))
}

export default function VkAdminFlash() {
  const [msg, setMsg] = useState<string | null>(null)
  useEffect(() => {
    const on = (e: Event) => setMsg((e as CustomEvent<string>).detail)
    window.addEventListener(VK_ADMIN_FLASH_EVENT, on)
    return () => window.removeEventListener(VK_ADMIN_FLASH_EVENT, on)
  }, [])
  return (
    <div aria-live="polite" className="min-h-0">
      {msg && <p role="status" data-testid="vk-admin-flash" className="rounded-lg border border-green-300 bg-green-50 p-2 text-sm text-green-900">{msg}</p>}
    </div>
  )
}
