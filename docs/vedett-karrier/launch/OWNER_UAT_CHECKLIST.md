# Védett Karrier 1.0 – tulajdonosi elfogadási ellenőrzőlista (20–30 perc)

**F32 óta az indító alapból UAT-KIPRÓBÁLÁST indít:** saját, izolált helyi szerver, szintetikus adatok, a böngésző a
telepítés és a **menünavigációs előellenőrzés** után nyílik meg (kb. 15–25 perc). Ez felfedező mód: az eredmény NEM
elfogadás és NEM release-bizonyíték. Elfogadási UAT-hoz az indítás előtt: `$env:VK_GATE = '1'` (előtte FAST_RELEASE_GATE).
SQL, Docker vagy parancssori lépés nincs.

**Minden funkció a menüből érhető el** – a fejléc „Védett Karrier”, „Védett Útvonal” és (adminnak) „Admin” menüpontjából,
onnan kattintással. Hogy mi érhető el és mi nem kipróbálható helyben (NOT_TESTABLE), azt a
`.vk-test-env/uat-nav-check.md` mutatja. A fiókok és jelszavak: `.vk-test-env/uat-accounts.local.md` (helyi, nem production):

| Fiók | Mire való |
|---|---|
| `uat-uj-felhasznalo` | friss munkakereső: bevezetés és hozzájárulás |
| `uat-kitoltott` | munkakereső kitöltött profillal, képességekkel, mentett lehetőséggel: Iránytű, kompatibilitás, preferencialap, adatok törlése |
| `uat-munkaltato` | jóváhagyott munkáltató: 3 aktív munkakör + lehetőség, 1 piszkozat munkakör, 1 piszkozat lehetőség, 1 moderációra visszatartott lehetőség |
| `uat-munkaltato-fuggo` | jóváhagyásra váró munkáltató (az admin jóváhagyhatja) |
| `uat-admin` | admin: Admin → „Védett Karrier – munkáltatók”, onnan a teljes Karrier-admin |
| `uat-szakerto` | szintetikus szakértő: Védett Karrier → „Szakértői validáció” |

| Idő | Blokk | Mit nézz meg | Kérdés |
|---|---|---|---|
| 0–4 perc | Első benyomás | `/vedett-karrier` asztali és mobil nézetben; „Hogyan működik”, „Mit nem csinál” | Érthető-e, illeszkedik-e a Védett Sarok hangneméhez? |
| 4–10 perc | Álláskeresői út | hozzájárulás → munkaprofil (szakítsd meg, gyere vissza) → képességek → Iránytű | Logikus-e, nem infantilizáló, nem diagnosztizáló? |
| 10–14 perc | Böngészés | lehetőségek: keresés, szűrő, egy kompatibilitási magyarázat | Őszinte-e az ismeretlen adatok jelzése? |
| 14–20 perc | Munkáltatói út | munkakör-varázsló (súgó, „Nem tudjuk / Helyzettől függ”), előnézet, közzététel-kérés | Használható-e egy átlagos HR-es számára? |
| 20–25 perc | Admin | admin kezdőlap (üzemmód-tábla), a munkáltatói lehetőség jóváhagyása vagy visszaküldése | Átlátható-e, biztonságosnak érzed-e? |
| 25–30 perc | Saját adatok | preferencialap megosztása, majd visszavonása; hozzájárulás visszavonása és törlés (megerősítéssel) | Egyértelmű-e, mi törlődik és mi marad? |

A futtató rögzíti az I/R/N válaszokat (`uat-report.md`). A tulajdonosi elfogadás **nem** production-telepítési
engedély; a jogi, szakértői és production-kapuk változatlanok. Részletes (45–60 perces) bejárás a teljes regresszió
utáni opcionális mély ellenőrzésre: `docs/vedett-karrier/release/UAT_ELLENORZOLISTA.md`.
