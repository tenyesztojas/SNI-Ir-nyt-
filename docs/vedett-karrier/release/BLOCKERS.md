# Blokkolók (2026-12-28)

| ID | Blokkoló | Típus | Feloldás |
|---|---|---|---|
| B-01 | Nincs natív Windows-bizonyíték a v5 runnerre és az UAT-ra | tulajdonosi gép | Egyetlen indítóblokk: `vk-start-v5.ps1.txt` (master runner + -FetchOnet). |
| B-02 | Valódi v0.6: az O*NET 31.0 nem érhető el a felhőkonténerből | hálózat | Automatikusan feloldódik a Windows-futás `-FetchOnet` lépésével. Az ESCO és a KSH-anyag nem szükséges. |
| B-03 | Hosztolt Supabase-bizonyíték | infrastruktúra (0 Ft feltétel) | A kapu NOT_SATISFIED marad. A helyi és a Windows-bizonyíték nem helyettesíti. |
| B-04 | Windows CI | tulajdonosi döntés | Az inaktív `vk-windows-ci.yml` aktiválása (Docker E2E-t nem fed le). |
| B-05 | Jogi kapuk (B/C, DPIA, retention ütemezés) | jogi | Nem része a munkának. |
| B-06 | A teljes F21 negatív lista (párhuzamos módosítás, megszakított tranzakció, visszavont hozzájárulás minden új táblán) összevont tesztje | fejlesztés | Következő munkamenet, helyi DB-n. |
| ~~B-07~~ | **LEZÁRVA (LINUX-LOCAL):** az F9/F11/F13 migrációk visszafelé kompatibilisek a 0a57e17 production kóddal | – | A 0a57e17 kódjából készült build az új sémán: régi PostgREST/RLS-teszt 39/39, régi munkáltatói E2E desktop 17/17 és mobil 17/17 (a tesztlogika változatlan, csak a böngészőindító sor más). |
| B-08 | F9 dashboard/keresés, F12 12 böngészős forgatókönyv, F13 admin-UI, F16–F20, F22–F23 | fejlesztés | Következő munkamenetek, a CONTINUATION_PROMPT sorrendjében. |
| B-09 | Memória: RSS-növekedés 1000 kérés alatt (315→689 MB) | mérés | Hosszabb, 10 000 kéréses mérés heap-pillanatképpel. |
| B-10 | Közös fejléc túlcsordulása 200%-os nagyításnál | közös komponens | Tulajdonosi döntés. |
