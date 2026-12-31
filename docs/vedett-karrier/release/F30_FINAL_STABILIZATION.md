# F30 – Végső release-stabilizáció (2026-12-31)

Kiinduló RC: `19c79d1d4f97d33b876e714116b237ecc97293c2`. Elsődleges bizonyíték: a tulajdonos natív Windows-futásának
maszkolt diagnosztikai csomagja (`vk-master-diag-19c79d1-20261231-175218.zip`): 52 PASS, 3 FAIL, 2 NOT_RUN csoport;
belső 2580 PASS / 2 FAIL / 8 SKIP / 30 N/A; UAT nem indult.

A bizonyítékszintek jelölése: **WIN-OWNER** (tulajdonosi natív Windows), **WIN-CI** (GitHub Windows runner, nem natív
tulajdonosi gép), **LINUX-LOCAL** (konténer, helyi Docker-Supabase). Helyi PASS nem helyettesít tulajdonosi, szakmai,
jogi vagy hosztolt jóváhagyást.

## 1. F30.1 – Mobil munkáltatói automatikus mentés (7. lépés)

**Tény (diag):** mobilon a 7. lépés `page.waitForResponse: Timeout 30000ms`, utána 8–15. SKIP, desktop 17/17.

**Gyökérok – tesztkód-hiba (időzítésfüggő átfedés):** a süti-hozzájárulási sáv (`components/analytics/AnalyticsConsent.tsx`,
`fixed inset-x-0 bottom-0 z-[60]`) a hidratáció UTÁN, `useEffect`-ben jelenik meg. A teszt `dismissCookies` lépése
egyetlen azonnali láthatósági ellenőrzést végzett – ha a sáv később jelent meg, 375 px-en a válaszkártyák alsó elemeit
eltakarta. A kattintás a Playwright-akcióidőkorlátig (30 s) várt az elfedett elemre, és mivel a `waitForResponse`
korlátja szintén 30 s volt, a hibaüzenet a válaszvárakozást nevezte meg (az elakadt kattintás rejtve maradt). A
desktop nézetben a sáv nem fedte a célelemet. Az alkalmazás automatikus mentése hibátlan volt (szerver nem kapott kérést).

**Javítás (időkorlát-emelés nélkül):** `settleConsent()` – megvárja a sávot és a felület saját „Csak szükséges sütik”
gombjával zárja, majd ellenőrzi a `denied` állapotot; külön kattintás-időkorlát (15 s) `elementFromPoint`-diagnosztikával
(megnevezi a takaró elemet); a válaszvárakozás jelzi, ment-e ki egyáltalán kérés.

**Új ellenőrzések a 7. lépésben** (desktop + mobil): minden mentett kártya értéke az adatbázisban (`job_role_env_values`,
helyi futásban kötelező); gyors egymás utáni módosítás (UI = újratöltés = DB, az utolsó érték nyer); lassú hálózat (CDP,
1200 ms késleltetés, kiválasztás után azonnali „Következő”) – a függő mentés befejeződik, nincs adatvesztés; kijelentkezés
nélküli új munkamenet (újrabejelentkezés) után ugyanaz az érték. Bizonyíték a `results.json` `autosave` mezőjében.

**Eredmény (LINUX-LOCAL, 61ce84f és a végső 20cdc13 regresszió):** munkáltatói E2E desktop 17/17, mobil 17/17, 0 SKIP.

## 2. F30.2 – F11–F13 DB/RLS „váratlan hiba – {}”

**Tény (diag):** az első művelet (szintetikus admin létrehozása, `auth.admin.createUser`) dobott; az üzenet `{}`.
Az Auth-konténer naplója üres, a Kong-napló csak a futás utáni percet tartalmazza – közvetlen bizonyíték a HTTP-státuszra
nincs.

