# F29 – Admin teljesítmény: diagnózis, optimalizálás, mérés

Állapot: **az optimalizálás kész.**
- Natív Windows-futás és UAT **nem történt**.
- Az F38 követelményei (375 px, 4× CPU-lassítás, TBT < 600 ms, ≤ 25 tétel, DOM < 3000) **változatlanok** (`vk-admin-prefetch-f29.test.ts` őrzi).

## 1. Kiindulás

A b8b2197 natív Windows-futásában az F38 két mérése bukott el: `/admin/vedett-karrier/lehetosegek` TBT 671 ms, `?szuro=mind` 822 ms. A referencia-Linux-konténerben ugyanez 40–60 ms volt.

**Mérőeszköz:** `scripts/vk-test-env/admin-perf-bench.mjs`. Csak diagnosztika, a kapu továbbra is az F38.
- oldal × lassítás (1×/4×/8×/16×) × ismétlés;
- hideg betöltés (új kontextus) és meleg betöltés (újratöltés);
- mért értékek: TBT, long taskok, CDP-feladatidő (szkript, layout, stílus), LCP, CLS, JS-heap, letöltött JS, előtöltő kérések;
- medián, maximum és szórás;
- a gazdagép CPU-indexe és rendszerterhelése a jelentésben;
- `--profile`: a fő szál önideje forrásfájlonként;
- `--public`: DB nélküli mérés nyilvános oldalon (Windows CI).

**Mérési környezet (Linux, referencia).**
- 4 vCPU; rendszerterhelés (loadavg) 0,9–2,5 a futások alatt;
- CPU-index (rögzített JS-munka): 98–123 ms;
- Chromium 1243, `next start` (production build), helyi Supabase (PG 17.6.1.127);
- 300 szintetikus lehetőség.

## 2. Diagnózis – mi foglalja a fő szálat?

| Mérés (Linux) | Eredmény |
|---|---|
| Az oldal saját kliens-JS-e | **4 KB** (a teljes 124 KB tömörített JS-ből; a többi React-DOM 169 KB, Next 181 KB, közös layout) |
| CPU-profil, 4×, hideg | önidő: `(program)` 264 ms, React-DOM 107 ms, webpack-futtató 94 ms, Next-router 74 ms, oldal-kód ≈ 0 |
| Változatok, 4×, CDP-feladatidő, medián | teljes 512 ms · műveleti gombok nélkül 515 · rejtett leírások nélkül 475 · **üres lista 447** (az oldal saját tartalma kb. 13%) |
| Változatok, 16×, TBT, medián | teljes 453 · gombok nélkül 420 · leírások nélkül 389 · üres lista 399 · `/belepes` 521 |
| Fejléc/lábléc/PWA nélkül (`vu_native=1`), 16× | 426 (teljes) / 456 (üres) – a mérési zajon belül azonos |
| **Statikus ÁSZF-oldal (nincs Karrier-kód)**, 16× | **461 ms** – ugyanakkora, mint az admin oldalé |
| Előtöltő kérések oldalbetöltésenként | **10** (9 admin-navigáció + szűrő/lapozó; mindegyik egy dinamikus admin-renderelés jogosultság- és DB-lekérdezéssel) |

A változatokat ideiglenes, nem commitolt kísérleti build mérte.

**Következtetések.**
- A fő szál blokkolásának kb. 87%-a a közös keretrendszer (React, Next) és a közös layout alapköltsége. Bármely oldalon megjelenik, a statikus ÁSZF-en is.
- Az admin oldal saját része kb. 13%. Ebből a rejtett `<details>` leírások kb. 7%-ot tesznek ki. A 25 műveleti gomb hatása mérhetetlenül kicsi.
- Az eltérés másik összetevője a **CPU-versengés**: a laptopon a `next start` szerver, a Docker-stack és a böngésző ugyanazon a CPU-n fut.
  - A 10 előtöltés 10 párhuzamos dinamikus admin-renderelést indít, éppen a hidratálás alatt.
  - A b8b2197 második mérésének TTFB-je 745 ms volt (az elsőé 301 ms), vagyis a szerver még az első oldal előtöltéseit dolgozta fel.

## 3. Optimalizálás

