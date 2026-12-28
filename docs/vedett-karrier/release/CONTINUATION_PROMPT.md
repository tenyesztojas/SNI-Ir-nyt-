# Folytatási prompt – Védett Karrier (új munkamenethez)

**Kiindulás**
- Ág: `claude/wizardly-ritchie-cqikhn` (pusholva). Production main `0a57e17` érintetlen.
- Állapot: `docs/vedett-karrier/release/MASTER_DEVELOPMENT_STATE.json`, `REQUIREMENTS_TRACEABILITY_MATRIX.md`, `BLOCKERS.md`, `DECISIONS.md`, `RC_JELENTESEK.md`.
- A teljes projekt újraauditálása NEM szükséges.

**Helyi Linux-stack** (felhőkonténer, csak saját erőforrás):
- saját `dockerd`;
- `npx supabase@3.6.0 start --workdir <sbstack>` (project_id `vk-karrier-parity`, portok 55321/55322);
- sorrend: `apply-db.mjs --apply --stop-before=fixture-legacy` → `create-test-users.mjs --confirm-emails` → `VK_TEST_LEGACY_USER_ID` beállítása → `apply-db.mjs --apply --with-fixture` → `create-test-users.mjs --confirm-emails --register-b`;
- `next start` helyi kulcsokkal;
- Chromium: `VK_CHROMIUM_PATH`.

**Következő munkacsomagok** (sorrendben):
1. **B-07:** az F9/F11/F13 migrációk visszafelé-kompatibilitása (régi 0a57e17 kód + új séma, helyben).
2. **B-06:** összevont F21 negatív teszt:
   - más felhasználó / más munkáltató;
   - jóvá nem hagyott / felfüggesztett munkáltató;
   - nem szakértő / nem admin;
   - lejárt / visszavont megosztás;
   - visszavont hozzájárulás;
   - zárt kapu;
   - párhuzamos módosítás;
   - megszakított tranzakció.
3. **F12:** a 12 munkahelyi forgatókönyv teljes életciklusa böngészőben (a meglévő employer E2E paraméterezésével).
4. **F9:** keresés, szűrés, csoportosítás, dashboard, előnézetes tömeges import.
5. **F13:** pilot-admin-UI (alapból inaktív, konfigurálható paraméterek: 10/3/4 hét).
6. **F16** inventory, **F19** 10 preferencialap-generálási teszt és PDF-audit, **F17**, **F18**, **F20**, **F22**, **F23**.
7. **F8** a Windows-futás után: a valódi v0.6 lefedettségi jelentése (v0.5 → v0.6); megfeleltetés alternatív jelöltekkel.

**Változatlan tilalmak**
- Nincs production push, deploy, DB-írás, migráció, referenciaimport, HMAC, Auth vagy funkciókapu.
- Nincs fizetős infrastruktúra.
- Nincs globális prune.
- Nincs hamis PASS vagy validáció.
- Védett Család és Védett Útvonal érintetlen.
- B és C NO-GO.