**Gyökérok (a supabase-js forrásából igazolt mechanizmus):** 502/503/504 válasznál a supabase-js
`AuthRetryableFetchError`-t dob, amelynek üzenete `JSON.stringify(Response)` = `"{}"`. Az ok tehát átmeneti
átjáró-/Auth-hiba (GoTrue/Kong) a stack indulása utáni első percben – egyezik a B-15 korábbi 504-es megfigyelésével.
**Infrastruktúra-hibának csak a következő tulajdonosi futás diagnosztikája alapján minősíthető véglegesen.**

**Javítás:** teljes, maszkolt hibaleírás (`describeError`: lépés, név, HTTP-státusz, kód, üzenet, ok, 6 soros verem,
megjegyzés a `{}` jelentéséről) a naplóban és a `results.json`-ban; jelszó, token, e-mail, kapcsolati URL maszkolva
(`maskText`). Korlátos, idempotens újrapróbálás kizárólag az átmeneti (5xx/hálózati) hibákra: a felhasználó-létrehozás
előtt ellenőrzi, létrejött-e már (e-mail alapján) – nincs duplikált fiók; minden újrapróbálás `infra_events`-ként
rögzítve, az első sikertelenség megmarad. RLS változatlan.

**Eredmény (LINUX-LOCAL):** F11–F13 teljes csomag PASS.

## 3. F30.3 – F12 12 munkáltatói forgatókönyv (watchdog 1680 s)

**Tény (diag):** folyamatos PASS-sorok a mobil `it-tamogatas` 11. lépéséig; `WATCHDOG: 1680 s után leállítva – utolsó
megkezdett eset: nincs megkezdett eset`; a csoport FAIL.

**Gyökérok:** nem volt elakadás. 12 forgatókönyv × 2 nézet ≈ 70 s/forgatókönyv – az összidő egyszerűen meghaladta a
csoportkorlátot. A szkript nem hívta a `caseStart`-ot (a watchdog nem ismerte az esetet), és a futtató a 124-es kilépést
FAIL-nak minősítette.

**Javítás:** `scripts/vk-test-env/f12-scenario-units.mjs` – 12 forgatókönyv + 1 globális negatív egység, mindegyik külön
folyamatban: azonosító, saját időkorlát (900 s, kemény leállítással), START/END esemény, saját tesztadat, nyers eredmény
és atomi rekord (`vk-f12-unit/1`, SHA256), `history.jsonl`, folytatási pont (sértetlen PASS-rekord azonos
ujjlenyomattal → REUSED). Az összesítő minden nézet × forgatókönyv párt ellenőriz; 0-s kilépés csak teljes PASS-nál.
A Windows-futtató a `WATCHDOG:` + 124 kilépést **TIMEOUT**-ként jelenti (nem FAIL).

**Közben feltárt hiba:** ha a watchdog `NODE_OPTIONS`-ból töltődik be, a Worker-szálak is újratöltik, és rekurzívan
újabb határidő-szálakat indítanak (3 s alatt 2,6 GB; a Linux-regresszióban két F12-egységet a kernel memóriahiány miatt
leállított). A Windows-futtató CLI `--import`-ot használ, ott nem jelentkezett. Javítás: a watchdog csak a fő szálon
működik; regressziós teszt (javítás nélkül FAIL, vele PASS).

**Eredmény (LINUX-LOCAL):** 13/13 egység PASS – 425 PASS, 0 FAIL, 0 SKIP, 50 N/A (12 forgatókönyv × desktop + mobil,
egységenként 28–58 s, összesen kb. 10 perc). Az 50 N/A kizárólag dokumentált üzleti feltétel: a 80% alatti kitöltöttségű
munkakör nem aktiválható, ezért lehetőség sem hozható létre hozzá (`labor`, `gyartosor`, `bolt`, `takaritas`, `ures`;
az aktiválás tiltását a 11., a lehetőség tiltását a 19. lépés PASS-ként ellenőrzi). A globális negatív egység („szerverművelet-paraméter átírása”) a Linux CI-n
időnként elbukott (az elutasított mentés hibajelzése nem jelent meg), helyben 13/13 futás PASS (egy magon is).
**Gyökérok – tesztszinkron (versenyhelyzet):** a varázsló lépésváltáskor a háttérben elmenti az aktuális lépést
(`saveWizardStep`, törzsében szintén a munkakör-azonosítóval). Lassú gépen ez a kérés az átírás telepítése UTÁN indult: az
átírás és a válaszvárakozás ezt fogta meg (a szerver csendben elutasította – hibajelzés nélkül), nem a dimenziómentést.
A termék helyesen viselkedett (a másik munkáltató munkakörébe nem írt). **Javítás:** a lépésmentést az átírás előtt
bevárjuk, és csak a dimenziómentés (aldimenzió-kódot tartalmazó kérés) válasza számít; a hibadiagnosztika (átírt kérés,
válaszok, kijelölt rádió, kártyaszöveg) az első sorban jelenik meg. Követelmény nem lazult.

