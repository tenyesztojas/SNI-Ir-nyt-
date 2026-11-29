// GYSEV (gysevgtfs) állomáskeresési támogatás. Futtatás: node --test __tests__/vedett-route/gysev-station-search.test.ts
import { test } from "node:test";
import assert from "node:assert/strict";
import {
  findGtfsStationCandidates,
  normalizeStationQuery,
  resolveSidecarDatasetHints,
  mergeAddressAndStationResults,
} from "../../lib/vedett-route/stationNameSearch.ts";

const noLocal = async () => null;
type Row = { stopId: string; name: string; lat: number; lon: number };
function sidecarFor(data: Record<string, Row[]>, asked: string[] = []) {
  return async (_q: string, dataset: string) => {
    asked.push(dataset);
    return data[dataset] ?? [];
  };
}

test("vasút-jellegű keresés MÁV és GYSEV datasetet is kérdez; busz-jellegű nem GYSEV-et", () => {
  const rail = resolveSidecarDatasetHints(normalizeStationQuery("Sopron vasútállomás"));
  assert.deepEqual([...rail].sort(), ["gysevgtfs", "mavgtfs"]);
  const bus = resolveSidecarDatasetHints(normalizeStationQuery("Sopron buszállomás"));
  assert.deepEqual(bus, ["volangtfs"]);
  const generic = resolveSidecarDatasetHints(normalizeStationQuery("Sopron"));
  assert.ok(generic.includes("gysevgtfs") && generic.length === 4);
});

test("GYSEV-only állomás GYSEV_RAIL provider/transit_station címkét kap, az azonosító sértetlen", async () => {
  const r = await findGtfsStationCandidates("Fertőszentmiklós", noLocal, 8, sidecarFor({
    gysevgtfs: [{ stopId: "gysevgtfs_FSZ1", name: "Fertőszentmiklós", lat: 47.59, lon: 16.87 }],
  }));
  assert.equal(r.length, 1);
  assert.equal(r[0].provider, "GYSEV_RAIL");
  assert.equal(r[0].type, "transit_station");
  assert.equal(r[0].id, "gysevgtfs_FSZ1");
});

test("közös fizikai állomás (azonos név, <400 m) egy találat, de mindkét szolgáltatói azonosító megmarad", async () => {
  const r = await findGtfsStationCandidates("Sopron", noLocal, 8, sidecarFor({
    mavgtfs: [{ stopId: "mavgtfs_M1", name: "Sopron", lat: 47.6817, lon: 16.5845 }],
    gysevgtfs: [{ stopId: "gysevgtfs_G1", name: "Sopron", lat: 47.6818, lon: 16.5847 }],
  }));
  assert.equal(r.length, 1);
  assert.equal(r[0].provider, "MAV_RAIL");
  assert.equal(r[0].id, "mavgtfs_M1");
  assert.deepEqual(r[0].alternateProviderIds, [{ provider: "GYSEV_RAIL", id: "gysevgtfs_G1" }]);
  const unified = mergeAddressAndStationResults([], r);
  assert.deepEqual(unified[0].alternateProviderIds, [{ provider: "GYSEV_RAIL", id: "gysevgtfs_G1" }]);
});

test("azonos nevű, de távoli MÁV/GYSEV megálló NEM olvad össze", async () => {
  const r = await findGtfsStationCandidates("Kemenes", noLocal, 8, sidecarFor({
    mavgtfs: [{ stopId: "mavgtfs_A", name: "Kemenes", lat: 47.0, lon: 17.0 }],
    gysevgtfs: [{ stopId: "gysevgtfs_B", name: "Kemenes", lat: 47.5, lon: 16.5 }],
  }));
  assert.equal(r.length, 2);
  assert.ok(r.every((c) => !c.alternateProviderIds));
});

test("a GYSEV sidecar-hiba nem állítja meg a MÁV találatokat", async () => {
  const fn = async (_q: string, dataset: string) => {
    if (dataset === "gysevgtfs") throw new Error("boom");
    return [{ stopId: "mavgtfs_X", name: "Győr", lat: 47.68, lon: 17.63 }];
  };
  const r = await findGtfsStationCandidates("Győr vasútállomás", noLocal, 8, fn);
  assert.equal(r.length, 1);
  assert.equal(r[0].provider, "MAV_RAIL");
});

// --- Deduplikáció: távoli, azonos nevű állomások nem tűnhetnek el ---------------------------------

