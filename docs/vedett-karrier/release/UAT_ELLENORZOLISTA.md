# Védett Karrier – tulajdonosi elfogadási ellenőrzőlista (UAT, 45–60 perc)

Az UAT-indító (`vk-master-runner.ps1 -Uat`) mindent előkészít: helyi adatbázis, migrációk, szintetikus fiókok, alkalmazás.
A böngésző és a fióklista (`.vk-test-env\uat-accounts.local.md`) magától megnyílik. SQL-re, Supabase-re, Dockerre, Gitre és
fájlszerkesztésre nincs szükség. A technikai ellenőrzéseket (jogosultság, adatbiztonság, regresszió) az automatizált tesztek már
elvégezték. Itt csak az számít, amihez emberi megítélés kell.
Minden adat szintetikus. A fiókok nem production fiókok.

Mobilnézet: a böngészőben F12 → eszköz-ikon (Ctrl+Shift+M) → 375 px szélesség.

## A. Munkakereső – friss fiók (`uat-uj-felhasznalo`) · ~15 perc
1. Kijelentkezett állapotban nyisd meg a `/vedett-karrier` oldalt. Érthető-e első olvasásra, mire való, és mi a következő lépés?
2. Jelentkezz be. Menj végig a hozzájárulási oldalon. Érthető-e, mihez járulsz hozzá, és hogyan vonható vissza?
3. Munkaprofil: válaszolj 5–6 kérdésre, és használd a „Nem tudom” és a „Helyzettől függ” választ is. Lépj vissza egy lépést, majd töltsd újra az oldalt. Megmaradt-e minden? Egyértelmű-e a mentés visszajelzése?
4. Képességek és érdeklődés: tud-e a felhasználó hiba nélkül haladni, és kihagyni, amit nem akar kitölteni?

## B. Munkakereső – kitöltött profil (`uat-kitoltott`) · ~15 perc
5. Karrieriránytű: hasznosak-e az irányok? Nem minősít-e, és nem ígér-e elhelyezkedést?
6. Munkakörök és lehetőségek: nyisd meg az „UAT adminisztratív munkatárs” munkakört és a kompatibilitási oldalt. Próbáld ki az egyszerű és a részletes nézetet is. Érthető-e, mi kedvező, hol lehet eltérés, mi hiányzik, és mit érdemes megkérdezni?
7. Preferencialap: válassz ki elemeket, nézd meg az előnézetet, töltsd le a PDF-et, hozz létre megosztási linket, és vond vissza. Vállalható-e a dokumentum egy munkáltató előtt?

## C. Munkáltató (`uat-munkaltato`) · ~12 perc
8. Hozz létre egy új munkakört, és töltsd ki néhány lépését. Az automatikus mentés észrevehető és megnyugtató-e? Érthető-e a „Nem tudjuk” és a „Helyzettől függ” lehetőség?
9. Nézd meg az előnézetet, aktiváld a munkakört, majd szüneteltesd vagy archiváld. Logikus-e a sorrend? Nem ösztönöz-e a felület kedvezőbb értékek megadására?

## D. Szakértő és adminisztrátor · ~8 perc
10. `uat-szakerto` – szakértői validáció: hozz döntést egy tételről (elfogadás vagy módosítás indoklással), és nézd meg a verziótörténetet. Áttekinthető-e a munkafelület?
11. `uat-admin` – munkáltatók kezelése: érthető-e a jóváhagyási állapot és a felfüggesztés?

## E. Összbenyomás · ~5 perc
12. Vállalható-e a teljes termékélmény egy korlátozott pilothoz? (A jogi, szakértői és production-kapuktól függetlenül.)

A végén az indító 8 összefoglaló kérdést tesz fel. Válaszolj rájuk (I = igen / R = részben / N = nem, rövid megjegyzéssel). A jegyzőkönyv
helye: `.vk-test-env\uat-report.md`, a tesztelt commit és futásazonosító megjelölésével. Ha bármelyik válasz „részben” vagy „nem”,
javítás következik, és csak az érintett rész ismétlődik.

**A tulajdonosi elfogadás NEM production-telepítési engedély.**