## 4. F30.4 – 2 NOT_RUN és 8 SKIP

- **2 NOT_RUN:** `uat-roles` és `uat-smoke-early` – csak `-Uat` módban futnak; technikai módban tévesen NOT_RUN-ként
  jelentek meg. Javítás: a katalógusban `mode: 'uat'`, a jelentés technikai módban **N/A** (indoklással), UAT-módban
  kötelező. A katalógusból semmi nem törlődött.
- **8 SKIP:** a mobil munkáltatói folyamat 8–15. lépése (függés a 7. lépéstől). A javítás után ténylegesen lefutottak:
  mobil 17/17 PASS, 0 SKIP.

## 5. F30.5 – PowerShell-indító

**Hiba (19c79d1):** `$code = & powershell.exe … -File $file @argv` – a gyermek teljes stdout-ja tömbként a visszatérési
értékbe került; a kapu ezt nem számként értelmezte.

**Javítás (`rc-launch-template.ps1`, VK-INVOKE blokk):** `Start-Process -NoNewWindow -PassThru` + `WaitForExit` – a konzol
kimenete közvetlenül a konzolra megy, a visszatérési érték mindig `[int]`; időkorlátnál a teljes folyamatfa leáll
(`taskkill /T /F`), kód 124; interaktív gyermek (stdin öröklés); `Get-VkUatGate`: 0 → UAT, 3 → NEM_TELJES, egyéb → FAIL,
nem szám → HIBA (UAT nem indul). Kézi szövegcsere nem szükséges.

**Teszt:** `scripts/vk-test-env/test/launch-invoke.test.ps1` (Windows PowerShell 5.1, WIN-CI): interaktív gyermek,
200 soros stdout, stderr + 1, 3, 124, időkorlát + unoka-folyamat, külső megszakítás, argumentum-idézés, UAT-kapu, a régi
alak regressziója.

## 6. F30.6 – Bizonyíték-megőrzés és újrafelhasználás

**Miért volt 0 REUSED:** (1) az előző bizonyíték a b8b2197 örökölt archívuma volt, ujjlenyomat nélkül; (2) az alkalmazás
hatóköre azóta változott; (3) hiba: a bemeneti lezárás a kiterjesztés nélküli TS-importokat (`lib/…/vkmm-seed`)
hiányzónak jelölte – minden lib-importáló csoport ujjlenyomata null lett; (4) a `scripts/e2e` a közös alkalmazás-hatókörben
volt, így bármely E2E-szkript módosítása minden csoportot érvénytelenített.

**Javítás:** kiterjesztés nélküli importok feloldása (.ts/.tsx/.mjs/.js, index), a futtatott szkriptek követése a
forrásban; `scripts/e2e` kikerült a közös hatókörből (a csoport saját lezárása követi); ujjlenyomat v2 (a futás-nyilvántartó
változók – futásazonosító, commit – nem részei); régebbi rekordnál a rögzített commiton újraszámolt ujjlenyomat (csak
referenciaadat-bemenet nélküli csoportnál). Archiválás változatlan (SHA256), FAIL soha nem íródik át PASS-ra.

