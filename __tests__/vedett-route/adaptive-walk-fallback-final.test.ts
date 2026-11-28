// Adaptív gyaloglási fallback — VÉGLEGESÍTŐ célzott tesztek (flag, hibás 200-as válasz, kérésbüdzsé, lépcsőmentesség,
// útvonalankénti idő). Mockolt fetch; NEM éles MOTIS E2E.
//   node --test __tests__/vedett-route/adaptive-walk-fallback-final.test.ts

import { test, describe, beforeEach, afterEach } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { searchVedettRoutes } from "../../lib/vedett-route/orchestrator.ts";
import { isValidPlanShape } from "../../lib/vedett-route/motisClient.ts";
import {
  computeFallbackDeadlineMs,
  computeFallbackTimeoutSeconds,
  computeAdaptiveWalkInfo,
  formatAdaptiveWalkDetail,
  isAdaptiveWalkFallbackEnabled,
  ADAPTIVE_WALK_REQUEST_BUDGET_MS,
  ADAPTIVE_WALK_MIN_REMAINING_MS,
} from "../../lib/vedett-route/adaptiveWalkFallback.ts";

const ENV_KEYS = ["MOTIS_BASE_URL", "ROUTE_SERVICE_URL", "ROUTE_SERVICE_AUTH_TOKEN", "VEDETT_ROUTE_ADAPTIVE_WALK_FALLBACK_ENABLED", "NODE_ENV", "VERCEL_ENV"] as const;
const savedEnv: Record<string, string | undefined> = {};
const savedFetch = globalThis.fetch;
const savedTimeout = AbortSignal.timeout;
beforeEach(() => {
  for (const k of ENV_KEYS) savedEnv[k] = process.env[k];
  delete process.env.ROUTE_SERVICE_URL; delete process.env.ROUTE_SERVICE_AUTH_TOKEN;
  delete process.env.VEDETT_ROUTE_ADAPTIVE_WALK_FALLBACK_ENABLED; delete process.env.VERCEL_ENV;
  process.env.MOTIS_BASE_URL = "http://localhost:8080";
});
afterEach(() => {
  globalThis.fetch = savedFetch;
  AbortSignal.timeout = savedTimeout;
  for (const k of ENV_KEYS) { if (savedEnv[k] === undefined) delete process.env[k]; else process.env[k] = savedEnv[k]; }
});

function itinerary(approachSec: number, egressSec: number, tag = "a") {
  const sh = tag.charCodeAt(0) - 97; // az eltérő útvonalak ujjlenyomata különbözzön (dedup ne vonja össze őket)
  const hh = (m: number) => `2026-12-01T${String(9 + Math.floor((20 + m) / 60)).padStart(2, "0")}:${String((20 + m) % 60).padStart(2, "0")}:00+01:00`;
  return {
    duration: approachSec + 3000 + egressSec, startTime: "2026-12-01T09:00:00+01:00", endTime: "2026-12-01T10:30:00+01:00", transfers: 0,
    legs: [
      { mode: "WALK", from: { name: "START", lat: 46.078, lon: 18.229 }, to: { name: `P-${tag}`, lat: 46.0795, lon: 18.2165 }, duration: approachSec, distance: 1000, startTime: "2026-12-01T09:00:00+01:00", endTime: "2026-12-01T09:17:00+01:00" },
      { mode: "BUS", from: { name: `P-${tag}`, lat: 46.0795, lon: 18.2165 }, to: { name: `K-${tag}`, lat: 46.3604, lon: 17.7915 }, duration: 3000, routeShortName: `9${tag}`, startTime: hh(sh * 7), endTime: hh(50 + sh * 7) },
      { mode: "WALK", from: { name: `K-${tag}`, lat: 46.3604, lon: 17.7915 }, to: { name: "END", lat: 46.36, lon: 17.79 }, duration: egressSec, distance: 900, startTime: "2026-12-01T10:14:00+01:00", endTime: "2026-12-01T10:30:00+01:00" },
    ],
  };
}
type Out = { ok: true; json: unknown } | { ok: false; status?: number; networkError?: boolean };
interface Call { url: string; params: URLSearchParams; fallback: boolean; headers?: unknown }
function mockFetch(responder: (c: Call) => Out): Call[] {
  const calls: Call[] = [];
  globalThis.fetch = (async (input: string | URL, init?: RequestInit) => {
    const url = String(input); const params = new URL(url).searchParams;
    const c: Call = { url, params, fallback: params.has("maxPreTransitTime"), headers: init?.headers };
    calls.push(c); const o = responder(c);
    if (!o.ok) { if (o.networkError) throw new Error("network"); return { ok: false, status: o.status ?? 500, json: async () => ({}) } as unknown as Response; }
    return { ok: true, status: 200, json: async () => o.json } as unknown as Response;
  }) as typeof fetch;
  return calls;
}
const empty = { itineraries: [], direct: [] };
const req = { from: { name: "Pécs", lat: 46.078, lon: 18.229 }, to: { name: "Kaposvár", lat: 46.36, lon: 17.79 }, departAt: "2026-12-01T09:00:00+01:00" };
const plan = (calls: Call[]) => calls.filter((c) => c.url.includes("/api/v6/plan"));

