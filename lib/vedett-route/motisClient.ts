// Routing Engine kliens — valós MOTIS (https://motis-project.de/) integráció,
// a VPS-en futó, HTTPS-en publikált "route service"-en KERESZTÜL.
//
// ARCHITEKTÚRA (VPS → Staging Integration Gate, 2026-09-07, lásd
// docs/vedett-route/VPS_STAGING_INTEGRATION_GATE.md):
//
//   böngésző → VédettSarok Next.js szerver/API → HTTPS route service
//            → localhost:8081 MOTIS (a VPS-en, NEM publikus port)
//
// Ez a kliens SOHA nem hívja közvetlenül a 127.0.0.1:8080/8081 portokat
// production-ben — azok szándékosan nem publikusak. Helyette a
// ROUTE_SERVICE_URL + ROUTE_SERVICE_AUTH_TOKEN env változópár alapján egy
// authentikált HTTPS hívást indít a route service felé (lásd config.ts
// getRouteServiceConfig()). Fejlesztői gépen, amikor a route service még
// nincs elérhető, a getLegacyDirectMotisBaseUrl() (MOTIS_BASE_URL env
// változó, NODE_ENV=production alatt letiltva) ad egy közvetlen,
// KIZÁRÓLAG fejlesztői fallback-et.
//
// Amíg egyik sincs beállítva, szabályos "routing_engine_unavailable" választ
// ad — sosem dob nyers exception-t, sosem generál kitalált útvonalat
// (FAIL CLOSED, lásd architektúra szabály #8 a staging gate dokumentumban).
//
// Ez a kliens KIZÁRÓLAG a hivatalos, ellenőrzött MOTIS API paramétereket
// használja (lásd MotisPlanParams a motisTypes.ts-ben) — soha nem
// találgatott/nem dokumentált paramétert.
//
// KÉT MOTIS ÚTVONAL él ebben a fájlban: fetchMotisPlan() a
// GET /api/v6/plan (transit tervezés), fetchMotisWalkingRoute() (NEARBY
// TRANSIT ACCESS BACKEND sprint, 2026-09-17) a POST /api/route (gyalogos
// street-routing, VALÓS VPS E2E teszttel bizonyított, profile:"foot"
// KISBETŰVEL — NEM keverendő a /api/v6/plan pedestrianProfile:"FOOT"
// paraméterével). MINDKETTŐ UGYANAZT a base-URL feloldást/auth-mintát
// használja (lásd resolveRouteTarget lent) — nincs duplikált konfiguráció.

import { getRouteServiceConfig, getLegacyDirectMotisBaseUrl } from "./config.ts";
import { vedettRouteLog } from "./logger.ts";
import type { MotisPlanParams, MotisPlanResponse, MotisPlanResult, MotisTripParams, MotisTripResponse, MotisTripResult } from "./motisTypes.ts";
import { isValidStreetRoutePoint, parseMotisStreetRouteResponse } from "./motisStreetRoute.ts";
import type { MotisStreetRouteResult, StreetRoutePoint } from "./motisStreetRoute.ts";

const DEFAULT_TIMEOUT_MS = 10_000;
const MAX_TIMEOUT_MS = 30_000;

type RouteTarget =
  | { mode: "route_service"; baseUrl: string; authToken: string; timeoutMs: number }
  | { mode: "legacy_direct"; baseUrl: string }
  | null;

// Melyik útvonalat használjuk: a route service (production/staging) mindig
// elsőbbséget élvez a legacy közvetlen MOTIS eléréssel szemben, ha mindkettő
// konfigurálva van (pl. egy fejlesztői gépen, ahol a .env.local mindkettőt
// tartalmazza tesztelés céljából).
function resolveRouteTarget(): RouteTarget {
  const routeService = getRouteServiceConfig();
  if (routeService) {
    return { mode: "route_service", baseUrl: routeService.baseUrl, authToken: routeService.authToken, timeoutMs: routeService.timeoutMs };
  }
  const legacyBaseUrl = getLegacyDirectMotisBaseUrl();
  if (legacyBaseUrl) {
    return { mode: "legacy_direct", baseUrl: legacyBaseUrl };
  }
  return null;
}

