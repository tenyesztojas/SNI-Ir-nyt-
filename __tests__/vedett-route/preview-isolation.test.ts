// Vercel Preview izoláció regressziós tesztek (fail-closed; csak VERCEL_ENV=preview).
//   node --test --experimental-strip-types __tests__/vedett-route/preview-isolation.test.ts

import { test, describe } from "node:test";
import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import {
  isPreviewDeployment, isPreviewBlockedPath, previewSupabaseProblem, createPreviewResendStub, assertSupabaseEnvSafe, previewSiteUrl,
  PRODUCTION_SUPABASE_REF, PREVIEW_ALLOWED_SUPABASE_REF, PREVIEW_SUPPRESSED_ID,
} from "../../lib/preview-isolation.ts";

const ROOT = process.cwd();
const read = (p: string) => readFileSync(join(ROOT, p), "utf8");
const jwt = (ref?: string, role = "anon") => "h." + Buffer.from(JSON.stringify(ref ? { ref, role } : { role })).toString("base64url") + ".s";
const TEST_REF = "csyjctsgmmxubibwrapv";
const okEnv = { NEXT_PUBLIC_SUPABASE_URL: `https://${TEST_REF}.supabase.co`, NEXT_PUBLIC_SUPABASE_ANON_KEY: jwt(TEST_REF), SUPABASE_SERVICE_ROLE_KEY: jwt(TEST_REF, "service_role") };

describe("Preview-felismerés (csak a Vercel rendszerváltozó)", () => {
  test("csak VERCEL_ENV=preview", () => {
    assert.equal(isPreviewDeployment({ VERCEL_ENV: "preview" }), true);
    for (const v of ["production", "development", "", undefined]) assert.equal(isPreviewDeployment({ VERCEL_ENV: v }), false);
    assert.equal(isPreviewDeployment({}), false);
  });
});

describe("Production-only útvonalak Preview-ban tiltottak", () => {
  test("cron + rögzített éles redirect_uri-s OAuth", () => {
    for (const p of ["/api/cron/expire-vedettmunka-jobs", "/api/cron/vedett-route-community-load", "/api/cron", "/api/auth/github", "/api/auth/google"]) assert.equal(isPreviewBlockedPath(p), true, p);
  });
  test("a többi útvonal (route API, auth callback, főoldal) nem érintett", () => {
    for (const p of ["/", "/vedett-utvonal", "/api/vedett-route/plan", "/api/auth/callback", "/api/contact", "/belepes"]) assert.equal(isPreviewBlockedPath(p), false, p);
  });
});

