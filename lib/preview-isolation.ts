// Védett Sarok – Vercel Preview izoláció (fail-closed). Függőség nélküli, tiszta modul (Node-tesztekből és Edge-ből is betölthető).
// Egyetlen jelforrás: a Vercel rendszerváltozó VERCEL_ENV === "preview". NINCS új, kitalált env flag; Preview-ban nincs kapcsoló, ami kinyitná.
// Éles (production) és fejlesztői (VERCEL_ENV hiányzik / "development") viselkedés változatlan.

type Env = Record<string, string | undefined>;

export function isPreviewDeployment(env: Env = process.env): boolean {
  return env.VERCEL_ENV === "preview";
}

// Az ÉLES Supabase projekt azonosítója (nem titok: az éles NEXT_PUBLIC_SUPABASE_URL aldomainje). Preview-ban semmilyen kulcs/URL nem mutathat rá.
export const PRODUCTION_SUPABASE_REF = "swrhxhbjkrbjrhlcepjb";

// Preview-ban ezek az útvonalak KIZÁRÓLAG production működésre valók (Vercel Cron; a rögzített éles redirect_uri-s OAuth-callbackek).
const PREVIEW_BLOCKED_PATHS: ReadonlyArray<string> = ["/api/cron/", "/api/auth/github", "/api/auth/google"];

export function isPreviewBlockedPath(pathname: string): boolean {
  return PREVIEW_BLOCKED_PATHS.some((p) => pathname === p.replace(/\/$/, "") || pathname.startsWith(p));
}

// Preview-ban KIZÁRÓLAG ez a kijelölt teszt-Supabase projekt engedélyezett (pontos allowlist, nem csak "nem-production" tiltás).
export const PREVIEW_ALLOWED_SUPABASE_REF = "csyjctsgmmxubibwrapv";
const PREVIEW_ALLOWED_SUPABASE_URL = `https://${PREVIEW_ALLOWED_SUPABASE_REF}.supabase.co`;

// FIGYELEM: a JWT payload dekódolása NEM kriptográfiai hitelesítés (az aláírást nem ellenőrizzük, a titkot nem ismerjük).
// Csak konfigurációs védőkorlát: azt zárja ki, hogy tévedésből másik projekt / másik szerepkör kulcsa kerüljön a Preview-ba.
// A kulcs tényleges érvényességét a Supabase ellenőrzi; a payload értéke SOHA nem kerül kiírásra/naplózásra.
function jwtPayload(key: string | undefined): { ref?: unknown; role?: unknown } | null {
  const parts = (key ?? "").trim().split(".");
  if (parts.length !== 3 || parts.some((x) => !/^[A-Za-z0-9_-]+$/.test(x))) return null;
  try {
    const b64 = parts[1].replace(/-/g, "+").replace(/_/g, "/").padEnd(Math.ceil(parts[1].length / 4) * 4, "=");
    const json = typeof atob === "function" ? atob(b64) : Buffer.from(b64, "base64").toString("utf8");
    const o = JSON.parse(json);
    return o && typeof o === "object" && !Array.isArray(o) ? (o as { ref?: unknown; role?: unknown }) : null;
  } catch {
    return null;
  }
}

function keyProblem(key: string | undefined, role: "anon" | "service_role", label: string): string | null {
  if (!key || !key.trim()) return `${label}-missing`;
  const p = jwtPayload(key);
  if (!p) return `${label}-unparseable`;          // nem értelmezhető (pl. ismeretlen/új kulcsformátum) → fail-closed
  const ref = typeof p.ref === "string" ? p.ref.toLowerCase() : "";
  if (ref === PRODUCTION_SUPABASE_REF) return "production-supabase-in-preview";
  if (ref !== PREVIEW_ALLOWED_SUPABASE_REF) return `${label}-project-mismatch`;
  if (p.role !== role) return `${label}-role-mismatch`;
  return null;
}

/** Preview-ban a Supabase-konfig csak a kijelölt TESZT projektre mutathat. Visszatérés: null = rendben, különben rövid okkód (érték nélkül). */
export function previewSupabaseProblem(env: Env = process.env): string | null {
  const url = (env.NEXT_PUBLIC_SUPABASE_URL ?? "").trim();
  if (!url) return "supabase-url-missing";
  if (url.toLowerCase().includes(PRODUCTION_SUPABASE_REF)) return "production-supabase-in-preview";
  if (url.replace(/\/+$/, "") !== PREVIEW_ALLOWED_SUPABASE_URL) return "supabase-url-not-allowlisted";
  const a = keyProblem(env.NEXT_PUBLIC_SUPABASE_ANON_KEY, "anon", "supabase-anon-key"); if (a) return a;
  return keyProblem(env.SUPABASE_SERVICE_ROLE_KEY, "service_role", "supabase-service-key");
}

/** Adatbázis-művelet ELŐTTI kapu (szerveroldali kliensgyárak, közvetlen SDK-példányosítások): Preview-ban hibás konfig esetén kivételt dob; máshol nem csinál semmit. */
export function assertSupabaseEnvSafe(env: Env = process.env): void {
  if (!isPreviewDeployment(env)) return;
  const problem = previewSupabaseProblem(env);
  if (problem) throw new Error(`preview-isolation: ${problem}`);
}

/** Preview-ban az auth-visszairányítás SOHA nem az éles domainre mutat: a kérés Vercel-hoszt neve (https) használandó. null = nem használható → a hívó leáll. */
export function previewSiteUrl(host: string | null | undefined): string | null {
  const h = (host ?? "").trim().toLowerCase();
  return /^[a-z0-9-]+(\.[a-z0-9-]+)*\.vercel\.app$/.test(h) ? `https://${h}` : null;
}

/** Preview-ban a kimenő e-mail nem hagyja el a rendszert: a hívó sikeres-jellegű, jelölt választ kap (címzett/tartalom nem naplózódik). */
export const PREVIEW_SUPPRESSED_ID = "preview-suppressed";
export function createPreviewResendStub() {
  const result = async () => ({ data: { id: PREVIEW_SUPPRESSED_ID }, error: null });
  return { emails: { send: result }, batch: { send: async () => ({ data: { data: [{ id: PREVIEW_SUPPRESSED_ID }] }, error: null }) } };
}
