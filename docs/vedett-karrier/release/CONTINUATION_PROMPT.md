# Folytatási prompt – Védett Karrier 1.0 RC (2026-12-30)

Folytasd a `claude/wizardly-ritchie-cqikhn` ágon. Production main `0a57e17`: érintetlen, minden kapu zárva.
Az állapot és a bizonyítékok: `docs/vedett-karrier/release/MASTER_DEVELOPMENT_STATE.json`, `docs/vedett-karrier/launch/FINAL_TEST_EVIDENCE.json`,
`BLOCKERS.md`, `RELEASE_READINESS.md`, `docs/vedett-karrier/launch/OWNER_DECISION_PACKET.md`.

Következő lépések (sorrendben):
1. A tulajdonos lefuttatja a Windows-indítót (`vk-start-rc-<sha>.ps1`): master runner + böngészős E2E, majd `-Uat`.
   A futás eredménye (`master-report`, diag-ZIP) alapján csak a ténylegesen hibás lépést javítsd; a korábbi PASS-t ne vidd át új commitra.
2. Friss production mentés + izolált visszaállítási teszt (meglévő eszköz).
3. `node scripts/vk-release/launch-orchestrator.mjs --rc=<RC> --open-mode=CLOSED --print-approval` → tulajdonosi jóváhagyás → `--execute`.
4. B/C szakasz: csak jogi jóváhagyás, valódi referenciaadat és szakértői validáció után, külön kódváltozással (production-plafon).

Tilos: production DB-írás, migráció, push a mainre, deploy/promotion, kapunyitás tulajdonosi jóváhagyás nélkül; Védett Család és Védett
Útvonal üzleti logikájának módosítása; fizetős infrastruktúra; titkok, privát referenciaadat commitolása.