describe("1) feature flag alapértelmezés és cache-állapot", () => {
  test("éles környezetben explicit engedélyezés nélkül tiltott; explicit true engedi; false mindenhol tilt; fejlesztőin alapból engedett", () => {
    assert.equal(isAdaptiveWalkFallbackEnabled({ NODE_ENV: "production" }), false);
    assert.equal(isAdaptiveWalkFallbackEnabled({ VERCEL_ENV: "production" }), false);
    assert.equal(isAdaptiveWalkFallbackEnabled({ NODE_ENV: "production", VEDETT_ROUTE_ADAPTIVE_WALK_FALLBACK_ENABLED: "true" }), true);
    assert.equal(isAdaptiveWalkFallbackEnabled({ NODE_ENV: "production", VEDETT_ROUTE_ADAPTIVE_WALK_FALLBACK_ENABLED: "1" }), false);
    assert.equal(isAdaptiveWalkFallbackEnabled({ NODE_ENV: "development", VEDETT_ROUTE_ADAPTIVE_WALK_FALLBACK_ENABLED: "false" }), false);
    assert.equal(isAdaptiveWalkFallbackEnabled({ NODE_ENV: "development" }), true);
    assert.equal(isAdaptiveWalkFallbackEnabled({}), true);
  });
  test("integráció: production + nincs flag -> nincs fallback-kérés; production + true -> pontosan egy", async () => {
    process.env.NODE_ENV = "production";
    process.env.ROUTE_SERVICE_URL = "https://route.example.test"; process.env.ROUTE_SERVICE_AUTH_TOKEN = "titok"; // production: csak route service
    let calls = mockFetch(() => ({ ok: true, json: empty }));
    await searchVedettRoutes(req);
    assert.equal(plan(calls).length, 2);
    process.env.VEDETT_ROUTE_ADAPTIVE_WALK_FALLBACK_ENABLED = "true";
    calls = mockFetch(() => ({ ok: true, json: empty }));
    await searchVedettRoutes(req);
    assert.equal(plan(calls).length, 3);
  });
  test("a cache-kulcs az engedélyezés állapotát (on/off) tartalmazza", () => {
    const src = readFileSync(join(process.cwd(), "app/api/admin/vedett-utvonal/search/route.ts"), "utf8");
    assert.match(src, /adaptiveWalkFallback: isAdaptiveWalkFallbackEnabled\(\) \? "on" : "off"/);
  });
});

describe("2) HTTP 200, de érvénytelen /plan alak -> kontrollált hiba, nincs fallback", () => {
  const bad: Array<[string, unknown]> = [["itineraries hiányzik", {}], ["itineraries null", { itineraries: null }], ["itineraries string", { itineraries: "x" }], ["itineraries objektum", { itineraries: {} }], ["direct nem tömb", { itineraries: [], direct: "x" }], ["tömb a gyökér", []], ["null törzs", null]];
  for (const [name, json] of bad) {
    test(`${name}`, async () => {
      assert.equal(isValidPlanShape(json), false);
      const calls = mockFetch(() => ({ ok: true, json }));
      const r = await searchVedettRoutes(req);
      assert.equal(r.ok, false);
      if (!r.ok) assert.equal(r.reason, "routing_error");
      assert.equal(plan(calls).length, 2);
      assert.ok(plan(calls).every((c) => !c.fallback));
    });
  }
  test("az egyik kérés érvénytelen, a másik érvényes üres -> nincs fallback", async () => {
    const calls = mockFetch((c) => (c.params.has("transitModes") ? { ok: true, json: { itineraries: null } } : { ok: true, json: empty }));
    await searchVedettRoutes(req);
    assert.ok(plan(calls).every((c) => !c.fallback));
  });
  test("érvényes alakok elfogadva", () => {
    assert.equal(isValidPlanShape({ itineraries: [] }), true);
    assert.equal(isValidPlanShape({ itineraries: [], direct: [] }), true);
  });
});