**Az admin felület minden `<Link>` eleme `prefetch={false}`.** Ez 15 link a `VkAdminShell` navigációjában, a szűrőkben, a lapozóban, valamint a pilot-, munkakör- és főoldalon.
- A navigáció kattintásra változatlan; az akadálymentesség (`aria-current`, fókusz, célméret) nem változik.
- Az előtöltő kérések száma 10 → 2. A maradék 2 a közös fejléc linkje; a közös platformkomponenst nem módosítottuk.
- Regressziós teszt: `__tests__/vedett-karrier/vk-admin-prefetch-f29.test.ts`. A javítás nélkül FAIL, vele PASS.

**Megvizsgált, de nem alkalmazott lehetőségek, indoklással.**
- *Leírások lusta betöltése (kb. 7%):* a „Tartalom” megnyitása hálózati kérést és várakozást igényelne, ez rontaná a moderátori élményt.
- *A 25 műveleti gomb összevonása egy kliensszigetbe:* nincs mérhető hatás.
- *Közös layout-komponensek késleltetése:* nincs mérhető hatás (`vu_native` mérés). A közös platformkomponensek a megbízás szerint érintetlenek maradnak.
- *Bejelentéslista lapozása:* a 200-as felső korlát skálázási kockázat. Az F38-at nem érinti (a mérésben 0 bejelentés van). A lapozás új RPC-paramétert, vagyis migrációt igényelne, ezért külön feladat.

## 4. Előtte–utána mérés (váltakozó A/B, azonos környezet)

**Módszer.**
- Az „előtte” állapot (984f025) külön worktree-ből, saját buildből a 3001-es porton fut, az „utána” a 3000-esen.
- Ismétlésenként felváltva mérünk, így a gazdagép terhelésének ingadozása mindkét oldalt egyformán érinti.
- A korábbi, nem váltakozó futásokban a 16×-os medián ugyanazon a buildön is 466 és 810 ms között ingadozott. Ezért csak a váltakozó mérés tekinthető bizonyítéknak.

**4 mag (normál)** – TBT (ms), váltakozó A/B, 5 ismétlés oldalanként, medián / max / szórás

| Oldal | Lassítás | Betöltés | Előtte | Utána | Változás (medián) |
|---|---|---|---|---|---|
| …/lehetosegek | 16x | hideg | 517 / 585 / 44 | 597 / 862 / 138 | +15% |
| …/lehetosegek | 16x | meleg | 478 / 513 / 40 | 458 / 903 / 184 | -4% |
| …/lehetosegek | 4x | hideg | 76 / 133 / 25 | 71 / 89 / 12 | -7% |
| …/lehetosegek | 4x | meleg | 56 / 61 / 6 | 49 / 74 / 11 | -12% |
| …/lehetosegek | 8x | hideg | 180 / 200 / 16 | 191 / 280 / 39 | +6% |
| …/lehetosegek | 8x | meleg | 169 / 212 / 22 | 190 / 310 / 59 | +12% |
| …/lehetosegek?szuro=mind | 16x | hideg | 518 / 723 / 99 | 536 / 693 / 91 | +3% |
| …/lehetosegek?szuro=mind | 16x | meleg | 461 / 786 / 134 | 580 / 875 / 163 | +26% |
| …/lehetosegek?szuro=mind | 4x | hideg | 64 / 87 / 10 | 70 / 76 / 6 | +9% |
| …/lehetosegek?szuro=mind | 4x | meleg | 47 / 92 / 19 | 57 / 110 / 22 | +21% |
| …/lehetosegek?szuro=mind | 8x | hideg | 193 / 389 / 80 | 187 / 255 / 33 | -3% |
| …/lehetosegek?szuro=mind | 8x | meleg | 171 / 375 / 83 | 182 / 259 / 35 | +6% |

**1 mag (szerver + böngésző közös CPU-n)** – TBT (ms), váltakozó A/B, 5 ismétlés oldalanként, medián / max / szórás

