// Teljes kérés időkeret: fallback-keret + sidecar a függvény maxDuration alatt marad.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { ADAPTIVE_WALK_REQUEST_BUDGET_MS } from "../../lib/vedett-route/adaptiveWalkFallback.ts";

test("a search route maxDuration-ja nagyobb, mint a fallback-keret + a legnagyobb sidecar-timeout + tartalék", () => {
  const src = readFileSync("app/api/admin/vedett-utvonal/search/route.ts", "utf8");
  const m = src.match(/export const maxDuration = (\d+);/);
  assert.ok(m, "maxDuration be van állítva");
  const maxMs = Number(m![1]) * 1000;
  const MAX_SIDECAR_MS = 8000; // config.ts MAX_ACCESSIBILITY_SIDECAR_TIMEOUT_MS
  assert.ok(ADAPTIVE_WALK_REQUEST_BUDGET_MS + MAX_SIDECAR_MS + 1000 <= maxMs, `${ADAPTIVE_WALK_REQUEST_BUDGET_MS}+${MAX_SIDECAR_MS} nem fér a ${maxMs} ms-ba`);
});
