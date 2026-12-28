# B munkafolyamat – F12: teljes munkáltatói életciklus böngészőben, 12 forgatókönyv

Állapot: a 12 szintetikus munkahelyi forgatókönyv a TÉNYLEGES felületen, valódi böngészőben (Chromium, helyi `next start` a
3202-es porton + helyi Docker-Supabase) desktop (1280 px) és mobil (375 px) nézetben végigfut: **413 PASS, 0 FAIL,
0 SKIP, 50 N/A**; axe: 30 kulcsoldal-ellenőrzés, serious/critical = **0**;
CSP-sértés nincs. Futás: `vkf12s-1798494934013` (2026-12-28T22:03:34.911Z). Csak helyi, szintetikus adat (@e2e.invalid, a futás végén törölve).
Production nem érintett. Új migráció nincs.

## Szkript

`scripts/e2e/vedett-karrier-employer-scenarios-e2e.mjs`

```
VK_TEST_TARGET=local VK_APP_URL=http://127.0.0.1:3202 VK_CHROMIUM_PATH=… (+ VK_TEST_* helyi Supabase) \
  node scripts/e2e/vedett-karrier-employer-scenarios-e2e.mjs [--viewport=desktop|mobile|both] [--only=raktar,ures] [--out=<json>]
```

A forgatókönyvek ugyanazok, mint az API-szintű `scripts/vk-test-env/f11-f13-db-test.mjs`-ben
(`__tests__/vedett-karrier/fixtures/synthetic-workplaces.ts`: értékek, lefedettség, várt adatminőség; a hiányzó körülmények fele
„Nem tudjuk” / „Helyzettől függ”). Forgatókönyvenként 19 lépés:

1. regisztráció a munkáltatói feltételek kifejezett elfogadásával (nincs előre bejelölve; jogi esemény naplózva)
2. függő fiók: nincs telephely-/munkakör-/lehetőség-létrehozás (felület + PostgREST)
3. adminisztrátori jóváhagyás a szintetikus admin felületén
4. szervezeti profil a munkáltatói felületen
5. telephely · 6. munkakör + alapadatok (varázsló 1. lépés)
7. vezetett felmérés a forgatókönyv értékeivel: minden válasz automatikusan ment (a POST-válaszig vár, mentési állapot, hibajelzés
   nincs); „Nem tudjuk / Helyzettől függ” jelölés; az első értékhez „ellenőrzött” jelölés + nyilvános magyarázat + belső megjegyzés,
   majd **értékmódosítás – a kiegészítés megmarad** (DB-vel ellenőrizve); lépésváltás után a lap tetején vagyunk
8. DB-perzisztencia (minden érték és jelölés) + újratöltés: a varázsló az utolsó lépésnél folytatódik, a minták és a belső
   megjegyzés visszaolvashatók
9. kitöltöttség (fejléc = számított %) és adatminőség-jelzés (a forgatókönyv várt szintje), „nem alkalmasság” felirat, nincs pontszám
10. előnézet: a belső megjegyzés sem a látható szövegben, sem a szerver által küldött HTML-ben nincs; a nyilvános magyarázat és az
    „érdemes rákérdezni” jelzés látszik
11. aktiválás (≥80%) – vagy a kapu helyes tiltása a hiányzó feltétel megnevezésével
12. nyilvános nézet bejelentkezés nélkül + a munkakereső kompatibilitási oldala: belső megjegyzés sehol (PostgREST-en sem)
13. lehetőség létrehozása és publikálása · 14. módosítása · 15. szüneteltetése és újraaktiválása
16. másik munkáltató: szerkesztő/kezelő/lehetőség-URL-ek 404, idegen munkakörhöz nincs lehetőség-űrlap, PostgREST-írás hatástalan
17. munkakör szüneteltetése: Térkép és lehetőség nem nyilvános, a lehetőség nem aktiválható (látható hibaüzenet)
18. munkakör újraaktiválása (a kapu újra ellenőriz), majd a lehetőségé
19. archiválás: végleges, csak olvasható szerkesztő, a lehetőség lezárul, nem nyilvános

A nem aktiválható forgatókönyveknél (labor, gyartosor, bolt, takaritas, ures) a 13–15. és 17–18. lépés **N/A** (nem PASS):
lehetőség nem hozható létre – ezt a 19. lépés ellenőrzi; az archiválás piszkozatból történik.

Globális negatív ellenőrzések nézetenként:
- desktop: Szerverművelet-paraméter átírása: másik munkáltató munkakörébe nem ír (saveJobRoleDimension, saveJobRoleDimensionDetails) – PASS
- desktop: A munkáltató nem látja a munkakereső profilját (PostgREST + böngésző) – PASS
- desktop: Felfüggesztett munkáltató nem publikálhat és nem módosíthat (UI + PostgREST), a tartalma nem nyilvános – PASS
- mobile: Szerverművelet-paraméter átírása: másik munkáltató munkakörébe nem ír (saveJobRoleDimension, saveJobRoleDimensionDetails) – PASS
- mobile: A munkáltató nem látja a munkakereső profilját (PostgREST + böngésző) – PASS
- mobile: Felfüggesztett munkáltató nem publikálhat és nem módosíthat (UI + PostgREST), a tartalma nem nyilvános – PASS

