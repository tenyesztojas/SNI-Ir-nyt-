// VÉDETT ÚTVONAL — ADAPTÍV GYALOGLÁSI FALLBACK (tiszta, hálózatmentes logika).
//
// BIZONYÍTOTT GYÖKÉROK (nem diagnosztizáljuk újra): a Pécs–Kaposvár
// koordinátaalapú keresésnél a MOTIS /api/v6/plan alapértelmezett
// maxPreTransitTime/maxPostTransitTime korlátja 900 s, a tényleges első/utolsó
// gyaloglási szakasz 1020 s / 960 s volt (hibaosztály: WALK_LIMIT). Megemelt
// korláttal a MOTIS 6 autóbuszos útvonalat adott.
//
// Ez a modul KIZÁRÓLAG akkor engedi a fallbacket, ha az elsődleges keresés
// SIKERESEN, ÉRVÉNYES (tömb-alakú) válasszal futott le és nem adott
// útvonalat. Hálózati hiba/timeout/HTTP-hiba/hibás válasz esetén SOHA.
// A korlát technikai fallback-keret (nem globális limit-emelés): a normál
// keresés kérése byte-ra változatlan marad. NEM írhatja felül szigorúbb
// felhasználói korlátot: ha a hívó átad explicit maximumot, az érvényesül.

import type { MotisItinerary, MotisLeg, MotisPlanResult } from "./motisTypes.ts";

/** A MOTIS /api/v6/plan alapértelmezett gyaloglási korlátja (maxPre/PostTransitTime), másodperc. */
export const MOTIS_DEFAULT_WALK_LIMIT_SECONDS = 900;
/** Technikai fallback-felső határ szakaszonként (megközelítés / céloldali), másodperc. */
export const ADAPTIVE_WALK_FALLBACK_MAX_SECONDS = 1200;
/** A teljes kérés időkerete, amelyen belül a fallback is marad (a Vercel function limit alatt). */
export const ADAPTIVE_WALK_REQUEST_BUDGET_MS = 20_000;
/** Ennél kevesebb maradék keretnél a fallback nem indul. */
export const ADAPTIVE_WALK_MIN_REMAINING_MS = 5_000;
/** A fallback kérés MOTIS-timeoutjának (másodperc) alsó/felső korlátja. */
const MIN_TIMEOUT_SECONDS = 2;
const MAX_TIMEOUT_SECONDS = 10;

// Éles környezetben (NODE_ENV/VERCEL_ENV = production) CSAK explicit "true" engedélyezi; explicit "false" mindenhol tilt.
// Fejlesztői/teszt környezetben alapértelmezés szerint engedélyezett.
export function isAdaptiveWalkFallbackEnabled(env: Record<string, string | undefined> = process.env): boolean {
  const flag = env.VEDETT_ROUTE_ADAPTIVE_WALK_FALLBACK_ENABLED?.trim().toLowerCase();
  if (flag === "false") return false;
  if (flag === "true") return true;
  const production = env.NODE_ENV === "production" || env.VERCEL_ENV === "production";
  return !production;
}

// A fallback korlátja: a technikai határ, de SOHA nem több, mint egy explicit
// (szigorúbb) felhasználói gyaloglási maximum. undefined = nincs explicit
// maximum a modellben. Ha a felhasználói maximum <= az alapértelmezett MOTIS
// korlát, a fallbacknek nincs értelme (null).
export function resolveAdaptiveWalkLimitSeconds(userMaxWalkSeconds?: number): number | null {
  if (userMaxWalkSeconds === undefined) return ADAPTIVE_WALK_FALLBACK_MAX_SECONDS;
  if (!Number.isFinite(userMaxWalkSeconds) || userMaxWalkSeconds <= MOTIS_DEFAULT_WALK_LIMIT_SECONDS) return null;
  return Math.min(ADAPTIVE_WALK_FALLBACK_MAX_SECONDS, Math.floor(userMaxWalkSeconds));
}

function isValidSuccessfulPlan(result: MotisPlanResult): boolean {
  if (!result.ok) return false;
  const data = result.data as unknown;
  if (!data || typeof data !== "object") return false;
  const itineraries = (data as { itineraries?: unknown }).itineraries;
  const direct = (data as { direct?: unknown }).direct;
  if (!Array.isArray(itineraries)) return false;
  if (direct !== undefined && !Array.isArray(direct)) return false;
  return true;
}

export interface AdaptiveWalkTriggerInput {
  defaultResult: MotisPlanResult;
  calmerResult: MotisPlanResult;
  combinedItineraryCount: number;
  /** true, ha a meglévő last-mile (radius) fallback már elindult: összesen max. 1 további keresés. */
  otherFallbackAttempted: boolean;
  remainingBudgetMs: number;
  enabled?: boolean;
  userMaxWalkSeconds?: number;
}

export function shouldAttemptAdaptiveWalkFallback(input: AdaptiveWalkTriggerInput): boolean {
  if (input.enabled === false) return false;
  if (!isValidSuccessfulPlan(input.defaultResult) || !isValidSuccessfulPlan(input.calmerResult)) return false;
  if (input.combinedItineraryCount !== 0) return false;
  if (input.otherFallbackAttempted) return false;
  if (input.remainingBudgetMs < ADAPTIVE_WALK_MIN_REMAINING_MS) return false;
  return resolveAdaptiveWalkLimitSeconds(input.userMaxWalkSeconds) !== null;
}