describe("Supabase-konfig Preview-ban csak a kijelölt TESZT projektre mutathat (pontos allowlist, fail-closed)", () => {
  const prod = PRODUCTION_SUPABASE_REF;
  test("az allowlist a kijelölt tesztprojekt", () => assert.equal(PREVIEW_ALLOWED_SUPABASE_REF, TEST_REF));
  test("teszt projekt (URL + anon + service_role szerepkörrel) → rendben; záró perjel is", () => {
    assert.equal(previewSupabaseProblem(okEnv), null);
    assert.equal(previewSupabaseProblem({ ...okEnv, NEXT_PUBLIC_SUPABASE_URL: `https://${TEST_REF}.supabase.co/` }), null);
  });
  test("hiányzó URL / anon / service kulcs → blokk", () => {
    assert.equal(previewSupabaseProblem({ ...okEnv, NEXT_PUBLIC_SUPABASE_URL: undefined }), "supabase-url-missing");
    assert.equal(previewSupabaseProblem({ ...okEnv, NEXT_PUBLIC_SUPABASE_ANON_KEY: "" }), "supabase-anon-key-missing");
    assert.equal(previewSupabaseProblem({ ...okEnv, SUPABASE_SERVICE_ROLE_KEY: undefined }), "supabase-service-key-missing");
  });
  test("éles ref az URL-ben / anon / service kulcsban → blokk (okkód, érték nélkül)", () => {
    assert.equal(previewSupabaseProblem({ ...okEnv, NEXT_PUBLIC_SUPABASE_URL: `https://${prod}.supabase.co` }), "production-supabase-in-preview");
    assert.equal(previewSupabaseProblem({ ...okEnv, NEXT_PUBLIC_SUPABASE_ANON_KEY: jwt(prod) }), "production-supabase-in-preview");
    assert.equal(previewSupabaseProblem({ ...okEnv, SUPABASE_SERVICE_ROLE_KEY: jwt(prod, "service_role") }), "production-supabase-in-preview");
  });
  test("idegen (nem allowlistes) URL-ek → blokk", () => {
    for (const u of ["https://abcdefghijklmnopqrst.supabase.co", `http://${TEST_REF}.supabase.co`, `https://${TEST_REF}.supabase.co.evil.example`, `https://evil.example/${TEST_REF}.supabase.co`, "https://localhost:54321", `https://${TEST_REF}.supabase.in`])
      assert.equal(previewSupabaseProblem({ ...okEnv, NEXT_PUBLIC_SUPABASE_URL: u }), "supabase-url-not-allowlisted", u);
  });
  test("kulcs más projektből → blokk", () => {
    assert.equal(previewSupabaseProblem({ ...okEnv, NEXT_PUBLIC_SUPABASE_ANON_KEY: jwt("abcdefghijklmnopqrst") }), "supabase-anon-key-project-mismatch");
    assert.equal(previewSupabaseProblem({ ...okEnv, SUPABASE_SERVICE_ROLE_KEY: jwt("abcdefghijklmnopqrst", "service_role") }), "supabase-service-key-project-mismatch");
    assert.equal(previewSupabaseProblem({ ...okEnv, NEXT_PUBLIC_SUPABASE_ANON_KEY: jwt(undefined) }), "supabase-anon-key-project-mismatch");
  });
  test("szerepkör-csere (service_role az anon helyén és fordítva; hiányzó role) → blokk", () => {
    assert.equal(previewSupabaseProblem({ ...okEnv, NEXT_PUBLIC_SUPABASE_ANON_KEY: jwt(TEST_REF, "service_role") }), "supabase-anon-key-role-mismatch");
    assert.equal(previewSupabaseProblem({ ...okEnv, SUPABASE_SERVICE_ROLE_KEY: jwt(TEST_REF, "anon") }), "supabase-service-key-role-mismatch");
    assert.equal(previewSupabaseProblem({ ...okEnv, SUPABASE_SERVICE_ROLE_KEY: jwt(TEST_REF, "authenticated") }), "supabase-service-key-role-mismatch");
  });
  test("nem értelmezhető kulcs (új sb_secret_/sb_publishable_ formátum, szemét, hibás base64/JSON) → FAIL-CLOSED", () => {
    for (const k of ["sb_secret_abcdefghijkl", "sb_publishable_abcdefghijkl", "garbage", "a.b", "a.b.c.d", "h.!!!.s", "h." + Buffer.from("not json").toString("base64url") + ".s", "h." + Buffer.from("[1]").toString("base64url") + ".s"]) {
      assert.equal(previewSupabaseProblem({ ...okEnv, SUPABASE_SERVICE_ROLE_KEY: k }), "supabase-service-key-unparseable", k);
      assert.equal(previewSupabaseProblem({ ...okEnv, NEXT_PUBLIC_SUPABASE_ANON_KEY: k }), "supabase-anon-key-unparseable", k);
    }
  });
  test("az okkód soha nem tartalmaz kulcsot vagy ref-et", () => {
    const p = previewSupabaseProblem({ ...okEnv, NEXT_PUBLIC_SUPABASE_URL: `https://${PRODUCTION_SUPABASE_REF}.supabase.co` });
    assert.ok(p && !p.includes(PRODUCTION_SUPABASE_REF) && !p.includes("h."));
  });
  test("assertSupabaseEnvSafe: Preview + hibás konfig → kivétel adatbázis-művelet előtt; production/dev változatlan (nem dob)", () => {
    const bad = { ...okEnv, SUPABASE_SERVICE_ROLE_KEY: jwt(TEST_REF, "anon") };
    assert.throws(() => assertSupabaseEnvSafe({ ...bad, VERCEL_ENV: "preview" }), /preview-isolation: supabase-service-key-role-mismatch/);
    assert.doesNotThrow(() => assertSupabaseEnvSafe({ ...okEnv, VERCEL_ENV: "preview" }));
    for (const v of ["production", "development", undefined]) assert.doesNotThrow(() => assertSupabaseEnvSafe({ ...bad, NEXT_PUBLIC_SUPABASE_URL: `https://${PRODUCTION_SUPABASE_REF}.supabase.co`, VERCEL_ENV: v }));
  });
});

