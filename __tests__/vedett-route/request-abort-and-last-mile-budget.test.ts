// REPRODUKCIÓS TESZT — kliens-megszakítás továbbítása és a last-mile fallback időkerete.
// MOCKOLT integrációs teszt (global fetch csere); nincs valódi hálózat, nincs adatbázis.
//   node --test __tests__/vedett-route/request-abort-and-last-mile-budget.test.ts
import { test, beforeEach, afterEach } from "node:test";
import assert from "node:assert/strict";
import { searchVedettRoutes } from "../../lib/vedett-route/orchestrator.ts";

const KEYS = ["MOTIS_BASE_URL", "ROUTE_SERVICE_URL", "ROUTE_SERVICE_AUTH_TOKEN", "VEDETT_ROUTE_ADAPTIVE_WALK_FALLBACK_ENABLED", "NODE_ENV", "ACCESSIBILITY_SIDECAR_URL", "ACCESSIBILITY_SIDECAR_AUTH_TOKEN"] as const;
const saved: Record<string, string | undefined> = {};
const savedFetch = globalThis.fetch;
beforeEach(() => {
  for (const k of KEYS) saved[k] = process.env[k];
  delete process.env.ROUTE_SERVICE_URL; delete process.env.ROUTE_SERVICE_AUTH_TOKEN; delete process.env.VEDETT_ROUTE_ADAPTIVE_WALK_FALLBACK_ENABLED;
  process.env.MOTIS_BASE_URL = "http://localhost:8080";
});
afterEach(() => { globalThis.fetch = savedFetch; for (const k of KEYS) { if (saved[k] === undefined) delete process.env[k]; else process.env[k] = saved[k]; } });

const req = { from: { name: "Pécs", lat: 46.078, lon: 18.229 }, to: { name: "Kaposvár", lat: 46.36, lon: 17.79 }, departAt: "2026-12-01T09:00:00+01:00" };
const zeroOffsets = { itineraries: [], direct: [], debugOutput: { n_start_offsets: 0, n_dest_offsets: 0 } };
const ok = (json: unknown) => ({ ok: true, status: 200, json: async () => json }) as unknown as Response;

test("A) a kliens-megszakítás eljut a MOTIS-kérésekig: abort után a keresés azonnal véget ér, nem várja ki a 10 s-os időkorlátot", async () => {
  const planSignals: AbortSignal[] = [];
  globalThis.fetch = (async (input: string | URL, init?: RequestInit) => {
    const url = String(input);
    if (!url.includes("/api/v6/plan")) return { ok: false, status: 503, json: async () => ({}) } as unknown as Response;
    const sig = init?.signal as AbortSignal;
    planSignals.push(sig);
    return new Promise<Response>((_res, rej) => sig.addEventListener("abort", () => rej(sig.reason), { once: true }));
  }) as typeof fetch;
  const ac = new AbortController();
  const p = searchVedettRoutes(req, undefined, { signal: ac.signal } as never);
  await new Promise((r) => setTimeout(r, 50));
  ac.abort();
  const winner = await Promise.race([p, new Promise((r) => setTimeout(() => r("HUNG"), 1500))]);
  assert.notEqual(winner, "HUNG", "a keresés a megszakítás után is futott (a signal nem jutott el a MOTIS fetch-ig)");
  assert.equal((winner as { ok: boolean }).ok, false);
  const plansAtAbort = planSignals.length;
  await new Promise((r) => setTimeout(r, 100));
  assert.equal(planSignals.length, plansAtAbort, "megszakítás után nem indulhat új MOTIS-kérés");
});

test("A2) már megszakított signal esetén egyetlen MOTIS-kérés sem indul", async () => {
  let plans = 0;
  globalThis.fetch = (async (input: string | URL) => { if (String(input).includes("/api/v6/plan")) plans++; return ok(zeroOffsets); }) as typeof fetch;
  const ac = new AbortController(); ac.abort();
  const r = await searchVedettRoutes(req, undefined, { signal: ac.signal } as never);
  assert.equal(r.ok, false);
  assert.equal(plans, 0);
});

test("B) a last-mile fallback időkerete: kevés maradék keretnél nem indul", async () => {
  const urls: string[] = [];
  globalThis.fetch = (async (input: string | URL) => { urls.push(String(input)); return ok(zeroOffsets); }) as typeof fetch;
  let t = 0;
  const clockMs = () => { const v = t; t = 17_000; return v; }; // az első olvasás 0, utána 17 s telt el: a maradék 3 s < 5 s
  await searchVedettRoutes(req, undefined, { clockMs });
  assert.equal(urls.filter((u) => u.includes("radius=")).length, 0, "a last-mile fallback nem indulhat, ha nincs elég maradék idő");
});

test("B2) a last-mile fallback kérése kemény időkorlátot kap (<= 10 s), a normál kérések változatlanok", async () => {
  const urls: string[] = [];
  globalThis.fetch = (async (input: string | URL) => { urls.push(String(input)); return ok(zeroOffsets); }) as typeof fetch;
  await searchVedettRoutes(req);
  const plans = urls.filter((u) => u.includes("/api/v6/plan"));
  const lm = plans.filter((u) => u.includes("radius="));
  assert.equal(lm.length, 1);
  const to = Number(new URL(lm[0]).searchParams.get("timeout"));
  assert.ok(Number.isFinite(to) && to >= 2 && to <= 10, `timeout paraméter: ${to}`);
  for (const u of plans.filter((x) => !x.includes("radius="))) assert.equal(new URL(u).searchParams.has("timeout"), false, "a normál kérés byte-ra változatlan");
});