| Oldal | Lassítás | Betöltés | Előtte | Utána | Változás (medián) |
|---|---|---|---|---|---|
| …/lehetosegek | 4x | hideg | 101 / 146 / 20 | 100 / 179 / 41 | -1% |
| …/lehetosegek | 4x | meleg | 94 / 185 / 55 | 83 / 108 / 15 | -12% |
| …/lehetosegek | 8x | hideg | 334 / 531 / 96 | 284 / 314 / 14 | -15% |
| …/lehetosegek | 8x | meleg | 320 / 404 / 65 | 256 / 361 / 52 | -20% |
| …/lehetosegek?szuro=mind | 4x | hideg | 107 / 282 / 71 | 91 / 107 / 13 | -15% |
| …/lehetosegek?szuro=mind | 4x | meleg | 123 / 165 / 29 | 89 / 99 / 9 | -28% |
| …/lehetosegek?szuro=mind | 8x | hideg | 334 / 437 / 62 | 274 / 377 / 55 | -18% |
| …/lehetosegek?szuro=mind | 8x | meleg | 263 / 492 / 99 | 213 / 226 / 8 | -19% |


**Értékelés.**
- *4 mag:* a böngészőoldali mutatók a zajon belül változatlanok. A javítás itt nem is várható, mert van szabad CPU.
- *1 mag (a laptopos helyzet modellje):*
  - a TBT mediánja −1% és −28% között csökken, a meleg betöltésnél a legjobban;
  - a maximumok jelentősen csökkennek (pl. 282 → 107, 492 → 226 ms);
  - a szórás 2–7× kisebb.
- A javulás valódi (kevesebb szerveroldali munka a hidratálás alatt), és nem a tesztet könnyíti.

## 5. A Windows-kockázat becslése (nem PASS-állítás)

- A b8b2197 értékeiből (671 / 822 ms) a mért egymagos javulással kb. 570 / 590–700 ms várható.
- **Az alapnézet valószínűleg teljesíti a küszöböt, a `?szuro=mind` határeset.** A maradék nagyrészt a keretrendszer alapköltsége, amely a statikus ÁSZF-oldalon is ugyanekkora.
- Ha az F38 a tulajdonosi gépen bukik:
  - a futás többi eredménye megmarad (atomi csoporteredmények);
  - csak a `w4-admin-mobile` csoportot kell újrafuttatni (`-Only`);
  - a CPU-index a bizonyítékban szerepel.
- A küszöb kalibrálása (a lassítás referenciagéphez igazítása) tulajdonosi módszertani döntés. A kód ezt nem alkalmazza.

## 6. Windows CI – valódi Edge

A `vk-windows-ci` az admin oldalt nem tudja mérni, mert Windows-futtatón nincs Linux-konténer, így helyi Supabase-stack sem. Helyette a DB nélküli `/aszf` oldalon méri a keretrendszer-alapköltséget valódi Edge-dzsel: 1×/4×/8×/16×, 5 ismétlés, hideg és meleg betöltés. Az eredmény JSON-ként CI-artefakt (`e2e-results/f29/admin-perf-windows-edge.json`). A Linux-referencia ugyanerre az oldalra (4×/8×/16×, TBT-medián): 75 / 218 / 461 ms.

## 7. Windows CI eredmény (run 52973492521, 18fbb3e)

Gép: Intel Xeon Platinum 8573C, 4 logikai processzor; Edge (headless); `/aszf`; 5 ismétlés; TBT-medián / max, ms.

| Lassítás | Windows/Edge – hideg | Windows/Edge – meleg | Linux/Chromium – hideg (referencia) |
|---|---|---|---|
| 1× | 0 / 0 | 0 / 0 | 0 / 0 |
| 4× | **186** / 309 | 39 / 43 | 75 / 129 |
| 8× | **551** / 585 | 339 / 449 | 218 / 387 |
| 16× | **2635** / 2772 | 2534 / 3079 | 461 / 526 |

**Értelmezés.**
- Lassítás nélkül mindkét platformon 0 ms.
- A CDP CPU-lassítás alatt viszont ugyanaz a statikus oldal hasonló hardveren Windows/Edge alatt hideg betöltésnél 2,5× (4×) – 5,7× (16×) nagyobb TBT-t ad. A CDP-feladatidő Windowson közben *kisebb* (4×: 353 ms, Linuxon 624 ms).
- A lassítás-emuláció tehát platformfüggő, ezért az F38 4×-es TBT-je Windowson nem azonos mérce a Linux-referenciával.
- A meleg betöltés (gyorsítótárazott JS, a `?szuro=mind` mérés helyzete) Windowson 39 ms, a Linux-értéknél is kisebb. Ez összhangban van azzal, hogy a b8b2197 második mérését főleg a szerveroldali versengés (előtöltések, TTFB 745 ms) terhelte; ezt az F29 csökkenti.
- **A követelmény nem változott.** A mérés-módszertani különbség tulajdonosi döntési pont (B-17).


