'use client'

/**
 * Megerősítést kérő küldőgomb szerveroldali űrlapokhoz (Server Componentben eseménykezelő nem adható át).
 * Ha a felhasználó nem erősít meg, az űrlap nem küldődik el.
 */
export function ConfirmSubmitButton({ message, className, children }: { message: string; className?: string; children: React.ReactNode }) {
  return (
    <button type="submit" className={className} onClick={(e) => { if (!window.confirm(message)) e.preventDefault() }}>
      {children}
    </button>
  )
}
