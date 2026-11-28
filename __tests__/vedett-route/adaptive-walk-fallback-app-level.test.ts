// Adaptív fallback — alkalmazásszintű (orchestrator + normalizálás + pontozás + akadálymentesség) integrációs teszt a
// valós Pécs–Kaposvár MOTIS-válasz alakját tükröző fixture-rel. Ez MOCKOLT integrációs teszt, NEM valódi böngészős/E2E teszt.
//   node --test __tests__/vedett-route/adaptive-walk-fallback-app-level.test.ts

import { test, describe, beforeEach, afterEach } from "node:test";
import assert from "node:assert/strict";
import { searchVedettRoutes, mapMotisItineraryToJourney } from "../../lib/vedett-route/orchestrator.ts";
import { computeSensoryScore } from "../../lib/vedett-route/sensoryEngine.ts";
import { normalizePersonalizationWeights } from "../../lib/vedett-route/personalization.ts";
import { formatAdaptiveWalkDetail, ADAPTIVE_WALK_WARNING } from "../../lib/vedett-route/adaptiveWalkFallback.ts";
import { transitModeCategory } from "../../lib/vedett-route/transitModeCategories.ts";

const KEYS = ["MOTIS_BASE_URL", "ROUTE_SERVICE_URL", "ROUTE_SERVICE_AUTH_TOKEN", "VEDETT_ROUTE_ADAPTIVE_WALK_FALLBACK_ENABLED", "NODE_ENV", "ACCESSIBILITY_SIDECAR_URL", "ACCESSIBILITY_SIDECAR_AUTH_TOKEN"] as const;
const saved: Record<string, string | undefined> = {};
const savedFetch = globalThis.fetch;
beforeEach(() => {
  for (const k of KEYS) saved[k] = process.env[k];
  delete process.env.ROUTE_SERVICE_URL; delete process.env.ROUTE_SERVICE_AUTH_TOKEN; delete process.env.VEDETT_ROUTE_ADAPTIVE_WALK_FALLBACK_ENABLED;
  process.env.MOTIS_BASE_URL = "http://localhost:8080";
});
afterEach(() => { globalThis.fetch = savedFetch; for (const k of KEYS) { if (saved[k] === undefined) delete process.env[k]; else process.env[k] = saved[k]; } });

