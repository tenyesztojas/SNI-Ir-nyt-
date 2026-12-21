# A szakasz – zárt funkciókapus technikai telepítés: végleges döntési dokumentáció

Állapot: ELŐKÉSZÍTVE, döntés nincs. Ez a dokumentum nem ad jóváhagyást; a tulajdonosi döntéseket a tulajdonos rögzíti.
Kapcsolódó: `DONTESI_OSSZEFOGLALO.md` (közérthető összefoglaló, L0/D1), `F6_F7_RELEASE_RUNBOOK.md` (végrehajtás, visszaállítás),
`MENTES-HATOKOR.md` (mentés hatóköre – nem teljes DR-mentés), `RELEASE_READINESS.md` (bizonyítékok).

## 1. Mi kerül élesbe, és mi nem

Élesbe kerül: a Karrier programkódja zárt funkciókapukkal, a Karrier-sémamigrációk (egy tranzakcióban, a hotfix-migrációk után),
a HMAC-kulcs a titoktárba, a régi VédettMunka-oldalak lezáró oldala. **Nem** kerül élesbe: referenciaadat (a v0.5 csomag
importja külön, B szakaszos lépés), funkciókapu-nyitás, új személyes adatgyűjtés. A Védett Család és a Védett Útvonal érintetlen.

## 2. Az A szakasz kapui (readiness, Windows acf415d futás alapján) és ami feloldja őket

| Kapu | Állapot (acf415d) | Feloldás | Ki |
|---|---|---|---|
| `tests.browser_e2e` | FAIL – egyetlen lépés: tényleges referencia-E2E (tesztfixture-hiba, javítva) | Windows-futtatás az új RC-n (a frissítő automatikusan) | automatikus |
| `prod.backup_restore` | NOT_RUN | `vk-update.ps1 -Production`: friss production mentés + izolált visszaállítás + bizonyíték-ellenőrzés | tulajdonos indítja (helyi jelszóbekérés) |
| `prod.ro_preflight` | NOT_RUN | ugyanaz a futás: read-only production preflight | tulajdonos indítja |
| `approval.deploy_data` (L0) | BLOCKED | írásos tulajdonosi döntés + jogi megerősítés a megőrzési időre (`VK_RELEASE_APPROVALS=deploy-data`) | tulajdonos + jogász |
| `owner.risk_acceptance` (D1) | BLOCKED | `.vk-release/alt-risk-acceptance.json` erre a commitra: `{"accepted_by","accepted_at","scope":"A-technical","commit":"<HEAD>"}` | tulajdonos |
| repo, titokszkennelés, függőségi audit (0 critical/high), unit 574/574, tsc/lint/build, paritás 10/10, mentési önteszt 12/12 | PASS | – | – |

A referencia-E2E hibája nem került másik kapu mögé: amíg az új RC-n nem PASS, a `tests.browser_e2e` FAIL marad, és az A szakaszt
blokkolja. A B/C-kapuk (`reference.functional_e2e`, `tests.e2e_functional_coverage`, jogi/DPIA/szakmai/munkaközvetítési
jóváhagyás, hosztolt teszt) az A szakaszt nem érintik.

## 3. Bizonyíték-újrahasznosítás

- Paritás (10/10) és mentési önteszt (12/12): saját hatókör-hash alapján érvényes marad, ha a hatókörük nem változik.
- Böngészős E2E: a bizonyíték egy futáshoz (futásazonosító + commit + E2E-hatókör) kötött. A javítás az E2E-hatókört
  (`scripts/e2e`, futtató) érinti, ezért a korábbi E2E-eredmények **nem** használhatók újra; a frissítő a teljes E2E-láncot
  újrafuttatja (gépidő kb. 10–12 perc, tulajdonosi beavatkozás nélkül). Ez szándékos: a szabály nem lazul.
- Unit, tsc, lint, build: a readiness minden futáskor újra ellenőrzi (gyors).

## 4. Döntési sorrend (egyetlen összevont tulajdonosi lépésre szűkítve)

1. Windows: `vk-update.ps1` az új bundle-lel → elvárt: `tests.browser_e2e` PASS (a referencia-E2E-vel együtt).
2. Tulajdonos: L0 és D1 döntés írásban (a jogi megerősítés a megőrzési időre külön).
3. Windows: `vk-update.ps1 -Production` → friss mentés, visszaállítási próba, read-only preflight, readiness. Elvárt: A = GO.
4. Csak ezután, külön jóváhagyással: production telepítés a runbook szerint (push, deploy, migráció egy tranzakcióban), utána
   postflight és 30 perces runtime-megfigyelés.

## 5. STOP-feltételek (bármelyiknél nincs telepítés)

A readiness A ≠ GO; a mentés vagy a visszaállítási próba nem PASS; a preflight `state` ≠ none vagy FAIL; a production main nem
őse az RC-nek (nincs fast-forward); bármely kritikus postflight-hiba (CSP-sértés, 5xx, hitelesítési hiba) → a runbook szerinti
visszaállítás. A javított biztonsági rések visszanyitása és teljes adatbázis-visszaállítás külön jóváhagyás nélkül tilos.

## 6. Elkülönített munkacsomag: v0.6 referenciaadat-bővítés

A tényleges v0.5 audit (tulajdonosi futás): 41 meglévő előzetes érték; 384 további, dokumentált transzformációval potenciálisan
előállítható; 350 szakértői értékelést igénylő; 500 munkáltatói adatot igénylő bejegyzés. A v0.6 külön munkacsomag
(`reference/LEFEDETTSEGI_AUDIT.md`, `reference/SZAKERTOI_VALIDACIO_TERV.md`, `reference/v06-source-mapping.json`), az A szakasz
telepítési döntésétől független, és nem része ennek a hibajavításnak.