A „szerverművelet-paraméter átírása” teszt a másik munkáltató böngészőjében a saját munkakörének mentési kérését az idegen
munkakör azonosítójára írja át: a szerver elutasítja, a felület hibát jelez, az adatbázis változatlan.

## Lépés- és kattintásszám forgatókönyvenként

„Válasz” = a felmérés kérdéseire adott kattintás (érték vagy „Nem tudjuk / Helyzettől függ”); „egyéb” = navigáció, mentés,
életciklus-műveletek, kiegészítés. Minden kattintás tényleges felhasználói kattintás a felületen.

| nézet | forgatókönyv | kitöltöttség | minőség | aktiválás | lépés PASS | kattintás | ebből válasz | egyéb | mezőkitöltés | POST | mp |
|---|---|---|---|---|---|---|---|---|---|---|---|
| desktop | raktar | 100% | detailed | aktiválva | 19 | 96 | 51 | 45 | 13 | 82 | 27 |
| desktop | iroda-csendes | 100% | detailed | aktiválva | 19 | 95 | 51 | 44 | 13 | 81 | 21 |
| desktop | ugyfelszolgalat | 94% | detailed | aktiválva | 19 | 94 | 50 | 44 | 13 | 80 | 21 |
| desktop | kertészet | 90% | detailed | aktiválva | 19 | 93 | 49 | 44 | 13 | 79 | 19 |
| desktop | konyha | 80% | usable | aktiválva | 19 | 91 | 46 | 45 | 13 | 77 | 20 |
| desktop | konyvtar | 100% | detailed | aktiválva | 19 | 95 | 51 | 44 | 13 | 81 | 20 |
| desktop | labor | 71% | usable | piszkozat (kapu tilt) | 14 | 74 | 44 | 30 | 10 | 65 | 14 |
| desktop | it-tamogatas | 100% | detailed | aktiválva | 19 | 95 | 51 | 44 | 13 | 81 | 22 |
| desktop | gyartosor | 51% | thin | piszkozat (kapu tilt) | 14 | 67 | 39 | 28 | 10 | 58 | 18 |
| desktop | bolt | 29% | thin | piszkozat (kapu tilt) | 14 | 63 | 33 | 30 | 10 | 54 | 14 |
| desktop | takaritas | 16% | thin | piszkozat (kapu tilt) | 14 | 60 | 30 | 30 | 10 | 51 | 12 |
| desktop | ures | 0% | thin | piszkozat (kapu tilt) | 14 | 51 | 26 | 25 | 8 | 43 | 13 |
| mobile | raktar | 100% | detailed | aktiválva | 19 | 96 | 51 | 45 | 13 | 82 | 30 |
| mobile | iroda-csendes | 100% | detailed | aktiválva | 19 | 95 | 51 | 44 | 13 | 81 | 22 |
| mobile | ugyfelszolgalat | 94% | detailed | aktiválva | 19 | 94 | 50 | 44 | 13 | 80 | 23 |
| mobile | kertészet | 90% | detailed | aktiválva | 19 | 93 | 49 | 44 | 13 | 79 | 22 |
| mobile | konyha | 80% | usable | aktiválva | 19 | 91 | 46 | 45 | 13 | 77 | 24 |
| mobile | konyvtar | 100% | detailed | aktiválva | 19 | 95 | 51 | 44 | 13 | 81 | 21 |
| mobile | labor | 71% | usable | piszkozat (kapu tilt) | 14 | 74 | 44 | 30 | 10 | 65 | 16 |
| mobile | it-tamogatas | 100% | detailed | aktiválva | 19 | 95 | 51 | 44 | 13 | 81 | 25 |
| mobile | gyartosor | 51% | thin | piszkozat (kapu tilt) | 14 | 67 | 39 | 28 | 10 | 58 | 16 |
| mobile | bolt | 29% | thin | piszkozat (kapu tilt) | 14 | 63 | 33 | 30 | 10 | 54 | 15 |
| mobile | takaritas | 16% | thin | piszkozat (kapu tilt) | 14 | 60 | 30 | 30 | 10 | 51 | 16 |
| mobile | ures | 0% | thin | piszkozat (kapu tilt) | 14 | 51 | 26 | 25 | 8 | 43 | 17 |

## Feltárt és a kódban javított hibák (gyökérok)

1. **Mentési hiba – minden értékmentés törölte a megjegyzéseket és az ellenőrzöttséget**: `upsertEnvValue` mindig NULL-ra írta a
   `public_context_note`-ot és az `employer_note`-ot, a kártya pedig mindig `SELF_REPORTED`-et küldött. Javítva: `undefined` =
   változatlan (`lib/vedett-karrier/employer/data.ts`, `actions.ts`, `DimensionQuestionCard.tsx`); a varázsló helyi állapota sem
   nullázza (`JobRoleWizard.tsx`).
