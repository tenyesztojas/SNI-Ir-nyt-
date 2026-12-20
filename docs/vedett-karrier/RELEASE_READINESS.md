# Védett Karrier – release readiness (2026-12-20, release candidate)

Géppel olvasható, mindig friss állapot: `scripts/vk-release/readiness.mjs` (Windows: `scripts/vk-release/readiness.ps1 [-E2E]`) →
`.vk-release/readiness.json`. Ez a dokumentum pillanatkép. **A Karrier jelenleg nem élesíthető: A, B és C szakasz NO-GO.**

Release candidate: ág `release/karrier-rc-next15` (a `995ad22`-ből). Production: `65ab770` (hotfix, PASS). Hosztolt kapu: **NOT_SATISFIED**.

## 1. Szakaszok és döntés

| Szakasz | Jelentés | Döntés | Hiányzó bizonyíték / jóváhagyás |
|---|---|---|---|
| **A – technikai telepítés zárt funkciókapukkal** | kód + DB (F1–F5); funkciókapuk zárva | **NO-GO** | böngészős E2E a Windows gépen (`tests.browser_e2e`); friss production mentés + izolált visszaállítás (`prod.backup_restore`); friss read-only preflight (`prod.ro_preflight`); a telepítés adatkezelési jóváhagyása (`approval.deploy_data`, L0); tulajdonosi kockázatelfogadás (D1) |
| **B – korlátozott pilot** | allowlistes felhasználók, kapuk nyitása | **NO-GO** | A; hosztolt teszt vagy erről szóló döntés (D3); L1–L5 jogi/szakmai jóváhagyás; v0.5 referenciacsomag |
| **C – nyilvános indulás** | mindenki | **NO-GO** | B; a pilot értékelése |

A függőségi kapu (`deps.audit_production`) mostantól **mindhárom** szakaszt blokkolja, és a `release-check.mjs` minden célra
önállóan is lefuttatja (critical sosem menthető fel; ismeretlen állapot = FAIL). Az RC-n: **0 critical, 0 high → PASS**.
Az A-technical alternatív bizonyíték csak akkor fogadható el, ha a readiness-jelentésben a kötelező ellenőrzések (függőség, unit, build,
E2E, mentés, preflight, titokkeresés, deploy-data) mind PASS ugyanerre a commitra; egy kézzel átírt „GO” elutasításra kerül.

## 2. Ellenőrzések (2026-12-20, Linux konténer; a Windows-futtatás a felhasználónál)

Bizonyítékkategória: **LOCAL-DOCKER** (helyi Supabase-stack Docker Hub image-ekből, PG 17.6.1.127) – nem hosztolt, nem production.

| Ellenőrzés | Eredmény | Megjegyzés |
|---|---|---|
| Teljes helyi lánc (`run-local-docker.sh --parity`) | **PASS** minden lépés, kivéve SQL-jogosultsági tesztek | SQL: **BLOCKED** – Docker Hub 429 (postgres:16 letöltés); a 46/46 korábbi eredményt a változások nem érintik |
| Release-paritás (valódi release-fájl, nem superuser, ROLLBACK, hibainjektálás) | PASS | a bash-ág szintetikus auth-csonkjának hibája javítva (NOT NULL display_name) |
| PostgREST/RLS · hotfix API · referencia-import (szintetikus) · régi URL-ek | 32/32 · 9/9 · 13/13 · 19/19 | |
| Karrier unit | **534/534** (LF) és **529/529 CRLF-checkouttal** (Windows `core.autocrlf=true` emulációja a javítások előtt 523/529) | lásd 3. pont |
| Böngészős E2E munkáltatói (asztali / mobil) | **16/16 · 16/16** | Playwright 1.66.0 + Chromium; a UI-javítások után újrafuttatva |
| Karrieriránytű E2E (asztali + mobil) | **24/24** | |
| Akadálymentesség (axe, WCAG 2.1 AA, 12 oldal × 2 nézet) | Karrier-saját elemek: **0 serious/critical** | a közös lábléc, fejléc-CTA és belépőoldal hibái maradtak (más modul) – 6. pont |
| TypeScript · lint · production build | 0 · 0 hiba · PASS | |
| npm audit (production / teljes) | 0 critical, 0 high / 0 critical, 0 high | változatlan |
| Windows PS 5.1 futtatás | **NOT_RUN** | parser-ellenőrzés (pwsh 7.5) és a módosított PS-függvények logikai próbája PASS |
| Hosztolt teszt | **NOT_SATISFIED** | |

## 3. Windows-eltérések oka és javítás (2026-12-20)

- **9 Windows unit-hiba:** 6 közvetlenül reprodukálva Linuxon CRLF-checkouttal (`core.autocrlf=true`): forrásszöveg-ellenőrző tesztek
  `\n`-re illesztettek, és a hash-rögzített eredeti mentőszkriptek Windows-checkouton nem voltak bájtazonosak. 1 további: `grep` hívás
  `cmd.exe` alatt (Windowson nincs). Javítás: `.gitattributes` `eol=lf` a hash-védett fájlokra, sorvég-normalizált tesztolvasás,
  Node-alapú bejárás. Ha a következő Windows-futtatás is hibát mutat, a `.vk-test-env/diag/karrier-unit.json` (maszkolt) pontosan
  megnevezi a bukó teszteket – a fennmaradó eltérésre nem állítunk okot bizonyíték nélkül.
