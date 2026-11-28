// VÉDETT ÚTVONAL — ADAPTÍV GYALOGLÁSI FALLBACK, célzott tesztek (mockolt fetch; NEM éles MOTIS E2E).
//
// A Pécs–Kaposvár fixture a korábban, valós MOTIS-diagnosztikával igazolt WALK_LIMIT paramétereket tükrözi:
// első gyaloglási szakasz 1020 s, utolsó 960 s, MOTIS alapértelmezett korlát 900 s; megemelt korláttal autóbuszos
// útvonalat ad. A mock szándékosan MOTIS-szerű: a maxPre/PostTransitTime paraméter hiányában 900 s a korlát.
//
//   node --test __tests__/vedett-route/adaptive-walk-fallback.test.ts

import { test, describe, beforeEach, afterEach } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { searchVedettRoutes, mapMotisItineraryToJourney } from "../../lib/vedett-route/orchestrator.ts";
import { computeSensoryScore } from "../../lib/vedett-route/sensoryEngine.ts";
import { normalizePersonalizationWeights } from "../../lib/vedett-route/personalization.ts";
import { buildRouteCacheKey } from "../../lib/vedett-route/routeCache.ts";
import {
  ADAPTIVE_WALK_FALLBACK_MAX_SECONDS,
  ADAPTIVE_WALK_REQUEST_BUDGET_MS,
  computeFallbackTimeoutSeconds,
  filterItinerariesByWalkLimit,
  resolveAdaptiveWalkLimitSeconds,
  shouldAttemptAdaptiveWalkFallback,
} from "../../lib/vedett-route/adaptiveWalkFallback.ts";
import type { MotisPlanResult } from "../../lib/vedett-route/motisTypes.ts";

const saved = {
  fetch: globalThis.fetch,
  base: process.env.MOTIS_BASE_URL,
  svc: process.env.ROUTE_SERVICE_URL,
  tok: process.env.ROUTE_SERVICE_AUTH_TOKEN,
  flag: process.env.VEDETT_ROUTE_ADAPTIVE_WALK_FALLBACK_ENABLED,
};
beforeEach(() => {
  delete process.env.ROUTE_SERVICE_URL;
  delete process.env.ROUTE_SERVICE_AUTH_TOKEN;
  delete process.env.VEDETT_ROUTE_ADAPTIVE_WALK_FALLBACK_ENABLED;
  process.env.MOTIS_BASE_URL = "http://localhost:8080";
});
afterEach(() => {
  globalThis.fetch = saved.fetch;
  for (const [k, v] of [["MOTIS_BASE_URL", saved.base], ["ROUTE_SERVICE_URL", saved.svc], ["ROUTE_SERVICE_AUTH_TOKEN", saved.tok], ["VEDETT_ROUTE_ADAPTIVE_WALK_FALLBACK_ENABLED", saved.flag]] as const) {
    if (v === undefined) delete process.env[k];
    else process.env[k] = v;
  }
});

function itinerary(opts: { approachSec: number; egressSec: number; id?: string }) {
  const bus = 3000;
  const total = opts.approachSec + bus + opts.egressSec;
  return {
    duration: total,
    startTime: "2026-12-01T09:00:00+01:00",
    endTime: "2026-12-01T10:30:00+01:00",
    transfers: 0,
    legs: [
      { mode: "WALK", from: { name: "START", lat: 46.078, lon: 18.229 }, to: { name: "Pécs autóbusz-állomás", lat: 46.0795, lon: 18.2165 }, duration: opts.approachSec, distance: Math.round(opts.approachSec * 1.3), startTime: "2026-12-01T09:00:00+01:00", endTime: "2026-12-01T09:17:00+01:00" },
      { mode: "BUS", from: { name: "Pécs autóbusz-állomás", lat: 46.0795, lon: 18.2165 }, to: { name: "Kaposvár autóbusz-állomás", lat: 46.3604, lon: 17.7915 }, duration: bus, routeShortName: "9000", startTime: "2026-12-01T09:20:00+01:00", endTime: "2026-12-01T10:10:00+01:00" },
      { mode: "WALK", from: { name: "Kaposvár autóbusz-állomás", lat: 46.3604, lon: 17.7915 }, to: { name: "END", lat: 46.36, lon: 17.79 }, duration: opts.egressSec, distance: Math.round(opts.egressSec * 1.3), startTime: "2026-12-01T10:14:00+01:00", endTime: "2026-12-01T10:30:00+01:00" },
    ],
  };
}