## 8. F28 lezárási pontok (F29.4)

| # | Pont | Bizonyíték / állapot |
|---|---|---|
| 1 | Az alvás miatti 4012 s | F28 dokumentum, 0. pont, 6. sor. A futtató 30 mp-es életjelsora 308 s után egyszer sem jelent meg; a Node-watchdog és a PS-időkorlát egyszerre, a folytatáskor jelzett; a Docker-naplókban nincs bejegyzés az időszakra. **Erős közvetett bizonyíték, nem közvetlen** (a b8b2197 nem mérte a felfüggesztést). Mostantól a felügyelő méri: `QueryUnbiasedInterruptTime` és `GetTickCount64` különbsége, csoportonként `SuspendedSec`. |
| 2 | Alvásgátlás sikeressége és hibakezelése | `SetThreadExecutionState(ES_CONTINUOUS \| ES_SYSTEM_REQUIRED)`. A Windows CI-ben elfogadva és visszaállítva (vkproc 16. eset). Az eredmény a master-jelentés „előfeltételek” sorában. Sikertelenségnél figyelmeztetés a master és a futtató konzolján; a futás érvényes marad, mert a felfüggesztést a felügyelő méri, és az érintett csoport INTERRUPTED (nem PASS). |
| 3 | Az időkorlátok kikényszeríthetősége | Windows CI 20/20: végtelen ciklus, áradat, leválasztott unoka, jelzéseket figyelmen kívül hagyó fa, öröklött pipe, időzítőszál – a határidő a hívó ciklusa nélkül is érvényesül. Böngészőkorlátok valódi Edge-dzsel 8/8: evaluate, pdf, networkidle, close, blokkolt eseményhurok (kemény határidő). |
| 4 | Részleges eredmények megszakítás után | Atomi csoportrekordok (`groups/<id>.json`, `record_sha256`). A futás azonosítója szerinti archívum. A végső jelentést (`e2e-final.json/.md`) a master megszakítás után is elkészíti, NOT_RUN állapottal együtt. Teszt: `pw-bounds-faults` 8. eset, `vk-e2e-groups-f28`. |
| 5 | Önálló csoportfolytatás | `-Only <id,…>` (ismeretlen azonosító: kilépési kód 2). Függőséggráf a katalógusban (PASS vagy REUSED előfeltétel). Teszt: `vk-e2e-groups-f28` (NOT_RUN, folytatás). |
| 6 | Biztonságos újrafelhasználás | Ujjlenyomat a parancsból, a bemeneti import-lezártból, a watchdogból, a környezeti változókból, a DB/app hatókörből, a referenciaadat-hash-ekből és a Node főverzióból. Csak tiszta fa, belsőleg is tiszta PASS esetén, és ha az azonos ujjlenyomatú utolsó kísérlet nem nem-PASS (az első hiba megőrződik). b8b2197: 0/41 – hiányzó bizonyíték miatt elfogadva. **Az új futás eredményei megmaradnak:** a következő indításkor archiválódnak (valódi b8b2197-adattal kipróbálva). |
| 7 | A hat korábbi nem-PASS csoport | `employer-desktop` (tesztkód, javítva, Linux PASS) · `ref-e2e-v05` és `ref-e2e-v06` (tesztkód, javítva; igazolás csak a tulajdonosi gépen, mert a privát csomag hiányzik) · `w3-share-security` (futtatókörnyezet, javítva) · `w4-admin-mobile` (F29: optimalizálva, határeset) · `c1-header-pref` (felfüggesztés; felfüggesztés-tűrés és INTERRUPTED) |
| 8 | F34 tényleges sikeressége | Linux friss regresszió: `w3-share-security` **25/25 PASS**, köztük a H7, amely a szervernaplóban ténylegesen keresi a tokeneket, nem csak a naplót adja át. A Windows-oldali igazolás a tulajdonosi futás. |
| 9 | BLOCKERS.md és RELEASE_READINESS.md | aktualizálva (F29) |
