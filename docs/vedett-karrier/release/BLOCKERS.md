# Blokkolók (2026-12-30, PUBLIC LAUNCH 1.0 RC – fejlesztési blokkoló nincs)

| ID | Blokkoló | Típus | Állapot |
|---|---|---|---|
| B-01 | Natív Windows-Docker futás (master runner + böngészős E2E) és tulajdonosi UAT az új RC-n | tulajdonosi futás | NYITOTT. Az előző RC (2c00413) futása az admin mobil tesztnél leállt; a gyökérok-javítás (F27: watchdog, korlátos leállítás, QuickEdit-tiltás) Linuxon igazolt, Windowson nem. A diag-ZIP nem érkezett meg. |
| B-02 | Valódi v0.6 referenciaadat és független szakértői validáció | szakmai | NYITOTT. A helyi Iránytű-E2E 2 SKIP-je ebből ered. Az eszközök elkészültek (F31). |
| B-03 | Hosztolt Supabase-bizonyíték | infrastruktúra (0 Ft) | NYITOTT; a helyi és a CI-bizonyíték nem helyettesíti. |
| B-05 | Jogi kapuk: ÁSZF, adatkezelés, munkáltatói feltételek, DPIA, munkaközvetítési értékelés | jogi | NYITOTT (D4: kimarad). LIMITED_PILOT és PUBLIC_LAUNCH ezek nélkül a kódban is zárt (production-plafon). |
| B-11 | A fióktörlés után adminisztratív naplókban megmarad az álnév (3 WARN) | dokumentált kivétel | Jogi döntés (megőrzési idő). |
| ~~B-14~~ | ~~Egyszeri React #418~~ | – | **LEZÁRVA (megfigyelés):** a 3 friss teljes futásban és a CI-ben 0 előfordulás. Újra előfordulás esetén újranyitandó. |
| B-15 | F12 Windows-hiba (GoTrue 504) gyökéroka | megerősítés | IDEIGLENES marad: a Linux-futások és a CI zöldek, de Windows-diagnosztika nem érkezett. |
| B-16 | Production telepítés | tulajdonosi jóváhagyás | Az orchestrátor kész (18 lépés), a jóváhagyási szöveget az orchestrátor írja ki. |

Lezárva korábban: B-04, B-06–B-10, B-12, B-13 (lásd a git-előzményben).
