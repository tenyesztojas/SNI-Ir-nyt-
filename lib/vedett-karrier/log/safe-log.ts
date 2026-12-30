/**
 * F41 – Védett Karrier biztonságos szerveroldali naplózás (tiszta modul).
 * Személyes adat nem kerülhet naplóba: e-mail-cím, telefonszám, UUID (felhasználó-/dokumentum-azonosító), hosszú
 * hex/base64 token, JWT maszkolva; a hibaobjektumból csak a kód és a (maszkolt, csonkolt) üzenet kerül ki – a PostgREST
 * `details`/`hint` mezője (amely sorértékeket tartalmazhat, pl. „Failing row contains …”) SOSEM.
 */
const RULES: [RegExp, string][] = [
  [/eyJ[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}/g, '[jwt]'],
  [/[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/g, '[email]'],
  [/\b[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\b/gi, '[uuid]'],
  [/\b[0-9a-f]{32,}\b/gi, '[token]'],
  [/(?:\+36|\b06)[\s-]?\d{1,2}[\s-]?\d{3}[\s-]?\d{3,4}\b/g, '[telefon]'],
  [/\b[A-Za-z0-9+/_-]{40,}={0,2}/g, '[token]'],
]
const MAX = 300

export function maskPersonal(input: unknown): string {
  let s = typeof input === 'string' ? input : input == null ? '' : String(input)
  for (const [re, rep] of RULES) s = s.replace(re, rep)
  return s.length > MAX ? `${s.slice(0, MAX)}…` : s
}

/** Hibából csak kód + maszkolt üzenet (details/hint/stack nélkül). */
export function safeErrorSummary(err: unknown): { code: string | null; message: string } {
  if (err && typeof err === 'object') {
    const e = err as { code?: unknown; message?: unknown }
    return { code: typeof e.code === 'string' ? e.code.slice(0, 16) : null, message: maskPersonal(e.message ?? '') }
  }
  return { code: null, message: maskPersonal(err) }
}

/** Szerveroldali hibanapló: `[VK] <kontextus>` + kód + maszkolt üzenet. */
export function vkLogError(context: string, err: unknown): void {
  const { code, message } = safeErrorSummary(err)
  console.error(`[VK] ${maskPersonal(context)}`, code ? { code, message } : { message })
}
