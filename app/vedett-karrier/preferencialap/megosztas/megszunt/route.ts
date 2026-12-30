/**
 * W3/F34 – megszűnt (lejárt vagy visszavont) megosztási link: 410 Gone, önálló, tokenmentes HTML.
 * A megosztási oldal ide irányít, ha a token valaha érvényes volt; ismeretlen tokenre a megosztási oldal 404-et ad.
 * Az URL nem tartalmaz tokent, így a böngészőelőzményben / naplóban sem marad meg a megszűnt link azonosítója ezen a lépésen.
 */
import { shareGoneResponse } from '@/lib/vedett-karrier/preferencialap/share'

export const dynamic = 'force-dynamic'

export function GET(): Response {
  return shareGoneResponse()
}
