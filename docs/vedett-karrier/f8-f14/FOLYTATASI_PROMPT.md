# Folytatási prompt – Védett Karrier F8–F14 (új munkamenethez)

**Kiindulás**
- Repo: `tenyesztojas/SNI-Ir-nyt-`.
- Ág: `claude/wizardly-ritchie-cqikhn`, alap `0a57e17`.
- Production main: `0a57e17`, érintetlen.
- Állapot: `docs/vedett-karrier/f8-f14/state.json` és `STATE.md`.

**Kész (helyben tesztelve)**
Részletek: `ZARO_JELENTES.md`.
- F8, F9, F10, F11 (részben), F12, F13, F15.1–F15.4.
- F14: privát, a `.vk-private/F14` mappában.
- Regresszió: 606/606 PASS.

**Következő lépések**
1. Windows-futtatás:
   ```powershell
   vk-f8-f14-runner.ps1 -Repo <repó> -ExpectedHead <ág HEAD>
   ```
2. Az F8.4 forrásadatainak átadása.
3. Az F9 DB-tesztek bekötése a `run-e2e-windows.ps1`-be.
4. F11: a „Nem tudom” típusú válaszok adatmodellje.
5. A kompatibilitási oldal teljes oldalas axe-mérése fixtúrával.
6. A 12 munkahely böngészős E2E-je.
7. Tulajdonosi döntések: `ZARO_JELENTES.md`, 5. pont.

**Helyi tesztkörnyezet**
- Saját helyi stack: `vk-karrier-parity`, portok 5532x.
- A `supabase_*_supabase-local` konténereket NEM szabad érinteni.
- Build: `RATE_LIMIT_ENV=development`.

**Korlátok (változatlanok)**
- Production push, deploy, DB-írás, migráció és konfigurációmódosítás TILOS.
- B és C szakasz NO-GO; a hosted gate NOT_SATISFIED.
- Új költség: 0 Ft.
- A Védett Család és a Védett Útvonal üzleti logikája érintetlen.
- Hamis PASS tilos; automatikus szakértői jóváhagyás tilos.
