# Védett Karrier F8–F15 – fejlesztési állapotnyilvántartás

Géppel olvasható párja: `state.json` (minden munkacsomag után frissül). Privát üzleti anyagok: `.vk-private/` (gitignored).

- Kiindulás: production `0a57e17` (A szakasz lezárva). Ág: `claude/wizardly-ritchie-cqikhn` (a session kijelölt fejlesztési ága; a main érintetlen).
- Production: deploy, push a main-re, DB-írás, migráció, import, kapunyitás – TILOS. B/C NO-GO. Hosztolt kapu: NOT_SATISFIED.

## Függőségi gráf

```
F8.2 módszertan ─► F8.3 pipeline ─► F8.4 v0.6 csomag (BLOCKED: forrásfájlok) ─► F8.5 import-ellenőrzés
        └──────────────► F9 validációs adatmodell ─► F9 admin-felület ─► F9.5 offline csomag
F10 motor-audit + tesztmátrix (független) ─► F11 egyszerű/részletes nézet, piktogramok
F12 munkáltatói vezetett felvétel (F10 státuszaira épít) ─► F13 pilot-readiness (mindenre épít)
F15.1 push-hibanapló · F15.4 resume-állapotgép · F15.2 DEP0190 · F15.3 böngészős CSP (függetlenek)
F14 üzleti modell (független, privát)
```

## Állapot (NOT_STARTED / IN_PROGRESS / IMPLEMENTED / TESTED / PASS / BLOCKED / FAIL)

| Csomag | Állapot | Bizonyíték / ok |
|---|---|---|
| F8.1 forrásfeltárás | PASS | v0.5 csomag, O*NET 31.0 / ESCO nyersfájlok nincsenek a repóban (helyesen: korlátozott forrás) |
| F8.2 módszertan (51 aldim.) | PASS | `reference/v06-methodology.json` – 2: 14 · 3: 17 · 4: 20 |
| F8.3 pipeline | PASS | `reference-pipeline-v06.mjs`, teszt 12/12, CLI bájtazonos kimenet |
| F8.4 v0.6 csomag | BLOCKED | valódi forrásfájlok kellenek (Windows-futtatás) |

## Következő lépés
Lásd `state.json` → `next_step`.

## Frissítés – F9 (szakértői validáció) helyben kész

- Migráció: `20261223000000_vedett_karrier_expert_validation.sql` (additív, `vk_validation_*`), **production: nincs alkalmazva**.
- Jogosultság: csak admin adhat szakértői jogot, automatikus jog nincs; a döntés szerzője mindig `auth.uid()`; a döntések és az események append-only táblákban vannak, verziózva.
- Felület: `/vedett-karrier/szakertoi-validacio`, benne szűrés/rendezés/csoportosítás, előrehaladás, következő tétel, részletes forrásadat, döntési űrlap, tömeges döntés csak homogén csoportra, CSV-export és ellenőrzött visszaimport.
- Tesztek:
  - DB/RLS 34/34 PASS;
  - HTTP-smoke 11/11 PASS;
  - unit 5/5 PASS;
  - teljes regresszió 590/590 PASS;
  - tsc, lint, build PASS.
- Nem tesztelt: a döntés server action böngészős végrehajtása (a DB-réteg tesztelt) és az axe-mérés (F11).