/** A fallback KEMÉNY teljes határideje (ms): a maradék keretből 500 ms tartalékot hagyva; a retry-várakozást is magában foglalja. */
export function computeFallbackDeadlineMs(remainingBudgetMs: number): number {
  return Math.max(MIN_TIMEOUT_SECONDS * 1000, Math.min(MAX_TIMEOUT_SECONDS * 1000, remainingBudgetMs - 500));
}

/** A MOTIS-nek küldött `timeout` (mp) — sosem nagyobb a kemény határidőnél. */
export function computeFallbackTimeoutSeconds(remainingBudgetMs: number): number {
  return Math.max(MIN_TIMEOUT_SECONDS, Math.floor(computeFallbackDeadlineMs(remainingBudgetMs) / 1000));
}

export function buildAdaptiveWalkMotisParams(limitSeconds: number): { maxPreTransitTime: number; maxPostTransitTime: number } {
  return { maxPreTransitTime: limitSeconds, maxPostTransitTime: limitSeconds };
}

function legSeconds(leg: MotisLeg): number | undefined {
  if (typeof leg.duration === "number" && Number.isFinite(leg.duration)) return leg.duration;
  if (leg.startTime && leg.endTime) {
    const ms = new Date(leg.endTime).getTime() - new Date(leg.startTime).getTime();
    if (Number.isFinite(ms) && ms >= 0) return ms / 1000;
  }
  return undefined;
}

/** Az első és az utolsó gyaloglási szakasz TÉNYLEGES (MOTIS-leg alapú) ideje, másodpercben. */
export function endpointWalkSeconds(itinerary: Pick<MotisItinerary, "legs">): { approach?: number; egress?: number; unknown: boolean } {
  const legs = itinerary.legs ?? [];
  if (legs.length === 0) return { unknown: false };
  let unknown = false;
  let approach: number | undefined;
  let egress: number | undefined;
  if (legs[0].mode === "WALK") {
    approach = legSeconds(legs[0]);
    if (approach === undefined) unknown = true;
  }
  const last = legs[legs.length - 1];
  if (legs.length > 1 && last.mode === "WALK") {
    egress = legSeconds(last);
    if (egress === undefined) unknown = true;
  }
  return { approach, egress, unknown };
}

// Utólagos ellenőrzés: a MOTIS paraméter hatásköre nem garantált az átszállási
// gyaloglásra, ezért a visszakapott útvonalak közül csak azok maradnak, amelyek
// első/utolsó gyaloglási szakasza igazolhatóan a határon belül van. Ismeretlen
// időtartam NEM minősül megfelelőnek.
export function filterItinerariesByWalkLimit(itineraries: MotisItinerary[], limitSeconds: number): MotisItinerary[] {
  return itineraries.filter((it) => {
    const w = endpointWalkSeconds(it);
    if (w.unknown) return false;
    return (w.approach ?? 0) <= limitSeconds && (w.egress ?? 0) <= limitSeconds;
  });
}

export interface JourneyWalkInfo {
  approachWalkSeconds?: number;
  egressWalkSeconds?: number;
}

/** Csak akkor ad vissza adatot, ha az első/utolsó gyaloglás TÉNYLEGESEN meghaladja az alap MOTIS-korlátot. */
export function computeAdaptiveWalkInfo(itinerary: Pick<MotisItinerary, "legs">): JourneyWalkInfo | undefined {
  const w = endpointWalkSeconds(itinerary);
  const approachLong = w.approach !== undefined && w.approach > MOTIS_DEFAULT_WALK_LIMIT_SECONDS;
  const egressLong = w.egress !== undefined && w.egress > MOTIS_DEFAULT_WALK_LIMIT_SECONDS;
  if (!approachLong && !egressLong) return undefined;
  return {
    ...(w.approach !== undefined ? { approachWalkSeconds: Math.round(w.approach) } : {}),
    ...(w.egress !== undefined ? { egressWalkSeconds: Math.round(w.egress) } : {}),
  };
}

export const ADAPTIVE_WALK_WARNING = "Ezen az útvonalon a megálló megközelítése hosszabb gyaloglást igényel.";

/** Útvonalanként, a SAJÁT útvonal tényleges gyaloglási szakaszaiból: pl. " (megközelítés kb. 17 perc, a célig kb. 16 perc gyaloglás)". */
export function formatAdaptiveWalkDetail(info: JourneyWalkInfo): string {
  const parts: string[] = [];
  if (info.approachWalkSeconds !== undefined && info.approachWalkSeconds > 0) parts.push(`megközelítés kb. ${Math.ceil(info.approachWalkSeconds / 60)} perc`);
  if (info.egressWalkSeconds !== undefined && info.egressWalkSeconds > 0) parts.push(`a célig kb. ${Math.ceil(info.egressWalkSeconds / 60)} perc gyaloglás`);
  return parts.length > 0 ? ` (${parts.join(", ")})` : "";
}
