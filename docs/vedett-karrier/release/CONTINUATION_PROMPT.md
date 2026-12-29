# Folytatási prompt – Védett Karrier (új munkamenethez)

**Kiindulás**
- Ág: `claude/wizardly-ritchie-cqikhn` (pusholva). Production main `0a57e17` érintetlen.
- Állapot: `docs/vedett-karrier/release/MASTER_DEVELOPMENT_STATE.json`, `REQUIREMENTS_TRACEABILITY_MATRIX.md`, `BLOCKERS.md`, `DECISIONS.md`, `RC_JELENTESEK.md`.
- A teljes projekt újraauditálása NEM szükséges.

**Állapot 2026-12-29 (integrált ág)**
- A W1 (F16), a W2 (F12 profil, F9 #418/szűrés/tömeges) és a W3 (F8 alternatívák, forrásfeloldás, lefedettség) integrálva.
- F23 igazolva (0a57e17 az új sémán).
- Fejlesztési blokkoló nincs.
- A teljes integrált regresszió egy lépésben: `bash scripts/vk-test-env/run-local-docker.sh --fresh` (ugyanaz fut a Linux CI-ben).
- Futás közben a futtatót NE módosítsd (a bash soronként olvassa). Hosszú futáshoz használj másolatot, és benne fix `cd <repó>` sort.
- Újabb axe: `VK_AXE_PATH=<axe-core 4.14>/axe.min.js`; böngésző: `VK_CHROMIUM_PATH`.

**Következő lépések**
1. A teljes Linux CI zöld a végleges commiton.
2. A tulajdonos döntése a B-12-ről (/belepes).
3. F24: RC-befagyasztás és egyetlen integrált futtatócsomag + UAT-indító. A valódi v0.6 a tulajdonos gépén készül (`-FetchOnet`); az UAT-kapu csak utána nyílik.

**Helyi Linux-stack** (felhőkonténer, csak saját erőforrás):
- saját `dockerd`;
- `npx supabase@3.6.0 start --workdir <sbstack>` (project_id `vk-karrier-parity`, portok 55321/55322);
- sorrend: `apply-db.mjs --apply --stop-before=fixture-legacy` → `create-test-users.mjs --confirm-emails` → `VK_TEST_LEGACY_USER_ID` beállítása → `apply-db.mjs --apply --with-fixture` → `create-test-users.mjs --confirm-emails --register-b`;
- `next start` helyi kulcsokkal;
- Chromium: `VK_CHROMIUM_PATH`.

**Következő munkacsomagok** (sorrendben):
1. ~~B-07~~ lezárva (régi kód + új séma: RLS 39/39, E2E 17/17 ×2).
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

## Állapot 2026-12-29 – F24 lezárva, RC befagyasztva

- RC_FREEZE.json (alap 194036b; a befagyasztó commit csak dokumentációt ad hozzá). CI-LINUX 194036b: 45/0/2 SKIP (B-02), CI-WINDOWS zöld.
- Következő lépés: a tulajdonos egyetlen natív Windows-futása (vk-start-rc indítóblokk) → teljes PASS esetén automatikus UAT.
- Nyitott: B-01, B-02, B-03, B-05, B-11, szakmai validáció; megfigyelés: B-14. B/C NO-GO. Production érintetlen.
