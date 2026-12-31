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

A Windows CI eredménye: lásd 7. pont (a befagyasztás előtt kitöltve).