describe("3) összesített kérésbüdzsé: kliensoldali timeout és belső retry is a kereten belül", () => {
  test("route_service módban a fallback hálózati hibára 1 retry-t kap; az első kísérlet + 250 ms + retry a KEMÉNY határidőn belül marad", async () => {
    process.env.ROUTE_SERVICE_URL = "https://route.example.test"; process.env.ROUTE_SERVICE_AUTH_TOKEN = "titok";
    const timeouts: number[] = [];
    AbortSignal.timeout = ((ms: number) => { timeouts.push(ms); return savedTimeout.call(AbortSignal, ms); }) as typeof AbortSignal.timeout;
    const attemptTimes: number[] = [];
    globalThis.fetch = (async (input: string | URL) => {
      const url = String(input);
      if (new URL(url).searchParams.has("maxPreTransitTime")) {
        attemptTimes.push(Date.now());
        await new Promise((r) => setTimeout(r, 300)); // a hálózati hiba 300 ms után jön
        throw new Error("network");
      }
      return { ok: true, status: 200, json: async () => empty } as unknown as Response;
    }) as typeof fetch;
    let n = 0;
    const elapsed = 15_000; // maradék: 5 s -> kemény határidő 4,5 s
    const remaining = ADAPTIVE_WALK_REQUEST_BUDGET_MS - elapsed;
    const deadline = computeFallbackDeadlineMs(remaining);
    assert.equal(deadline, 4500);
    const t0 = Date.now();
    const r = await searchVedettRoutes(req, undefined, { clockMs: () => (n++ === 0 ? 0 : elapsed) });
    const wall = Date.now() - t0;
    assert.equal(r.ok, false);
    assert.equal(attemptTimes.length, 2, "egy kérés + egyetlen retry");
    const fbTimeouts = timeouts.slice(-2);
    assert.ok(fbTimeouts[0] <= deadline, "az első kísérlet timeoutja <= határidő");
    assert.ok(fbTimeouts[1] <= deadline - 300 - 250 + 50, "a retry timeoutja a már elfogyott időt és a 250 ms várakozást is levonja");
    assert.ok(wall < deadline, `a teljes futás (${wall} ms) a kemény határidőn belül`);
  });
  test("ha a retry-re nem marad min. 500 ms (az első kísérlet 4,1 s-ig tartott a 4,5 s-os határidőből), nincs retry", async () => {
    process.env.ROUTE_SERVICE_URL = "https://route.example.test"; process.env.ROUTE_SERVICE_AUTH_TOKEN = "titok";
    let fbAttempts = 0;
    globalThis.fetch = (async (input: string | URL) => {
      if (new URL(String(input)).searchParams.has("maxPreTransitTime")) { fbAttempts++; await new Promise((r) => setTimeout(r, 4100)); throw new Error("network"); }
      return { ok: true, status: 200, json: async () => empty } as unknown as Response;
    }) as typeof fetch;
    let n = 0;
    const t0 = Date.now();
    await searchVedettRoutes(req, undefined, { clockMs: () => (n++ === 0 ? 0 : 15_000) });
    assert.equal(fbAttempts, 1);
    assert.ok(Date.now() - t0 < 4500);
  });
  test("a legrosszabb elfogadott eset (maradék = minimum) is a kereten belül van; kisebb maradéknál nincs fallback", async () => {
    const rem = ADAPTIVE_WALK_MIN_REMAINING_MS;
    const t = computeFallbackTimeoutSeconds(rem);
    assert.ok(computeFallbackDeadlineMs(rem) <= rem - 500 && t * 1000 <= computeFallbackDeadlineMs(rem));
    let n = 0;
    let calls = mockFetch(() => ({ ok: true, json: empty }));
    await searchVedettRoutes(req, undefined, { clockMs: () => (n++ === 0 ? 0 : ADAPTIVE_WALK_REQUEST_BUDGET_MS - rem + 1) });
    assert.equal(plan(calls).length, 2);
    n = 0;
    calls = mockFetch(() => ({ ok: true, json: empty }));
    await searchVedettRoutes(req, undefined, { clockMs: () => (n++ === 0 ? 0 : ADAPTIVE_WALK_REQUEST_BUDGET_MS - rem) });
    assert.equal(plan(calls).length, 3);
  });
  test("az első szakasz hálózati-hiba retry-ja miatt túllépett keretnél (>20 s) nincs fallback", async () => {
    let n = 0;
    const calls = mockFetch(() => ({ ok: true, json: empty }));
    await searchVedettRoutes(req, undefined, { clockMs: () => (n++ === 0 ? 0 : 20_500) });
    assert.equal(plan(calls).length, 2);
  });
});

