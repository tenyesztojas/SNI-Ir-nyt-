/**
 * Védett Karrier admin – oldalszintű kapu (server-only). Nem admin → kezdőlap (fail-closed).
 * Az /admin layout is ellenőriz; ez a második, oldalszintű réteg (a DB-függvények a harmadik).
 */
import { redirect } from 'next/navigation'
import { isCurrentUserAdmin } from './employers'

export async function requireVkAdmin(): Promise<string> {
  const { userId, isAdmin } = await isCurrentUserAdmin()
  if (!userId || !isAdmin) redirect('/')
  return userId
}
