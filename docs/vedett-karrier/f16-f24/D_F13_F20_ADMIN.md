# D munkafolyamat – F13 pilotadminisztráció és F20 egységes Védett Karrier adminfelület

Állapot: implementálva és LINUX-LOCAL igazolva (helyi Docker-Supabase + `next build`/`next start`, port 3205). Windows-, CI- és
hosztolt bizonyíték nincs. Valódi pilot nem indult; minden adat szintetikus (`@e2e.invalid`). Production érintetlen.

## Implementált funkciók

### F13 – pilot
- Admin: pilot létrehozása (piszkozat), kezdő/záró nap (budapesti nap eleje–vége), munkakeresői és munkáltatói limit, megőrzési idő.
  Alapértelmezés 10 / 3 / 28 nap / 90 nap megőrzés / 14 napos meghívó – **csak az űrlap előtöltése**, környezeti változóval
  felülírható (`VK_PILOT_DEFAULT_MAX_PARTICIPANTS`, `…_MAX_EMPLOYERS`, `…_DURATION_DAYS`, `…_RETENTION_DAYS`, `…_INVITATION_TTL_DAYS`,
  `VK_PILOT_MIN_CELL`); az üzleti logika a pilot saját, DB-ben tárolt korlátait használja (`lib/vedett-karrier/pilot/config.ts`).
- Állapot: indítás / szüneteltetés / lezárás megerősítéssel; idempotens (azonos állapot = nincs változás), optimista
  verzióellenőrzés (`row_version`, konkurens módosításnál 40001 → „töltsd újra”), lezáráskor a fel nem használt meghívók
  visszavonása, lezárt pilot nem indítható újra. Indítás CSAK nyitott `pilot_enabled` + `personal_features_enabled` kapuval
  (a meglévő `vk_pilot_set_status` szabálya) – productionben zárt → a pilot inaktív.
- Adatok és limitek módosítása (a limit nem csökkenthető az aktív résztvevőszám alá).
- Meghívók: létrehozás (a nyers kód egyszer jelenik meg, csak a SHA-256 lenyomata tárolódik), visszavonás (idempotens),
  lejárat; guard-trigger: a felhasznált/visszavont meghívó közvetlen UPDATE-tel sem „éleszthető újra”.
- Résztvevők álnéven (`R-xxxxxxxxxx`, pilotonként eltérő), eltávolítás (idempotens), kilépés.
- Összesített visszajelzés és strukturált hibajelzés (`kind`, `bug_category`, `severity`): csoportonként k ≥ 3 (alapból 5) alatt
  rejtve, szabad szöveg soha (csak darabszám); a korábbi `vk_pilot_export` is az elrejtő összesítést adja.
- Export (JSON letöltés, naplózva), a pilot saját auditnaplója a felületen.
- Résztvevői oldal `/vedett-karrier/pilot`: bejelentkezés + a személyes funkciók zárt kapuja (`isKarrierPersonalOpen`, production:
  mindig zárt); meghívó beváltása (hivatkozásból előtöltve), visszajelzés, hibajelzés, kilépés megerősítéssel (a visszajelzések
  törlődnek). Middleware: noindex/no-store/no-referrer + 30/perc sebességkorlát.
- A pilot-tagság semmilyen kaput nem kerül meg (DB-teszttel igazolva: munkáltatói írás jóváhagyott fiók nélkül és
  `career_profiles` írás hozzájárulás nélkül megtagadva).

### F20 – egységes adminfelület (`/admin/vedett-karrier`)
- Kezdőlap: csak összesített darabszámok (munkáltatók, munkakörök, lehetőségek, zárolások, szakértők, pilotok, 24 órás
  adminesemények), validációs előrehaladás, technikai állapot (DB- és alkalmazásszintű kapuk – csak megtekintés), anomáliák
  („hibák”: aktív pilot zárt kapuval / lejárt időszakkal, aktív munkakör/lehetőség nem jóváhagyott munkáltatónál, alacsony
  kitöltöttségű aktív munkakör, moderált-mégis-aktív elem, 7 napnál régebben váró munkáltató). Személyes profiladat nincs.