// A valós válasz alakja: a közlekedési szakasz módja COACH, szolgáltató MÁV Személyszállítási Zrt. – Helyközi busz,
// a `transitLeg` mező HIÁNYZIK (nem szerepel a fixture-ben).
function coachItinerary(approachSec: number, egressSec: number, depMinute: number, opts: { tripId?: string; accessible?: boolean } = {}) {
  const t = (m: number) => `2026-12-01T${String(9 + Math.floor(m / 60)).padStart(2, "0")}:${String(m % 60).padStart(2, "0")}:00+01:00`;
  const start = depMinute;
  const busStart = start + Math.ceil(approachSec / 60) + 2;
  const busEnd = busStart + 55;
  return {
    duration: (busEnd + Math.ceil(egressSec / 60) - start) * 60, startTime: t(start), endTime: t(busEnd + Math.ceil(egressSec / 60)), transfers: 0,
    legs: [
      { mode: "WALK", from: { name: "START", lat: 46.078, lon: 18.229 }, to: { name: "Pécs, autóbusz-állomás", lat: 46.0795, lon: 18.2165, stopId: "bkkgtfs_S1" }, duration: approachSec, distance: 1200, startTime: t(start), endTime: t(start + Math.ceil(approachSec / 60)) },
      { mode: "COACH", agencyName: "MÁV Személyszállítási Zrt. – Helyközi busz", routeShortName: "9000", tripId: opts.tripId ?? "20261201_09:20_volangtfs_X1", wheelchairAccessible: opts.accessible ? "ACCESSIBLE" : undefined, from: { name: "Pécs, autóbusz-állomás", lat: 46.0795, lon: 18.2165, stopId: "bkkgtfs_S1" }, to: { name: "Kaposvár, autóbusz-állomás", lat: 46.3604, lon: 17.7915, stopId: "bkkgtfs_S2" }, duration: 3300, startTime: t(busStart), endTime: t(busEnd) },
      { mode: "WALK", from: { name: "Kaposvár, autóbusz-állomás", lat: 46.3604, lon: 17.7915, stopId: "bkkgtfs_S2" }, to: { name: "END", lat: 46.36, lon: 17.79 }, duration: egressSec, distance: 1000, startTime: t(busEnd), endTime: t(busEnd + Math.ceil(egressSec / 60)) },
    ],
  };
}
const empty = { itineraries: [], direct: [] };
const req = { from: { name: "Pécs", lat: 46.078, lon: 18.229 }, to: { name: "Kaposvár", lat: 46.36, lon: 17.79 }, departAt: "2026-12-01T09:00:00+01:00" };
type Json = unknown;
function install(fallbackJson: Json, normalJson: Json = empty, sidecar?: Json): string[] {
  const urls: string[] = [];
  globalThis.fetch = (async (input: string | URL) => {
    const url = String(input); urls.push(url);
    if (url.includes("/accessibility/lookup")) return { ok: true, status: 200, json: async () => sidecar } as unknown as Response;
    const isFb = new URL(url).searchParams.has("maxPreTransitTime");
    return { ok: true, status: 200, json: async () => (isFb ? fallbackJson : normalJson) } as unknown as Response;
  }) as typeof fetch;
  return urls;
}
const planUrls = (u: string[]) => u.filter((x) => x.includes("/api/v6/plan"));
const fbItins = { itineraries: [coachItinerary(1020, 960, 0), coachItinerary(960, 780, 20), coachItinerary(1000, 840, 40)], direct: [] };

describe("alkalmazásszintű fallback (valós alakú COACH fixture, transitLeg nélkül)", () => {
  test("üres normál válasz után pontosan egy fallback; a COACH szakasz felismerve; az útvonal átjut az orchestrator feldolgozásán", async () => {
    const urls = install(fbItins);
    const r = await searchVedettRoutes(req);
    assert.equal(planUrls(urls).length, 3);
    assert.equal(planUrls(urls).filter((u) => u.includes("maxPreTransitTime")).length, 1);
    assert.ok(r.ok); if (!r.ok) return;
    assert.ok(r.journeys.length >= 1);
    for (const { journey } of r.journeys) {
      assert.ok(!("transitLeg" in (journey.legs[1] as object)));
      const coach = journey.legs.find((l) => l.mode === "TRANSIT")!;
      assert.equal(coach.transitMode, "COACH");
      assert.equal(transitModeCategory(coach.transitMode), "BUS");
      assert.ok(journey.sensory, "a szenzoros pontozás lefutott");
      assert.ok(journey.adaptiveWalk);
    }
    assert.equal(r.adaptiveWalkSearch, true);
  });
  test("szenzoros pontszám = a meglévő pontozó eredménye ugyanarra az útvonalra", async () => {
    install(fbItins);
    const weights = { walking: 2, transfers: 1, modeSwitches: 1, underground: 1, duration: 1, waiting: 1 };
    const r = await searchVedettRoutes(req, weights);
    assert.ok(r.ok); if (!r.ok) return;
    const top = r.journeys[0].journey;
    const raw = fbItins.itineraries.find((i) => i.startTime === top.departureTime)!;
    const expected = computeSensoryScore(mapMotisItineraryToJourney(raw as never, { from: "Pécs", to: "Kaposvár" }, false), normalizePersonalizationWeights(weights));
    assert.equal(top.sensory?.totalScore, expected.totalScore);
  });
  test("az útvonalkártya a TÉNYLEGES 17 és 16 perces gyaloglást adja (adatszint; a UI ugyanezt a függvényt hívja)", async () => {
    install({ itineraries: [coachItinerary(1020, 960, 0)], direct: [] });
    const r = await searchVedettRoutes(req);
    assert.ok(r.ok); if (!r.ok) return;
    const w = r.journeys[0].journey.adaptiveWalk!;
    assert.deepEqual(w, { approachWalkSeconds: 1020, egressWalkSeconds: 960 });
    assert.equal(ADAPTIVE_WALK_WARNING + formatAdaptiveWalkDetail(w), "Ezen az útvonalon a megálló megközelítése hosszabb gyaloglást igényel. (megközelítés kb. 17 perc, a célig kb. 16 perc gyaloglás)");
  });
  test("normál eredménynél nincs fallback-figyelmeztetés és nincs második kérés", async () => {
    const urls = install(fbItins, { itineraries: [coachItinerary(300, 240, 0)], direct: [] });
    const r = await searchVedettRoutes(req);
    assert.ok(r.ok); if (!r.ok) return;
    assert.equal(planUrls(urls).length, 2);
    assert.equal(r.adaptiveWalkSearch, undefined); assert.equal(r.adaptiveWalkWarning, undefined);
    assert.ok(r.journeys.every((j) => j.journey.adaptiveWalk === undefined));
  });
  test("kikapcsolt feature flag: nincs fallback", async () => {
    process.env.VEDETT_ROUTE_ADAPTIVE_WALK_FALLBACK_ENABLED = "false";
    const urls = install(fbItins);
    const r = await searchVedettRoutes(req);
    assert.equal(planUrls(urls).length, 2);
    assert.equal(r.ok, false);
  });
});

