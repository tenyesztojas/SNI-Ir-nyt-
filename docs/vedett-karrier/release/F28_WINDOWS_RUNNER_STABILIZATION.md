# F28 – Windows-futtató stabilizálása (b8b2197 → c6dbf36+)

Állapot: **a technikai javítás kész, natív Windows-futás NEM történt.** A b8b2197 futás hat nem-PASS csoportját a
`vk-master-diag-b8b2197-20261231-003640.zip` (master-logs\e2e.log, csoportnaplók, results.json) alapján azonosítottuk.

## 0. A hat nem-PASS csoport (a #50-es csoport indulásakor: 43 PASS / 6 nem PASS)

| # | Csoport | Bizonyíték | Osztály | Javítás / állapot |
|---|---|---|---|---|
| 1 | E2E munkáltatói folyamat (desktop) | 8. lépés: `locator.fill` 30 s – nincs `description_hu` űrlap; `failed_requests`: `POST …/munkakorok/<id>/szerkesztes net::ERR_ABORTED` | **tesztkód-hiba (versenyhelyzet)**: a `postDone` bármely POST-válaszra (egy még futó autosave-re) továbblépett, a `goto` megszakította az aktiválást → a munkakör nem lett aktív | a teszt az aktiválás tényleges visszaigazolására vár, a komponens hibaüzenetét ellenőrzi (szigorúbb) |
| 2 | E2E referenciaadat (tényleges csomag, v0.5) | 19 PASS / 1 FAIL: „hozzájárulás a végén visszavonva” – URL nem `visszavonva=1` | **tesztkód-hiba**: a W2/F29 óta kötelező megerősítő jelölőnégyzetet nem jelölte be (a Linux-futás a privát csomag hiányában SKIP volt, ezért nem derült ki) | jelölőnégyzet bejelölése (az Iránytű-E2E-ben már javított mintával) |
| 3 | E2E referenciaadat (valódi v0.6 csomag) | ugyanaz a 19/1, ugyanaz a FAIL | **tesztkód-hiba** (ugyanaz a szkript) | ugyanaz |
| 4 | F34 megosztási token biztonsági teszt | `H7 … VK_W3_SERVER_LOG nincs megadva vagy nem létezik` | **tesztkörnyezeti hiba (Windows-futtató)**: a Linux-futtató átadja a szervernaplót, a Windows-futtató nem | `VK_W3_SERVER_LOG` = a saját next-szerver naplója |
| 5 | F38 admin mobil E2E (375 px) | 17/19: TBT 671 ms és 822 ms (< 600 ms a küszöb), 4× CPU-lassítással; Linuxon ugyanez 40–49 ms | **környezetfüggő teljesítménymérés – nem bizonyított alkalmazáshiba** (a lassítás a gazdagéphez relatív) | a teszt változatlan; lásd 0.1 |
| 6 | F11/F16/F19 fejléc + preferencialap E2E (PDF is) | utolsó kimenet 308 mp-nél (23:32); a #49 csoport 00:34:06-kor indult (4014 s); a futtató 30 mp-es életjelsora 308 s után **egyszer sem** jelent meg; a Node-watchdog és a PS-időkorlát egyszerre, ~4000 s-nál jelzett | **környezeti megszakítás (a gép kb. 1 órára felfüggesztve: alvás/Modern Standby) + futtatóhiba** (a felfüggesztést nem ismerte fel, az időkorlát a teljes – alvással együtt mért – időt számolta, és a futás 7200 s-nál a #50 közben leállt) | felfüggesztés-tűrés: a határidő az ébren töltött időhöz mér, felfüggesztés → INTERRUPTED (nem PASS); alvás elleni kérés a futás idejére |

**A 6. csoport bizonyítási lánca.**
- A futtató ciklusa 30 mp-enként egy „nincs új kimenet” sort ír. Ha ez blokkolt volna (pl. teli pipe), a master később kiolvasta volna. Egyetlen ilyen sor sincs, vagyis a ciklus nem futott.
- Mindkét óraalapú védelem egy időben, a futás folytatódásakor jelzett:
  - a Node a saját szálán `setTimeout` időzítővel (`WATCHDOG`);
  - a PS a stopperrel (`IDŐTÚLLÉPÉS`).
