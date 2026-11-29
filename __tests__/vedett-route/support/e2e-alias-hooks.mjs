// Node ESM resolve hook a helyi, izolált HTTP-szintű E2E teszthez: az "@/..." aliast a repo gyökerére képezi,
// az auth-őrt (access) pedig egy anonim, adatbázis nélküli csonkra cseréli. Semmilyen valódi szolgáltatást nem ér el.
import { existsSync, statSync } from "node:fs";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const here = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(here, "../../..");
const STUBS = { "@/lib/vedett-route/access": path.join(here, "stub-access.mjs") };

export async function resolve(specifier, context, nextResolve) {
  // A Next csomag `exports` nélküli al-útvonalai Node ESM-ben kiterjesztést igényelnek.
  if (/^next\/[a-z-]+$/.test(specifier)) return nextResolve(`${specifier}.js`, context);
  if (specifier.startsWith("@/")) {
    if (STUBS[specifier]) return { url: pathToFileURL(STUBS[specifier]).href, shortCircuit: true };
    const rel = specifier.slice(2);
    for (const c of [`${rel}.ts`, `${rel}.tsx`, `${rel}/index.ts`, rel]) {
      const f = path.join(root, c);
      if (existsSync(f) && statSync(f).isFile()) return { url: pathToFileURL(f).href, shortCircuit: true };
    }
  }
  return nextResolve(specifier, context);
}
