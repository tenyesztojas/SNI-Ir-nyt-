// POST /api/admin/vedett-utvonal/search
//
// Admin ÉS feature flag védett (requireVedettRouteAccess). Bemenet: from/to
// cím vagy koordináta + indulási időpont + opcionális személyre szabási
// súlyok. Geokódolás után a Védett Route Orchestratoron (lásd
// lib/vedett-route/orchestrator.ts) keresztül valós MOTIS lekérdezéseket
// futtat, rangsorol, és Sensory Engine V1 pontszámmal tér vissza.
//
// FONTOS: amíg a MOTIS instance nincs elérhető, ez a végpont
// { ok: false, reason: "routing_engine_unavailable" }-t ad vissza. Sosem
// generálunk kitalált/AI-becsült útvonalat.

import { NextResponse } from "next/server";
import { requireVedettRoutePublicRead } from "@/lib/vedett-route/access";
import { journeySearchSchema } from "@/lib/vedett-route/schemas";
import { geocodeAddress, isAmbiguousGeocodeResult, type GeocodeResult } from "@/lib/vedett-route/geocode";
import { searchVedettRoutes } from "@/lib/vedett-route/orchestrator";
import { createServerCommunityLoadProvider } from "@/lib/vedett-route/communityReports/communityLoadBatch";
import { buildRouteCacheKey, getCached, setCached } from "@/lib/vedett-route/routeCache";
import { isAdaptiveWalkFallbackEnabled } from "@/lib/vedett-route/adaptiveWalkFallback";
import type { OrchestratedSearchResult } from "@/lib/vedett-route/types";
import type { OrchestratorErrorResult } from "@/lib/vedett-route/orchestrator";
import { vedettRouteLog } from "@/lib/vedett-route/logger";
import { isBoardingGuidanceEnabled } from "@/lib/vedett-route/navigation/boardingPosition";
import { getServerStationInfrastructureProvider } from "@/lib/vedett-route/stationInfrastructure/provider";
import { resolveManualFieldOrStation } from "@/lib/vedett-route/stationNameSearch";
import { getAccessibilityIndex } from "@/lib/vedett-route/providers/staticFileProvider";

// TELJES KÉRÉS IDŐKERET: normál keresés (route-service timeout + 1 hálózati retry) + last-mile/adaptív fallback (<= 20 s a keresés
// kezdetétől, lásd adaptiveWalkFallback.ts ADAPTIVE_WALK_REQUEST_BUDGET_MS) + akadálymentességi sidecar (<= 8 s). A függvény
// platform-időkorlátját ehhez igazítjuk, hogy a fallback ne a Vercel alapértelmezett limitjén szakadjon meg.
export const maxDuration = 30;

