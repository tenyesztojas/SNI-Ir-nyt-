// MÁV–GYSEV kompatibilitás — célzott tesztek: vasút-jellegű módok, COACH/pótlóbusz, dataset-azonosítók, realtime késés.
// Mockolt/fixture-alapú; a LONG_DISTANCE valós API-válaszban igazolt, a többi mód név szerint a meglévő kódból/MOTIS interfészből való.
//   node --test __tests__/vedett-route/mav-gysev-compat.test.ts

import { test, describe } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { isBusLikeTransitMode, isRailLikeTransitMode, transitModeCategory, transitModeLabelHu } from "../../lib/vedett-route/transitModeCategories.ts";
import { resolveTransitIconType } from "../../lib/vedett-route/navigation/instructionIcon.ts";
import { buildNavigationInstructions } from "../../lib/vedett-route/navigation/instructions.ts";
import { transitOnboardQuestionText } from "../../lib/vedett-route/navigation/transitGpsLossConfirmation.ts";
import { isRailGuidedTransitMode } from "../../lib/vedett-route/navigation/transitGeometryConfidence.ts";
import { computeSensoryScore } from "../../lib/vedett-route/sensoryEngine.ts";
import { normalizePersonalizationWeights } from "../../lib/vedett-route/personalization.ts";
import { normalizeMotisTripId } from "../../lib/vedett-route/motisIdNormalization.ts";
import { mapMotisItineraryToJourney } from "../../lib/vedett-route/orchestrator.ts";
import { classifyRealtimeSubLegOutcome } from "../../lib/vedett-route/realtimeRefresh/extractUpdates.ts";
import { mergeRealtimeUpdates } from "../../lib/vedett-route/realtimeRefresh/mergeRealtimeUpdates.ts";
import { normalizeVehicleType } from "../../lib/vedett-route/communityReports/context.ts";
import type { Journey, JourneyLeg } from "../../lib/vedett-route/types.ts";

const RAILS = ["RAIL", "REGIONAL_RAIL", "REGIONAL_FAST_RAIL", "LONG_DISTANCE", "HIGHSPEED_RAIL", "NIGHT_RAIL", "SUBURBAN"];

