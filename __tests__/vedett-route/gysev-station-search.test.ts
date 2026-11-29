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