describe("Auth-visszairányítás Preview-ban nem az éles domainre mutat", () => {
  test("previewSiteUrl: csak *.vercel.app hoszt, https-sel; minden más (éles domain, idegen, üres) → null", () => {
    assert.equal(previewSiteUrl("sni-iranytu-git-release-x.vercel.app"), "https://sni-iranytu-git-release-x.vercel.app");
    for (const h of ["vedettsarok.hu", "www.vedettsarok.hu", "evil.example", "a.vercel.app.evil.example", "", null, undefined]) assert.equal(previewSiteUrl(h as string), null, String(h));
  });
  test("a signUp server action Preview-ban a kérés hosztját használja, az éles ág érintetlen", () => {
    const a = read("lib/actions/auth.ts");
    assert.match(a, /if \(isPreviewDeployment\(\)\) \{\s*const h = await headers\(\);\s*const pv = previewSiteUrl\(h\.get\("x-forwarded-host"\) \?\? h\.get\("host"\)\)/);
    assert.match(a, /let siteUrl = process\.env\.NEXT_PUBLIC_SITE_URL \?\? "https:\/\/vedettsarok\.hu";/);
  });
});

describe("Szerveroldali kliensgyárak és közvetlen SDK-példányosítások: adatbázis-művelet előtti kapu", () => {
  test("lib/supabase/server.ts + admin.ts: az első művelet az assertSupabaseEnvSafe()", () => {
    assert.match(read("lib/supabase/server.ts"), /export async function createClient\(\) \{\n  assertSupabaseEnvSafe\(\);/);
    assert.match(read("lib/supabase/admin.ts"), /export function createAdminClient\(\) \{\n  assertSupabaseEnvSafe\(\);/);
  });
  test("minden közvetlen @supabase/supabase-js példányosítás (service key) a kapu mögött van – nincs megkerülő útvonal", () => {
    for (const f of ["app/admin/programok/page.tsx", "app/api/admin/programok/[id]/route.ts", "app/api/hirlevel/kuldes/route.ts", "app/api/leiratkozas/route.ts"])
      assert.match(read(f), /function supabaseAdmin\(\) \{\n  assertSupabaseEnvSafe\(\);/, f);
  });
  test("a szerver/böngésző-kliens kivételével nincs más createClient(...supabase-js) hívás a kód többi részében", () => {
    const hits: string[] = []; const walk = (d: string) => { for (const e of readdirSync(join(ROOT, d), { withFileTypes: true })) { const p = d + "/" + e.name; if (e.isDirectory()) { if (!["node_modules", ".next"].includes(e.name)) walk(p); } else if (/\.(ts|tsx)$/.test(e.name) && /from "@supabase\/supabase-js"/.test(read(p)) && /createClient\(/.test(read(p))) hits.push(p); } };
    for (const d of ["app", "lib", "components", "hooks"]) walk(d);
    assert.deepEqual(hits.sort(), ["app/admin/programok/page.tsx", "app/api/admin/programok/[id]/route.ts", "app/api/hirlevel/kuldes/route.ts", "app/api/leiratkozas/route.ts", "lib/supabase/admin.ts"].sort());
  });
  test("middleware: a Supabase-kliens a Preview-kapu UTÁN jön létre; a matcher minden nem-statikus útvonalat lefed", () => {
    const m = read("middleware.ts"); assert.ok(m.indexOf("previewSupabaseProblem()") < m.indexOf("createServerClient(supabaseUrl"));
    assert.match(m, /_next\/static\|_next\/image\|favicon\.ico/);
  });
});

describe("Kimenő e-mail Preview-ban elnyelt", () => {
  test("a stub jelölt, sikeres-jellegű választ ad, hálózat nélkül", async () => {
    const r = createPreviewResendStub();
    assert.deepEqual(await r.emails.send(), { data: { id: PREVIEW_SUPPRESSED_ID }, error: null });
    assert.equal((await r.batch.send()).error, null);
  });
});

describe("Forrás-szintű invariánsok (a kapuk a csatornák ELŐTT futnak)", () => {
  test("middleware: a Preview-izoláció a rate limiting ELŐTT fut", () => {
    const m = read("middleware.ts");
    assert.ok(m.indexOf("isPreviewDeployment()") > 0 && m.indexOf("isPreviewDeployment()") < m.indexOf("rateLimiter.check"));
    assert.match(m, /previewSupabaseProblem\(\)/); assert.match(m, /isPreviewBlockedPath\(path\)/);
  });
  test("rate limiter: Preview-ban az Upstash/Redis hitelesítő adat figyelmen kívül marad (memória-limiter), az éles ág érintetlen", () => {
    const s = read("lib/rate-limit/index.ts"); const f = s.slice(s.indexOf("function createRateLimiter"));
    assert.ok(f.indexOf("isPreviewDeployment()") < f.indexOf("isStrictProductionEnvironment()"));
    assert.match(f.slice(0, f.indexOf("isStrictProductionEnvironment()")), /return new MemoryRateLimiter\(\)/);
    assert.match(s, /throw new Error\(\s*'\[RateLimit\] Production environment detected but Upstash/);   // fail-closed production megmaradt
  });
  test("Resend: a getResend Preview-ban stubot ad; nincs több modul-szintű new Resend", () => {
    assert.match(read("lib/resend.ts"), /if \(isPreviewDeployment\(\)\) return createPreviewResendStub\(\)/);
    assert.ok(!/new Resend\(/.test(read("app/vedettmunka/actions.ts")));
    assert.match(read("app/vedettmunka/actions.ts"), /const resend = getResend\(\);/);
  });
  test("push (VAPID): mindkét küldési ponton Preview-ban azonnali kilépés a VAPID-inicializálás előtt", () => {
    const p = read("lib/push.ts"); assert.ok(p.indexOf("isPreviewDeployment()") < p.indexOf("initVapid();", p.indexOf("export async function sendAdminPush")));
    const k = read("app/kozosseg/actions.ts"); const i = k.indexOf("async function sendPushToUser");
    assert.ok(k.indexOf("isPreviewDeployment()", i) > 0 && k.indexOf("isPreviewDeployment()", i) < k.indexOf("setVapidDetails", i));
  });
  test("analitika: a GA-komponens Preview-ban nem renderelődik, a mérési azonosító és a consent-logika érintetlen", () => {
    const l = read("app/layout.tsx");
    assert.match(l, /\{!isPreviewDeployment\(\) && <AnalyticsConsent measurementId="G-T748C867DW" nonce=\{nonce\} \/>\}/);
  });
  test("a modul nem naplóz titkot és nem nyúl hálózathoz", () => {
    const s = read("lib/preview-isolation.ts").replace(/\/\/.*$/gm, "");
    assert.ok(!/console\.|fetch\(|process\.env\.[A-Z_]*(KEY|TOKEN|SECRET)/.test(s));
  });
  test("nincs új, kitalált env flag a Preview-kapuban", () => {
    const s = read("lib/preview-isolation.ts"); assert.deepEqual([...new Set(s.match(/\b(?:env|process\.env)\.[A-Z][A-Z0-9_]+/g) ?? [])].sort(), ["env.NEXT_PUBLIC_SUPABASE_ANON_KEY", "env.NEXT_PUBLIC_SUPABASE_URL", "env.SUPABASE_SERVICE_ROLE_KEY", "env.VERCEL_ENV"].sort());
  });
});