**Szimuláció (19c79d1 → F30 RC):** 35 csoport bemenete változatlan (átvehető, ha a tulajdonosi gépen a 19c79d1
rekordja PASS és sértetlen); újrafut: F11–F13, F12, valamint a referenciaadatos csoportok (ref-v06-dry, ref-e2e-v05,
ref-e2e-v06, onet) és minden más, amelynek bemenete változott.

## 7. F30.7 – Publikálási készenlét

- **436 negatív biztonsági teszt, 3 WARN:** mindhárom a dokumentált B-11 kivétel – fióktörlés után az adminisztratív
  naplóban megmarad az álnév (`vk_admin_audit_events.target_id`, `vk_employer_status_events.actor_user_id`,
  `vk_employers.status_changed_by`). Megőrzési idő: jogi döntés. Nem hiba, nem PASS – WARN marad.
- **Migrációk:** a production (0a57e17) óta 16 új migráció, mind additív: `DROP TABLE` / `DROP COLUMN` nincs.
  **Visszafelé-kompatibilitás igazolva (LINUX-LOCAL, F30):** a 0a57e17-ből készült production build az összes új
  migrációt tartalmazó sémán: a régi PostgREST/RLS-teszt 30/30, a régi munkáltatói E2E desktop 17/17 és mobil 17/17 PASS
  (friss szintetikus fiókokkal). Rollback: az előző Vercel-deployment visszaállítása, a migrációk visszavonása nélkül;
  DB-visszaállítás csak mentésből, kézi döntéssel. Hosztolt Supabase-bizonyíték (B-03) ezt nem helyettesíti.
- **Funkciókapuk:** production-ben zárva; LIMITED_PILOT és PUBLIC_LAUNCH a jogi kapuk nélkül a kódban is zárt.
- **Más VédettSarok-modulok:** a Védett Család és a Védett Útvonal kódja változatlan (git diff 0a57e17..RC), a közös
  regressziós csoportok PASS.
- **Technikai P0/P1:** nincs nyitott (a natív Windows-futás és az UAT tulajdonosi lépés).

## 8. Végső bizonyíték (F30 RC)

| Ellenőrzés | Szint | Eredmény |
|---|---|---|
| Teljes friss regresszió (20cdc13, PG 17.6.1.127 paritás) | LINUX-LOCAL | 60 csoport; 2667 PASS, 0 FAIL, 2 SKIP (privát referenciacsomag helyben nincs), 50 N/A, 3 WARN (B-11) |
| F12 egységenként, a végső kódon (6d3a4dd) | LINUX-LOCAL | 13/13 egység PASS – 425 PASS, 0 FAIL, 0 SKIP, 50 N/A; ideiglenes fájl nem maradt |
| Unit (közös manifest) | LINUX-LOCAL / WIN-CI | 1051/1051 / 1051/1051 |
| TSC, lint, build | LINUX-LOCAL | PASS |
| Windows CI (20cdc13, 53028235786) | WIN-CI | zöld: worktree 59/59, indító-folyamatkezelés 14/14, felügyelő 20/20, böngészőkorlátok 8/8 |
| Linux CI (20cdc13, 53028235759) | LINUX-CI | zöld |
| Visszafelé-kompatibilitás (0a57e17 kód, új séma) | LINUX-LOCAL | RLS 30/30, munkáltatói E2E 17/17 + 17/17 |
| Natív Windows (tulajdonosi gép) | WIN-OWNER | NEM FUTOTT az F30 RC-n – nincs PASS-állítás |

## 9. Külső jóváhagyások (külön státusz, helyi PASS nem helyettesíti)

1. Natív Windows-futás az F30 RC-n (WIN-OWNER) és tulajdonosi UAT – az indító teljes technikai PASS-nál automatikusan indítja.
2. Valódi v0.6 referenciaadat + független szakértői validáció (jelenleg 0 validált érték).
3. Hosztolt Supabase-bizonyíték (B-03).
4. Jogi kapuk: ÁSZF, adatkezelési tájékoztató, munkáltatói feltételek, DPIA, munkaközvetítési értékelés, B-11 megőrzési idő.
5. Production telepítési és nyilvános megnyitási tulajdonosi jóváhagyás (B-16).
