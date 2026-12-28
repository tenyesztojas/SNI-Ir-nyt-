# Folytatási prompt – Védett Karrier F8–F15 (új munkamenethez)

**Kiindulás**
- Repo: `tenyesztojas/SNI-Ir-nyt-`.
- Ág: `claude/wizardly-ritchie-cqikhn`, alap `0a57e17`. A production main (`0a57e17`), a production DB és a production konfiguráció érintetlen.
- Állapot: `docs/vedett-karrier/f8-f14/state.json`, `TELJESSEGI_MATRIX.md`, `ZARO_JELENTES.md`.

**Kész (helyben tesztelve, 2026-12-23)**
- F8 pipeline és forráskereső, F9 (böngészős mentés és újratöltés), F10, F11, F12, F13 (alapból inaktív), F14 (privát), F15.1, F15.4.
- Regresszió: unit 620/620, tsc, lint, build, CSP 22/22, böngésző 30/30, F9 axe 12/12, DB 42/42.

**2026-12-28 – runner v4** (`WINDOWS_INTEGRACIO_V4.md`): a 7 Windows-hibacsoport javítva, helyben (Linux) igazolva.

**Nyitott**
0. **Windows v4-futás:** `vk-master-runner.ps1 -FetchOnet`. Kilépés: 0 = minden PASS · 3 = BLOCKED/SKIP van · 1 = FAIL.
1. **F15.5:** a `scripts/vk-test-env/vk-master-runner.ps1` valódi Windows PowerShell 5.1 futtatása. A jelentése: `.vk-test-env\master-report.md`. FAIL esetén a naplók a `.vk-test-env\master-logs` mappában vannak; a futás azonos commiton folytatható.
2. **F8.4 (v4):** a pipeline-hoz csak a v0.5 (ZIP vagy az importált JSON) és az O*NET 31.0 kell (`-FetchOnet`: hivatalos letöltés). A családok→SOC megfeleltetés a v0.5 forráskövetéséből készül. A többi forrás (lásd alább) hiánya jelezve marad. Korábbi lista:
   - a v0.5 ZIP (SHA256 `9CEFDC9B…6C8A`);
   - a `db_31_0_text.zip`;
   - az ESCO 1.2.1 hu csv ZIP;
   - a KSH-PDF-ek;
   - és a `.vk-test-env\reference\crosswalk-v06.json` (családok→SOC megfeleltetés, szakmai bemenet).

   Ha ezek megvannak, a runner 6. lépése elkészíti a csomagot. Mesterséges érték nem készülhet.
3. **Tulajdonosi döntések:**
   - a közös fejléc túllóg 200%-os nagyításnál (nem Karrier-komponens);
   - a seedben nincs kulcsfeltétel;
   - a szakértők kijelölése;
   - F13 admin-felület (jelenleg RPC/SQL-szint).

**Változatlan tilalmak**
- Nincs production push, deploy, DB-írás, funkciókapu-nyitás, HMAC-kulcs vagy Auth-próba.
- Nincs fizetős infrastruktúra.
- Más modulok üzleti logikája nem módosul.
- A jogi kapuk változatlanok.
- B és C NO-GO; a hosztolt kapu NOT_SATISFIED.
