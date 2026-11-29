// HELYI, IZOLÁLT HTTP-SZINTŰ E2E — a valódi route handler + sémavalidáció + orchestrator + MOTIS-kliens lánc VALÓDI HTTP-n át.
//
// MI VALÓDI:   POST /api/admin/vedett-utvonal/search route handler (app/.../route.ts), journeySearchSchema, orchestrator,
//              motisClient, valódi TCP/HTTP szerver és valódi fetch kliens (valódi kliens-szétkapcsolás).
// MI MOCKOLT:  (1) a MOTIS motor egy helyi (127.0.0.1) HTTP-csonk rögzített válasszal; (2) az auth-őr anonim csonk
//              (support/stub-access.mjs); (3) a Next.js futtatókörnyezetet egy minimális Node-http adapter emulálja
//              (a request.signal a socket lezárásakor megszakad) — valódi `next dev/start` NEM fut ebben a tesztben;
//              (4) Supabase/e-mail/push/OAuth NINCS: a teszt blokkolja a nem helyi kimenő hívásokat.
// NEM böngészős teszt. Production adatbázishoz nem csatlakozik.
//   node --test __tests__/vedett-route/e2e-local-route-http.test.ts
import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import http from "node:http";
import type { AddressInfo } from "node:net";
import { register } from "node:module";

register("./support/e2e-alias-hooks.mjs", import.meta.url);

const LOCAL = "http://127.0.0.1:";
const realFetch = globalThis.fetch;
const blocked: string[] = [];
let motis: http.Server; let appServer: http.Server;
let motisUrl = ""; let appUrl = "";
let mode: "ok" | "hold" = "ok";
let planRequests = 0; let planClosedEarly = 0;
const savedEnv: Record<string, string | undefined> = {};
const ENV_KEYS = ["MOTIS_BASE_URL", "ROUTE_SERVICE_URL", "ROUTE_SERVICE_AUTH_TOKEN", "NEXT_PUBLIC_SUPABASE_URL", "SUPABASE_SERVICE_ROLE_KEY", "VEDETT_ROUTE_COMMUNITY_RANKING_ENABLED", "ACCESSIBILITY_SIDECAR_URL"] as const;

function itinerary() {
  const t = (m: number) => `2026-12-01T${String(9 + Math.floor(m / 60)).padStart(2, "0")}:${String(m % 60).padStart(2, "0")}:00+01:00`;
  return {
    duration: 1800, startTime: t(0), endTime: t(30), transfers: 0,
    legs: [
      { mode: "WALK", from: { name: "START", lat: 46.078, lon: 18.229 }, to: { name: "Pécs, autóbusz-állomás", lat: 46.0795, lon: 18.2165, stopId: "bkkgtfs_S1" }, duration: 300, distance: 400, startTime: t(0), endTime: t(5) },
      { mode: "BUS", agencyName: "Teszt Zrt.", routeShortName: "9", tripId: "20261201_09:05_bkkgtfs_T1", from: { name: "Pécs, autóbusz-állomás", lat: 46.0795, lon: 18.2165, stopId: "bkkgtfs_S1" }, to: { name: "Kaposvár, autóbusz-állomás", lat: 46.3604, lon: 17.7915, stopId: "bkkgtfs_S2" }, duration: 1200, startTime: t(5), endTime: t(25) },
      { mode: "WALK", from: { name: "Kaposvár, autóbusz-állomás", lat: 46.3604, lon: 17.7915, stopId: "bkkgtfs_S2" }, to: { name: "END", lat: 46.36, lon: 17.79 }, duration: 300, distance: 400, startTime: t(25), endTime: t(30) },
    ],
  };
}

before(async () => {
  for (const k of ENV_KEYS) savedEnv[k] = process.env[k];
  delete process.env.ROUTE_SERVICE_URL; delete process.env.ROUTE_SERVICE_AUTH_TOKEN; delete process.env.NEXT_PUBLIC_SUPABASE_URL;
  delete process.env.SUPABASE_SERVICE_ROLE_KEY; delete process.env.ACCESSIBILITY_SIDECAR_URL;
  process.env.VEDETT_ROUTE_COMMUNITY_RANKING_ENABLED = "false";

  motis = http.createServer((req, res) => {
    if (!req.url?.startsWith("/api/v6/plan")) { res.writeHead(404).end(); return; }
    planRequests++;
    if (mode === "hold") { res.on("close", () => { if (!res.writableEnded) planClosedEarly++; }); return; }
    res.writeHead(200, { "content-type": "application/json" });
    res.end(JSON.stringify({ itineraries: [itinerary()], direct: [] }));
  });
  await new Promise<void>((r) => motis.listen(0, "127.0.0.1", r));
  motisUrl = `${LOCAL}${(motis.address() as AddressInfo).port}`;
  process.env.MOTIS_BASE_URL = motisUrl;

  // Nem helyi kimenő hívás tiltása (Supabase, e-mail, push, OAuth, külső szolgáltatók ellen).
  globalThis.fetch = ((input: string | URL | Request, init?: RequestInit) => {
    const url = typeof input === "string" ? input : input instanceof URL ? input.href : input.url;
    if (!url.startsWith(LOCAL)) { blocked.push(new URL(url).host); return Promise.reject(new Error("KÜLSŐ HÁLÓZAT TILTVA (izolált E2E)")); }
    return realFetch(input as never, init);
  }) as typeof fetch;

  const { POST } = (await import("../../app/api/admin/vedett-utvonal/search/route.ts")) as { POST: (r: Request) => Promise<Response> };
  appServer = http.createServer(async (req, res) => {
    const chunks: Buffer[] = [];
    for await (const c of req) chunks.push(c as Buffer);
    const ac = new AbortController();
    res.on("close", () => { if (!res.writableEnded) ac.abort(); });
    const request = new Request(`http://127.0.0.1${req.url}`, { method: req.method, headers: { "content-type": "application/json" }, body: Buffer.concat(chunks), signal: ac.signal });
    const resp = await POST(request);
    res.writeHead(resp.status, { "content-type": "application/json" });
    res.end(await resp.text());
  });
  await new Promise<void>((r) => appServer.listen(0, "127.0.0.1", r));
  appUrl = `${LOCAL}${(appServer.address() as AddressInfo).port}`;
});