function buildQuery(params: MotisPlanParams): URLSearchParams {
  const q = new URLSearchParams();
  q.set("fromPlace", params.fromPlace);
  q.set("toPlace", params.toPlace);
  if (params.time) q.set("time", params.time);
  if (params.arriveBy !== undefined) q.set("arriveBy", String(params.arriveBy));
  if (params.numItineraries !== undefined) q.set("numItineraries", String(params.numItineraries));
  if (params.maxItineraries !== undefined) q.set("maxItineraries", String(params.maxItineraries));
  if (params.maxTransfers !== undefined) q.set("maxTransfers", String(params.maxTransfers));
  if (params.transitModes && params.transitModes.length > 0) {
    for (const m of params.transitModes) q.append("transitModes", m);
  }
  if (params.searchWindow !== undefined) q.set("searchWindow", String(params.searchWindow));
  if (params.algorithm) q.set("algorithm", params.algorithm);
  if (params.timeout !== undefined) q.set("timeout", String(params.timeout));
  // MOTIS LAST-MILE OFFSET FALLBACK (2026-09-11) — KIZÁRÓLAG az
  // orchestrator.ts egyetlen, kontrollált fallback-hívása állítja be (lásd
  // motisTypes.ts MotisPlanParams.radius kommentje); a normál/elsődleges
  // kérésben SOHA nincs jelen.
  if (params.radius !== undefined) q.set("radius", String(params.radius));
  // ADAPTÍV GYALOGLÁSI FALLBACK — lásd motisTypes.ts; csak a fallback-kérésben van jelen.
  if (params.maxPreTransitTime !== undefined) q.set("maxPreTransitTime", String(params.maxPreTransitTime));
  if (params.maxPostTransitTime !== undefined) q.set("maxPostTransitTime", String(params.maxPostTransitTime));
  // AKADÁLYMENTES / LÉPCSŐMENTES MVP (2026-09-11, Task C2) — VPS runtime-
  // teszttel bizonyított paraméterek (lásd motisTypes.ts MotisPlanParams
  // kommentje) — KIZÁRÓLAG akkor jelennek meg, ha az orchestrator.ts
  // ténylegesen beállítja őket (stepFreeRequired=true esetén). Normál
  // kérésben egyik sem szerepel, mert a params objektumban sincs jelen.
  if (params.pedestrianProfile !== undefined) q.set("pedestrianProfile", params.pedestrianProfile);
  if (params.useRoutedTransfers !== undefined) q.set("useRoutedTransfers", String(params.useRoutedTransfers));
  if (params.timetableView !== undefined) q.set("timetableView", String(params.timetableView));
  // MOL BUBI FRONTEND/ROUTING INTEGRÁCIÓ, PHASE 1 (2026-09-13) — VPS
  // staging-en bizonyított paraméterek (lásd motisTypes.ts MotisPlanParams
  // kommentje) — KIZÁRÓLAG akkor jelennek meg, ha az orchestrator.ts
  // ténylegesen beállítja őket (request.molBubiEnabled === true esetén).
  // Normál kérésben egyik sem szerepel, mert a params objektumban sincs
  // jelen — ugyanaz a "csak akkor .append, ha ténylegesen adott" mintázat,
  // mint a fenti transitModes-nál.
  if (params.preTransitModes && params.preTransitModes.length > 0) {
    for (const m of params.preTransitModes) q.append("preTransitModes", m);
  }
  if (params.preTransitRentalProviders && params.preTransitRentalProviders.length > 0) {
    for (const p of params.preTransitRentalProviders) q.append("preTransitRentalProviders", p);
  }
  if (params.preTransitRentalFormFactors && params.preTransitRentalFormFactors.length > 0) {
    for (const f of params.preTransitRentalFormFactors) q.append("preTransitRentalFormFactors", f);
  }
  if (params.preTransitRentalPropulsionTypes && params.preTransitRentalPropulsionTypes.length > 0) {
    for (const p of params.preTransitRentalPropulsionTypes) q.append("preTransitRentalPropulsionTypes", p);
  }
  return q;
}

// SOHA ne kerüljön a route service auth token vagy a teljes Authorization
// fejléc a logba — lásd logger.ts redact()-je is véd erre, de itt sem adjuk
// át magát a headert, csak azt, hogy volt-e egyáltalán auth hiba.
function buildHeaders(target: Extract<RouteTarget, { mode: "route_service" }>): HeadersInit {
  return {
    Authorization: `Bearer ${target.authToken}`,
    Accept: "application/json",
  };
}