describe("5) kötelező lépcsőmentesség: az ismeretlen állapotú fallback-útvonal ELUTASÍTVA", () => {
  test("fallbackből jövő, nem igazolt akadálymentességű útvonal -> no_step_free_route_found, nem kerül a találatok közé", async () => {
    mockFetch((c) => (c.fallback ? { ok: true, json: { itineraries: [itinerary(1020, 960)] } } : { ok: true, json: empty }));
    const r = await searchVedettRoutes({ ...req, stepFreeRequired: true });
    assert.equal(r.ok, false);
    if (!r.ok) assert.equal(r.reason, "no_step_free_route_found");
  });
  test("kontroll: ugyanez az ismeretlen állapot a NORMÁL (nem fallback) keresésben a meglévő szabály szerint megjelenhet (változatlan)", async () => {
    mockFetch(() => ({ ok: true, json: { itineraries: [itinerary(300, 300)] } }));
    const r = await searchVedettRoutes({ ...req, stepFreeRequired: true });
    if (r.ok) assert.ok(r.journeys.every((j) => j.journey.adaptiveWalk === undefined));
    assert.ok(r.ok, "normál keresésnél a meglévő viselkedés nem változott");
  });
});

describe("6) a figyelmeztetés útvonalanként a SAJÁT tényleges gyaloglási időt mutatja", () => {
  test("minden visszaadott útvonal adaptiveWalk értéke a SAJÁT első/utolsó gyaloglási legjéből származik; ≤900 s-nál nincs", async () => {
    mockFetch((c) => (c.fallback ? { ok: true, json: { itineraries: [itinerary(1020, 960, "a"), itinerary(1190, 400, "b"), itinerary(600, 700, "c")] } } : { ok: true, json: empty }));
    const r = await searchVedettRoutes(req);
    assert.ok(r.ok); if (!r.ok) return;
    assert.ok(r.journeys.length >= 1);
    for (const { journey } of r.journeys) {
      const walks = journey.legs.filter((l) => l.mode === "WALK");
      const first = Math.round(walks[0].durationMinutes * 60), last = Math.round(walks[walks.length - 1].durationMinutes * 60);
      if (first > 900 || last > 900) assert.deepEqual(journey.adaptiveWalk, { approachWalkSeconds: first, egressWalkSeconds: last });
      else assert.equal(journey.adaptiveWalk, undefined);
    }
  });
  test("útvonalanként eltérő időértékek (tiszta függvény): nincs keveredés", () => {
    const info = (a: number, e: number) => computeAdaptiveWalkInfo(itinerary(a, e) as never);
    assert.deepEqual(info(1020, 960), { approachWalkSeconds: 1020, egressWalkSeconds: 960 });
    assert.deepEqual(info(1190, 400), { approachWalkSeconds: 1190, egressWalkSeconds: 400 });
    assert.equal(info(600, 700), undefined);
    assert.equal(formatAdaptiveWalkDetail(info(1020, 960)!), " (megközelítés kb. 17 perc, a célig kb. 16 perc gyaloglás)");
    assert.equal(formatAdaptiveWalkDetail(info(1190, 400)!), " (megközelítés kb. 20 perc, a célig kb. 7 perc gyaloglás)");
  });
  test("a UI az útvonal (kártya) saját journey.adaptiveWalk adatából renderel, nem az eredmény-szintű maximumból", () => {
    const ui = readFileSync(join(process.cwd(), "components/vedett-utvonal/VedettUtvonalSearchForm.tsx"), "utf8");
    assert.match(ui, /journey\.adaptiveWalk && \(/);
    assert.match(ui, /formatAdaptiveWalkDetail\(journey\.adaptiveWalk\)/);
    assert.doesNotMatch(ui, /result\.adaptiveWalkMaxMinutes/);
    assert.doesNotMatch(ui, /result\.adaptiveWalkWarning/);
  });
});

describe("10) a tényleges fallback HTTP-kérés (dokumentációhoz)", () => {
  test("útvonal és paraméterek", async () => {
    process.env.ROUTE_SERVICE_URL = "https://route.example.test"; process.env.ROUTE_SERVICE_AUTH_TOKEN = "titok";
    const calls = mockFetch((c) => (c.fallback ? { ok: true, json: { itineraries: [itinerary(1020, 960)] } } : { ok: true, json: empty }));
    await searchVedettRoutes(req);
    const fb = plan(calls).find((c) => c.fallback)!;
    const u = new URL(fb.url);
    console.log("FALLBACK_PATH", u.pathname);
    console.log("FALLBACK_QUERY", decodeURIComponent(u.search));
    console.log("FALLBACK_HEADERS", Object.keys(fb.headers as object).join(","));
    assert.equal(u.pathname, "/api/v6/plan");
    assert.equal(fb.params.get("maxPreTransitTime"), "1200");
  });
});
