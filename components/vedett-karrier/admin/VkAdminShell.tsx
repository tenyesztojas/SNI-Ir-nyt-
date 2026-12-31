/**
 * Védett Karrier – egységes adminfelület kerete (F20): fejléc + almenü. Csak megjelenítés; a jogosultságot
 * minden oldal maga ellenőrzi (requireVkAdmin), az /admin layout mellett (fail-closed, kétszeres ellenőrzés).
 * A gyökér-layout már <main> elemet ad, ezért itt <div> (nincs beágyazott main tájékozódási pont).
 */
import Link from 'next/link'
// F29: az admin linkek NEM töltenek elő (prefetch={false}). Oldalbetöltésenként 10 előtöltő kérés indult, mindegyik egy
// dinamikus admin-renderelést (jogosultság + DB) futtatott a hidratálás alatt; egy gépen (szerver + böngésző) ez mérhetően
// növelte a fő szál blokkolását (F29_ADMIN_PERFORMANCE.md). A navigáció kattintásra változatlan.
import type { ReactNode } from 'react'
import VkAdminFlash from './VkAdminFlash'

export const VK_ADMIN_SECTIONS = [
  { href: '/admin/vedett-karrier', label: 'Áttekintés' },
  { href: '/admin/vedett-karrier/munkaltatok', label: 'Munkáltatók' },
  { href: '/admin/vedett-karrier/munkakorok', label: 'Munkakörök' },
  { href: '/admin/vedett-karrier/lehetosegek', label: 'Lehetőségek' },
  { href: '/admin/vedett-karrier/szakertok', label: 'Szakértők' },
  { href: '/admin/vedett-karrier/referenciaadatok', label: 'Referenciaadatok' },
  { href: '/admin/vedett-karrier/pilotok', label: 'Pilotok' },
  { href: '/admin/vedett-karrier/naplo', label: 'Auditnapló' },
] as const

export default function VkAdminShell({ current, title, intro, children }: { current: string; title: string; intro?: string; children: ReactNode }) {
  return (
    <div className="max-w-5xl mx-auto px-4 py-8 space-y-8">
      <div className="space-y-3">
        <Link prefetch={false} href="/admin" className="text-sm underline text-gray-700">← Admin</Link>
        <nav aria-label="Védett Karrier admin">
          <ul className="flex flex-wrap gap-2">
            {VK_ADMIN_SECTIONS.map(s => (
              <li key={s.href}>
                <Link prefetch={false} href={s.href} aria-current={s.href === current ? 'page' : undefined}
                  className={s.href === current
                    ? 'inline-block rounded-full bg-sni-brand-navy px-3 py-1 text-sm font-semibold text-white'
                    : 'inline-block rounded-full border border-gray-300 bg-white px-3 py-1 text-sm text-gray-800 hover:border-sni-brand-teal'}>
                  {s.label}
                </Link>
              </li>
            ))}
          </ul>
        </nav>
        <h1 className="text-2xl font-bold text-gray-900 break-words">{title}</h1>
        {intro && <p className="text-sm text-gray-700">{intro}</p>}
      </div>
      <VkAdminFlash />
      {children}
    </div>
  )
}

export function Stat({ label, value, tone = 'neutral' }: { label: string; value: ReactNode; tone?: 'neutral' | 'warn' }) {
  return (
    <div className={`rounded-xl border p-3 ${tone === 'warn' ? 'border-amber-300 bg-amber-50' : 'border-gray-200 bg-white'}`}>
      <dt className="text-xs text-gray-700">{label}</dt>
      <dd className="text-xl font-bold text-gray-900">{value}</dd>
    </div>
  )
}

export function formatDateHu(value: string | null | undefined, withTime = true): string {
  if (!value) return '–'
  const d = new Date(value)
  return withTime ? d.toLocaleString('hu-HU', { timeZone: 'Europe/Budapest' }) : d.toLocaleDateString('hu-HU', { timeZone: 'Europe/Budapest' })
}