interface FetchOutcome {
  ok: boolean;
  status?: number;
  json?: unknown;
  parseError?: boolean;
  networkError?: boolean;
  timeoutError?: boolean;
  aborted?: boolean;
}

async function performFetch(
  url: string,
  headers: HeadersInit | undefined,
  timeoutMs: number,
  // NEARBY TRANSIT ACCESS BACKEND sprint (2026-09-17, street routing) —
  // OPCIONÁLIS method/body, alapértelmezetten GET és body nélkül (a
  // MEGLÉVŐ /api/v6/plan hívás viselkedése BYTE-RA változatlan marad,
  // mert az továbbra is a 3-paraméteres alakban hívja ezt a függvényt).
  // A POST /api/route (fetchMotisWalkingRoute) hívja meg method/body-val.
  method: "GET" | "POST" = "GET",
  body?: string,
  // Opcionális hívói megszakító jel (kliens-megszakítás); nélküle a viselkedés változatlan.
  abortSignal?: AbortSignal
): Promise<FetchOutcome> {
  if (abortSignal?.aborted) return { ok: false, aborted: true };
  try {
    const timeoutSignal = AbortSignal.timeout(Math.min(timeoutMs, MAX_TIMEOUT_MS));
    const res = await fetch(url, {
      method,
      headers,
      body,
      signal: abortSignal ? AbortSignal.any([timeoutSignal, abortSignal]) : timeoutSignal,
      cache: "no-store",
    });

    if (!res.ok) {
      return { ok: false, status: res.status };
    }

    try {
      const json = await res.json();
      return { ok: true, status: res.status, json };
    } catch {
      // Malformed upstream response — HTTP 200, de nem valid JSON.
      return { ok: false, status: res.status, parseError: true };
    }
  } catch (err) {
    if (abortSignal?.aborted) return { ok: false, aborted: true };
    const isTimeout = err instanceof Error && err.name === "TimeoutError";
    if (isTimeout) return { ok: false, timeoutError: true };
    return { ok: false, networkError: true };
  }
}

// Retry/fallback stratégia (B) pont, staging gate spec): EGYETLEN retry,
// KIZÁRÓLAG hálózati szintű hibán (kapcsolat elutasítva, DNS hiba, stb.) —
// SOHA nem retry-olunk időtúllépésen (az csak duplázná a válaszidőt a
// felhasználó felé) és SOHA nem retry-olunk HTTP hibaválaszon (4xx/5xx —
// azt a route service/MOTIS szándékosan adta vissza, egy azonnali
// ismétlés nem valószínű, hogy mást eredményezne). A retry előtt rövid,
// fix 250 ms várakozás — nem exponenciális backoff, mert csak egy próbáról
// van szó egy már amúgy is szűk (max 25 mp-es Vercel function) időkereten
// belül.
async function fetchWithSingleRetryOnNetworkError(
  url: string,
  headers: HeadersInit | undefined,
  timeoutMs: number,
  method: "GET" | "POST" = "GET",
  body?: string,
  // ADAPTÍV GYALOGLÁSI FALLBACK — opcionális KEMÉNY teljes határidő (ms): az első kísérlet, a 250 ms várakozás és a retry
  // együtt SEM léphetik túl. Nélküle (minden más hívó) a viselkedés változatlan.
  totalDeadlineMs?: number,
  abortSignal?: AbortSignal
): Promise<FetchOutcome> {
  const startedAt = Date.now();
  const first = await performFetch(url, headers, totalDeadlineMs !== undefined ? Math.min(timeoutMs, totalDeadlineMs) : timeoutMs, method, body, abortSignal);
  if (!first.networkError || first.aborted || abortSignal?.aborted) return first;
  let retryTimeoutMs = timeoutMs;
  if (totalDeadlineMs !== undefined) {
    retryTimeoutMs = Math.min(timeoutMs, totalDeadlineMs - (Date.now() - startedAt) - 250);
    if (retryTimeoutMs < 500) return first; // nincs elég keret: nincs retry
  }
  await new Promise((resolve) => setTimeout(resolve, 250));
  if (abortSignal?.aborted) return { ok: false, aborted: true };
  return performFetch(url, headers, retryTimeoutMs, method, body, abortSignal);
}