export async function POST(request: Request) {
  const auth = await requireVedettRoutePublicRead(request, { label: "search", limit: 20, windowMs: 60_000 });
  if (!auth.ok) return auth.response;

  const body = await request.json().catch(() => null);
  const parsed = journeySearchSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json(
      { ok: false, reason: "invalid_request", message: parsed.error.errors[0]?.message ?? "Érvénytelen kérés." },
      { status: 400 }
    );
  }

  const { from, fromCoordinates, fromName, to, toCoordinates, toName, weights, stepFreeRequired, molBubiEnabled, bikePropulsion } = parsed.data;
  const departAt = parsed.data.departAt ?? new Date().toISOString();
  // ARRIVE-BY TERVEZÉS (2026-09-24) — lásd types.ts JourneySearchRequest.
  // timeMode kommentje. Hiányzó/undefined esetén "DEPART_AT" — ez a
  // JELENLEGI, VÁLTOZATLAN viselkedés, BYTE-RA kompatibilis a timeMode
  // nélküli (régi) kérésekkel. UGYANAZ az "?? alapérték" mintázat, mint a
  // lenti stepFree/molBubi mezőknél.
  const timeMode = parsed.data.timeMode ?? "DEPART_AT";

  // Múltbeli időpont ellenőrzése (31. pont: routing tesztek). ARRIVE_BY
  // esetén a `departAt` az érkezési HATÁRIDŐT jelenti — egy múltbeli
  // határidő ugyanúgy értelmetlen (nem lehet a múltban megérkezni), ezért
  // UGYANAZ a numerikus feltétel véd mindkét módban, csak a felhasználónak
  // mutatott üzenet mód-specifikus.
  if (new Date(departAt).getTime() < Date.now() - 60_000) {
    return NextResponse.json(
      {
        ok: false,
        reason: "invalid_request",
        message:
          timeMode === "ARRIVE_BY"
            ? "Az érkezési időpont nem lehet a múltban."
            : "Az indulási időpont nem lehet a múltban.",
      },
      { status: 400 }
    );
  }

  // „Aktuális helyzetem" mint indulási pont (UX módosítás, 2026-09-09),
  // TASK B — ha a kliens STRUKTURÁLT fromCoordinates-t küldött (a
  // felhasználó a böngésző GPS-ét választotta indulási pontnak), a
  // geocodeAddress()-t EZ A MEZŐ TELJESEN KIHAGYJA — nincs Nominatim-hívás
  // egy "Aktuális helyzetem"-féle string miatt, és nincs "hely nem
  // található" hiba sem, hiszen a koordináta már eleve validált (zod
  // latitudeSchema/longitudeSchema, lásd schemas.ts). A "Jelenlegi hely"
  // egy statikus, nem geokódolt megjelenítési név — SOSEM kerül vissza
  // Nominatim-lekérdezésbe.
  // Védett Hely „Navigálj oda" integráció (2026-09-09) — a `from`/
  // fromCoordinates mintájával teljesen szimmetrikusan: ha a kliens
  // STRUKTURÁLT toCoordinates-t küldött (a felhasználó egy már ismert
  // VédettSarok Védett Helyet választott úti célnak), a geocodeAddress()-t
  // ez a mező is TELJESEN KIHAGYJA — a hely koordinátája már ismert és
  // megbízható, nincs szükség (és nem is volna helyes) egy pontatlanabb
  // eredményt is adó Nominatim-lekérdezésre. `toName` egy tisztán
  // megjelenítési célú label (a Védett Hely neve); hiányában egy semleges
  // alapértelmezés jelenik meg.
  // GEOCODING HARDENING (2026-09-10, "Alacskai út 63" audit) — a
  // fromCoordinates/toCoordinates ág (GPS "Aktuális helyzetem", illetve a
  // Védett Hely "Navigálj oda" KNOWN_PLACE koordinátája, MOSTANTÓL a
  // térképen kijelölt célpont is, lásd VedettUtvonalMap.tsx/
  // VedettUtvonalSearchForm.tsx) mindig MEGBÍZHATÓ, MÁR ISMERT koordináta —
  // ezt explicit `quality: "EXACT"`-ként jelöljük, hogy a lenti egységes
  // minőség-ellenőrzés helyesen SOHA ne akassza meg ezeket az ágakat.
  // GEOCODING KORREKCIÓ (2026-09-11, C4.1, "origin map picker label" pont)
  // — a `fromCoordinates` ág (CURRENT_LOCATION GPS, MOSTANTÓL a térképen
  // kijelölt/jelölt-listából választott induló pont is) UGYANAZT a
  // `toName`-mintát követi, mint a `toCoordinates` ág: opcionális,
  // KIZÁRÓLAG megjelenítési célú `fromName`. Hiányában (a régi,
  // VÁLTOZATLAN CURRENT_LOCATION eset) a statikus "Jelenlegi hely" marad —
  // ez SOHA nem jelenhet meg egy MAP_PICKED/jelölt-választás eredményeként,
  // mert a kliens ilyenkor MINDIG küld fromName-et (lásd
  // VedettUtvonalSearchForm.tsx originFields).
  // SUBMIT-PATH ÁLLOMÁS-FELOLDÁS (2026-09-24, split city+place mezős
  // autocomplete-választás nélküli submit production hiba javítása —
  // lásd lib/vedett-route/stationNameSearch.ts
  // resolveManualFieldOrStation() fejléce a teljes root cause-hoz). A
  // korábbi (autocomplete) sprint a GTFS állomás-keresést kizárólag a
  // /address-search végpontra kötötte be — ez a végpont (a TÉNYLEGES
  // routing-submit) MANUAL from/to string mezőket eddig KÖZVETLENÜL a
  // geocodeAddress()-nek (Nominatim) adta, ami NEM ismeri a GTFS
  // stop-adatot. A resolveManualFieldOrStation() a MÁR MEGLÉVŐ, az
  // autocomplete által is használt GTFS-illesztő logikát kapcsolja a
  // geocodeAddress() ELÉ, KIZÁRÓLAG ha a szövegben van felismert
  // állomás/megálló szinonima-szó — egy sima cím-keresés (szinonima
  // nélkül) SOSEM éri el ezt az ágat. Origin ÉS destination oldalon
  // UGYANEZT a függvényt hívja a lenti Promise.all — nincs
  // település- vagy útvonal-specifikus külön logika.
  const [fromGeo, toGeo] = await Promise.all([
    fromCoordinates
      ? Promise.resolve({ name: fromName ?? "Jelenlegi hely", lat: fromCoordinates.latitude, lon: fromCoordinates.longitude, quality: "EXACT" as const } as GeocodeResult)
      : resolveManualFieldOrStation(from as string, getAccessibilityIndex, geocodeAddress),
    toCoordinates
      ? Promise.resolve({ name: toName ?? "Kiválasztott cél", lat: toCoordinates.latitude, lon: toCoordinates.longitude, quality: "EXACT" as const } as GeocodeResult)
      : resolveManualFieldOrStation(to as string, getAccessibilityIndex, geocodeAddress),
  ]);

  // ADDRESS_NOT_FOUND — nincs ELFOGADHATÓ Nominatim-találat SEMMILYEN
  // próbált lekérdezésre (lásd geocode.ts geocodeAddress() fallback-lánca).
  // KÜLÖN reason/szöveg a routing-specifikus "no_route_found"-tól (10.
  // pont) — ez sose mosódhat össze azzal.
  if (!fromGeo || !toGeo) {
    return NextResponse.json(
      {
        ok: false,
        reason: "address_not_found",
        field: !fromGeo ? "from" : "to",
        message: "Nem találtuk ezt a címet.",
      },
      { status: 400 }
    );
  }

  // ADDRESS_AMBIGUOUS (2026-09-11, C4.1) — a geokódolás TÖBB, egymáshoz
  // közeli pontszámú nevesített hely-jelöltet talált (lásd geocode.ts
  // classifyNamedPlaceCandidates) — ez KORÁBBAN egyszerűen NOT_FOUND-ra
  // esett volna vissza. Ez EGY KÜLÖN, a NOT_FOUND/APPROXIMATE-től
  // elkülönített hibaállapot, a jelölt-listával együtt — a kliens ebből
  // épít egy kis választólistát (mindkét mezőn szimmetrikusan). A
  // `candidates` mező KIZÁRÓLAG a minimális GeocodePlaceCandidate alakot
  // tartalmazza (displayName/lat/lon/secondary) — SOHA nem nyers Nominatim
  // objektumot. Ez a check SZÁNDÉKOSAN két KÜLÖN if-ággal fut (nem egy
  // `||`-lel összevont feltétellel), hogy a TypeScript control-flow
  // elemzése helyesen szűkítse (narrow-olja) fromGeo/toGeo típusát a lenti
  // `.quality` hozzáféréshez.
  if (isAmbiguousGeocodeResult(fromGeo)) {
    return NextResponse.json(
      {
        ok: false,
        reason: "address_ambiguous",
        field: "from" as const,
        message: "Több találat is lehetséges — válassz a listából.",
        candidates: fromGeo.candidates,
      },
      { status: 400 }
    );
  }
  if (isAmbiguousGeocodeResult(toGeo)) {
    return NextResponse.json(
      {
        ok: false,
        reason: "address_ambiguous",
        field: "to" as const,
        message: "Több találat is lehetséges — válassz a listából.",
        candidates: toGeo.candidates,
      },
      { status: 400 }
    );
  }

  // HOUSE_NUMBER_NOT_RESOLVED (2026-09-12) — a felhasználó EXPLICIT házszámot
  // adott meg, a Nominatim az utcát megtalálta, de a pontos házszámot nem
  // tudta feloldani (bizonyított produkciós esetek: Bakonynána Alkotmány u. 15,
  // Balatonszepezd Petőfi u. 33). Ez KÜLÖN állapot az általános
  // address_approximate-től: a kliens UI nem a térképes kijelölőt mutatja,
  // hanem egy inline figyelmeztetőkártyát két gombbal:
  //   [ Az utca közelítő helyével tervezek ] — koordináta elfogadása + re-routing
  //   [ Módosítom a címet ]                 — hibaállapot törlése
  // BIZTONSÁGI SZABÁLYOK:
  //   - Az explicit city MINDIG hard constraint maradt a geocodeAddress()-ban
  //   - A Budapest kerület constraint érintetlen
  //   - A postal-relaxed fallback (FÁZIS B) érintetlen
  //   - Routing SOHA nem indul automatikusan — kizárólag explicit UI megerősítés után
  // Ez a check TypeScript control-flow szempontjából MEGELŐZI az általános
  // address_approximate ellenőrzést — az ambiguity guard-ok (fent) után
  // fromGeo/toGeo már GeocodeResult-ra van szűkítve, a .houseNumberNotResolved
  // mező közvetlenül elérhető.
  if (fromGeo.houseNumberNotResolved || toGeo.houseNumberNotResolved) {
    const field: "from" | "to" = fromGeo.houseNumberNotResolved ? "from" : "to";
    const geo = field === "from" ? fromGeo : toGeo;
    return NextResponse.json(
      {
        ok: false,
        reason: "house_number_not_resolved",
        field,
        message: "A pontos házszámot nem tudtuk azonosítani, de az utcát megtaláltuk.",
        resolvedStreet: geo.resolvedStreet,
        resolvedCity: geo.resolvedCity,
        approximateLocation: { name: geo.name, lat: geo.lat, lon: geo.lon },
      },
      { status: 400 }
    );
  }

  // ADDRESS_APPROXIMATE — a település/utca igazolható, de a konkrét
  // házszám NEM (pl. Nominatim csak road/highway szintű találatot adott,
  // ahogy az Alacskai út 63 esetén bizonyítottan történt). Ez a koordináta
  // SOHA nem küldhető automatikusan a routingnak pontos célként (5. pont) —
  // a kliens felé egy külön, a "nincs útvonal" hibától megkülönböztetett
  // állapotot adunk vissza, a geokódolt (közelítő) koordinátával együtt,
  // hogy a UI fel tudja ajánlani a térképes célpont-kijelölést (11-13.
  // pont). Az origin/destination logika SZÁNDÉKOSAN szimmetrikus (14.
  // pont: ne legyen destination-only hack) — a kliens ebben a sprintben
  // csak a destination oldalra épít térképes CTA-t, de a szerver-oldali
  // szabály mindkét mezőre egyformán érvényes, SOHA nem enged tovább egy
  // APPROXIMATE koordinátát a routingnak.
  if (fromGeo.quality === "APPROXIMATE" || toGeo.quality === "APPROXIMATE") {
    const field: "from" | "to" = fromGeo.quality === "APPROXIMATE" ? "from" : "to";
    const approximate = field === "from" ? fromGeo : toGeo;
    return NextResponse.json(
      {
        ok: false,
        reason: "address_approximate",
        field,
        message: "Az utcát megtaláltuk, de a pontos címet nem.",
        helperMessage: "Jelöld meg a célpontot a térképen, hogy biztosan jó helyre tervezzünk.",
        approximateLocation: { name: approximate.name, lat: approximate.lat, lon: approximate.lon },
      },
      { status: 400 }
    );
  }

  // PRIVACY (16. pont): a diagnosztikai log NEM tartalmazhat teljes címet,
  // házszámot vagy koordinátát — a korábbi verzió itt a Nominatim
  // display_name-jét (a TELJES felbontott cím-szöveget) logolta, ami már
  // ennek a hardening-nek is ELLENTMOND (lásd fenti fejléc "16. PRIVACY"
  // pontja: "Új geocoding loggingban NE legyen: teljes cím, házszám,
  // ... koordináta"). Mostantól kizárólag a megkövetelt, nem-azonosító
  // diagnosztikai mezőket logoljuk.
  vedettRouteLog("routing_error", "info", {
    fromQuality: fromGeo.quality,
    toQuality: toGeo.quality,
    phase: "search_requested",
  });

  // Rövid TTL-ű, csak folyamaton belüli cache (lásd routeCache.ts fejléce a
  // korlátairól) — a percre kerekített indulási idő + a súlyok is a kulcs
  // része, hogy sosem adjon vissza más paraméterekkel kért választ.
  // AKADÁLYMENTES / LÉPCSŐMENTES MVP (2026-09-11, Task C) — a
  // stepFreeRequired preferencia a cache-kulcs RÉSZE (lásd routeCache.ts
  // fejléce: "a kérés MINDEN, az eredményt befolyásoló mezőjét
  // tartalmazza"), különben egy korábban, MÁS preferenciával cache-elt
  // válasz téves eredményt adna vissza. `?? false`, hogy a hiányzó mező és
  // az explicit `false` UGYANAZT a cache-kulcsot (és viselkedést) adja.
  const stepFree = stepFreeRequired ?? false;
  // MOL BUBI FRONTEND/ROUTING INTEGRÁCIÓ, PHASE 1 (2026-09-13) — UGYANAZ a
  // "?? false, hogy hiányzó és explicit false egyformán viselkedjen"
  // mintázat, mint a fenti stepFree-nél.
  const molBubi = molBubiEnabled ?? false;
  const propulsion = bikePropulsion ?? "ANY";

  const cacheKey = buildRouteCacheKey({
    fromLat: fromGeo.lat,
    fromLon: fromGeo.lon,
    toLat: toGeo.lat,
    toLon: toGeo.lon,
    departAtMinute: departAt.slice(0, 16),
    weights: weights ?? null,
    timeMode,
    adaptiveWalkFallback: isAdaptiveWalkFallbackEnabled() ? "on" : "off",
    stepFreeRequired: stepFree,
    // MOL BUBI PHASE 1 — Bubi preferencia is a cache-kulcs része (lásd
    // routeCache.ts), különben egy más Bubi-preferenciával cache-elt válasz
    // téves eredményt adna vissza.
    molBubiEnabled: molBubi,
    bikePropulsion: molBubi ? propulsion : null,
  });

  const cached = getCached<OrchestratedSearchResult | OrchestratorErrorResult>(cacheKey);
  if (cached) {
    return NextResponse.json(cached);
  }

  const result = await searchVedettRoutes(
    {
      from: { name: fromGeo.name, lat: fromGeo.lat, lon: fromGeo.lon },
      to: { name: toGeo.name, lat: toGeo.lat, lon: toGeo.lon },
      departAt,
      stepFreeRequired: stepFree,
      molBubiEnabled: molBubi,
      bikePropulsion: propulsion,
      timeMode,
    },
    weights,
    // Közösségi terhelés a rangsoroláshoz (fail-open; kikapcsolható a
    // VEDETT_ROUTE_COMMUNITY_RANKING_ENABLED=false env-vel).
    {
      signal: request.signal,
      ...(process.env.VEDETT_ROUTE_COMMUNITY_RANKING_ENABLED === "false" ? {} : { communityLoadProvider: createServerCommunityLoadProvider() }),
      // BKK STATION INTELLIGENCE (2026-10-07) — ugyanaz a flag kapcsolja,
      // mint a kliens oldali boarding/station guidance-t (alapból KI).
      ...(isBoardingGuidanceEnabled(process.env.NEXT_PUBLIC_VEDETT_ROUTE_BOARDING_GUIDANCE_ENABLED)
        ? { stationInfrastructureProvider: getServerStationInfrastructureProvider() }
        : {}),
    }
  );

  // Megszakított kérés eredménye (félbehagyott keresés) SOHA nem kerülhet a cache-be.
  if (request.signal.aborted) {
    return NextResponse.json({ ok: false, reason: "routing_engine_unavailable", message: "A keresés megszakadt." }, { status: 499 });
  }

  setCached(cacheKey, result);

  return NextResponse.json(result);
}
