# Védett Karrier 1.0 – tulajdonosi elfogadási ellenőrzőlista (45–60 perc)

A Windows-indító (`vk-start-rc-<sha>.ps1`) a technikai futás után `-Uat` módban megnyitja a böngészőt a helyi
szerveren, szintetikus fiókokkal (`.vk-test-env/uat-accounts.local.md`). SQL, Docker vagy parancssori lépés nincs.
Csak emberi megítélést igénylő kérdések; a gépi ellenőrzéseket a futás már elvégezte.

| Idő | Blokk | Mit nézz meg | Kérdés |
|---|---|---|---|
| 0–8 perc | Kezdőlap és első benyomás | `/vedett-karrier` asztali és mobil nézetben; „Hogyan működik”, „Mit nem csinál”, GYIK | Érthető-e első használatra, illeszkedik-e a Védett Sarok hangneméhez? |
| 8–20 perc | Álláskeresői út | hozzájárulás → munkaprofil (szakítsd meg, gyere vissza: folytatódik) → képességek → Iránytű → fejlődési terv → mentett lehetőségek | Logikus-e, nem infantilizáló, nem diagnosztizáló? |
| 20–28 perc | Böngészés és kompatibilitás | lehetőségek: keresés, szűrő, lapozás, vissza gomb, összehasonlítás, bejelentés; egy lehetőség kompatibilitási magyarázata | Hasznos-e, őszinte-e az ismeretlen adatok jelzése? |
| 28–34 perc | Preferencialap | kiválasztás, előnézet, PDF, megosztás (1/3/7 nap), visszavonás → a link megszűnik | Vállalható-e a megosztás és az adatvédelmi szöveg? |
| 34–44 perc | Munkáltatói út | munkakör-varázsló a súgószövegekkel, „Nem tudjuk / Helyzettől függ”, lehetőség előnézet, közzététel, archiválás | Használható-e egy átlagos HR-es számára? |
| 44–52 perc | Admin és szakértő | admin kezdőlap (üzemmód-tábla), lehetőségek moderálása (visszaküldés javításra, bejelentések), szakértői munkafelület – mobilon is | Átlátható-e, biztonságosnak érzed-e a moderálást? |
| 52–60 perc | Saját adatok | hozzájárulás visszavonása és saját adatok törlése (megerősítéssel) | Egyértelmű-e, mi törlődik és mi marad? |

A végén a futtató rögzíti az I/R/N válaszokat (`uat-report.md`). A tulajdonosi elfogadás **nem** production-telepítési
engedély; a jogi, szakértői és production-kapuk változatlanok.