export async function fetchMotisPlan(params: MotisPlanParams): Promise<MotisPlanResult> {
  const target = resolveRouteTarget();

  if (!target) {
    vedettRouteLog("routing_engine_unavailable", "warn", { reason: "route_service_not_configured" });
    return {
      ok: false,
      reason: "routing_engine_unavailable",
      message: "Az útvonaltervezés átmenetileg nem érhető el.",
    };
  }

  const query = buildQuery(params).toString();
  const url = `${target.baseUrl}/api/v6/plan?${query}`;
  const timeoutMs = params.timeout !== undefined ? params.timeout * 1000 : DEFAULT_TIMEOUT_MS;
  const headers = target.mode === "route_service" ? buildHeaders(target) : undefined;

  const outcome =
    target.mode === "route_service"
      ? await fetchWithSingleRetryOnNetworkError(url, headers, timeoutMs, "GET", undefined, params.totalDeadlineMs, params.signal)
      : await performFetch(url, headers, timeoutMs, "GET", undefined, params.signal);

  if (outcome.aborted) {
    // Kliens-megszakítás: nem infrastruktúra-hiba, nem cache-elhető eredmény (a hívó az abort jelet maga is ellenőrzi).
    vedettRouteLog("routing_engine_unavailable", "info", { mode: target.mode, reason: "client_aborted" });
    return { ok: false, reason: "routing_engine_unavailable", message: "Az útvonaltervezés átmenetileg nem érhető el." };
  }

  if (outcome.timeoutError) {
    vedettRouteLog("timeout", "error", { mode: target.mode });
    return {
      ok: false,
      reason: "timeout",
      message: "Az útvonaltervezés átmenetileg nem érhető el.",
    };
  }

  if (outcome.networkError) {
    vedettRouteLog("routing_engine_unavailable", "error", { mode: target.mode, reason: "network_error" });
    return {
      ok: false,
      reason: "routing_engine_unavailable",
      message: "Az útvonaltervezés átmenetileg nem érhető el.",
    };
  }

  if (outcome.parseError) {
    vedettRouteLog("malformed_response", "error", { mode: target.mode, status: outcome.status });
    return {
      ok: false,
      reason: "routing_error",
      status: outcome.status,
      message: "A routing motor hibás választ adott.",
    };
  }

  if (!outcome.ok) {
    // Auth hiba (401/403) KÜLÖN logolva, hogy a route service auth
    // token esetleges lejárata/rossz konfigurációja azonnal látszódjon a
    // szerver logban — de a felhasználó felé ugyanaz az általános üzenet
    // megy, hogy semmilyen infrastrukturális részlet ne szivárogjon ki.
    if (outcome.status === 401 || outcome.status === 403) {
      vedettRouteLog("routing_error", "error", { mode: target.mode, status: outcome.status, reason: "route_service_auth_failed" });
    } else {
      vedettRouteLog("routing_error", "error", { mode: target.mode, status: outcome.status });
    }
    return {
      ok: false,
      reason: "routing_error",
      status: outcome.status,
      message: "A routing motor hibát adott vissza.",
    };
  }

  // HTTP 200, de szerkezetileg érvénytelen /plan válasz: az `itineraries` hiányzik, null vagy nem tömb (a `direct`, ha
  // jelen van, szintén tömb kell legyen). Kontrollált routing_error — a hívó (orchestrator) ilyenkor nem indít fallbacket.
  if (!isValidPlanShape(outcome.json)) {
    vedettRouteLog("malformed_response", "error", { mode: target.mode, status: outcome.status, reason: "invalid_plan_shape" });
    return { ok: false, reason: "routing_error", status: outcome.status, message: "A routing motor hibás választ adott." };
  }
  return { ok: true, data: outcome.json as MotisPlanResponse };
}

export function isValidPlanShape(json: unknown): boolean {
  if (!json || typeof json !== "object" || Array.isArray(json)) return false;
  const o = json as { itineraries?: unknown; direct?: unknown };
  if (!Array.isArray(o.itineraries)) return false;
  if (o.direct !== undefined && !Array.isArray(o.direct)) return false;
  return true;
}

