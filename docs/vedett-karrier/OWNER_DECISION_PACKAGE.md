# Védett Karrier – összevont jóváhagyási és döntési csomag

Állapot: **egyik tétel sincs jóváhagyva.** A readiness és a release-check egyiket sem tekinti automatikusan teljesültnek, és nem
hoz létre elfogadási fájlt. A jóváhagyásokat a tulajdonos (illetve az illetékes szakértő) adja meg írásban; a technikai rögzítés:
`VK_RELEASE_APPROVALS` (vesszővel elválasztva) és a helyi, gitignore-olt `.vk-release/alt-risk-acceptance.json`.
Új infrastruktúraköltség egyik javasolt megoldásnál sincs (külső szakértői díj lehet).

## Az A szakaszhoz (technikai telepítés, zárt funkciókapuk) szükséges

| # | Döntés | Miért kell már a telepítéshez | Javaslat | Alternatíva | Kockázat | Következmény |
|---|---|---|---|---|---|---|
| **L0** | A telepítés saját adatkezelési hatása (`deploy-data`) | az F1 **nem visz át és nem másol** régi munkáltatói adatot: a régi munkáltatóhoz kötött Karrier-sorokat archiválja (törlés nélkül), a régi `employers` tábla érintetlen marad; az F2 a régi VédettMunka-táblák kliens-hozzáférését zárja le (adat megmarad); az F5 üres hozzájárulás-/HMAC-táblákat hoz létre. Új felhasználói adatgyűjtés nem nyílik. Részletek: lent, „L0 tételesen”. | írásos megerősítés: (1) a régi munkáltatói rekordok és az archivált sor megőrzési ideje és törlési rendje, (2) az érintetti kérelmek (hozzáférés, törlés) kezelése a lezárt táblákra | a régi adatok azonnali, visszafordíthatatlan törlése – **nem javasolt, és ez a csomag nem tartalmazza** | alacsony: nincs új cél és nincs adatátvitel; marad a megőrzési idő kérdése | nélküle az A NO-GO |
| **D1** | Hosztolt teszt nélküli technikai telepítés (alternatív bizonyíték) | a hosztolt kapu NOT_SATISFIED (0 Ft feltétel) | elfogadás a friss production mentés, read-only preflight és Windows E2E után | várni egy ingyenes hosztolt helyre | a DDL hosztolt platformon nincs előzetesen lefuttatva; mérsékli: egy tranzakció, PG 17.6 paritás, preflight | A=GO lehet, B/C zárva |

## L0 tételesen (a tényleges F1/F2/F5 SQL és a production read-only darabszámai alapján, 2026-12-20)

Forrás: `supabase/deploy/vedett_karrier_f1_atomic.sql` (F1 + F1.2 cutover), `20261213000000_vedettmunka_legacy_access_lockdown.sql` (F2),
`20261215000000_vedett_karrier_legal_consent.sql` (F5). Production darabszámok (csak `count(*)`, READ ONLY tranzakció): régi `employers` **2**,
`vk_job_roles` **1**, `vk_opportunities` 0, `vk_employer_workplaces` 0, `job_role_env_values` 0, régi `job_posts` 0; `vk_employers` még nem létezik.