2. **Teljesíthetetlen javaslatok**: az adatminőség-panel „jelölje ellenőrzöttnek” és „adjon nyilvános magyarázatot” javaslatot adott,
   de erre nem volt felület; belső megjegyzés sem volt. Új: értékhez tartozó kiegészítő panel (ellenőrzött adat, nyilvános magyarázat,
   „Belső megjegyzés – csak a szervezeted látja, soha nem jelenik meg nyilvánosan”), `saveJobRoleDimensionDetails` szerverművelet.
3. **Hiányzó életciklus**: nem volt munkakör-szüneteltetés/újraaktiválás/archiválás és lehetőség-módosítás/-szüneteltetés. Új
   (`lib/vedett-karrier/employer/lifecycle.ts`, `pauseJobRole`, `archiveJobRole`, `pauseJobOpportunity`,
   `app/vedett-karrier/munkaltato/lehetosegek/[id]/szerkesztes/page.tsx`, közös `OpportunityFields.tsx`). Séma-változás nélkül:
   szüneteltetett = korábban közzétett, jelenleg nem aktív piszkozat.
4. **Jogosultsági/láthatósági rés**: szüneteltetett/archivált munkakör aktív lehetősége nyilvános maradt volna, és nem aktív munkakör
   lehetősége aktiválható volt. Javítva: szüneteltetéskor a lehetőségek nem nyilvánosak, archiváláskor lezárulnak;
   `activateJobOpportunity` aktív munkakört követel (minimális változtatás a közös `lib/vedett-karrier/opportunity/actions.ts`-ben).
5. **Archivált munkakör szerkeszthető volt** (a kód megjegyzése szerint csak olvasható): a szerkesztő oldal és minden írási művelet
   elutasítja. A szerkesztő oldal előbb a tulajdonjogot ellenőrzi, csak utána kér le adatot.
6. **Navigáció**: a 2–5. lépésen kétszer jelent meg a Vissza/Következő gombsor; lépésváltáskor a nézet a lap alján maradt (mobilon
   az új lépés eleje nem látszott) – a globális sima görgetés miatt a kattintások félre is eshettek; a varázsló mindig az 1. lépésnél
   nyílt újra. Javítva: egy gombsor, azonnali görgetés + fókusz a címre, a lépés mentése (`saveWizardStep`).
7. **Visszajelzés nélküli műveletek**: a lehetőség aktiválása/lezárása hiba esetén csendben ugyanoda irányított; a lehetőségek a
   munkáltatói felületről nem voltak elérhetők. Javítva: rögzített kódú siker-/hibaüzenetek, lehetőséglista a munkakör kezelőoldalán,
   „Vissza a munkakörre” út.
8. **Aktív munkakörnél is „Munkakör aktiválása” gomb** (hibára futott): a 7. lépés állapotfüggő (aktív/archivált: nincs gomb;
   szüneteltetett: „Munkakör újraaktiválása”); előnézet-link.
9. **Ösztönzés kedvezőbb értékre / kitöltöttség ≠ alkalmasság**: az ordinális kérdés „Kiválasztott érték: 3 / 5” kijelzése
   pontszámnak hatott – helyette a választott címke. „Nincs jó vagy rossz válasz” útmutatás; a kitöltöttség mellett „a leírás
   teljessége – nem a munkahely minősége és nem alkalmasság”.
10. **A „Nem tudjuk / Helyzettől függ” jelölés nem látszott a nyilvános Munkakör-Térképen**, holott a felület ezt ígérte – most
    „… – érdemes rákérdezni”.
11. **Akadálymentesség**: fehér szöveg `bg-teal-600` gombon (kontraszt, axe serious) a munkakör oldalán és a lehetőség-űrlapon →
    `bg-teal-700`; `text-blue-600` linkek → `text-blue-700`.

## Tesztek és eredmények (tényleges)

- 12 forgatókönyves böngészős E2E: desktop + mobil, **413 PASS / 0 FAIL / 0 SKIP / 50 N/A**, axe
  serious/critical 0 (30 oldal), CSP-sértés 0.
- Meglévő 17 lépéses munkáltatói E2E (`scripts/e2e/vedett-karrier-employer-e2e.mjs`) ugyanezen a builden: desktop 17/17, mobil 17/17 PASS.
- Új unit: `__tests__/vedett-karrier/vk-employer-lifecycle-f12.test.ts` (11 teszt).
- Teljes Karrier unit-csomag: 657/657 PASS. `tsc --noEmit`: 0 hiba. `next lint`: 0 hiba.

## Nyitott pontok (őszintén)

- A szervezeti profil jóváhagyás után csak megjeleníthető; módosítani a meglévő RLS szerint csak függő állapotban/újrabeküldéskor
  lehet. Jóváhagyott profil szerkesztése adminisztrátori ellenőrzéssel új migrációt igényelne – nem készült.
- A 80%-os aktiválási kapu a „Nem tudjuk” jelölést nem számítja kitöltöttnek (meglévő termékszabály, nem módosítottam); ez a
  teljesebb kitöltés felé terel, de nem kedvezőbb értékek felé.
- A lépés mentése háttérben történik; ha a felhasználó azonnal bezárja a lapot, a varázsló egy lépéssel korábban nyílhat újra.
- A futtatás helyi Linux-környezetben történt; Windows-futtatás nem volt.
