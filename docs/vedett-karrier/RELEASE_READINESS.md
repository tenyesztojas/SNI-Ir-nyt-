# Védett Karrier – release readiness (2026-12-17)

Géppel olvasható, mindig friss állapot: `scripts/vk-release/readiness.mjs` (Windows: `scripts/vk-release/readiness.ps1`) → `.vk-release/readiness.json`.
Ez a dokumentum a munkamenet végi pillanatképet és a tulajdonosi döntéseket rögzíti. **A Karrier jelenleg nem élesíthető.**

## 1. Szakaszok és döntés

| Szakasz | Jelentés | Döntés | Blokkolók |
|---|---|---|---|
| **A – technikai telepítés zárt funkciókapukkal** | kód + DB (F1–F5), új adatkezelés nem nyílik; `vk_settings` kapcsolók zárva | **NO-GO** | friss production mentés + izolált visszaállítás; friss read-only preflight; build a tulajdonos gépén; tulajdonosi kockázatelfogadás (D1) |
| **B – korlátozott pilot** | allowlistes felhasználók, kapuk nyitása | **NO-GO** | A; hosztolt teszt (NOT_SATISFIED) vagy erről szóló döntés; jogi, DPIA, referencia-validáció, munkaközvetítési minősítés; v0.5 referenciacsomag; production függőségek (Next ≥ 15.5.28) |
| **C – nyilvános indulás** | mindenki | **NO-GO** | B; a pilot értékelése |

A hosztolt tesztkapu állapota: **NOT_SATISFIED**. Az A szakasz alternatív útja (`VK_RELEASE_STAGE_TARGET=A-technical`) csak akkor
enged, ha a readiness-jelentés ugyanarra a commitra, 24 órán belül A=GO, és tartalmazza a tulajdonos kifejezett kockázatelfogadását.
Alapértelmezésben a `release-check` változatlanul a hosztolt jelentést és a négy jóváhagyást követeli.

## 2. Ellenőrzések (pillanatkép, release ág HEAD)

| Ellenőrzés | Állapot | Forrás |
|---|---|---|
| Windows paritás (ALT-DOCKER-PARITY) | PASS – újrafelhasznált bizonyíték, hatókör változatlan | ba6bd01, tulajdonos |
| Mentési önteszt (SELFTEST) | PASS – újrafelhasznált, **nem production-bizonyíték** | 8f3a4ed, tulajdonos |
| Production read-only tényállás | változatlan: PG 17.6, Vault 0.3.1, napló max 20261211000060, Karrier-verzió 0, HMAC-kulcs 0, hotfix-trigger és employer_note-védelem ép, érvénytelen employers-státusz 0 | MCP read-only lekérdezés, 2026-12-17 |
| Friss production preflight JSON (`--phase=pre`) | NOT_RUN – élesítés előtt 24 órán belül kell | tulajdonos gépe |
| Friss production mentés + visszaállítás | NOT_RUN | tulajdonos gépe |
| Karrier unit tesztek | PASS 519/519 | node --test |
| tsc / lint / production build | PASS / 0 hiba (25 figyelmeztetés, változatlan) / PASS | nem titkos `.invalid` build-változókkal |
| Kereszt-modul unit tesztek | Route 3145/3154 – a 9 hiba ismert baseline (forrásszintű, egyik sem importál módosított csomagot); family, security, hooks, rest-points PASS | node --test |
| Production függőségek | FAIL: critical 2, high 3 (B/C-t blokkolja; A-nál a jelenlegi élesnél nem rosszabb) | npm audit |
| Titokkeresés (követett fájlok + új commitok) | PASS | readiness + bundle-ellenőrzés |
| Hosztolt teszt | BLOCKED – NOT_SATISFIED | – |
| Jogi / DPIA / referencia / munkaközvetítés | BLOCKED – nincs írásos jóváhagyás | – |
| v0.5 referenciacsomag | BLOCKED – `vk-reference-data-v1.json`, `vk-skills-description-hu.json` hiányzik | – |

