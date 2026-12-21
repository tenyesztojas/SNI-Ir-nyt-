# Tulajdonosi döntési összefoglaló – közérthetően (2026-12-22)

Ez a lap a részletes `OWNER_DECISION_PACKAGE.md` rövid, közérthető változata. **Semmi nincs jóváhagyva**; ez a dokumentum
nem jóváhagyás, és nem helyettesíti a jogi vagy szakmai jóváhagyást.

## 1. Platformbiztonsági frissítés (a Karriertől független, külön döntés)

- **Mi ez?** A teljes oldal (Útvonal, Család, Közösség, admin) keretrendszerének biztonsági frissítése: Next.js 15, React 19,
  MapLibre 5, Zod 4. Adatbázis-változás nincs, Karrier-funkció nincs benne. Commit: `security/next15-standalone` HEAD.
- **Miért kell?** A jelenlegi production (Next 14) ismert, nyilvános sérülékenységeket hordoz.
- **Mi igazolt?** Helyi, izolált környezetben a teljes tesztkészlet (az ismert 8 régi Útvonal-teszthibán kívül hibátlan),
  34 böngészős ellenőrzés, a térképmotor az éles biztonsági szabályokkal, az OAuth-belépés indítása.
- **Mi nem igazolt előre?** A valódi Google-belépés végigvitele, a térképcsempék és az adminos útvonal-keresés térképe –
  ezeket a telepítés utáni automatikus ellenőrzés és egy rövid kézi próba igazolja.
- **Visszalépés:** a Vercelben egy kattintással az előző verzió; hiba esetén ez automatikusan javasolt (STOP-feltételek a
  `docs/security/NEXT15_STANDALONE_RELEASE.md`-ben). A visszalépés a régi sérülékenységeket visszahozza.
- **Döntés:** egyetlen jóváhagyás a push + production telepítés + utóellenőrzés + (feltételhez kötött) visszalépés együttesére.

## 2. L0 – a Karrier technikai telepítésének adatkezelési hatása (tulajdonosi döntés + jogi megerősítés a megőrzési időre)

- **F1 archiválás:** egyetlen régi Karrier-munkakör sor (régi munkáltatóhoz kötve) „archivált” állapotba kerül. Nem törlődik,
  az előző állapot mentve van, visszaállítható. Régi munkáltatói adat nem másolódik át az új rendszerbe.
- **F2 lezárás:** a 10 régi VédettMunka-tábla a weboldal és az alkalmazás felől elérhetetlenné válik. Az adatok megmaradnak,
  csak adminisztrátori (szerveroldali) úton érhetők el. A régi VédettMunka-oldalak egy lezáró oldalt mutatnak.
- **Adatmegőrzés – eldöntendő:** meddig maradjanak meg a régi, elzárt adatok, és mikor, milyen módon törlődjenek.
  (Javaslat: írásban rögzített megőrzési idő; azonnali végleges törlés **nem** része ennek a csomagnak.)
- **Érintetti kérelmek – eldöntendő:** ki és hogyan teljesíti a hozzáférési/törlési kérelmeket a lezárt adatokra
  (adminisztratív úton technikailag lehetséges; a felelőst és a határidőt kell rögzíteni).

## 3. D1 – telepítés hosztolt teszt nélkül (tulajdonosi kockázatvállalás, csak az A szakaszra)

A Supabase-tárhelyen előzetes próbatelepítés nincs (fizetős lenne). Helyette: a valódi telepítő SQL a productionnel azonos
adatbázis-verzión, nem rendszergazdai jogosultsággal fut le; egyetlen tranzakció (hibánál semmi nem marad félkész); friss
mentés és visszaállítási próba közvetlenül előtte; csak olvasó production-ellenőrzés előtte és utána. **Maradék kockázat:**
a Supabase saját beállításaiból eredő eltérés – ekkor a telepítés automatikusan visszagörgetődik és megáll.

## 4. Mit jelent a zárt funkciókapus telepítés (A szakasz)?

| Változik | Nem változik / továbbra sem elérhető |
|---|---|
| Az új Karrier-adatbázis létrejön (üresen), a biztonsági kulcs a titoktárba kerül | Munkáltatói regisztráció és munkakör-publikálás |
| A régi VédettMunka-oldalak lezáró oldalt mutatnak; a régi táblák elzárva | Karrieriránytű, kompatibilitás-magyarázat, munkaprofil |
| A Karrier programkódja telepítve van, de minden új funkció zárva | Preferencialap és annak megosztása; hozzájárulás bekérése |
| Admin és adatvédelmi (szerveroldali) műveletek működnek | Bármilyen új személyes adat gyűjtése; nyilvános Karrier-oldalak |

A felhasználók számára az A szakasz után új funkció **nem jelenik meg**; egyetlen látható változás a régi VédettMunka lezárása.

## 5. Később: pilot (B) és nyilvános indulás (C)

- **Pilot (B):** csak a következők írásos megléte után: L1 jogász által jóváhagyott adatkezelési tájékoztató és ÁSZF ·
  L2 DPIA (különleges adatok miatt kötelező) · L3 adatfeldolgozói lista/szerződések · L4 munkaközvetítési jogi minősítés ·
  L5 a v0.5 referenciaadatok szakmai validálása · D3 pilot-keret (javaslat: legfeljebb 10 nevesített résztvevő, 3 munkáltató,
  4 hét, bármikor visszavonható) · a böngészős tesztek teljes lefedettsége (most a referenciaadat hiánya miatt hiányos).
- **Nyilvános indulás (C):** a pilot értékelése után, külön döntéssel (D4).

## Ki dönt miről

- **Most meghozható tulajdonosi döntés:** 1. platformbiztonsági frissítés · L0 megőrzési idő és érintetti eljárás · D1.
- **Külső szakember kell, a tulajdonos nem helyettesítheti:** L1, L2, L3, L4, L5.
