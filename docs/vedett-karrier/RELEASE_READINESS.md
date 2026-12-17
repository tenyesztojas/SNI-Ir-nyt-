# Védett Karrier – release readiness (2026-12-17, release candidate)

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

## 2. Ellenőrzések az RC-n (ebben a munkamenetben, Linux konténer)

| Ellenőrzés | Eredmény |
|---|---|
| Karrier unit | **529/529** (TAP-összesítőből; 0 skipped/cancelled) |
| Védett Útvonal | 3146/3154 – a 8 hiba **azonos** a production `65ab770` 8 hibájával (név szerint összevetve) |
| Védett Család / security / hooks / rest-points | 32/32 · 18/18 · 5/5 · 27/27 |
| TypeScript · lint · production build | 0 hiba · 0 hiba (26 korábbi figyelmeztetés) · PASS |
| npm audit (production / teljes) | 0 critical, 0 high / 0 critical, 0 high |
| Readiness negatív tesztek (megkerülés, fail-closed, tesztfuttató, E2E-bizonyíték) | 16/16 |
| PowerShell-szkriptek (readiness, E2E, ZIP-import, paritás) | szintaxis OK (pwsh 7.5 parser) – **a Windows PS 5.1 futtatás: NOT_RUN** |
| Böngészős E2E (asztali + mobil) | **NOT_RUN** – csak a Windows gépen futtatható (helyi Docker) |
| Korábbi bizonyítékok | Windows-paritás `ba6bd01` 10/10 és mentési önteszt `8f3a4ed` 12/12 – **érvényes** (hatókörük nem változott) |

A Windows-futtatás `tests.karrier_unit: pass ? / fail ?` hibájának oka: a Node 23+ nem-TTY kimeneten is a `spec` riportert használja,
így nem volt TAP-összesítő. Javítás: explicit `--test-reporter=tap`, pontos számok, hibaosztályok; nulla futott teszt sosem PASS.
A JSON UTF-8 BOM-mal készül, a PowerShell-konzol UTF-8-ra áll.

## 3. E munkamenet változásai

Next.js 15.5.31 (hatáselemzés: `NEXT15_MIGRATION_IMPACT.md`), maplibre-gl 5.24.2, zod 4.6.7, adm-zip 0.6.1, postcss 8.5.35,
nem-major audit-javítások (`docs/security/DEPENDENCY_AUDIT_BACKLOG.md`); 7 lint-hiba javítva a szabály kikapcsolása nélkül; fail-closed
függőségi kapu; Windows tesztfuttató és UTF-8; natív Windows E2E-futtató (`scripts/vk-test-env/run-e2e-windows.ps1`); v0.5
referencia-ZIP importáló (`scripts/vk-test-env/import-reference-zip.ps1`).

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