describe("akadálymentesség pozitív eset a fallbacken (kötelező lépcsőmentesség)", () => {
  const sidecarOk = { status: "ok", provider: "BKK", dataset: "bkkgtfs", generation: "g1", builtAt: "now", stops: { S1: { stopId: "S1", wheelchairBoarding: 1 }, S2: { stopId: "S2", wheelchairBoarding: 1 } }, trips: {}, pathways: [] };
  function configure() { process.env.ACCESSIBILITY_SIDECAR_URL = "https://route.vedettsarok.hu/accessibility"; process.env.ACCESSIBILITY_SIDECAR_AUTH_TOKEN = "s"; }
  test("igazolt KNOWN_ACCESSIBLE fallback-útvonal átjut, a figyelmeztetési adat megmarad; a kérés WHEELCHAIR profilú", async () => {
    configure();
    const tripId = "20261201_09:20_bkkgtfs_T1";
    const sidecar = { ...sidecarOk, trips: { T1: { tripId: "T1", wheelchairAccessible: 1 } } };
    const urls = install({ itineraries: [coachItinerary(1020, 960, 0, { tripId, accessible: true })], direct: [] }, empty, sidecar);
    const r = await searchVedettRoutes({ ...req, stepFreeRequired: true });
    const fb = planUrls(urls).find((u) => u.includes("maxPreTransitTime"))!;
    assert.match(fb, /pedestrianProfile=WHEELCHAIR/);
    assert.ok(r.ok, JSON.stringify(r));
    if (!r.ok) return;
    assert.equal(r.journeys[0].journey.accessibilityStatus, "KNOWN_ACCESSIBLE");
    assert.ok(r.journeys[0].journey.adaptiveWalk);
    assert.equal(r.adaptiveWalkSearch, true);
  });
  test("ugyanaz, de a jármű-akadálymentesség nem igazolt (sidecar nem tud erről) -> a fallback-útvonal elutasítva", async () => {
    configure();
    install({ itineraries: [coachItinerary(1020, 960, 0, { tripId: "20261201_09:20_bkkgtfs_T1", accessible: false })], direct: [] }, empty, { ...sidecarOk, trips: {} });
    const r = await searchVedettRoutes({ ...req, stepFreeRequired: true });
    assert.equal(r.ok, false);
    if (!r.ok) assert.equal(r.reason, "no_step_free_route_found");
  });
});