// SPRINT 9 (DIRECT TRIP REALTIME LOOKUP, 2026-09-23) — GET /api/v6/trip
// kliens: EGY, MÁR AZONOSÍTOTT fizikai trip élő realtime állapotát kérdezi le
// tripId szerint — NEM egy /api/v6/plan route-tervezési kérés. Ugyanazt a
// base-URL feloldást (resolveRouteTarget: route service elsőbbséggel,
// legacy direct fejlesztői fallback), auth-fejléc-mintát és egyetlen-retry-
// hálózati-hibán stratégiát használja, mint fetchMotisPlan() fent — NINCS
// duplikált MOTIS config/base-URL logika. Szerver-oldali KIZÁRÓLAG,
// ugyanúgy mint fetchMotisPlan() és fetchMotisWalkingRoute() — a böngésző
// SOHA nem hívja közvetlenül a MOTIS-t.
//
// A tripId-t VÁLTOZATLANUL, átalakítás/rövidítés/kiegészítés NÉLKÜL adjuk
// tovább (lásd motisTypes.ts MotisTripParams kommentje) — SOHA nem
// "javítjuk ki"/egészítjük ki a formátumot itt, mert az egy kitalált/
// bizonytalan identitás-transzformáció lenne.
function buildTripQuery(params: MotisTripParams): URLSearchParams {
  const q = new URLSearchParams();
  q.set("tripId", params.tripId);
  return q;
}

export async function fetchMotisTrip(params: MotisTripParams): Promise<MotisTripResult> {
  const target = resolveRouteTarget();

  if (!target) {
    vedettRouteLog("routing_engine_unavailable", "warn", { reason: "route_service_not_configured", api: "trip" });
    return {
      ok: false,
      reason: "routing_engine_unavailable",
      message: "A realtime trip-lekérdezés átmenetileg nem érhető el.",
    };
  }

  const query = buildTripQuery(params).toString();
  const url = `${target.baseUrl}/api/v6/trip?${query}`;
  const timeoutMs = DEFAULT_TIMEOUT_MS;
  const headers = target.mode === "route_service" ? buildHeaders(target) : undefined;

  const outcome =
    target.mode === "route_service"
      ? await fetchWithSingleRetryOnNetworkError(url, headers, timeoutMs)
      : await performFetch(url, headers, timeoutMs);

  if (outcome.timeoutError) {
    vedettRouteLog("timeout", "error", { mode: target.mode, api: "trip" });
    return {
      ok: false,
      reason: "timeout",
      message: "A realtime trip-lekérdezés átmenetileg nem érhető el.",
    };
  }

  if (outcome.networkError) {
    vedettRouteLog("routing_engine_unavailable", "error", { mode: target.mode, reason: "network_error", api: "trip" });
    return {
      ok: false,
      reason: "routing_engine_unavailable",
      message: "A realtime trip-lekérdezés átmenetileg nem érhető el.",
    };
  }

  if (outcome.parseError) {
    vedettRouteLog("malformed_response", "error", { mode: target.mode, status: outcome.status, api: "trip" });
    return {
      ok: false,
      reason: "routing_error",
      status: outcome.status,
      message: "A MOTIS trip-válasz hibás alakú.",
    };
  }

  if (!outcome.ok) {
    if (outcome.status === 404 || outcome.status === 400) {
      // Ismeretlen/érvénytelen tripId (pl. a user élő VPS-tesztjében
      // megfigyelt "invalid tripId tag" egy rövid/rossz formátumú
      // tripId-re) — SOHA nem kezeljük hibáként a felhasználó felé, a
      // hívó (route.ts) csendes no-op-ra futtatja.
      vedettRouteLog("routing_error", "warn", { mode: target.mode, status: outcome.status, api: "trip", reason: "trip_not_found_or_invalid" });
      return {
        ok: false,
        reason: "not_found",
        status: outcome.status,
        message: "A trip nem található.",
      };
    }
    if (outcome.status === 401 || outcome.status === 403) {
      vedettRouteLog("routing_error", "error", { mode: target.mode, status: outcome.status, reason: "route_service_auth_failed", api: "trip" });
    } else {
      vedettRouteLog("routing_error", "error", { mode: target.mode, status: outcome.status, api: "trip" });
    }
    return {
      ok: false,
      reason: "routing_error",
      status: outcome.status,
      message: "A MOTIS trip-lekérdezés hibát adott vissza.",
    };
  }

  return { ok: true, data: outcome.json as MotisTripResponse };
}