describe("1) vasúti kategóriák és COACH / pótlóbusz", () => {
  test("besorolás: vasút-jellegű módok RAIL; BUS/COACH busz; ismeretlen OTHER (nem vasút, nem busz)", () => {
    for (const m of RAILS) { assert.equal(isRailLikeTransitMode(m), true, m); assert.equal(transitModeCategory(m), "RAIL"); assert.equal(isBusLikeTransitMode(m), false); }
    assert.equal(transitModeCategory("COACH"), "BUS");
    assert.equal(transitModeCategory("BUS"), "BUS");
    for (const m of ["XYZ", "", undefined, null, "TROLLEYBUS"]) assert.equal(transitModeCategory(m as never), "OTHER");
    assert.equal(isRailLikeTransitMode("COACH"), false, "a COACH / vonatpótló busz NEM vonat");
  });
  test("magyar megnevezés: minden vasút-mód saját magyar neve, ismeretlen nem nyers enum", () => {
    assert.equal(transitModeLabelHu("LONG_DISTANCE"), "Távolsági vonat");
    assert.equal(transitModeLabelHu("COACH"), "Távolsági busz");
    assert.equal(transitModeLabelHu("REGIONAL_RAIL"), "Regionális vonat");
    assert.equal(transitModeLabelHu("SOMETHING_NEW"), "Tömegközlekedés");
    for (const m of RAILS) assert.doesNotMatch(transitModeLabelHu(m), /[A-Z]{3,}_/);
  });
  test("ikon: vasút-módok vonat-ikon, COACH busz-ikon, ismeretlen generikus", () => {
    for (const m of RAILS) assert.equal(resolveTransitIconType(m), "transit-rail", m);
    assert.equal(resolveTransitIconType("COACH"), "transit-bus");
    assert.equal(resolveTransitIconType("MYSTERY"), "transit-generic");
  });
  test("navigációs utasítás: LONG_DISTANCE 'vonat', COACH 'busz' jármű-szóval; a BUS változatlan", () => {
    const leg = (transitMode: string, name: string): JourneyLeg => ({ mode: "TRANSIT", transitMode, routeShortName: name, fromName: "Pécs", toName: "Kaposvár", durationMinutes: 50, realtime: false });
    const titles = (m: string, n: string) => buildNavigationInstructions({ legs: [leg(m, n)] }).map((i) => `${i.title} ${i.routeName ?? ""}`).join(" | ");
    assert.match(titles("LONG_DISTANCE", "IC 123"), /IC 123 vonat/);
    assert.match(titles("HIGHSPEED_RAIL", "RJX 60"), /RJX 60 vonat/);
    assert.match(titles("COACH", "9000"), /9000 busz/);
    assert.doesNotMatch(titles("COACH", "9000"), /vonat/);
    assert.match(titles("BUS", "7"), /7 busz/);
  });
  test("GPS-vesztés megerősítő kérdés: vasút-módok 'vonaton', COACH 'buszon'", () => {
    for (const m of RAILS) assert.equal(transitOnboardQuestionText({ transitMode: m } as never).primary, "Még mindig a vonaton vagy?", m);
    assert.equal(transitOnboardQuestionText({ transitMode: "COACH" } as never).primary, "Még mindig a buszon vagy?");
  });
  test("pályavezetett geometria-bizonytalanság: vasút-módokra igaz, COACH-ra hamis", () => {
    for (const m of RAILS) assert.equal(isRailGuidedTransitMode(m), true, m);
    assert.equal(isRailGuidedTransitMode("COACH"), false);
    assert.equal(isRailGuidedTransitMode("BUS"), false);
  });
  test("közösségi jármű-típus: vasút-módok rail, COACH bus (változatlan)", () => {
    for (const m of RAILS.filter((x) => x !== "SUBURBAN")) assert.equal(normalizeVehicleType(m), "rail");
    assert.equal(normalizeVehicleType("COACH"), "bus");
  });
  test("szenzoros módváltás: vonat->vonat (LONG_DISTANCE->REGIONAL_RAIL) és BUS->COACH nem módváltás; vonat->busz az", () => {
    const tl = (transitMode: string): JourneyLeg => ({ mode: "TRANSIT", transitMode, fromName: "A", toName: "B", durationMinutes: 20, realtime: false });
    const mk = (modes: string[]): Journey => ({ totalDurationMinutes: 60, departureTime: "2026-12-01T09:00:00+01:00", arrivalTime: "2026-12-01T10:00:00+01:00", walkingMinutes: 5, waitingMinutes: 5, transfers: modes.length - 1, legs: modes.map(tl), alerts: [], realtimeAvailable: false } as unknown as Journey);
    const w = normalizePersonalizationWeights({});
    const sw = (modes: string[]) => computeSensoryScore(mk(modes), w).factors.find((f) => f.key === "modeSwitches")!.rawValue;
    assert.equal(sw(["LONG_DISTANCE", "REGIONAL_RAIL"]), 0);
    assert.equal(sw(["BUS", "COACH"]), 0);
    assert.equal(sw(["LONG_DISTANCE", "COACH"]), 1);
    assert.equal(sw(["RAIL", "BUS"]), 1);
    assert.equal(sw(["BUS", "TRAM"]), 1);
  });
  test("a leg-módot a mód határozza meg, nem a szolgáltató: COACH + MÁV (agencyName) szakasz busz marad", () => {
    const it = { duration: 3000, startTime: "2026-12-01T09:00:00+01:00", endTime: "2026-12-01T09:50:00+01:00", transfers: 0, legs: [{ mode: "COACH", agencyName: "MÁV Személyszállítási Zrt. – Helyközi busz", from: { name: "Pécs" }, to: { name: "Kaposvár" }, duration: 3000, startTime: "2026-12-01T09:00:00+01:00", endTime: "2026-12-01T09:50:00+01:00" }] };
    const j = mapMotisItineraryToJourney(it as never);
    assert.equal(j.legs[0].mode, "TRANSIT");
    assert.equal(j.legs[0].transitMode, "COACH");
    assert.equal(transitModeCategory(j.legs[0].transitMode), "BUS");
  });
  test("a UI a vasút-módoknak magyar nevet és vonat-ikont ad (forrás-ellenőrzés)", () => {
    const ui = readFileSync(join(process.cwd(), "components/vedett-utvonal/VedettUtvonalSearchForm.tsx"), "utf8");
    assert.match(ui, /transitModeLabelHu\(mode\)/);
    assert.match(ui, /isRailLikeTransitMode\(mode\)/);
  });
});