after(async () => {
  globalThis.fetch = realFetch;
  for (const k of ENV_KEYS) { if (savedEnv[k] === undefined) delete process.env[k]; else process.env[k] = savedEnv[k]; }
  await new Promise((r) => appServer.close(r)); motis.closeAllConnections?.(); await new Promise((r) => motis.close(r));
});

const body = (extra: Record<string, unknown> = {}) => JSON.stringify({
  fromCoordinates: { latitude: 46.078, longitude: 18.229 }, fromName: "Pécs",
  toCoordinates: { latitude: 46.36, longitude: 17.79 }, toName: "Kaposvár",
  departAt: new Date(Date.now() + 3600_000).toISOString(), ...extra,
});

test("E2E-1 (valódi HTTP, mockolt MOTIS): a keresés végigmegy a route -> orchestrator -> MOTIS láncon és útvonalat ad", async () => {
  mode = "ok"; planRequests = 0;
  const res = await realFetch(`${appUrl}/api/admin/vedett-utvonal/search`, { method: "POST", headers: { "content-type": "application/json" }, body: body() });
  assert.equal(res.status, 200);
  const json = (await res.json()) as { ok: boolean; journeys?: unknown[] };
  assert.equal(json.ok, true);
  assert.ok((json.journeys ?? []).length >= 1);
  assert.ok(planRequests >= 2, "legalább az alap és a metrómentes MOTIS-kérés megérkezett a csonkhoz");
});

test("E2E-2 (valódi kliens-szétkapcsolás): a megszakított keresés lezárja a MOTIS-kéréseket, és nem mérgezi a cache-t", async () => {
  mode = "hold"; planRequests = 0; planClosedEarly = 0;
  const payload = body({ departAt: new Date(Date.now() + 7200_000).toISOString() });
  const ac = new AbortController();
  const pending = realFetch(`${appUrl}/api/admin/vedett-utvonal/search`, { method: "POST", headers: { "content-type": "application/json" }, body: payload, signal: ac.signal }).catch((e) => e);
  for (let i = 0; i < 40 && planRequests < 2; i++) await new Promise((r) => setTimeout(r, 25));
  assert.ok(planRequests >= 2, "a MOTIS-csonk megkapta a kéréseket");
  ac.abort();
  assert.equal(((await pending) as Error).name, "AbortError");
  for (let i = 0; i < 60 && planClosedEarly < planRequests; i++) await new Promise((r) => setTimeout(r, 25));
  assert.equal(planClosedEarly, planRequests, "a MOTIS-kapcsolatok a kliens szétkapcsolása után azonnal lezárultak (nem várták ki az időkorlátot)");

  // Ugyanaz a kérés újra, most már válaszoló MOTIS-szal: friss eredményt kell kapnia (a megszakadt keresés nem került a cache-be).
  mode = "ok"; const before = planRequests;
  const res = await realFetch(`${appUrl}/api/admin/vedett-utvonal/search`, { method: "POST", headers: { "content-type": "application/json" }, body: payload });
  assert.equal(res.status, 200);
  assert.equal(((await res.json()) as { ok: boolean }).ok, true);
  assert.ok(planRequests > before, "a második kérés friss MOTIS-hívást indított, nem cache-elt hibát kapott");
});

test("E2E-3 (izoláció): a futás alatt egyetlen nem helyi (Supabase/e-mail/push/OAuth/külső) kimenő hívás sem sikerült, adatbázis-konfiguráció nem volt", () => {
  assert.equal(process.env.NEXT_PUBLIC_SUPABASE_URL, undefined);
  assert.equal(process.env.SUPABASE_SERVICE_ROLE_KEY, undefined);
  assert.equal(blocked.some((h) => /supabase|resend|github|google|vapid|googleapis|brevo/i.test(h)), false, `tiltott külső hívási kísérlet: ${[...new Set(blocked)].join(", ")}`);
});