- **Asztali E2E Windows-hiba:** Linuxon ugyanaz a lánc PASS, így a hiba platform- vagy futtatófüggő; a konkrét ok Windows-napló nélkül
  nem bizonyított. Javítva: a `readiness.ps1` eddig a gyermekfolyamat teljes kimenetét elnyelte (nincs élő visszajelzés, hibás kilépési-
  kód értékelés); a független csoportok (mobil, régi URL, Karrieriránytű) már nem maradnak ki; útvonal-bemelegítés a Windows `next dev`
  lassú első fordítása miatt; hibánként URL, HTTP-státusz, hibaüzenet, konzol-/oldalhiba, hibás kérések, képernyőkép; maszkolt ZIP.
- **Bizonyítékok:** E2E hatókör-alapú kulcs (`scripts/vk-release/evidence-scope.mjs`) – csak dokumentációs commit nem érvényteleníti;
  `e2eEvidence` hibája (az első táblázatsort kihagyta) javítva. A mentési önteszt hatóköre kiegészült a `.gitattributes`-szal, mert a
  Windows-checkout bájtjai megváltoztak → a readiness az öntesztet **automatikusan újrafuttatja** (SELFTEST, nem production-bizonyíték).
  A Windows-paritás (`ba6bd01`, 10/10) érvényes marad: a hatóköri fájlok nem változtak, a release-fájl olvasása sorvég-független.
- **L0 javítva:** az F1 **nem** visz át régi munkáltatói adatot (tételesen: `OWNER_DECISION_PACKAGE.md`).
- **Next.js-biztonsági frissítés leválasztható:** `security/next15-standalone` ág a production `65ab770`-ből (Next 15.5.31, maplibre 5,
  zod 4, adm-zip, postcss, audit fix; Karrier-DB-release nélkül): ci/tsc/lint/build PASS, audit 0 critical/high, teljes tesztkészlet
  3614/3623 – a 9-ből 8 a production ismert hibája, 1 (MapLibre 5 dasharray) az RC-vel azonos módon javítva. Böngészős E2E ezen az ágon:
  NOT_RUN. Csak előkészítés; push/deploy nem történt.

## 4. Célzott biztonsági audit – eredmény

Nem talált új kihasználható hibát a Karrier-kódban: nincs service_role kliens a Karrier-útvonalakon (csak RLS), minden SECURITY DEFINER
függvény rögzített `search_path`-szal; a munkáltatói státusz oszlopszintű GRANT + trigger + append-only napló mögött; a megosztás
7 napos lejáratú, visszavonható, rate-limitelt, `noindex`, `no-store`, `no-referrer`; nincs `dangerouslySetInnerHTML`, nyílt
átirányítás (safeReturnPath), személyes adatot naplózó hívás vagy felhasználói URL-re irányuló szerveroldali fetch. A régi VédettMunka
oldalai és adminfelületei konfigurációs átirányítással, a server actionök és API-k fail-closed guarddal zártak; a DB-szintű F2-zárás a
Karrier release része (élesben még a régi kód fut). Javított lelet: lásd 3. pont.

## 5. Üzemeltetés: healthcheck, STOP és helyreállítás

- **Healthcheck (read-only):** `node scripts/vk-release/preflight-readonly.mjs --phase=post` – migrációs napló (névvel), HMAC-kulcs,
  nyitott funkciókapu, hotfix-objektumok, release-állapot (none/complete/partial); titkot és személyes adatot nem olvas.
  A Vercel runtime-hibákat a meglévő Vercel-napló mutatja; új (fizetős) monitorozás nincs.
- **STOP:** bármely FAIL vagy `partial` állapot → a funkciókapuk zárva maradnak, további lépés nincs.
- **Helyreállítás:** sorrend: kód-deploy READY → egy tranzakciós DB-release → postflight. Deploy-hiba esetén a DB-lépés el sem indul.
  DB-hiba esetén a tranzakció teljesen visszagörget; ekkor az új kód zárt kapukkal a régi sémán fut (a Karrier-oldalak hibát
  adhatnak, más modult a release nem érint) → a DB-lépés javítás után újraindítható. A régi kódra való Vercel-rollback a DB-release
  **után** nem kompatibilisnek tekintendő (az F2 zárja a régi táblákat); ezt nem teszteltük. Production DB-visszaállítás a mentésből
  **csak külön tulajdonosi jóváhagyással**; automatikus, adatvesztő rollback nincs.

## 6. Összevont döntési csomag

Lásd `OWNER_DECISION_PACKAGE.md` – egyetlen lista a tulajdonosi, jogi, szakmai és élesítési döntésekről (L0–L5, D1–D4).
Egyik sincs megadva; a rendszer egyiket sem tekinti automatikusan teljesültnek.

Új infrastruktúraköltség: **0 Ft**.

## 7. Közös komponensek hibái

A Karrier oldalain is megjelenő, de más modulhoz tartozó akadálymentességi hibák: `CROSS_MODULE_FINDINGS.md` (nem módosítva).