- A Docker-naplók erre az időszakra nem tartalmaznak bejegyzést.
- Ez a teljes gép felfüggesztésére utal. Kizárólag naplóból 100%-ban nem igazolható, de a többi lehetőséget (blokkolt pipe, függő Node) a fenti tények kizárják vagy valószínűtlenné teszik.
- A régi `e2e-report.md` a csomagban a **f8f16f7** futásé (2026-12-29). A b8b2197 futás jelentés nélkül szakadt meg, és a master a régi fájlt másolta be. Ezt az F28 megszünteti: a végső csoportjelentést a master készíti a saját futásazonosítójából, megszakítás után is.

**0.1 F38 – mérés a referenciakonténerben (c6dbf36+).**

Ugyanaz az oldal ugyanazzal a teszttel, csak a lassítás mértéke változott (ideiglenes diagnosztikai másolat; a teszt nem módosult):

| Lassítás | `/lehetosegek` TBT | `?szuro=mind` TBT |
|---|---|---|
| 4× (a teszt) | 61 ms | 50 ms |
| 16× | 543 ms | 459 ms |
| Windows-laptop, 4× (b8b2197) | 671 ms | 822 ms |

- A TBT a gazdagép sebességével arányos. A b8b2197 futásakor a laptop (a futó Docker-stackkel együtt) nagyjából 4–5-ször lassabb volt a referenciakonténernél.
- Az oldal kliens-JS-e 368 KB, azonos a többi admin oldaléval (munkakörök 368, főoldal 368, pilotok 371). Oldalspecifikus többletmunka nincs.
- A HTML-méret (35 vagy 121 KB) a 25 tétel `<details>` leírásából adódik; a lapozás helyes (25 sor, kb. 460 DOM-elem).
- **Alkalmazáshiba nem igazolható.**
- A teszt mostantól diagnosztikai CPU-indexet is naplóz: rögzített JS-munka lassítás nélkül és 4× lassítással. Referenciakonténer: 98 ms / 523 ms. Ez a küszöböt nem érinti.

**0.2 F38 – döntést igénylő tétel.**
- A mérés relatív (4× a gazdagép CPU-jához képest), így egy lassabb laptopon szigorúbb, mint a referencia-környezetben.
- A teszt NEM lett lazítva. A következő Windows-futásban várhatóan ismét FAIL lehet. Ilyenkor nincs szigorú teljes PASS, és az UAT nem indul.
- Lehetőségek, amelyek tulajdonosi döntést igényelnek:
  1. az admin lista kliensoldali JavaScriptjének tényleges csökkentése (fejlesztés);
  2. referenciagép-kalibrált lassítás (módszertani változás);
  3. a mérés a natív futás után külön, terheletlen gépen.

## 0.3 Referenciaadat-bizonyíték (a b8b2197 futásból, a diag-csomag alapján)

- O*NET 31.0: hash egyezik; forráskompatibilitás 17/0 PASS.
- A v0.6 csomag valódi forrásokból készült: kétszer futtatva bájtazonos, a séma PASS. 310 érték / 965 ismeretlen. **NEM VALIDÁLT.**
- v0.5 referenciacsomag DB-teszt: PASS.
- Referencia-E2E v0.5 és v0.6: 19/20 – az egyetlen FAIL a fenti tesztkód-hiba.
  - Ezen belül: 25 család; 1275/1275 környezeti bejegyzés; 60/60 magyar képességleírás; nincs CSP-sértés.
- A v0.6 **import + funkcionális E2E ténylegesen lefutott** (nem csak dry-run), de a teljes csoport a visszavonási hiba miatt nem PASS. Szakértői validáció: nincs.

## 1. Gyökérok (a b8b2197 forráskódjából igazolva)

A `F11/F16/F19 fejlec + preferencialap E2E (PDF is)` csoport 4012 s-ig futott, pedig a Node-watchdog határideje 1680 s, a
csoportkorlát 1800 s volt. Ehhez **mindkét** védelemnek hatástalannak kellett lennie. A kód szerint mindkettő lehetett:

| # | Hiba a b8b2197-ben | Következmény | Osztály |
|---|---|---|---|
| 1 | `Run-Cmd`: az időkorlát csak a `& $show` után ellenőrződött; a `$show` a teljes új naplórészt soronként `Write-Host`-tal írta a master pipe-jába, korlát nélkül | ha a master pipe-ja / konzolja nem ürült (QuickEdit, teli pipe, lassú olvasó), a ciklus a `Write-Host`-ban állt, az időkorlát-ellenőrzés soha nem futott | Windows folyamatkezelési hiba |
| 2 | `Capture` = `& cmd.exe` és a `Start-Process`-szel indított gyermekek a futtató **összes** örökölhető handle-jét megkapták (köztük a master stdout/stderr pipe-ját) | egy unoka (böngésző, next-szerver) nyitva tarthatta a master pipe-ját → a master `Invoke-Native` az EOF-ra várt a gyermek kilépése után is | Windows folyamatkezelési hiba |
| 3 | `taskkill /T` | a már árva (szülő nélküli) unokákat nem éri el | Windows folyamatkezelési hiba |
| 4 | `Mask-File`: `ReadAllText` / `WriteAllText` korlát nélkül | nagy napló esetén hosszú, memóriaigényes blokkolás a leállítás útvonalán | időkorlát-hiba |
| 5 | Node-watchdog: `setTimeout` a fő eseményhurkon | blokkolt fő szálnál (szinkron kód) nem fut le | időkorlát-hiba |
| 6 | `page.evaluate` (axe), `page.pdf`, `browser.close` | a Playwright alapértelmezett időkorlátja ezekre nem vonatkozik → korlátlan várakozás | tesztkód / időkorlát |
| 7 | master `Invoke-Native`: az időkorlát csak „üres” iterációban ellenőrződött | folyamatos kimenet mellett a master határideje sem érvényesült; a teljes futás 7200 s-nál állt le | Windows folyamatkezelési hiba |
| 8 | eredmények csak a futás végén (`e2e-report.md`) | megszakításkor a kész csoportok bizonyítéka elveszett, a jelentés nem készült el | hiányzó bizonyíték |

A diagnosztika szerint a 4012 s közvetlen oka a gép felfüggesztése volt (0. pont, 6. sor). A fenti hibák önmagukban is korlátlan várakozást tettek lehetővé, ezért mindet javítottuk.

## 2. Javítás

