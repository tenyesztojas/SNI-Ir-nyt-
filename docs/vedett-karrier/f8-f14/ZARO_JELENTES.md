# Védett Karrier – F8–F15 záró jelentés (helyi fejlesztés)

- **Ág:** `claude/wizardly-ritchie-cqikhn`, alap `0a57e17`. A production main, a production DB és a production konfiguráció érintetlen.
- **Szakaszdöntés:** A = GO (változatlan). B = NO-GO. C = NO-GO. A hosztolt tesztkapu: NOT_SATISFIED.

## 1. Állapotmátrix (frissítve 2026-12-23 – részletesen: TELJESSEGI_MATRIX.md)

| Csomag | Állapot | Bizonyíték |
|---|---|---|
| F8 v0.6 pipeline + forráskereső | Kész; **F8.4 BLOCKED** (valódi források hiányoznak) | 12/12 unit, szintetikus csomaggenerátor, forráskereső pwsh 7-próba |
| F9 szakértői validáció | Kész helyben; production: nincs alkalmazva | DB/RLS 34/34, HTTP 11/11, unit 6/6, böngésző (mentés → újratöltés → v2) PASS, axe lábléccel 12/12 |
| F10 motor + magyarázat | Kész (a motor változatlan) | 13/13 + „Mi hiányzik még?” |
| F11 bizonytalan válaszok, nézetek, akadálymentesség | Kész helyben | unit 6/6, DB 42/42 része, böngésző 30/30 (320 px, 200%, csökkentett mozgás, billentyűzet, lábléc) |
| F12 vezetett munkáltatói adatfelvétel | Kész helyben | 12 munkahely valódi API-n, kérdésenként 1 kattintás (automatikus mentés) |
| F13 meghívásos pilot | Technikailag kész, **alapból inaktív** | DB/RLS 42/42 része; valódi résztvevő nincs |
| F14 pénzügyi modell | Privát, kiegészítve (havi modell, 3 forgatókönyv) | LibreOffice = Python-referencia |
| F15 push + resume + master runner | Kész; **master runner Windows-futása hátravan** | 14/14; PS-parser 0 hiba |
| Regresszió | — | unit 620/620, tsc 0, lint 0 hiba, build PASS, CSP 22/22 (helyi) |

Talált és javított hibák: szakértői mentés utáni üres oldal (szerverművelet) és abszolút 303-Location vs CSP form-action;
320 px-en kilógó címkék; „Mentve” jelvény kontrasztja; beágyazott `<main>` 16 Karrier-oldalon; null remoteMain összeomlás.
Ismert, nem javított (nem Karrier): a közös fejléc 640 CSS px szélességen (200% nagyítás) 205 px-t túllóg.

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