test("azonos szolgáltatón belül a távoli, azonos nevű megállók külön maradnak; az azonos azonosító/közeli duplikátum egyesül", async () => {
  const r = await findGtfsStationCandidates("Templom tér", noLocal, 8, sidecarFor({
    bkkgtfs: [
      { stopId: "bkkgtfs_A", name: "Templom tér", lat: 47.50, lon: 19.00 },
      { stopId: "bkkgtfs_B", name: "Templom tér", lat: 47.60, lon: 19.20 }, // ~17 km-re: másik megálló
      { stopId: "bkkgtfs_A", name: "Templom tér", lat: 47.50, lon: 19.00 }, // ugyanaz az azonosító: duplikátum
    ],
  }));
  assert.deepEqual(r.map((c) => c.id).sort(), ["bkkgtfs_A", "bkkgtfs_B"]);
});

test("MÁV↔GYSEV azonos név, de 300 m távolság: bizonytalan azonosság -> külön találatok, mindkét azonosító látszik", async () => {
  const r = await findGtfsStationCandidates("Csorna", noLocal, 8, sidecarFor({
    mavgtfs: [{ stopId: "mavgtfs_M", name: "Csorna", lat: 47.6100, lon: 17.2500 }],
    gysevgtfs: [{ stopId: "gysevgtfs_G", name: "Csorna", lat: 47.6127, lon: 17.2500 }],
  }));
  assert.equal(r.length, 2);
  assert.deepEqual(r.map((c) => c.provider).sort(), ["GYSEV_RAIL", "MAV_RAIL"]);
  assert.ok(r.every((c) => !c.alternateProviderIds));
});

// --- A gysevgtfs hibája nem akadályozza a többi dataset keresését (VALÓDI sidecar-kliens, mockolt fetch) ---

import { beforeEach, afterEach } from "node:test";
const origFetch = globalThis.fetch;
const origEnv = { ...process.env };
beforeEach(() => {
  process.env.ACCESSIBILITY_SIDECAR_URL = "https://sidecar.invalid/accessibility";
  process.env.ACCESSIBILITY_SIDECAR_AUTH_TOKEN = "test-token";
  process.env.ACCESSIBILITY_SIDECAR_TIMEOUT_MS = "150";
});
afterEach(() => { globalThis.fetch = origFetch; process.env = { ...origEnv }; });

function okBody(dataset: string, stops: Row[]) {
  return { status: "ok", dataset, stops };
}
type GysevMode = "http404" | "http500" | "timeout" | "network" | "badjson" | "unavailable" | "not_loaded";
function mockFetch(gysev: GysevMode) {
  const asked: string[] = [];
  globalThis.fetch = (async (_url: string, init?: RequestInit) => {
    const { dataset } = JSON.parse(String(init?.body));
    asked.push(dataset);
    if (dataset === "gysevgtfs") {
      switch (gysev) {
        case "http404": return { ok: false, status: 404, json: async () => ({}) } as unknown as Response;
        case "http500": return { ok: false, status: 500, json: async () => ({}) } as unknown as Response;
        case "network": throw new TypeError("fetch failed");
        case "badjson": return { ok: true, status: 200, json: async () => { throw new SyntaxError("x"); } } as unknown as Response;
        case "unavailable": return { ok: true, status: 200, json: async () => ({ status: "unavailable", dataset }) } as unknown as Response;
        case "not_loaded": return { ok: true, status: 200, json: async () => ({ status: "ok", dataset, stops: [] }) } as unknown as Response;
        case "timeout":
          return await new Promise<Response>((_res, rej) => init?.signal?.addEventListener("abort", () => rej(new DOMException("aborted", "AbortError"))));
      }
    }
    const rows: Record<string, Row[]> = {
      mavgtfs: [{ stopId: "mavgtfs_V", name: "Vác", lat: 47.78, lon: 19.13 }],
      bkkgtfs: [{ stopId: "bkkgtfs_V", name: "Vác körút", lat: 47.51, lon: 19.07 }],
      volangtfs: [{ stopId: "volangtfs_V", name: "Vác autóbusz-állomás", lat: 47.779, lon: 19.131 }],
    };
    return { ok: true, status: 200, json: async () => okBody(dataset, rows[dataset] ?? []) } as unknown as Response;
  }) as typeof fetch;
  return asked;
}

for (const mode of ["http404", "http500", "timeout", "network", "badjson", "unavailable", "not_loaded"] as GysevMode[]) {
  test(`gysevgtfs ${mode}: a MÁV/BKK/Volán találatok megmaradnak, nincs kivétel`, async () => {
    const asked = mockFetch(mode);
    const r = await findGtfsStationCandidates("Vác", noLocal);
    assert.ok(asked.includes("gysevgtfs"), "a GYSEV datasetet is megkérdezte");
    assert.equal(asked.length, 4);
    const providers = r.map((c) => c.provider).sort();
    assert.deepEqual(providers, ["BKK", "MAV_BUS", "MAV_RAIL"]);
    assert.ok(r.every((c) => c.provider !== "GYSEV_RAIL"));
  });
}
