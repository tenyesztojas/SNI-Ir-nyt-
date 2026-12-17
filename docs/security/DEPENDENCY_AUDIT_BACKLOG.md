# Függőség-biztonsági audit (2026-12-17) – állapot a release ágon

Forrás: `npm audit --omit=dev --json` / `npm audit --json` a `package-lock.json` alapján. `npm audit fix` / `--force` nem futott.

| Állapot | Production | Teljes |
|---|---|---|
| Előtte (next 14.2.5) | 18 (critical 2, high 8) | 32 (critical 3, high 15) |
| Release ág (next 14.2.35 + semver-en belüli tranzitív javítások) | 13 (critical 2, high 3) | 27 (critical 3, high 10) |
| Izolált Next 15.5.31 vizsgálati ág | 13 (critical 1, high 3) – **Next-advisory nincs** | – |

## Fennmaradó production critical/high (release ágon)

| Csomag | Advisory (példák) | Lánc | Kitettség | Javítás | Kockázat |
|---|---|---|---|---|---|
| next 14.2.35 | GHSA-2xp9-vwfh-vxw4, GHSA-2464-fhr4-w9xw (Image Optimizer RCE), GHSA-p293-qw3h-jr36 (RCE Windows-hoszt), GHSA-36qx… (middleware bypass), GHSA-89xv… / GHSA-c4j6… (SSRF), GHSA-m99w… (Server Action DoS) – összesen 26 | közvetlen | **magas**: App Router, middleware.ts (CSP, rate limit), 30 server action fájl, rewrites/redirects; a Vercel-hosztolás egyes self-hosted vektorokat mérsékelhet, ez nem igazolt | **≥ 15.5.28** (15.5.31 backport) – MAJOR | keretrendszer-váltás, minden modult érint |
| postcss (next-be csomagolva) | GHSA-qx2v…, GHSA-6g55…, GHSA-r28c… | next | alacsony: build-időben, megbízható CSS-en | next 16 | – |
| maplibre-gl ^4.7.1 | GHSA-jrc7-96c5-q579 (XSS-szűrő megkerülés) | közvetlen | térképes modul (nem Karrier) | 6.x – MAJOR | csak a térképes modul gazdájával |
| adm-zip ^0.5.16 | GHSA-vwc7…, GHSA-rcw4… (zip bomb, symlink) – 8 | közvetlen | importálási útvonal (nem Karrier); megbízható forrás esetén alacsony | 0.6.1 – MAJOR | API-eltérés vizsgálandó |
| zod 3.23.8 | GHSA-mrhx-c7xc-m3w5 (memóriakimerítés) | közvetlen | bemenet-validálás; méretkorlát előtte csökkenti | 4.x – MAJOR | validációs sémák átírása |

Javítva (semver-en belül): dompurify, ws, brace-expansion, source-map-js, markdown-it; next 14.2.5 → 14.2.35.

## Next 15 izolált kompatibilitási vizsgálat (`chore/security-upgrade-next-15`, a release ágba NEM került)

- next 15.5.31 + eslint-config-next 15.5.31, React 18.3.1 marad.
- Szükséges változások: hivatalos `next-async-request-api` codemod (44 fájl, minden modulban), átmeneti szinkron `cookies()/headers()` réteg
  (`lib/next-compat/sync-request.ts`, 5 fájl), `ssr:false` térkép kliens-burkolóba (`app/helyek`), `belepes` searchParams típus.
- Eredmény: tsc 0; `next build --no-lint` PASS; lint 7 hiba (`no-html-link-for-pages`, Védett Család oldalak); Karrier 508/508, family/security/hooks/rest-points PASS;
  Route: a 9 ismert hiba + 1 forrásszöveg-teszt (az importsort keresi).
- Nem igazolt: böngészős E2E, Auth/cookie-viselkedés élesben, Védett Család és Útvonal manuális regressziója → tulajdonosi döntés (lásd RELEASE_READINESS.md, D2).

Fejlesztői függőségek (futásidőt nem érintik): cross-spawn (critical), eslint-config-next/minimatch/glob, @typescript-eslint/*, browserslist.
