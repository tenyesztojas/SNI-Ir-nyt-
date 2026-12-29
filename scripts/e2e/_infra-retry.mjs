/**
 * Védett Karrier – F25.4: korlátozott, idempotens helyreállítás átmeneti infrastruktúrahibákra (helyi E2E).
 * Csak átmeneti hiba (AuthRetryableFetchError, HTTP 502/503/504, hálózati hiba) ismételhető, legfeljebb maxAttempts-szer,
 * rögzített várakozással. Ismétlés előtt az `exists` ellenőrzi, hogy az előző kérés nem hozta-e már létre az objektumot.
 * Minden esemény a hívó `events` tömbjébe kerül (látható a jelentésben). Nem átmeneti hibát azonnal továbbdob.
 */
export const isTransient = e => e?.name === 'AuthRetryableFetchError' || [502, 503, 504].includes(Number(e?.status)) ||
  /fetch failed|ECONNRESET|ECONNREFUSED|socket hang up/i.test(String(e?.message ?? ''))

export async function withInfraRetry(what, fn, { exists, events, snapshot = async () => null, maxAttempts = 3, backoffMs = [3000, 10000], sleep = ms => new Promise(r => setTimeout(r, ms)), log = console.log } = {}) {
  if (!Number.isInteger(maxAttempts) || maxAttempts < 1 || maxAttempts > 5) throw new Error('maxAttempts: 1–5 (nincs korlátlan ismétlés)')
  for (let attempt = 1; ; attempt++) {
    const t0 = Date.now()
    try { return await fn() }
    catch (e) {
      if (!isTransient(e)) throw e
      const ev = { what, attempt, ms: Date.now() - t0, error: `${e?.name ?? 'Error'} ${e?.status ?? ''} ${String(e?.message ?? '').slice(0, 160)}`.trim() }
      ev.snapshot = await snapshot(`${what}: ${ev.error}`)
      events?.push(ev)
      log(`INFRA ${what}: átmeneti hiba (${ev.error}), ${attempt}/${maxAttempts}. kísérlet`)
      if (attempt >= maxAttempts) { const err = new Error(`${what}: ${maxAttempts} kísérlet után is átmeneti infrastruktúrahiba (${ev.error}) – diagnosztika: infra_events`); err.infra = true; throw err }
      if (exists) { const found = await exists(); if (found) { ev.recovered_existing = true; log(`INFRA ${what}: az előző kérés már létrehozta – a meglévőt használjuk`); return found } }
      await sleep(backoffMs[attempt - 1] ?? backoffMs.at(-1))
    }
  }
}