Nem futott (NOT_RUN): böngészős E2E, PostgREST/RLS HTTP-teszt, hosztolt teszt, production mentés, PDF-export kézi ellenőrzése.

## 3. E munkamenet javításai

- Függőségek: next 14.2.5 → 14.2.35 + semver-en belüli tranzitív javítások (production 18 → 13; critical 2 → 2, high 8 → 3).
- F2-hiba: a rosszul elhelyezett függvényszintű `'use server'` eltávolítva (Next 15 alatt fordítási hiba lett volna; viselkedés változatlan).
- Biztonság: a régi értesítő-leiratkozás időállandó HMAC-összehasonlítást és szigorú bemenet-ellenőrzést kapott (opt-out a lezárás után is működik).
- Akadálymentesség: 72 halvány szürke szöveg (≈1,7–2,9:1) → `text-gray-500` (≈4,8:1) 30 Karrier-fájlban, statikus regressziós teszttel. Teljes WCAG-megfelelőséget ez nem igazol.
- Referenciaadat: szakértői validációs CSV-export (forrás / érték / bizonytalanság / jóváhagyás külön, mindig „NEM VALIDÁLT”).
- Release: egységes readiness-jelentés, PowerShell 5.1 belépési pont, opt-in A-technical kapu, bizonyíték-nyilvántartás.
- Izolált Next 15.5.31 vizsgálat külön ágon (build PASS), a release ágba nem került.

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

## 6. Összevont tulajdonosi döntések

| # | Döntés | Javaslat | Alternatíva | Kockázat | Költség | Következmény |
|---|---|---|---|---|---|---|
| D1 | A szakasz alternatív bizonyítékkal (hosztolt teszt nélkül) | **Elfogadás** a friss production mentés és preflight után, `.vk-release/alt-risk-acceptance.json` aláírásával | várni hosztolt projektre (fizetős vagy szabad hely) | a DDL tényleges lefutása hosztolt platformon nem előzetesen igazolt; mérsékli: egy tranzakció, PG 17.6 paritás, read-only preflight | 0 Ft | A=GO lehet; B/C változatlanul zárt |
| D2 | Next.js biztonsági migráció 15.5.x-re | **Elfogadás** külön ágon, a Karrier A szakasza után, minden modul kézi regressziójával | 14.2.35-ön maradni (ismert critical RCE/SSRF advisory-k) | keretrendszer-váltás minden modulban (44 fájl codemod) | 0 Ft, fejlesztési idő | B/C feltétele; a jelenlegi éles oldal kitettségét is csökkenti |
| D3 | Hosztolt teszt B előtt | **Felülvizsgálat** a pilot előtt (pl. ideiglenesen szabaduló ingyenes hely) | a B szakaszt is alternatív bizonyítékkal | pilotnál valódi felhasználói adat | 0 Ft / fizetős opció | dönti a B kapu módját |
| D4 | Jogi dokumentumok, DPIA, munkaközvetítési minősítés | írásos jóváhagyás szakértőtől | pilot elhalasztása | jogi | külső | B feltétele |
| D5 | v0.5 referenciacsomag és szakmai validáció | a csomag átadása + szakértői validáció a CSV-exporton | pilot referenciaadat nélkül (ismeretlen = üres) | szakmai | külső | B feltétele |
| D6 | maplibre-gl / adm-zip / zod major frissítés | az érintett modulok gazdáival külön | maradás + kitettségcsökkentés | XSS (térkép), zip bomb | 0 Ft | B/C audit-kapu |

A kockázatelfogadás formátuma (helyi, gitignore-olt fájl, nem kerül a repóba):
`{"accepted_by":"<név>","accepted_at":"<ISO idő>","scope":"A-technical","commit":"<HEAD teljes SHA>"}`

Új infrastruktúraköltség: **0 Ft**.