| Kérdés | Tényleges hatás |
|---|---|
| Mely régi munkáltatói adatok érintettek? | A 2 régi `employers` rekord tartalma **nem változik**. Az 1 meglévő `vk_job_roles` sor (régi munkáltatóhoz kötött) archiválódik. |
| Másolódik-e adat? | **Nem.** Az F1 új, üres `vk_employers` táblát hoz létre; régi rekordból nem tölt fel semmit. Új munkáltató csak új regisztrációval és admin-jóváhagyással jön létre. |
| Mi archiválódik? | `vk_job_roles` → `archived`, `vk_opportunities` → `closed`, `vk_employer_workplaces` → inaktív, ha nincs új (`vk_employer_id`) tulajdonosuk; az előző állapot és az időpont mentve (`legacy_archived_*`), visszaállítható (ROLLBACK-szkript). Jelenleg ez 1 sort érint. |
| Mely táblák maradnak meg? | Minden: `employers`, `job_posts`, `job_alerts`, `job_applications_log`, `job_reports`, `vm_*` – adat, RLS és hotfix-triggerek változatlanok. Tábla, oszlop vagy sor nem törlődik. |
| Milyen jogosultságok szűnnek meg? | F2: `anon` és `authenticated` minden joga a 10 régi VédettMunka-táblán (olvasás, írás, törlés). F1.2: a régi `employers`-alapú RLS-szabályok a Karrier-táblákon; az archivált sorok kliensről nem módosíthatók. A `service_role` (adatvédelmi kérelmek, export, törlés) és a fióktörlési kaszkádok működnek; a régi FK `ON DELETE SET NULL`-ra vált, így egy régi munkáltató törlése az archivált sort nem törli. |
| Adatmegőrzés, érintetti jogok | A régi adatok megőrzött, kliens elől elzárt adatként maradnak; hozzáférési/törlési kérelem adminisztratív úton (service_role) teljesíthető. A megőrzési idő **tulajdonosi és jogi döntés** (L0). Az állásértesítő-leiratkozás nincs lezárva. |
| Átkerül-e régi szakmai tartalom vagy üzleti logika? | **Nem.** Az F1 a régi szakmai tartalmat és logikát nem használja; a Karrier-kód régi VédettMunka-modult nem importál (statikus teszt: `vk-legacy-sunset-f2.test.ts`). |
| Kell-e egyáltalán átvezetés? | Nem. A jelenlegi megoldás már a teljesen elkülönített, adatminimalizáló változat: új tábla, üres induló állapot, a régi adat csak megőrzött, elzárt formában marad. |

## Az A szakasz pontos határa (mi működik és mi nem a technikai telepítés után)

| Engedélyezett az A után | Tiltott / zárva az A után |
|---|---|
| Az F1+F2+F4+F5 adatbázis-objektumok létrejönnek egy tranzakcióban; HMAC-kulcs a Vaultban | Bármely `vk_settings` funkciókapu nyitása (a release-check és a postflight ezt FAIL-nek veszi) |
| Az 1 régi kötésű `vk_job_roles` sor archiválása (visszaállítható) | Munkáltatói regisztráció, munkakör-publikálás, Karrieriránytű, kompatibilitás, preferencialap, megosztás |
| A régi VédettMunka-táblák kliens-hozzáférésének lezárása (adat megmarad) | Új személyes adat gyűjtése; hozzájárulás bekérése; nyilvános Karrier-oldalak |
| A Karrier-kód telepítése zárt kapukkal (a régi URL-ek lezáró oldala) | Pilot-felhasználók felvétele (B), nyilvános megnyitás (C) |
| Admin- és service_role-műveletek (érintetti kérelmek, export, törlés) | Adattörlés a régi táblákból (külön jogi döntés nélkül) |

Visszalépés: az F1 egy tranzakció (részleges állapot nem marad); hibánál a release megáll. Telepítés utáni visszaállítás: a
dokumentált ROLLBACK-szkript (archivált sorok visszaállítása) + Vercel előző deployment; teljes adatbázis-visszaállítás csak külön
jóváhagyással.

## Ki dönt miről

- **Tulajdonosi döntés (most meghozható, nem igényel külső szakértőt):** L0 megőrzési idő és törlési rend; D1 (alternatív bizonyíték elfogadása
  az A szakaszhoz); D3 pilot keretei.
- **Külső jogi/szakmai ellenőrzés kell (a tulajdonos nem helyettesítheti):** L1 ÁSZF és adatkezelési tájékoztató, L2 DPIA, L3 adatfeldolgozók és
  adattovábbítás, L4 munkaközvetítési minősítés, L5 referenciaadat szakmai validációja.
- Semmi sem tekinthető jóváhagyottnak, amíg nincs írásos döntés; a readiness ezt nem tudja és nem is próbálja kikövetkeztetni.

## D1 – az alternatív (helyi Docker) bizonyíték kockázatai közérthetően