- **`scripts/vk-test-env/_vkproc.ps1` – Job Object-felügyelő** (C# 5, PS 5.1):
  - `CREATE_SUSPENDED` → `AssignProcessToJobObject` → `ResumeThread`, `KILL_ON_JOB_CLOSE`, kiszakadás tiltva;
  - `PROC_THREAD_ATTRIBUTE_HANDLE_LIST`: csak a NUL és a naplófájl öröklődik;
  - pipe nincs, a kimenet közvetlenül fájlba megy;
  - a határidőt `System.Threading.Timer` kényszeríti ki, a megjelenítéstől függetlenül;
  - `TerminateJobObject` a teljes **saját** fát állítja le, unokákkal és árvákkal együtt, korlátos ellenőrzéssel (`WaitGone`), idegen folyamatot nem érint;
  - a megjelenítés soronként és bájtban korlátos; a maszkolás streamelő, 64 MB felett a napló közepét jelölten kihagyja.
- **Bekötés**:
  - `Run-Cmd`, `Capture`, `Exec-Git`, a dev-szerver (saját job), a master `Exec` és `Invoke-Native`;
  - `taskkill` nincs többé;
  - TIMEOUT külön állapot.
- **`_watchdog.mjs`**:
  - külön szálas kemény határidő (`_watchdog-hard.cjs`, `Atomics.wait`), amely blokkolt fő szálnál is lefut;
  - a `ResultLog` leállítás előtt menti az utolsó megkezdett esetet.
- **`_pwbounds.mjs`**:
  - `page.evaluate`/`evaluateHandle`/`frame.evaluate`: 90 s;
  - `page.pdf`: 120 s;
  - `page`/`context`/`browser.close`: 30 s;
  - ezek prototípus-szintű, látható `TimeoutError`-t adnak.
- **`e2e-groups.mjs` – katalógus és bizonyíték**:
  - 57 csoport stabil azonosítóval és függőségekkel; egy paritásteszt garantálja az egyezést a futtatóval;
  - csoportonként atomi rekord (`record_sha256`), amely azonnal, SKIP/BLOCKED esetén is íródik;
  - végső jelentés (`e2e-final.json`/`.md`): PASS / REUSED / FAIL / TIMEOUT / BLOCKED / SKIP / NOT_RUN. A master **a gyermek leállítása után is** elkészíti a saját futásazonosítójából.
- **Újrafelhasználás** csak akkor, ha az ujjlenyomat bájtra azonos. Az ujjlenyomat elemei:
  - a parancs;
  - a tranzitív importok és a watchdog;
  - a `$env:VK_*` beállítások;
  - a hatókör (db, illetve app);
  - a referenciaadatok SHA256-ja;
  - a Node fő verziója.
  
  Továbbá:
  - tiszta munkakönyvtár szükséges;
  - belsőleg tiszta PASS szükséges (nincs FAIL, SKIP, BLOCKED vagy WATCHDOG);
  - ha a legutóbbi, azonos ujjlenyomatú kísérlet nem PASS, a csoport újra fut (az első sikertelenség nem rejthető el).
- **Előző futás**:
  - a master minden más lépés előtt archiválja (`evidence-archive/<sha7>-<run_id>/`, sértetlenségi SHA256);
  - egy meghamisított archívum teljes egészében kiesik.
- **Paraméterek**:
  - `-Only <azonosító,…>`;
  - `-NoReuse`;
  - master `-E2ETimeoutSec` (alapérték 14400).
  - Az életjel a következőket mutatja: aktuális csoport, eltelt idő, utolsó kimenet, hátralévő csoportok.

## 3. A b8b2197 eredményeinek újrafelhasználása

Az ujjlenyomat a watchdogot is tartalmazza, mert a csoportok futtatási környezetének része. A watchdog megváltozott: kemény határidő és böngészőkorlátok kerültek bele. Ezért **egyetlen b8b2197-es csoporteredmény sem vehető át**. Ezt a következő ellenőrzés mutatta ki: 41 újrafelhasználható csoportból 0 egyező ujjlenyomat. A b8b2197 futás archivált naplói diagnosztikai bizonyítékként megmaradnak. A következő futás minden csoportot lefuttat.

A referenciaadat-bizonyítékokat (v0.5: 13/13; magyar készségleírások: 60/60; valódi v0.6 import dry-run) a tulajdonos naplója rögzíti. Ezek csak a diagnosztikai csomaggal ellenőrizhetők. A dry-run nem egyenértékű a valódi importtal vagy a szakértői validációval.

## 4. Bizonyítékok

| Ellenőrzés | Hol | Eredmény |
|---|---|---|
| `vkproc-faults.test.ps1` – 16 eset: végtelen ciklus, stdout/stderr áradat, 2×20 MB párhuzamos kimenet, leválasztott unoka, jelzéseket figyelmen kívül hagyó fa, öröklött pipe, időzítőszál, NUL stdin, maszkolás, Capture ×3, shell nélküli argv (injektálás), felfüggesztés-mérés, alvás elleni kérés, idegen folyamat érintetlen | natív Windows CI (PS 5.1), run 52927946674 (ba0d0ec) | **20/20 PASS** |
| `pw-bounds-faults.mjs`: evaluate (soha / végtelen ciklus), pdf, networkidle, close, blokkolt eseményhurok (kemény határidő), megszakított futás atomi részeredménye | Linux (Chromium) / natív Windows CI (valódi msedge) | **8/8** / **8/8 PASS** |
| `master-runner-worktree.test.ps1` (worktree-életciklus, karantén, idegen worktree-k, élő közvetítés időrendben, időkorlát) | natív Windows CI | **59/59 PASS** |
| indító repository-felderítés | natív Windows CI | 7/7 PASS |
| unit (közös manifest, benne `vk-e2e-groups-f28` 11 és `vk-watchdog-f27` 4 teszt) | Linux / natív Windows CI | **1041/1041** / **1041/1041** |
| tsc, lint, build | Linux / natív Windows CI | PASS |
| teljes friss integrált regresszió a javításokkal (PG 17.6.1.127, nem superuser, Playwright-korlátok előtöltve) | Linux, helyi Docker | rc=0 · 60 csoport · **2655 PASS, 0 FAIL**, 2 SKIP (privát referenciacsomag), 3 WARN (dokumentált) |
| munkáltatói E2E (az 1. hiba javítása) | Linux regresszió | desktop és mobil PASS, a 7. lépés az aktiválás visszaigazolását várja |
| F38 (a 0.1 pont mérései) | Linux, helyi Docker | 19/19 PASS; CPU-index 98 / 523 ms |

**Korlát.**
- A referencia-E2E visszavonási javítása (2. és 3. hiba) Linuxon a privát v0.5 csomag hiánya miatt nem futtatható: a csoport SKIP, nem PASS.
- A javítás ugyanazt a – a Karrieriránytű-E2E-ben már PASS-ként igazolt – mintát követi. A tényleges igazolást a natív Windows-futás adja.

**Nem történt meg:** natív Windows Docker teljes futás, tulajdonosi UAT. Ezeket a Windows CI nem helyettesíti.
