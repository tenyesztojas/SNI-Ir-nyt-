# Függőség-biztonsági audit (célzott, 2026-12-17) – javítás NEM történt

Forrás: `npm audit --json` és `npm audit --omit=dev --json` a `package-lock.json` alapján (ba6bd01). `npm audit fix` nem futott.
Összesen 32 (critical 3, high 15, moderate 10, low 4); ebből production-fa 18 (critical 2, high 8, moderate 4, low 4).
A korábban a Windows-gépen jelzett 21 tétel azóta bővült (új advisory-k).

## Production (critical/high)

| Csomag | Súlyosság | Útvonal | Javítás | Megjegyzés |
|---|---|---|---|---|
| next 14.2.5 | critical | közvetlen | next@14.2.35 (14.x-en belül) | cache poisoning, image-optimalizáló DoS; **első prioritás** |
| postcss | high | next | next@14.2.35 | a next-frissítéssel együtt |
| maplibre-gl ^4.7.1 | critical | közvetlen | 6.x (MAJOR) | XSS-szűrő megkerülés; valószínűleg térképes modul (Védett Útvonal?) – csak az érintett modul gazdájával |
| adm-zip ^0.5.16 | high | közvetlen | 0.6.1 (MAJOR) | symlink-követés kicsomagoláskor; felhasználás felderítendő (GTFS-import?) |
| zod 3.23.8 | high | közvetlen | 4.x (MAJOR) | memóriakimerítés nagy gyűjteményeken; először 3.x javított verzió vizsgálata |
| dompurify | high | html2pdf.js | semver-en belül | PDF-export |
| ws | high | @supabase/realtime-js | semver-en belül | supabase-js frissítéssel |
| glob, markdown-it | high | gtfs-realtime-bindings → protobufjs-cli/jsdoc | – | futásidőben valószínűleg nem használt CLI-fa; függőség-áthelyezés vizsgálandó |
| brace-expansion, source-map-js | high | tranzitív | semver-en belül | DoS |

## Development (critical/high) – futásidőt nem érint

cross-spawn (critical), eslint-config-next / @next/eslint-plugin-next / minimatch (MAJOR: eslint-config-next 16), @typescript-eslint/*, browserslist.

## Javasolt sorrend (külön ágon: `chore/security-upgrade-next-15`, teljes regresszióval)

1. next 14.2.35 (patch a 14.x vonalon) + postcss – legkisebb kockázatú, legnagyobb hatású.
2. semver-en belüli tranzitív javítások (`npm update` célzottan, lock-diff átnézése).
3. MAJOR frissítések egyenként: zod, adm-zip; maplibre-gl csak a térképes modul tulajdonosának jóváhagyásával (Védett Útvonal érintetlensége).
4. Dev-eszközlánc (eslint-config-next 16) utoljára.
