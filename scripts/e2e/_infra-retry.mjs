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

/**
 * F30: strukturált, maszkolt hibaleírás (a „váratlan hiba – {}” helyett). A supabase-js 502/503/504 esetén a Response objektumot
 * alakítja üzenetté, ezért az üzenet „{}” – a név (AuthRetryableFetchError) és a status mező hordozza a valódi információt.
 * Jelszó, token, JWT és e-mail-cím nem kerül a kimenetbe.
 */
export const maskText = t => String(t ?? '')
  .replace(/eyJ[\w-]+\.[\w-]+\.[\w-]+/g, '<jwt>')
  .replace(/("?(?:password|token|secret|apikey|authorization|access_token|refresh_token)"?\s*[:=]\s*)"?[^",\s}]+/gi, '$1<masked>')
  .replace(/[\w.+-]+@[\w-]+(?:\.[\w-]+)+/g, '<email>')
  .replace(/postgres(?:ql)?:\/\/[^\s'"]+/gi, 'postgresql://<masked>')
export function describeError(e, step) {
  const d = {
    step: step ?? null, name: e?.name ?? typeof e, status: e?.status ?? e?.statusCode ?? null, code: e?.code ?? null,
    message: maskText(e?.message ?? e).slice(0, 400), transient: isTransient(e),
    cause: e?.cause ? maskText(e.cause?.message ?? e.cause).slice(0, 300) : null,
    stack: maskText(e?.stack ?? '').split('\n').slice(0, 6).join(' | ').slice(0, 900),
  }
  if (d.message === '{}' && d.status) d.note = `a szolgáltatás HTTP ${d.status} választ adott (törzs nélkül) – GoTrue/Kong átjáró`
  return d
}