interface Call { url: string; params: URLSearchParams; fallback: boolean }
type Out = { ok: true; json: unknown } | { ok: false; status?: number; networkError?: boolean; timeoutError?: boolean };

function mockFetch(responder: (c: Call) => Out): Call[] {
  const calls: Call[] = [];
  globalThis.fetch = (async (input: string | URL) => {
    const url = String(input);
    const params = new URL(url).searchParams;
    const call: Call = { url, params, fallback: params.has("maxPreTransitTime") || params.has("maxPostTransitTime") };
    calls.push(call);
    const o = responder(call);
    if (!o.ok) {
      if (o.timeoutError) { const e = new Error("aborted"); e.name = "TimeoutError"; throw e; }
      if (o.networkError) throw new Error("network (mock)");
      return { ok: false, status: o.status ?? 500, json: async () => ({}) } as unknown as Response;
    }
    return { ok: true, status: 200, json: async () => { if (o.json === "MALFORMED") throw new Error("bad json"); return o.json; } } as unknown as Response;
  }) as typeof fetch;
  return calls;
}

// MOTIS-szerű Pécs–Kaposvár viselkedés (WALK_LIMIT): a gyaloglási korlát alapértelmezetten 900 s.
function pecsKaposvarMotis(c: Call): Out {
  const limit = Number(c.params.get("maxPreTransitTime") ?? 900);
  const post = Number(c.params.get("maxPostTransitTime") ?? 900);
  const it = itinerary({ approachSec: 1020, egressSec: 960 });
  return { ok: true, json: { itineraries: limit >= 1020 && post >= 960 ? [it] : [], direct: [] } };
}

const pecs = { name: "Pécs", lat: 46.078, lon: 18.229 };
const kaposvar = { name: "Kaposvár", lat: 46.36, lon: 17.79 };
const req = { from: pecs, to: kaposvar, departAt: "2026-12-01T09:00:00+01:00" };
const planCalls = (calls: Call[]) => calls.filter((c) => c.url.includes("/api/v6/plan"));

