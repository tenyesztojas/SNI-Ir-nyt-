/**
 * W2 / F28 – a nyilvános Védett Karrier oldalak SEO-metaadatai (title, description, kanonikus URL, Open Graph, Twitter).
 * Csak NYILVÁNOS oldalakon használandó; a személyes oldalak noindex-esek maradnak.
 * A cím a Karrier-layout sablonjával („%s – Védett Karrier”) egészül ki; az OG-cím a teljes alakot kapja.
 */
import type { Metadata } from 'next'

export const KARRIER_SITE_NAME = 'Védett Karrier'
const SITE_URL = (process.env.NEXT_PUBLIC_SITE_URL || 'https://vedettsarok.hu').replace(/\/$/, '')

export function karrierPublicMetadata({ title, description, path, absoluteTitle = false }: { title: string; description: string; path: string; absoluteTitle?: boolean }): Metadata {
  const full = absoluteTitle || title === KARRIER_SITE_NAME ? title : `${title} – ${KARRIER_SITE_NAME}`
  return {
    metadataBase: new URL(SITE_URL),
    title: absoluteTitle ? { absolute: title } : title,
    description,
    alternates: { canonical: path },
    openGraph: { type: 'website', locale: 'hu_HU', siteName: KARRIER_SITE_NAME, title: full, description, url: path },
    twitter: { card: 'summary', title: full, description },
    robots: { index: true, follow: true },
  }
}
