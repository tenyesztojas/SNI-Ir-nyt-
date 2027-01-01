# Blokkolók (2027-01-01, F31 – fejlesztési blokkoló nincs)

| ID | Blokkoló | Típus | Állapot |
|---|---|---|---|
| B-01 | Natív Windows FAST_RELEASE_GATE PASS és tulajdonosi UAT az F31 RC-n (TECHNICAL_DEPLOY_GO feltétele) | tulajdonosi futás | NYITOTT. F31: a d897fea futás 2 FAIL csoportjának 4 belső hibája a diagnosztikai ZIP hiányában nem azonosított; a 2 INTERRUPTED környezeti (felfüggesztés/böngészőbezárás). Korábbi: A 19c79d1 tulajdonosi futás 3 FAIL + 2 NOT_RUN + 8 SKIP tétele azonosítva és javítva (F30_FINAL_STABILIZATION.md); az indító csak a nem igazolt csoportokat futtatja újra, teljes technikai PASS-nál az UAT automatikusan indul. |
| B-17 | F38 admin TBT a tulajdonosi laptopon | teljesítmény (határeset) | RÉSZBEN KEZELVE (F29): admin-előtöltés 10 → 2; közös CPU-n a TBT mediánja −1…−28%, a maximumok jelentősen csökkentek. A maradék kb. 87% a közös keretrendszer alapköltsége (a statikus ÁSZF-en is ugyanekkora). Becslés: az alapnézet várhatóan PASS, a `?szuro=mind` határeset. FAIL esetén csak ez a csoport futtatandó újra (`-Only w4-admin-mobile`). Küszöbkalibráció: tulajdonosi döntés. |
| B-02 | Valódi v0.6 referenciaadat és független szakértői validáció | szakmai | NYITOTT. A tulajdonosi futás a valódi v0.6 importot és a funkcionális E2E-t elvégzi (a b8b2197-ben 19/20 – az egyetlen FAIL tesztkód-hiba volt, javítva); szakértői validáció: 0 érték. |
| B-03 | Hosztolt Supabase-bizonyíték | infrastruktúra (0 Ft) | NYITOTT; a helyi és a CI-bizonyíték nem helyettesíti. |
| B-05 | Jogi kapuk: ÁSZF, adatkezelés, munkáltatói feltételek, DPIA, munkaközvetítési értékelés | jogi | NYITOTT (D4: kimarad). LIMITED_PILOT és PUBLIC_LAUNCH ezek nélkül a kódban is zárt. |
| B-11 | A fióktörlés után adminisztratív naplókban megmarad az álnév (3 WARN) | dokumentált kivétel | Jogi döntés (megőrzési idő). |
| B-15 | Átmeneti Auth/átjáró-hiba (GoTrue/Kong 5xx) a stack indulása után | megerősítés | F30: a 19c79d1 F11–F13 „{}” hibája a supabase-js `AuthRetryableFetchError` (5xx) mechanizmusával egyezik; korlátos, idempotens újrapróbálás + teljes maszkolt diagnosztika. A következő tulajdonosi futás naplója véglegesíti. |
| B-16 | Production telepítés | tulajdonosi jóváhagyás | Az orchestrátor kész; a jóváhagyási szöveget az orchestrátor írja ki. |
| B-18 | Bejelentéslista lapozása (`listOpportunityReports` 200-as korlát, lapozás nélkül) | skálázás | MEGFIGYELÉS: az F38-at nem érinti; a lapozás új RPC-paramétert (migrációt) igényel – külön feladat. |

Lezárva: B-04, B-06–B-10, B-12, B-13, B-14 (lásd a git-előzményben).