// NEARBY TRANSIT ACCESS BACKEND sprint (2026-09-17, folytatás) — MOTIS
// street/walking routing kliens.
//
// KIZÁRÓLAG a MÁR bizonyított POST /api/route végpontot hívja
// (profil/direction FIX "foot"/"forward", lásd motisStreetRoute.ts
// fejléce) — UGYANAZT a base-URL feloldást (resolveRouteTarget: route
// service elsőbbséggel, legacy direct fejlesztői fallback), auth-fejléc-
// mintát és egyetlen-retry-hálózati-hibán stratégiát használja, mint
// fetchMotisPlan() fent — NINCS duplikált MOTIS config/base-URL logika,
// NINCS új env változó.
//
// SZIGORÚAN IZOLÁLT (spec): ezt a függvényt ebben a sprintben SEHOL nem
// hívja az orchestrator.ts route-search flow-ja, és NEM kombinálódik a
// Nearby Stop Discovery réteggel (lookupNearbyStops()) — kizárólag
// önállóan tesztelt, jövőbeli bekötésre előkészített kliens-képesség.
function buildStreetRouteHeaders(target: Exclude<RouteTarget, null>): HeadersInit {
  if (target.mode === "route_service") {
    return { ...buildHeaders(target), "Content-Type": "application/json" };
  }
  return { "Content-Type": "application/json" };
}

export async function fetchMotisWalkingRoute(start: StreetRoutePoint, destination: StreetRoutePoint): Promise<MotisStreetRouteResult> {
  // Spec 5. pont: érvénytelen bemenetre SOSEM megy ki MOTIS kérés.
  if (!isValidStreetRoutePoint(start) || !isValidStreetRoutePoint(destination)) {
    return {
      ok: false,
      reason: "invalid_input",
      message: "A gyalogos útvonal-kéréshez érvénytelen start/destination koordináta érkezett.",
    };
  }

  const target = resolveRouteTarget();
  if (!target) {
    vedettRouteLog("routing_engine_unavailable", "warn", { reason: "route_service_not_configured", api: "street_route" });
    return {
      ok: false,
      reason: "routing_engine_unavailable",
      message: "A gyalogos útvonaltervezés átmenetileg nem érhető el.",
    };
  }

  const url = `${target.baseUrl}/api/route`;
  const body = JSON.stringify({ start, destination, profile: "foot", direction: "forward" });
  const headers = buildStreetRouteHeaders(target);
  const timeoutMs = DEFAULT_TIMEOUT_MS;

  const outcome =
    target.mode === "route_service"
      ? await fetchWithSingleRetryOnNetworkError(url, headers, timeoutMs, "POST", body)
      : await performFetch(url, headers, timeoutMs, "POST", body);

  if (outcome.timeoutError) {
    vedettRouteLog("timeout", "error", { mode: target.mode, api: "street_route" });
    return {
      ok: false,
      reason: "timeout",
      message: "A gyalogos útvonaltervezés átmenetileg nem érhető el.",
    };
  }

  if (outcome.networkError) {
    vedettRouteLog("routing_engine_unavailable", "error", { mode: target.mode, reason: "network_error", api: "street_route" });
    return {
      ok: false,
      reason: "routing_engine_unavailable",
      message: "A gyalogos útvonaltervezés átmenetileg nem érhető el.",
    };
  }

  if (outcome.parseError) {
    vedettRouteLog("malformed_response", "error", { mode: target.mode, status: outcome.status, api: "street_route" });
    return {
      ok: false,
      reason: "routing_error",
      status: outcome.status,
      message: "A gyalogos útvonal-routing hibás választ adott.",
    };
  }

  if (!outcome.ok) {
    if (outcome.status === 401 || outcome.status === 403) {
      vedettRouteLog("routing_error", "error", { mode: target.mode, status: outcome.status, reason: "route_service_auth_failed", api: "street_route" });
    } else {
      vedettRouteLog("routing_error", "error", { mode: target.mode, status: outcome.status, api: "street_route" });
    }
    return {
      ok: false,
      reason: "routing_error",
      status: outcome.status,
      message: "A gyalogos útvonal-routing hibát adott vissza.",
    };
  }

  // A HTTP réteg sikeres — de a MOTIS válasz ALAKJÁT ("ne bízz vakon a
  // JSON-ban", spec 4. pont) itt runtime validáljuk, mielőtt bármi
  // hívó felé kiadnánk.
  const parsed = parseMotisStreetRouteResponse(outcome.json);
  if ("error" in parsed) {
    vedettRouteLog("malformed_response", "error", { mode: target.mode, api: "street_route", parseError: parsed.error });
    return {
      ok: false,
      reason: "routing_error",
      status: outcome.status,
      message: "A gyalogos útvonal-válasz hibás alakú.",
    };
  }

  return { ok: true, data: parsed };
}
