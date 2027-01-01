# Védett Karrier 1.0 – tulajdonosi elfogadási ellenőrzőlista (20–30 perc)

A Windows-indító a **FAST_RELEASE_GATE** PASS-a után `-Uat` módban megnyitja a böngészőt a saját, izolált helyi
szerveren, **szintetikus fiókokkal** (`.vk-test-env/uat-accounts.local.md`; nem production-fiókok). SQL, Docker vagy
parancssori lépés nincs. Csak emberi megítélést igénylő kérdések – a gépi ellenőrzéseket a gyors kapu már elvégezte.
Ha a gyors kapu nem PASS, az indító felajánlja a **felfedező** kipróbálást: ugyanez a lista, de az eredmény NEM elfogadás.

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
