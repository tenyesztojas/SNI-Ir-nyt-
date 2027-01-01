# Védett Karrier – fokozatos indulási döntések (F31)

A kiadás **nem egyetlen oszthatatlan kapu**. A meglévő, tesztelt üzemmód-mátrix (`lib/vedett-karrier/gates/launch-gate.ts`
+ DB-pár `vk_launch_mode_allows`, F39 DB- és böngészőteszt) szerint minden szint csak a saját képességeit nyitja; a többi
kódszinten zárt (F39 teszteli, hogy zárt funkció nem érhető el). Productionben `VK_LAUNCH_MODE` nélkül **CLOSED**;
a production-plafon kódváltoztatás nélkül **PUBLIC_BROWSE**. Minden döntés külön, kifejezett tulajdonosi jóváhagyás.

| Döntés | Üzemmód | Mit nyit | Technikai feltétel | Nem technikai feltétel (technikai teszt NEM helyettesíti) | Állapot |
|---|---|---|---|---|---|
| **TECHNICAL_DEPLOY_GO** | CLOSED (változatlan) | semmit – a kód és a migrációk élesbe kerülnek, minden nyilvános és személyes Karrier-képesség zárva (csak a szerepkörhöz kötött admin- és szakértői felület él) | FAST_RELEASE_GATE PASS azonos commiton natív Windowson · Linux + Windows CI zöld · migrációk additívak, visszafelé kompatibilisek (0a57e17 régi kódja az új sémán igazolva) · friss production-mentés · rollback-terv | tulajdonosi UAT (gyors kapura épülve) | NO-GO, amíg a d897fea utáni FAST_RELEASE_GATE natív Windows PASS hiányzik |
| **PUBLIC_INFORMATION_GO** | PUBLIC_INFORMATION | nyilvános tájékoztató oldalak | TECHNICAL_DEPLOY_GO | tartalmi tulajdonosi jóváhagyás; nem tartalmaz személyes adatkezelést | függ a TECHNICAL_DEPLOY_GO-tól |
| **PUBLIC_BROWSE_GO** | PUBLIC_BROWSE | nyilvános böngészés (lehetőségek, magyarázat), személyes adat nélkül | + F39 böngészőteszt a módra | valós, jóváhagyott tartalom (nincs kitalált munkáltató/állás); szakmai referenciaadat-állapot jelölése | függ az előzőtől |
| **LIMITED_PILOT_GO** | LIMITED_PILOT | álláskeresői személyes funkciók, megosztás, munkáltatói hirdetés, pilot – kijelölt résztvevőkkel | + REGRESSION csomag zöld a pilot funkcióira | **jogi**: DPIA, adatkezelési tájékoztató, retention-ütemezés; **szakmai**: valódi szakértői validáció (D3: most csak szintetikus) | **NO-GO** (B szakasz; jogi fázis elhalasztva, D4) |
| **FULL_PUBLIC_LAUNCH_GO** | PUBLIC_LAUNCH | új munkáltatói regisztráció és minden képesség | + teljes regresszió PASS | jogi + szakmai + pilot-tapasztalat; production-plafon emelése kódváltoztatással | **NO-GO** (C szakasz) |

Vészfék: `EMERGENCY_RESTRICTED` – csak tájékoztató, saját adatok elérése/törlése és admin marad.
