# Függőség-biztonsági audit – release candidate (2026-12-17)

Ág: `release/karrier-rc-next15` (a `995ad22`-ből). Forrás: `npm audit --json` (registry.npmjs.org advisory-adatbázis, 2026-12-17).
`npm audit fix --force` nem futott; minden frissítés külön commitban, teszteléssel.

## Számok

| Állapot | Production (`--omit=dev`) | Teljes |
|---|---|---|
| Kiindulás (`8f3a4ed`, Next 14.2.5) | 18: **2 critical**, 8 high, 4 moderate, 4 low | 32: 3 critical, 15 high |
| `995ad22` (Next 14.2.35; a Windows-futtatás is ezt mérte) | 13: **2 critical**, 3 high, 4 moderate, 4 low | 27: 3 critical, 10 high |
| **RC (`4cb2eaf`)** | **7: 0 critical, 0 high**, 3 moderate, 4 low | **11: 0 critical, 0 high**, 7 moderate, 4 low |

## Megszüntetett critical/high advisory-k

| Csomag | Verzió → | Advisory | Kitettség az alkalmazásban | Javítás |
|---|---|---|---|---|
| next (közvetlen) | 14.2.35 → **15.5.31** | GHSA-2xp9-vwfh-vxw4 (critical RCE), GHSA-2464-fhr4-w9xw, GHSA-p293-qw3h-jr36 + 23 további | nyilvános App Router, middleware, 30 server action – **kihasználható** | `backport` dist-tag; 15.5.28: 3 moderate maradna, 15.5.29 és 15.5.31: 0 next-advisory (ellenőrizve). A 15.5.31 a támogatott backport-vonal legfrissebb patch-e; a 15.5.29-hez képest csak patch-eltérés. |
| maplibre-gl (közvetlen) | 4.7.1 → **5.24.2** | GHSA-jrc7-96c5-q579 (critical, DOM.sanitize XSS-megkerülés) | a külső térképstílus attribúció-HTML-je a `DOM.sanitize`-on megy át; popup csak `setText` – **feltételesen kihasználható** (harmadik fél stílusforrása) | külön commit (`d3d6477`), Védett Útvonal-tesztekkel |
| zod (közvetlen) | 3.23.8 → **4.6.7** | GHSA-mrhx-c7xc-m3w5 (high, memória-kimerítés) | API-kérések (Route, Karrier, helyek) zod-dal validálnak – **kihasználható DoS** | `648bd48`: mechanikus API-igazítás, magyar üzenetek futásidőben ellenőrizve |
| adm-zip (közvetlen) | 0.5.18 → **0.6.1** | GHSA-7q85-xj36-vmfc, -rcw4-f5rp-g42v, -j5f4-cc29-5x44, -8238-w5pm-2374, -xcpc-8h2w-3j85 (high), 3 moderate | feltöltött xlsx/docx (Akadémia) és GTFS-ZIP – **kihasználható** (zip-bomba, DoS) | `facb6b5`; csak `getEntries/getEntry/getData/readAsText` |
| postcss (Next beágyazott + dev) | 8.4.31 / 8.4.39 → **8.5.35** | GHSA-6g55-p6wh-862q, GHSA-r28c-9q8g-f849 (high) | csak buildidőben, saját CSS-en – nem kihasználható, mégis javítva | `overrides.next.postcss` (azonos 8.x vonal) |
| cross-spawn, browserslist (dev, tranzitív) | 7.1.2, 4.29.6 | GHSA-ghv9-86vm-4v8m (critical), GHSA-c83g-rgw3-j3cx (high) … | build-/lint-eszközök | `npm audit fix` (nem-major) |

## Fennmaradó (nem blokkoló) tételek

| Csomag | Súlyosság | Advisory | Kitettség | Javítás |
|---|---|---|---|---|
| @supabase/auth-js (supabase-js 2.45.4 alatt) | low | GHSA-8r88-6cj9-9fh5 | szerver- és kliensoldali auth | supabase-js 2.120.x (nagy minor ugrás az auth-rétegben) – külön, minden modul bejelentkezés-regressziójával |
| cookie (@supabase/ssr 0.4.0 alatt) | low | GHSA-pxg6-pf52-xh8x | sütinév/érték validálás | @supabase/ssr 0.12.x (0.x főverzió) – a session-kezelés átírásával együtt |
| protobufjs-cli / glob (gtfs-realtime-bindings alatt) | moderate | GHSA-c6wh-w8c3-cv3g | csak CLI/build-útvonal | gtfs-realtime-bindings főverzió – Route-gazdával |
| eslint és tranzitívjai (dev) | moderate | – | csak lint | eslint 10 (major) – keretrendszer-lint-konfigurációval együtt |

## Release-kapu (`scripts/vk-release/dep-gate.mjs`)

- Hiányzó vagy értelmezhetetlen audit → **FAIL** (fail-closed). Critical → **FAIL**, semmilyen bejegyzéssel nem menthető fel.
- High → FAIL, kivéve ha a `dependency-risk-register.json`-ban érvényes, a **tulajdonos** által aláírt, le nem járt értékelés van rá
  (gépi/AI aláírás érvénytelen). Jelenleg nincs ilyen bejegyzés, és nincs is rá szükség.
- Az A, B és C szakaszt egyaránt blokkolja; a `release-check.mjs` minden célra önállóan is lefuttatja. A zárt Karrier-funkciókapu és a
  hosztolt teszt hiányára adott kockázatelfogadás nem ad felmentést.