describe("2) dataset- és járatazonosítók (mavgtfs, gysevgtfs, bkkgtfs)", () => {
  const ids = ["20261129_08:12_mavgtfs_1:36685942", "20261129_09:02_gysevgtfs_1:36731436", "20261214_11:28_gysevgtfs_1:37008670", "20260911_17:08_bkkgtfs_C98050336"];
  test("a feldolgozás sosem dob; nem regisztrált (mav/gysev) dataset UNKNOWN, BKK változatlanul BKK; nincs hamis MÁV-címke a GYSEV-re", () => {
    for (const id of ids) assert.doesNotThrow(() => normalizeMotisTripId(id));
    assert.equal(normalizeMotisTripId(ids[3]).provider, "BKK");
    for (const id of ids.slice(0, 3)) assert.equal(normalizeMotisTripId(id).provider, "UNKNOWN");
  });
  test("a trip-lekérdezés URL-ben a kettőspontos azonosító sértetlenül kódolódik és visszafejthető", () => {
    for (const id of ids) {
      const q = new URLSearchParams(); q.set("tripId", id);
      assert.ok(q.toString().includes("%3A"));
      assert.equal(new URL(`https://x.test/api/v6/trip?${q}`).searchParams.get("tripId"), id);
    }
    const src = readFileSync(join(process.cwd(), "lib/vedett-route/motisClient.ts"), "utf8");
    assert.match(src, /q\.set\("tripId", params\.tripId\)/);
  });
  test("a tripId hossz-korlátja (200) bőven elég a valós azonosítókhoz; a séma nem szűri a dataset-tagre", () => {
    const sch = readFileSync(join(process.cwd(), "lib/vedett-route/realtimeRefresh/schemas.ts"), "utf8");
    assert.match(sch, /tripId: z\.string\(\)\.trim\(\)\.min\(1[^)]*\)\.max\(200\)/);
    assert.doesNotMatch(sch, /bkkgtfs|mavgtfs/);
    for (const id of ids) assert.ok(id.length < 200);
  });
});

describe("3) realtime késés (/api/v6/trip alak: startTime/scheduledStartTime Z-időkkel, intermediateStops)", () => {
  function tripResponse(tripId: string, dep: string, schedDep: string, arr: string, schedArr: string, realTime: boolean) {
    return {
      duration: 3600, startTime: dep, scheduledStartTime: schedDep, endTime: arr, scheduledEndTime: schedArr, transfers: 0,
      legs: [{
        mode: "REGIONAL_RAIL", tripId, routeId: "r1", realTime,
        from: { name: "A", stopId: "S1", departure: dep, scheduledDeparture: schedDep },
        to: { name: "C", stopId: "S3", arrival: arr, scheduledArrival: schedArr },
        intermediateStops: [{ name: "B", stopId: "S2", arrival: arr, departure: arr, scheduledArrival: schedArr, scheduledDeparture: schedDep }],
        startTime: dep, endTime: arr,
      }],
    };
  }
  const identity = (tripId: string) => ({ tripId, routeId: "r1", fromStopId: "S1", toStopId: "S3" });
  test("MÁV: 47 perc késés (Z időzóna megőrizve), egyszer számolva", () => {
    const id = "20261129_08:12_mavgtfs_1:36685942";
    const r = classifyRealtimeSubLegOutcome(tripResponse(id, "2026-11-28T17:47:00Z", "2026-11-28T17:00:00Z", "2026-11-28T18:47:00Z", "2026-11-28T18:00:00Z", true) as never, identity(id));
    assert.equal(r.reason, "UPDATED");
    assert.equal(r.update?.delayMinutes, 47);
    assert.equal(r.update?.departureTime, "2026-11-28T17:47:00Z");
    assert.equal(r.update?.scheduledDepartureTime, "2026-11-28T17:00:00Z");
    assert.equal(r.update?.realtime, true);
  });
  test("GYSEV: 9 perc késés; a merge a késést NEM adja hozzá kétszer (cseréli, nem összegzi)", () => {
    const id = "20261129_09:02_gysevgtfs_1:36731436";
    const upd = classifyRealtimeSubLegOutcome(tripResponse(id, "2026-11-28T20:15:00Z", "2026-11-28T20:06:00Z", "2026-11-28T21:15:00Z", "2026-11-28T21:06:00Z", true) as never, identity(id)).update!;
    assert.equal(upd.delayMinutes, 9);
    const journey = { legs: [{ mode: "TRANSIT", tripId: id, routeId: "r1", transitMode: "REGIONAL_RAIL", fromName: "A", toName: "C", durationMinutes: 60, realtime: true, delayMinutes: 9, departureTime: "2026-11-28T20:15:00Z", scheduledDepartureTime: "2026-11-28T20:06:00Z" }] } as unknown as Journey;
    const merged1 = mergeRealtimeUpdates(journey, [upd]);
    const merged2 = mergeRealtimeUpdates(merged1, [upd]);
    assert.equal(merged1.legs[0].delayMinutes, 9);
    assert.equal(merged2.legs[0].delayMinutes, 9);
  });
  test("hiányzó realtime adat: nincs késés-érték és nem 'pontos' (realtime=false, delay undefined)", () => {
    const id = "20261214_11:28_gysevgtfs_1:37008670";
    const trip = tripResponse(id, "2026-12-14T10:28:00Z", "2026-12-14T10:28:00Z", "2026-12-14T11:28:00Z", "2026-12-14T11:28:00Z", false);
    const r = classifyRealtimeSubLegOutcome(trip as never, identity(id));
    assert.equal(r.update?.realtime, false);
    assert.equal(r.update?.delayMinutes, undefined);
  });
});
