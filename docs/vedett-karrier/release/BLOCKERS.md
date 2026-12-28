# Blokkolók (2026-12-28)

| ID | Blokkoló | Típus | Feloldás |
|---|---|---|---|
| B-01 | Nincs natív Windows-bizonyíték a v5 runnerre és az UAT-ra | tulajdonosi gép | Egyetlen indítóblokk: `vk-start-v5.ps1.txt` (master runner + -FetchOnet). |
| B-02 | Valódi v0.6: az O*NET 31.0 nem érhető el a felhőkonténerből | hálózat | Automatikusan feloldódik a Windows-futás `-FetchOnet` lépésével. Az ESCO és a KSH-anyag nem szükséges. |
| B-03 | Hosztolt Supabase-bizonyíték | infrastruktúra (0 Ft feltétel) | A kapu NOT_SATISFIED marad. A helyi és a Windows-bizonyíték nem helyettesíti. |
| B-04 | Windows CI | tulajdonosi döntés | Az inaktív `vk-windows-ci.yml` aktiválása (Docker E2E-t nem fed le). |
| B-05 | Jogi kapuk (B/C, DPIA, retention ütemezés) | jogi | Nem része a munkának. |
| B-06 | A teljes F21 negatív lista (párhuzamos módosítás, megszakított tranzakció, visszavont hozzájárulás minden új táblán) összevont tesztje | fejlesztés | Következő munkamenet, helyi DB-n. |
| B-07 | Az F9/F11/F13 migrációk visszafelé-kompatibilitása a 0a57e17 production kóddal | fejlesztés | Paritásfuttatás kiterjesztése (régi kód + új séma, helyi). |
| B-08 | F9 dashboard/keresés, F12 12 böngészős forgatókönyv, F13 admin-UI, F16–F20, F22–F23 | fejlesztés | Következő munkamenetek, a CONTINUATION_PROMPT sorrendjében. |
| B-09 | Memória: RSS-növekedés 1000 kérés alatt (315→689 MB) | mérés | Hosszabb, 10 000 kéréses mérés heap-pillanatképpel. |
| B-10 | Közös fejléc túlcsordulása 200%-os nagyításnál | közös komponens | Tulajdonosi döntés. |
