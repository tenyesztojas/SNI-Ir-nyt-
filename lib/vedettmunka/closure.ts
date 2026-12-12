/**
 * F2 – A régi VédettMunka funkcionális kivezetése (fail-closed).
 *
 * A Védett Karrier az egyetlen továbbfejlesztett karriermodul. A régi VédettMunka írási műveletei,
 * API-végpontjai és cronjai szerveroldalon elutasítanak; az oldalak a next.config.mjs átirányításain
 * keresztül a megfelelő Védett Karrier oldalra vagy a megszűnési tájékoztatóra vezetnek.
 * Az adatokat nem töröljük (adatmegőrzés: docs/vedett-karrier/F2_LEGACY_SUNSET.md).
 * Kivétel: az állásértesítő-leiratkozás (adatvédelmi jog) továbbra is működik.
 * Visszaállítás: a F2 commit revertje + supabase/deferred_migrations/ROLLBACK_20261213000000_*.sql.
 */
import { NextResponse } from 'next/server'

export const LEGACY_VEDETTMUNKA_CLOSED: boolean = true

export const LEGACY_CLOSED_MESSAGE =
  'A régi VédettMunka szolgáltatás megszűnt. A karriertámogatás a Védett Karrierben érhető el: /vedett-karrier'

/** Server actionök elején: a régi írási műveletek fail-closed elutasítása. */
export function assertLegacyVedettmunkaOpen(): void {
  if (LEGACY_VEDETTMUNKA_CLOSED) throw new Error(LEGACY_CLOSED_MESSAGE)
}

/** API-végpontok és cronok elején: 410 Gone, mielőtt bármilyen adatbázis-hívás történne. */
export function legacyGoneResponse(): NextResponse {
  return NextResponse.json({ error: 'gone', message: LEGACY_CLOSED_MESSAGE }, { status: 410 })
}
