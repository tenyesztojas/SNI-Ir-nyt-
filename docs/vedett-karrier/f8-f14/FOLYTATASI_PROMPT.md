# Folytatási prompt – Védett Karrier F8–F14 (új munkamenethez)

**Kiindulás**
- Repo: `tenyesztojas/SNI-Ir-nyt-`.
- Ág: `claude/wizardly-ritchie-cqikhn`, alap `0a57e17`.
- Production main: `0a57e17`, érintetlen.
- Állapot: `docs/vedett-karrier/f8-f14/state.json` és `STATE.md`.

**Kész (helyben tesztelve)**
- F8: v0.6 pipeline, 12/12 PASS. Az F8.4 BLOCKED, hiányzik:
  - a v0.5 csomag;
  - az O*NET 31.0 Work Context.txt és Abilities.txt;
  - a crosswalk.
- F9: szakértői validációs rendszer.
  - Migráció: `20261223000000`, productionben NINCS alkalmazva.
  - Tesztek: DB/RLS 34/34, HTTP 11/11, unit 5/5.
- F10: motoraudit és magyarázó réteg (`explain.ts`), 13/13 PASS.
- F15.1: push-hiba osztályozó és maszkolás, 3/3 PASS.
- Regresszió: 590/590 PASS (F15.1 nélkül), tsc, lint és build PASS.

**Következő lépések sorrendben**
1. F11: az `explain.ts` hat kategóriája a `app/vedett-karrier/kompatibilitas/[jobRoleId]/page.tsx` oldalon, piktogramok (lucide), „Nem tudom” kezelés, egyszerű/részletes nézet, axe-mérés.
2. F15.4: folytatási állapotgép.
3. F12: munkáltatói vezetett álláslétrehozás, legalább 12 szintetikus munkahely, E2E.
4. F13: pilot readiness gépi ellenőrzés.
5. F15.2: DEP0190.
6. F15.3: helyi CSP-smoke.
7. F14: üzleti modellek kizárólag a `.vk-private/` mappában (gitignored).
8. Windows runner ZIP, SHA256 és záró jelentés.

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
