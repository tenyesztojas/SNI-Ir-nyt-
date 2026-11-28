// MÁV–GYSEV KOMPATIBILITÁS — a MOTIS leg.mode (JourneyLeg.transitMode) értékek KÖZÖS, tiszta besorolása.
//
// Ezek a módnevek a MEGLÉVŐ kódban (boardingPosition.ts, communityReports/context.ts) is név szerint szerepelnek;
// valós /api/v6 válaszban igazoltan LONG_DISTANCE (és RAIL/REGIONAL_RAIL/COACH/BUS) fordult elő — a többi
// (HIGHSPEED_RAIL, NIGHT_RAIL, REGIONAL_FAST_RAIL, SUBURBAN) a MOTIS interfész dokumentált értéke, élő válaszban még
// nem igazolt. Ismeretlen mód SOHA nem kerül vasút/busz kategóriába (generikus marad).
// A vonatpótló busz (GTFS 714) a MOTIS-ban busz-osztályú: a besorolás KIZÁRÓLAG a mód alapján történik, a szolgáltató
// (pl. MÁV) neve alapján SOHA — így a pótlóbusz nem lesz vonat.

export type TransitModeCategory = "RAIL" | "BUS" | "TRAM" | "SUBWAY" | "FERRY" | "OTHER";

const RAIL_LIKE_MODES: ReadonlySet<string> = new Set([
  "RAIL",
  "REGIONAL_RAIL",
  "REGIONAL_FAST_RAIL",
  "LONG_DISTANCE",
  "HIGHSPEED_RAIL",
  "NIGHT_RAIL",
  "SUBURBAN",
]);

export function isRailLikeTransitMode(mode: string | null | undefined): boolean {
  return !!mode && RAIL_LIKE_MODES.has(mode);
}

export function isBusLikeTransitMode(mode: string | null | undefined): boolean {
  return mode === "BUS" || mode === "COACH";
}

export function transitModeCategory(mode: string | null | undefined): TransitModeCategory {
  if (!mode) return "OTHER";
  if (isRailLikeTransitMode(mode)) return "RAIL";
  if (isBusLikeTransitMode(mode)) return "BUS";
  if (mode === "TRAM") return "TRAM";
  if (mode === "SUBWAY") return "SUBWAY";
  if (mode === "FERRY") return "FERRY";
  return "OTHER";
}

/** Magyar megnevezés a UI-hoz. Ismeretlen módra általános "Tömegközlekedés" (nem a nyers angol enum). */
export function transitModeLabelHu(mode: string | null | undefined): string {
  switch (mode) {
    case "SUBWAY": return "Metró";
    case "TRAM": return "Villamos";
    case "BUS": return "Busz";
    case "COACH": return "Távolsági busz";
    case "RAIL": return "Vasút";
    case "REGIONAL_RAIL": return "Regionális vonat";
    case "REGIONAL_FAST_RAIL": return "Gyorsított regionális vonat";
    case "LONG_DISTANCE": return "Távolsági vonat";
    case "HIGHSPEED_RAIL": return "Nagysebességű vonat";
    case "NIGHT_RAIL": return "Éjszakai vonat";
    case "SUBURBAN": return "Elővárosi vonat";
    case "FERRY": return "Komp";
    case "AIRPLANE": return "Repülő";
    case "ODM": return "Igény szerinti közlekedés";
    case "FLEX": return "Rugalmas járat";
    default: return "Tömegközlekedés";
  }
}