- Munkáltatók: a meglévő oldal integrálva (közös almenü), munkáltatónkénti státusztörténet, **minden döntés megerősítést kér**
  (a jóváhagyás és az újraaktiválás is), felfüggesztés/elutasítás indoklással.
- Munkakörök minőségellenőrzése: a meglévő F12 `assessQuality` + aktiválási küszöb újrahasznosítva; kritikus jelzések elöl;
  belső munkáltatói megjegyzés nem jelenik meg. Moderálás indoklással.
- Lehetőségek moderálása (tartalom látszik, kapcsolattartó neve nem).
- Moderálás: `vk_admin_moderation_holds` – zároláskor az elem (munkakörnél a lehetőségei is) piszkozatba kerül, zárolás alatt
  trigger tiltja a közzétételt; a munkáltató látja a saját zárolása okát; feloldás után újra közzéteheti.
- Szakértői szerepkörök (`vk_validation_experts`): megadás e-mail alapján (csak regisztrált felhasználónak, magának nem,
  legalább egy kompetencia), visszavonás / újraaktiválás – idempotens, naplózott.
- Referenciaadatok: importnapló, használatban lévő készlet, validációs csomagonkénti előrehaladás és aktuális döntésmegoszlás.
- Egységes auditnapló: `vk_admin_audit_events` (append-only, csak SECURITY DEFINER függvény/trigger írja, csak admin olvassa)
  + `vk_employer_status_events`.

### Biztonsági modell
Háromrétegű ellenőrzés: `/admin` layout → oldalszintű `requireVkAdmin()` → DB (`is_admin()` minden admin-RPC elején).
Server Action egyetlen ellenőrzött belépési ponton (`lib/vedett-karrier/admin/actions.ts`, zod discriminated union), service_role
nélkül, a bejelentkezett admin nevében; a nyers DB-hibaüzenet nem jut ki (magyar leképezés). A belső naplózó `vk_admin_audit`
függvény authenticated szerepkörnek nem hívható (hamisítás ellen).

## Migráció
`supabase/migrations/20261229000400_vedett_karrier_admin_pilot.sql` – additív, idempotens (kétszer alkalmazva hibátlan), RLS minden
új táblán, anon semmit nem kap, SECURITY DEFINER mindenhol `SET search_path = public, pg_temp`. Felvéve a
`scripts/vk-test-env/manifest.mjs`-be (`f13-f20-admin-pilot`). Módosít: `vk_pilot_export` (CREATE OR REPLACE – elrejtő összesítés,
azonos kulcsok), `vk_pilot_feedback` névtelen tartalmi CHECK-je (`vk_pilot_feedback_check` → `vk_pilot_feedback_content_check`,
a hibajelzés kategóriája is elég). Új triggerek: `vk_pilot_programs`, `vk_pilot_invitations`, `vk_pilot_participants`,
`vk_validation_experts` (napló/guard), `vk_job_roles`, `vk_opportunities` (moderálási zárolás).

## Fájlok
- `lib/vedett-karrier/pilot/{config,model,participant-actions}.ts`, `lib/vedett-karrier/admin/{model,data,actions,guard}.ts`
- `app/admin/vedett-karrier/{page.tsx, munkakorok, lehetosegek, szakertok, referenciaadatok, naplo, pilotok, pilotok/[id], pilotok/[id]/export}`,
  `app/admin/vedett-karrier/munkaltatok/page.tsx` (integrálva), `app/vedett-karrier/pilot/page.tsx`
- `components/vedett-karrier/admin/{VkAdminShell,VkAdminActionButton,VkPilotForm,VkPilotInvite,VkExpertGrantForm}.tsx`,
  `components/vedett-karrier/admin/VkEmployerDecisionButtons.tsx` (megerősítés), `components/vedett-karrier/pilot/VkPilotParticipant.tsx`
