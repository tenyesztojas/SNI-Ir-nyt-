# Védett Karrier – F8–F15 záró jelentés (helyi fejlesztés)

- **Ág:** `claude/wizardly-ritchie-cqikhn`, alap `0a57e17`. A production main, a production DB és a production konfiguráció érintetlen.
- **Szakaszdöntés:** A = GO (változatlan). B = NO-GO. C = NO-GO. A hosztolt tesztkapu: NOT_SATISFIED.

## 1. Állapotmátrix

| Csomag | Állapot | Bizonyíték |
|---|---|---|
| F8 v0.6 pipeline | Implementálva, tesztelve; **F8.4 környezeti okból BLOCKED** | 12/12 unit, determinisztikus CLI (kétszeri futás bájtazonos) |
| F9 szakértői validáció | Implementálva, helyben tesztelve; production: nincs alkalmazva | DB/RLS 34/34, HTTP 11/11, unit 5/5, valódi CSS-sel mért axe 6/6 |
| F10 motoraudit és magyarázóréteg | Implementálva, tesztelve (a motor változatlan) | 13/13 |
| F11 egyszerű nézet, piktogramok | Részben: összefoglaló és nézetváltó kész | render + axe 16/16 |
| F12 munkáltatói adatminőség | Implementálva, tesztelve | unit 4/4 (144 kombináció), render + axe 14/14 |
| F13 pilot readiness | Implementálva, tesztelve | 29/29; B és C NO-GO |
| F14 üzleti modellek | Privát (`.vk-private/F14`) | képletek LibreOffice-újraszámolással ellenőrizve: PASS |
| F15.1 push-hibaosztályozó | Implementálva, tesztelve | 3/3; talált hiba: Bearer-token szivárgás (javítva) |
| F15.2 DEP0190 | Javítva | 3/3; talált hiba: `%VAR%` kifejtési rés (javítva) |
| F15.3 helyi CSP-smoke | Implementálva, tesztelve | 22/22 (csak 127.0.0.1, a botvédelmet nem kerüli meg) |
| F15.4 folytatási állapotgép | Implementálva, tesztelve | 4/4; az A szakasz valódi esete lefedve |
| Regresszió | — | unit 606/606, tsc PASS, build PASS (helyi) |

## 2. Elkülönítés

**Ténylegesen tesztelt.** Minden fenti „tesztelve” tétel valódi PostgreSQL 17.6, GoTrue, PostgREST, `next start` és Chromium ellen futott, helyben, szintetikus adatokkal.

**Nem tesztelt / SKIP (nem PASS):**
- a döntést mentő szerverművelet böngészőből (az adatbázis-guard és az RLS tesztelt);
- a kompatibilitási oldal teljes oldalas, valódi CSS-sel mért axe-tesztje (bejelentkezett felhasználó, hozzájárulás, profil és aktív munkakör kellene hozzá);
- a 12 munkahely böngészős végigvitele a varázslón;
- a Windows-futtatás (csak parserellenőrzés történt: 0 hiba).

**Szakmailag előkészített, külső validációra vár:**
- a v0.6 módszertan (`docs/vedett-karrier/reference/v06-methodology.json`), minden új érték `unvalidated` állapotú;
- a szakértői validációs csomag és a folyamat.

**Környezeti okból blokkolt:** az F8.4. Hiányzik:
- a v0.5 csomag;
- az O*NET 31.0 `Work Context.txt` és `Abilities.txt`;
- a munkakörcsalád–SOC megfeleltetés (crosswalk).

**Későbbre halasztott:**
- „Nem tudom / Helyzettől függ / Nem szeretnék válaszolni” (adatmodell-döntés szükséges);
- pilot-visszajelzési csatorna (a jogi kapu után);
- jogi munkacsomagok.

## 3. Migrációk
- `20261223000000_vedett_karrier_expert_validation.sql`:
  - additív, ismételten futtatható;
  - helyben alkalmazva, **productionben nem**;
  - a sorrendteszt szerint az F5 után fut.

## 4. Prioritási lista
1. Windows: a `vk-f8-f14-runner.ps1` futtatása.
2. Az F8.4 forrásadatainak átadása, majd a v0.6 pipeline futtatása.
3. Szakértők kijelölése; az F9 migráció production-alkalmazása külön jóváhagyással.
4. A jogi munkacsomagok (B szakasz előfeltétele).
5. F11: a „Nem tudom” típusú válaszok adatmodellje.
6. A közös lábléc kontrasztja.

## 5. Tulajdonosi döntést igénylő kérdések
1. A közös lábléc `text-gray-400` színű szövege 2,53:1 kontrasztú, ez nem felel meg a WCAG AA szintnek. A javítás a Védett Család és a Védett Útvonal oldalait is érinti: engedélyezett?
2. Kik lesznek a szakértői validáció szakértői (a jogot admin adja ki)?
3. A „Nem tudom” típusú válaszok új mezőt igényelnek a profil adatmodelljében: tervezhető?
4. Pilot-visszajelzés: milyen adatkezelési keretben?

## 6. Folytatás
Lásd: `FOLYTATASI_PROMPT.md` és `state.json`.