Igazolt: a valódi release-SQL a production Postgres-verzión (17.6.1.127) nem superuser szerepkörrel lefut, hiba esetén teljesen visszagörgetődik,
a jogosultsági és RLS-szabályok a valódi API-n át működnek, a böngészős folyamatok helyi szerveren végigmennek. **Nem igazolt:** a Supabase hosztolt
platform saját beállításai (pooler, Auth-konfiguráció, kiterjesztés-jogok) – ezeket a production read-only preflight ellenőrzi, de előzetes
hosztolt futtatás nincs. Mérséklés: egyetlen tranzakció (részleges állapot nem marad), friss mentés és visszaállítási próba közvetlenül előtte,
a funkciókapuk zárva maradnak. STOP: bármely preflight-, mentés- vagy utóellenőrzési hiba.

## Pilot feltételei és mérőszámai (D3 javaslat)

Feltétel: L1–L5 írásos jóváhagyása, A szakasz éles utóellenőrzése PASS. Keret: legfeljebb 10 nevesített résztvevő és 3 jóváhagyott munkáltató,
4 hét, kapunként nyitva, bármikor visszavonható. Mérőszámok (összesítve, személyes adat nélkül): befejezett profilok aránya, hozzájárulás-visszavonások
száma, hibajelzések és akadálymentességi panaszok száma, adminisztrátori jóváhagyási idő, runtime hibák. Összesített alkalmassági pontszám és
munkavállalói rangsor nem mérőszám és nem készül.

## A B szakaszhoz (korlátozott pilot) szükséges

| # | Döntés | Javaslat | Alternatíva | Kockázat | Költség | Következmény |
|---|---|---|---|---|---|---|
| **L1** | Jogi dokumentumok (adatkezelési tájékoztató, ÁSZF – jelenleg „tervezet” jelöléssel) | jogász írásos jóváhagyása (`legal`) | pilot elhalasztása | jogi | külső | B feltétele |
| **L2** | DPIA (különleges adat: neurodivergens önbevallás, egészséggel összefüggő preferenciák) | DPIA elkészítése/jóváhagyása (`dpia`) | – (kötelező) | magas, adatvédelmi | külső | B feltétele |
| **L3** | Adatfeldolgozók és adattovábbítás (Supabase, Vercel, e-mail, Upstash – régió, szerződés) | a meglévő szerződések/DPA-k listázása és jóváhagyása az L1 részeként | – | jogi | 0 Ft | B feltétele |
| **L4** | Munkaközvetítési jogi minősítés (munkáltatói lehetőségek megjelenítése) | írásos minősítés (`placement`) | lehetőségkártyák nélküli pilot | jogi/engedélyezési | külső | B feltétele |
| **L5** | Szakmai referenciaadat-validáció (v0.5) | a csomag importja (`import-reference-zip.ps1`), majd szakértői átnézés a CSV-exporton (`reference`) | pilot referenciaadat nélkül (ismeretlen = üres) | szakmai | külső | B feltétele |
| **D2** | Hosztolt teszt a pilot előtt | felülvizsgálat a pilot előtt | a pilot is alternatív bizonyítékkal | valódi felhasználói adat | 0 Ft / fizetős | a B kapu módja |
| **D3** | Pilot engedélyezése (allowlist, időtartam, visszavonás) | kis létszámú, nevesített pilot, a kapuk egyenkénti nyitásával | – | – | 0 Ft | B indítása |

## A C szakaszhoz

| # | Döntés | Javaslat |
|---|---|---|
| **D4** | Nyilvános indulás | a pilot értékelése után; a nem blokkoló függőségi tételek (supabase-js/ssr, gtfs-realtime-bindings) ütemezése |

## Rögzítés (csak a tényleges írásos jóváhagyás után)

- `VK_RELEASE_APPROVALS=deploy-data` → A; `deploy-data,legal,dpia,reference,placement` → B/C.
- D1: `.vk-release/alt-risk-acceptance.json` = `{"accepted_by":"<név>","accepted_at":"<ISO>","scope":"A-technical","commit":"<HEAD teljes SHA>"}`.
- Egy magas kockázatú függőségi tétel ideiglenes elfogadása csak a `docs/security/dependency-risk-register.json`-ban, a tulajdonos
  aláírásával, lejárati dátummal lehetséges (critical sosem). Jelenleg nincs ilyen tétel.