describe("adaptív gyaloglási fallback — integráció (mockolt MOTIS)", () => {
  test("1) normál sikeres keresés: nincs második kérés, nincs fallback-jelzés", async () => {
    const calls = mockFetch(() => ({ ok: true, json: { itineraries: [itinerary({ approachSec: 300, egressSec: 240 })] } }));
    const r = await searchVedettRoutes(req);
    assert.ok(r.ok);
    assert.equal(planCalls(calls).length, 2);
    assert.ok(planCalls(calls).every((c) => !c.fallback));
    assert.ok(!("adaptiveWalkSearch" in r) && !("adaptiveWalkWarning" in r) && !("adaptiveWalkMaxMinutes" in r));
    assert.ok(r.journeys.every((j) => j.journey.adaptiveWalk === undefined));
  });

  test("2) érvényes üres válasz: pontosan EGY fallback kérés, 1200 s-os korláttal; a normál kérések változatlanok", async () => {
    const calls = mockFetch(() => ({ ok: true, json: { itineraries: [], direct: [] } }));
    const r = await searchVedettRoutes(req);
    const p = planCalls(calls);
    assert.equal(p.length, 3);
    assert.equal(p.filter((c) => c.fallback).length, 1);
    const fb = p.find((c) => c.fallback)!;
    assert.equal(fb.params.get("maxPreTransitTime"), "1200");
    assert.equal(fb.params.get("maxPostTransitTime"), "1200");
    for (const n of p.filter((c) => !c.fallback)) {
      assert.equal(n.params.get("maxPreTransitTime"), null);
      assert.equal(n.params.get("maxPostTransitTime"), null);
      assert.equal(n.params.get("radius"), null);
    }
    assert.ok(!r.ok);
  });

  test("3) sikeres fallback: útvonal, jelzés, tényleges gyaloglási idő az útvonaladatból", async () => {
    const calls = mockFetch(pecsKaposvarMotis);
    const r = await searchVedettRoutes(req);
    assert.equal(planCalls(calls).length, 3);
    assert.ok(r.ok);
    if (!r.ok) return;
    assert.equal(r.adaptiveWalkSearch, true);
    assert.equal(r.adaptiveWalkWarning, "Ezen az útvonalon a megálló megközelítése hosszabb gyaloglást igényel.");
    assert.equal(r.adaptiveWalkMaxMinutes, 17); // ceil(1020/60), nem légvonal
    const j = r.journeys[0].journey;
    assert.deepEqual(j.adaptiveWalk, { approachWalkSeconds: 1020, egressWalkSeconds: 960 });
    assert.equal(j.legs.some((l) => l.mode === "TRANSIT" && l.transitMode === "BUS"), true);
    assert.equal(j.walkingMinutes, 33);
    assert.equal(r.expandedAccessSearch, undefined);
  });

  test("15) Pécs–Kaposvár WALK_LIMIT: alap korláttal 0 találat, megemelt korláttal buszos útvonal (a korábban igazolt paraméterekkel)", async () => {
    const calls = mockFetch(pecsKaposvarMotis);
    const r = await searchVedettRoutes(req);
    const p = planCalls(calls);
    const normal = p.filter((c) => !c.fallback);
    assert.equal(normal.length, 2);
    for (const n of normal) {
      const out = pecsKaposvarMotis(n);
      assert.ok(out.ok && (out.json as { itineraries: unknown[] }).itineraries.length === 0, "900 s-os alapkorlátnál a 1020/960 s-os gyaloglás miatt nincs találat");
    }
    assert.equal(p.length, 3);
    assert.ok(r.ok);
    if (r.ok) {
      const walkLegs = r.journeys[0].journey.legs.filter((l) => l.mode === "WALK");
      assert.deepEqual(walkLegs.map((l) => Math.round(l.durationMinutes * 60)), [1020, 960]);
      assert.ok(r.journeys[0].journey.legs.some((l) => l.transitMode === "BUS"));
    }
  });

  test("4) sikertelen fallback: kontrollált üres eredmény (nincs további kérés)", async () => {
    const calls = mockFetch(() => ({ ok: true, json: { itineraries: [], direct: [] } }));
    const r = await searchVedettRoutes(req);
    assert.equal(r.ok, false);
    if (!r.ok) assert.equal(r.reason, "no_route_found");
    assert.equal(planCalls(calls).length, 3);
  });

  test("4b) a fallback 1200 s-nál hosszabb gyaloglású útvonalat ad: elvetjük, kontrollált üres eredmény", async () => {
    mockFetch((c) => (c.fallback ? { ok: true, json: { itineraries: [itinerary({ approachSec: 1300, egressSec: 600 })] } } : { ok: true, json: { itineraries: [], direct: [] } }));
    const r = await searchVedettRoutes(req);
    assert.equal(r.ok, false);
  });

  test("5) explicit gyaloglási maximum nem sérül: a felhasználói maximum nem írható felül, a technikai határ 1200 s", () => {
    assert.equal(ADAPTIVE_WALK_FALLBACK_MAX_SECONDS, 1200);
    assert.equal(resolveAdaptiveWalkLimitSeconds(), 1200);
    assert.equal(resolveAdaptiveWalkLimitSeconds(900), null);
    assert.equal(resolveAdaptiveWalkLimitSeconds(600), null);
    assert.equal(resolveAdaptiveWalkLimitSeconds(1000), 1000);
    assert.equal(resolveAdaptiveWalkLimitSeconds(5000), 1200);
    const ok = { ok: true, data: { itineraries: [], direct: [] } } as MotisPlanResult;
    assert.equal(shouldAttemptAdaptiveWalkFallback({ defaultResult: ok, calmerResult: ok, combinedItineraryCount: 0, otherFallbackAttempted: false, remainingBudgetMs: 15000, userMaxWalkSeconds: 600 }), false);
    const longWalk = [itinerary({ approachSec: 1100, egressSec: 100 }), itinerary({ approachSec: 1250, egressSec: 100 })] as never;
    assert.equal(filterItinerariesByWalkLimit(longWalk, 1000).length, 0);
    assert.equal(filterItinerariesByWalkLimit(longWalk, 1200).length, 1);
    // a modellben NINCS explicit gyaloglási maximum mező — a rangsoroló walking súly nem korlát:
    const src = readFileSync(join(process.cwd(), "lib/vedett-route/types.ts"), "utf8");
    assert.doesNotMatch(src, /maxWalk/i);
  });

  test("6) akadálymentesség: a fallback ugyanazt a WHEELCHAIR profilt kapja, és a lépcsőmentes szűrés változatlanul lefut", async () => {
    const calls = mockFetch((c) => (c.fallback ? { ok: true, json: { itineraries: [itinerary({ approachSec: 1000, egressSec: 1000 })] } } : { ok: true, json: { itineraries: [], direct: [] } }));
    const r = await searchVedettRoutes({ ...req, stepFreeRequired: true });
    const fb = planCalls(calls).find((c) => c.fallback)!;
    assert.ok(fb, "a fallback elindult");
    assert.equal(fb.params.get("pedestrianProfile"), "WHEELCHAIR");
    assert.equal(fb.params.get("useRoutedTransfers"), "true");
    assert.equal(fb.params.get("timetableView"), "false");
    if (r.ok) for (const j of r.journeys) assert.notEqual(j.journey.accessibilityStatus, "VERIFIED_STEP_FREE" as never, "az ismeretlen állapot nem igazolt akadálymentesség");
  });

  test("7) hálózati hiba: nincs fallback", async () => {
    const calls = mockFetch(() => ({ ok: false, networkError: true }));
    const r = await searchVedettRoutes(req);
    assert.equal(r.ok, false);
    assert.ok(planCalls(calls).every((c) => !c.fallback));
  });

  test("7b) timeout az egyik kérésen + üres a másikon: nincs fallback", async () => {
    const calls = mockFetch((c) => (c.params.has("transitModes") ? { ok: false, timeoutError: true } : { ok: true, json: { itineraries: [] } }));
    await searchVedettRoutes(req);
    assert.ok(planCalls(calls).every((c) => !c.fallback));
  });

  for (const status of [401, 403, 429, 500, 503]) {
    test(`8) HTTP ${status}: nincs fallback`, async () => {
      const calls = mockFetch(() => ({ ok: false, status }));
      const r = await searchVedettRoutes(req);
      assert.equal(r.ok, false);
      assert.ok(planCalls(calls).every((c) => !c.fallback));
    });
  }

  test("9) hibás válasz (nem JSON / nem tömb-alakú): nincs fallback", async () => {
    let calls = mockFetch(() => ({ ok: true, json: "MALFORMED" }));
    await searchVedettRoutes(req);
    assert.ok(planCalls(calls).every((c) => !c.fallback));
    calls = mockFetch(() => ({ ok: true, json: {} }));
    await searchVedettRoutes(req);
    assert.ok(planCalls(calls).every((c) => !c.fallback));
    // a nem tömb-alakú `itineraries` esetét a fallback-feltétel (isValidSuccessfulPlan) egységteszttel fedjük le:
    const bad = { ok: true, data: { itineraries: "nem-tömb" } } as unknown as MotisPlanResult;
    const good = { ok: true, data: { itineraries: [] } } as MotisPlanResult;
    assert.equal(shouldAttemptAdaptiveWalkFallback({ defaultResult: bad, calmerResult: good, combinedItineraryCount: 0, otherFallbackAttempted: false, remainingBudgetMs: 15000 }), false);
    assert.equal(shouldAttemptAdaptiveWalkFallback({ defaultResult: good, calmerResult: good, combinedItineraryCount: 0, otherFallbackAttempted: false, remainingBudgetMs: 15000 }), true);
  });

  test("9b) kapcsoló kikapcsolva (VEDETT_ROUTE_ADAPTIVE_WALK_FALLBACK_ENABLED=false): nincs fallback", async () => {
    process.env.VEDETT_ROUTE_ADAPTIVE_WALK_FALLBACK_ENABLED = "false";
    const calls = mockFetch(() => ({ ok: true, json: { itineraries: [] } }));
    await searchVedettRoutes(req);
    assert.equal(planCalls(calls).length, 2);
  });

  test("10) cache elkülönítés: a fallback-képes keresés kulcsa más; a fallback-paraméterek nem szivárognak a normál kérésekbe", async () => {
    const base = { fromLat: 1, fromLon: 2, toLat: 3, toLon: 4, departAtMinute: "x", weights: null, timeMode: "DEPART_AT", stepFreeRequired: false };
    assert.notEqual(buildRouteCacheKey({ ...base, adaptiveWalkFallback: "v1" }), buildRouteCacheKey({ ...base, adaptiveWalkFallback: "off" }));
    assert.notEqual(buildRouteCacheKey({ ...base, adaptiveWalkFallback: "v1" }), buildRouteCacheKey(base));
    const routeSrc = readFileSync(join(process.cwd(), "app/api/admin/vedett-utvonal/search/route.ts"), "utf8");
    assert.match(routeSrc, /adaptiveWalkFallback:/);
    assert.match(routeSrc, /stepFreeRequired: stepFree/);
    assert.match(routeSrc, /weights: weights \?\? null/);
    const a = mockFetch(() => ({ ok: true, json: { itineraries: [] } }));
    await searchVedettRoutes(req);
    const normalUrls = planCalls(a).filter((c) => !c.fallback).map((c) => c.url).sort();
    const b = mockFetch(pecsKaposvarMotis);
    await searchVedettRoutes(req);
    assert.deepEqual(planCalls(b).filter((c) => !c.fallback).map((c) => c.url).sort(), normalUrls);
  });

  test("11) szenzoros rangsorolás megőrzése: a fallback útvonalak a meglévő szenzoros pontozáson mennek át", async () => {
    mockFetch(pecsKaposvarMotis);
    const weights = { walking: 2, transfers: 1, modeSwitches: 1, underground: 1, duration: 1, waiting: 1 };
    const r = await searchVedettRoutes(req, weights);
    assert.ok(r.ok);
    if (!r.ok) return;
    const raw = itinerary({ approachSec: 1020, egressSec: 960 });
    const expected = computeSensoryScore(mapMotisItineraryToJourney(raw as never, { from: "Pécs", to: "Kaposvár" }, false), normalizePersonalizationWeights(weights));
    assert.equal(r.journeys[0].journey.sensory?.totalScore, expected.totalScore);
    assert.ok(r.journeys[0].journey.sensory);
    const src = readFileSync(join(process.cwd(), "lib/vedett-route/sensoryEngine.ts"), "utf8");
    assert.doesNotMatch(src, /adaptiveWalk/i, "a pontozó nem kapott fallback-specifikus logikát");
  });

  test("12) MOL Bubi: a fallback ugyanazokat a Bubi-paramétereket kapja; Bubi nélkül nincs preTransit paraméter", async () => {
    let calls = mockFetch((c) => (c.fallback ? { ok: true, json: { itineraries: [itinerary({ approachSec: 1000, egressSec: 900 })] } } : { ok: true, json: { itineraries: [] } }));
    await searchVedettRoutes({ ...req, molBubiEnabled: true, bikePropulsion: "ELECTRIC_ASSIST" });
    const fb = planCalls(calls).find((c) => c.fallback)!;
    assert.deepEqual(fb.params.getAll("preTransitModes"), ["RENTAL"]);
    assert.deepEqual(fb.params.getAll("preTransitRentalProviders").length, 1);
    assert.deepEqual(fb.params.getAll("preTransitRentalPropulsionTypes"), ["ELECTRIC_ASSIST"]);
    calls = mockFetch(pecsKaposvarMotis);
    await searchVedettRoutes(req);
    assert.ok(planCalls(calls).every((c) => c.params.get("preTransitModes") === null));
    calls = mockFetch(() => ({ ok: true, json: { itineraries: [itinerary({ approachSec: 200, egressSec: 200 })] } }));
    await searchVedettRoutes({ ...req, molBubiEnabled: true });
    assert.equal(planCalls(calls).length, 2, "meglévő Bubi találat esetén nincs fallback");
  });

  test("13) API-válasz visszafelé kompatibilitása: a meglévő mezők és a journeys[i].journey alak változatlan, az új mezők additívak", async () => {
    mockFetch(pecsKaposvarMotis);
    const r = await searchVedettRoutes(req);
    assert.ok(r.ok);
    if (!r.ok) return;
    for (const k of ["ok", "journeys", "dataCoverage", "serviceAlerts"]) assert.ok(k in r, k);
    assert.ok(r.journeys[0].journey && Array.isArray(r.journeys[0].journey.legs) && Array.isArray(r.journeys[0].labels));
    for (const k of ["totalDurationMinutes", "walkingMinutes", "waitingMinutes", "transfers", "fingerprint"]) assert.ok(k in r.journeys[0].journey, k);
    const json = JSON.parse(JSON.stringify(r));
    assert.equal(json.adaptiveWalkSearch, true);
  });

  test("14) összesített kérési időkeret: kevés maradék keretnél nincs fallback, egyébként a timeout a kereten belül marad", async () => {
    let t = 0;
    let calls = mockFetch(() => ({ ok: true, json: { itineraries: [] } }));
    // az első szakasz 17 s-ot "fogyaszt" -> maradék 3 s < 5 s
    let n = 0;
    await searchVedettRoutes(req, undefined, { clockMs: () => (n++ === 0 ? 0 : 17000) });
    assert.equal(planCalls(calls).length, 2);
    calls = mockFetch(() => ({ ok: true, json: { itineraries: [] } }));
    n = 0;
    await searchVedettRoutes(req, undefined, { clockMs: () => (n++ === 0 ? 0 : 8000) }); // maradék 12 s
    const fb = planCalls(calls).find((c) => c.fallback)!;
    assert.equal(fb.params.get("timeout"), String(computeFallbackTimeoutSeconds(12000)));
    assert.equal(computeFallbackTimeoutSeconds(12000), 10); // kemény határidő = min(10 s, maradék-500 ms)
    for (const rem of [5000, 12000, 20000]) {
      const sec = computeFallbackTimeoutSeconds(rem);
      assert.ok(sec * 1000 <= rem - 500, `${rem} ms keretnél a MOTIS-timeout a tartalékkal együtt belefér`);
      assert.ok(sec >= 2 && sec <= 10);
    }
    assert.ok(ADAPTIVE_WALK_REQUEST_BUDGET_MS < 25_000);
    void t;
  });

  test("a last-mile (radius) fallback után nem indul adaptív fallback: összesen legfeljebb egy további keresés", async () => {
    const calls = mockFetch(() => ({ ok: true, json: { itineraries: [], debugOutput: { n_start_offsets: 0, n_dest_offsets: 3 } } }));
    await searchVedettRoutes(req);
    const p = planCalls(calls);
    assert.equal(p.length, 3);
    assert.equal(p.filter((c) => c.params.has("radius")).length, 1);
    assert.equal(p.filter((c) => c.fallback).length, 0);
  });
});