- Közös fájlok (minimális): `middleware.ts` (pilot: noindex + sebességkorlát), `scripts/vk-test-env/manifest.mjs` (1 sor),
  `scripts/e2e/vedett-karrier-employer-e2e.mjs` (megerősítő kattintás, „Újraaktiválás” címke, státuszvárakozás `.first()`),
  `__tests__/vedett-karrier/vk-cutover-f1-2.test.ts` (a későbbi additív `*_vedett_karrier_*` migrációk nem „régebbiek”).
- Tesztek: `__tests__/vedett-karrier/vk-admin-pilot-f13-f20.test.ts`, `scripts/vk-test-env/admin-pilot-db-test.mjs`,
  `scripts/vk-test-env/admin-pilot-browser-e2e.mjs`.

## Tesztek és tényleges eredmények (2026-12-28, LINUX-LOCAL)
| Teszt | Eredmény |
|---|---|
| Új unit (`vk-admin-pilot-f13-f20`) | 14/14 PASS |
| Teljes Karrier unit-csomag (`__tests__/vedett-karrier/*.test.ts`) | 660/660 PASS |
| F21 statikus SQL-audit (az új migrációval) | 6/6 PASS |
| `admin-pilot-db-test.mjs` (PostgREST + Postgres; nem admin / munkáltató / szakértő / anon × 16 admin-RPC, konkurens állapotváltás és módosítás, konkurens munkáltató-jóváhagyás, lejárt / visszavont / felhasznált meghívó, limit túllépése, kis elemszám elrejtése, napló, moderálás, szakértők) | 67/67 PASS |
| `admin-pilot-browser-e2e.mjs` desktop 1280 + mobil 375 (8 adminoldal + résztvevői oldal axe WCAG 2.1 AA, túlcsordulás, teljes pilot- és moderálási folyamat) | 84/84 PASS |
| Meglévő `f11-f13-db-test.mjs` | 42/42 PASS |
| Meglévő `validation-db-test.mjs` | 34/34 PASS |
| Meglévő munkáltatói E2E (desktop / mobil) a saját buildön | 17/17 + 17/17 PASS |
| tsc / lint | 0 hiba / 0 hiba |

A tesztek a közös `pilot_enabled` kaput ideiglenesen nyitják és az eredeti értékre (zárva) állítják vissza.

## Nyitott hibák / megállapítások
- **Közös fejléc (nem módosítva, tiltott fájl):** az adminoknak megjelenő pilot-linkek (`components/HeaderClient.tsx`,
  `text-sni-brand-teal` fehér háttéren) axe `color-contrast` hibát adnak minden oldalon. Az E2E külön megállapításként rögzíti,
  nem rejti el; javítása a közös fejléc gazdájának feladata.
- A közös `.btn-primary` (fehér szöveg teal háttéren) kontrasztja WCAG AA alatti; a pilot-oldal ezért saját, megfelelő kontrasztú
  gombosztályt használ – a közös osztályt nem módosítottam.
- `postgrest-rls-test.mjs` nem futott (a B munkafolyamat `credentials.local.json`-ját igényli).
- Az auditnapló append-only: a tesztek által létrehozott szintetikus naplósorok nem törölhetők (a hivatkozott fiókok törlődnek).
- A résztvevői szabad szöveges megjegyzés adminnak szándékosan nem látható (adatminimalizálás); a hibajelzés strukturált
  kategóriával és súlyossággal használható. Ha a szöveg elérése szükséges, az tulajdonosi + adatvédelmi döntés.
- A `pilot.feedback_channel` readiness-tétel továbbra is BLOCKED (jogi/adatvédelmi döntés a production-használatról) – a technikai
  csatorna kész, de zárt kapu mögött.
- Nem frissítettem a `MASTER_DEVELOPMENT_STATE.json` / `BLOCKERS.md` közös állapotfájlokat (párhuzamos ütközés elkerülése);
  a B-08 „F13 admin-UI, F20” része a koordinátor integrációjakor lezárható.
