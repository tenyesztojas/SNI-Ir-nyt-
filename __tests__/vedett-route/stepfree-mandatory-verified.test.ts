// Kötelező lépcsőmentesség (normál keresés): igazolt útvonal mellett a nem igazolt nem versenyezhet; csak nem igazolt esetén
// marad, de PARTIALLY_UNKNOWN státusszal (sosem igazoltként). Mockolt MOTIS + sidecar, NEM E2E.
import { test, beforeEach, afterEach } from "node:test";
import assert from "node:assert/strict";
import { searchVedettRoutes } from "../../lib/vedett-route/orchestrator.ts";

const KEYS = ["MOTIS_BASE_URL", "ROUTE_SERVICE_URL", "ROUTE_SERVICE_AUTH_TOKEN", "ACCESSIBILITY_SIDECAR_URL", "ACCESSIBILITY_SIDECAR_AUTH_TOKEN"] as const;
const saved: Record<string, string | undefined> = {};
const origFetch = globalThis.fetch;
beforeEach(() => {
  for (const k of KEYS) saved[k] = process.env[k];
  delete process.env.ROUTE_SERVICE_URL; delete process.env.ROUTE_SERVICE_AUTH_TOKEN;
  process.env.MOTIS_BASE_URL = "http://localhost:8080";
  process.env.ACCESSIBILITY_SIDECAR_URL = "https://route.vedettsarok.hu/accessibility";
  process.env.ACCESSIBILITY_SIDECAR_AUTH_TOKEN = "s";
});
afterEach(() => { globalThis.fetch = origFetch; for (const k of KEYS) { if (saved[k] === undefined) delete process.env[k]; else process.env[k] = saved[k]; } });

const t = (m: number) => `2026-12-01T${String(9 + Math.floor(m / 60)).padStart(2, "0")}:${String(m % 60).padStart(2, "0")}:00+01:00`;
function it(start: number, tripId: string, stopFrom: string, stopTo: string, accessible: boolean) {
  return {
    duration: 1800, startTime: t(start), endTime: t(start + 30), transfers: 0,
    legs: [
      { mode: "BUS", routeShortName: "9", tripId, wheelchairAccessible: accessible ? "ACCESSIBLE" : undefined,
        from: { name: "A", lat: 47.5, lon: 19.0, stopId: stopFrom }, to: { name: "B", lat: 47.51, lon: 19.05, stopId: stopTo },
        duration: 1800, startTime: t(start), endTime: t(start + 30) },
    ],
  };
}
const sidecar = { status: "ok", provider: "BKK", dataset: "bkkgtfs", generation: "g", builtAt: "now",
  stops: { S1: { stopId: "S1", wheelchairBoarding: 1 }, S2: { stopId: "S2", wheelchairBoarding: 1 }, S3: { stopId: "S3" }, S4: { stopId: "S4" } },
  trips: { T1: { tripId: "T1", wheelchairAccessible: 1 } }, pathways: [] };
function install(itins: unknown[]) {
  globalThis.fetch = (async (input: string | URL) => {
    const url = String(input);
    if (url.includes("/accessibility/lookup")) return { ok: true, status: 200, json: async () => sidecar } as unknown as Response;
    return { ok: true, status: 200, json: async () => ({ itineraries: itins, direct: [] }) } as unknown as Response;
  }) as typeof fetch;
}
const req = { from: { name: "A", lat: 47.5, lon: 19.0 }, to: { name: "B", lat: 47.51, lon: 19.05 }, departAt: t(0), stepFreeRequired: true };

test("igazolt útvonal mellett a (gyorsabb) nem igazolt útvonal nem jelenik meg", async () => {
  install([it(0, "20261201_09:00_bkkgtfs_T1", "bkkgtfs_S1", "bkkgtfs_S2", true), it(5, "20261201_09:05_bkkgtfs_T9", "bkkgtfs_S3", "bkkgtfs_S4", false)]);
  const r = await searchVedettRoutes(req);
  assert.ok(r.ok); if (!r.ok) return;
  assert.ok(r.journeys.length >= 1);
  assert.ok(r.journeys.every((j) => j.journey.accessibilityStatus === "KNOWN_ACCESSIBLE"));
});

test("csak nem igazolt útvonal esetén megmarad, de sosem KNOWN_ACCESSIBLE státusszal", async () => {
  install([it(5, "20261201_09:05_bkkgtfs_T9", "bkkgtfs_S3", "bkkgtfs_S4", false)]);
  const r = await searchVedettRoutes(req);
  assert.ok(r.ok); if (!r.ok) return;
  assert.ok(r.journeys.length >= 1);
  assert.ok(r.journeys.every((j) => j.journey.accessibilityStatus === "PARTIALLY_UNKNOWN"));
});
