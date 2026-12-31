# F28 – Windows-futtató stabilizálása (b8b2197 → aaf530d+)

Állapot: **technikai javítás kész, natív Windows-futás NEM történt.** A b8b2197 futás hat nem-PASS csoportjának azonosítása
és osztályozása **BLOKKOLT**: a `vk-master-diag-b8b2197-20261231-003640.zip` nem érkezett meg. Új RC addig nem adható át.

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

Nem állítjuk, hogy a 4012 s **kizárólag** ezek miatt történt. A pontos sorrend a diagnosztikai csomagból igazolható.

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
| `vkproc-faults.test.ps1` (végtelen ciklus, stdout/stderr áradat, párhuzamos kimenet, unoka, jelzéseket figyelmen kívül hagyó fa, öröklött pipe, időzítőszál, NUL stdin, maszkolás, Capture ×3, idegen folyamat érintetlen) | natív Windows CI (PS 5.1) | lásd a CI-futást |
| `pw-bounds-faults.mjs` (evaluate soha / végtelen ciklus, pdf, networkidle, close, blokkolt eseményhurok, megszakított futás részeredménye) | Linux (Chromium) | 8/8 PASS |
| ugyanez valódi msedge-dzsel | natív Windows CI | lásd a CI-futást |
| `vk-e2e-groups-f28.test.ts` (katalógus-paritás, sérült ellenőrzőpont, NOT_RUN, folytatás, első FAIL megőrzése, archív-hamisítás) | Linux és Windows unit | 11/11 PASS (Linux) |

**Nem történt meg:** natív Windows Docker teljes futás, tulajdonosi UAT. Ezeket a Windows CI nem helyettesíti.
