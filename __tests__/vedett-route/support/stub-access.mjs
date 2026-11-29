// E2E csonk: anonim, nyilvános olvasási jogosultság (nincs Supabase, nincs session, nincs rate-limit tároló).
export async function requireVedettRoutePublicRead() {
  return { ok: true, userId: null };
}
