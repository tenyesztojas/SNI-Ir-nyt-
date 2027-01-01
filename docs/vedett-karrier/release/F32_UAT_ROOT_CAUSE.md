# F32 – sikertelen tulajdonosi UAT (69467e1): gyökérok, javítás, ellenőrzött funkciók

**Kiinduló tény (tulajdonos):** a 69467e1 RC UAT-jában a megjelenés rendben volt, de a munkakeresői és munkáltatói
funkciók nem jelentek meg, és a Védett Útvonal sem látszott. **A korábbi UAT eredménye érvényes és megmarad**
(NEM ELFOGADVA); ez a dokumentum nem írja felül. F32 óta a futtató és a master a régi `uat-report.md`-t időbélyeges
néven megőrzi (`uat-report-ÉÉÉÉHHNN-óóppmm.md`), mielőtt újat írna.

Diagnosztikai csomag a sikertelen UAT-ról nem érkezett; a hibát **ugyanazzal a helyi UAT-összeállítással** reprodukáltam
(saját Docker-Supabase, a 69467e1 termékkódja, `next start`, `uat-setup.mjs` fiókjai, valódi Chromium, bejelentkezés a
`/belepes` űrlapon).

## 1. Gyökérokok (bizonyítékkal)

| # | Gyökérok | Bizonyíték |
|---|---|---|
| RC1 | A fejléc „Védett Karrier” menüpontja a meglévő pilot-mechanizmushoz kötött: `isAdmin \|\| profiles.pilot_access` tartalmazza a `vedettmunka` kulcsot (`components/HeaderClient.tsx`, PILOT_LINKS). A `uat-setup.mjs` a UAT-fiókoknak **nem adott pilot-hozzáférést** → a munkakereső, munkáltató és szakértő fejlécében nem volt Karrier-menüpont. | Reprodukció: nem admin fiókoknál a kezdőoldalon a Karrier link **csak a láblécben** volt (`FOOTER Védett Karrier→/vedett-karrier`), a fejlécben nem; az adminnál a fejlécben is. |
| RC2 | A „Védett Útvonal” fejléc-menüpont a `VEDETT_ROUTE_ENABLED=true` szerverkapcsolóhoz kötött (`lib/vedett-route/config.ts`). A helyi UAT/E2E `next start` ezt **nem állította be** → senkinek nem látszott a fejlécben. | Reprodukció: a kapcsoló nélkül csak `FOOTER Védett Útvonal`; beállítva a fejlécben is megjelenik. |
| RC3 | A fejléc „Admin” menüpontja a platform `/admin` oldalára visz, amely a helyi, Karrier-központú stackben **szerveroldali hibával összeomlott** (hiányzó `public.reports` tábla, PGRST205, digest 3777279194) → az admin a menüből nem jutott el a Karrier-adminhoz. | `srv.log`: `Could not find the table 'public.reports' in the schema cache`; böngésző: „Application error: a server-side exception”. |
| RC4 | A kijelölt szakértőnek **nem volt menüútja** a „Szakértői validáció” felülethez (csak közvetlen URL-lel volt elérhető). | Reprodukció: a szakértő fejlécében és a `/vedett-karrier` oldalon nem volt link a `/vedett-karrier/szakertoi-validacio` oldalra. |
| RC5 | A helyi `vk_settings.pilot_enabled` hamis volt, és a szintetikus adat szegényes volt (1 munkáltató, 1 aktív munkakör, lehetőség nélkül; nem volt függő munkáltató, moderációs példa, mentett lehetőség). | DB-lekérdezés a helyi stacken; `uat-setup.mjs` 69467e1-es forrása. |

### Miért volt zöld az automatizált teszt, miközben a tulajdonos nem érte el a funkciókat?

- A `uat-smoke.mjs` (és az E2E-csoportok) **sütit injektálnak és `page.goto()`-val közvetlenül nyitják meg** az
  oldalakat; csak a HTTP-állapotot, a belépésre irányítást és az oldalhibát ellenőrzik. A menüt soha nem nézték.
- Az oldalak maguk működtek (a munkaoldalak szerveroldali kapui a `VK_PERSONAL_FEATURES_OPEN` / `PUBLIC_LAUNCH`
  üzemmóddal nyitva voltak), csak a **belépési pont** (fejléc-menü) hiányzott. A teszt tehát igaz állítást ellenőrzött
  („az oldal betölt”), de nem azt, amire a tulajdonosnak szüksége volt („a menüből eljutok oda”).
- Az új ellenőrzés ezt bizonyíthatóan elkapja: a javítás előtti állapotra (pilot-hozzáférés és Útvonal-kapcsoló nélkül)
  **10 PASS · 23 FAIL** – csak az admin ért el mindent, pontosan a tulajdonos tapasztalata szerint. Az első változat
  még a lábléc-linkeket is elfogadta (hamis PASS lett volna) – ezért az első lépés kötelezően a fejléc menüjéből indul.

## 2. Javítás (csak helyi UAT-környezet; production nem változik)

| Változás | Fájl | Hatás |
|---|---|---|
| UAT-fiókok pilot-hozzáférése (`vedettmunka`, `vedett_route_beta`) + helyi `pilot_enabled`; csak `uat-%@uat.invalid`, csak helyi célon (`_guard`) | `scripts/vk-test-env/uat-setup.mjs` | RC1, RC5 |
| Gazdag, egyértelműen szintetikus adat: 3 aktív munkakör lehetőséggel, piszkozat munkakör és lehetőség, moderációra visszatartott lehetőség admin-indoklással, **jóváhagyásra váró munkáltató** (`uat-munkaltato-fuggo`), kitöltött munkakereső képességekkel, érdeklődéssel, mentett lehetőséggel | `scripts/vk-test-env/uat-setup.mjs` | RC5 |
| `VEDETT_ROUTE_ENABLED=true` **csak `-Uat` módban**, csak a saját helyi `next start` folyamatban (a futás végén törlődik); az E2E-csoportok feltételei változatlanok | `scripts/vk-test-env/run-e2e-windows.ps1` | RC2 |
| Helyi platform-fixture az `/admin` kezdőlaphoz: `reviews`, `reports`, `pwa_stats` – a repó production-definíciói változtatás nélkül, üres táblák, production RLS | `supabase/test-env/karrier/98_local_platform_admin_minimal.sql`, `manifest.mjs`, `MANIFEST.json` | RC3 |
| Szakértői menüút: a Védett Karrier kezdőlapján a kijelölt szakértő (ugyanaz a szerveroldali `getValidationAccess()` + központi kapu, mint a célodalon) „Szakértői validáció” linket kap | `app/vedett-karrier/page.tsx` | RC4 (termékjavítás; productionben a szakértői felület zárt kapu mögött van, így ott nem jelenik meg) |
| **Menünavigációs UAT-előellenőrzés**: bejelentkezés az űrlapon, a kezdőoldalról az első lépés a fejléc menüjéből, utána csak látható linkre kattintás; állapot PASS / FAIL / NOT_TESTABLE; a NOT_TESTABLE soha nem PASS; a dokumentált `/belepes` korlátot (20/perc) nem lazítja – egyszeri kivárás, a jelentésben rögzítve | `scripts/vk-test-env/uat-nav-check.mjs`, katalógus: `uat-nav-early` | a zöld teszt / elérhetetlen funkció ellentmondás |
| A UAT csak akkor nyílik meg, ha a menünavigációs előellenőrzés PASS | `run-e2e-windows.ps1` (`-Uat`) | – |
| Gyors újraindítás: az indító alapból **UAT-KIPRÓBÁLÁST** indít (telepítés + menüellenőrzés kb. 15–25 perc, utána böngésző) – felfedező mód, NEM elfogadás és NEM release-bizonyíték; elfogadási UAT: `$env:VK_GATE='1'` | `scripts/vk-release/rc-launch-template.ps1` | „ne többórás tesztfolyamat legyen” |
| Korábbi UAT-jegyzőkönyv megőrzése | `run-e2e-windows.ps1`, `vk-master-runner.ps1` | „a korábbi UAT eredményét ne írd felül” |

**Nem változott:** production main (0a57e17), production DB, Vercel, Auth, Vault, HMAC, production funkciókapuk; a
`HeaderClient` menülogikája; a Védett Család és a Védett Útvonal kódja (`protected-modules-check`: 0 fájl diff, új
tesztsikertelenség 0); rate limit, CSP, RLS; a jogi, szakértői és production-kapuk.

## 3. Ténylegesen ellenőrzött UAT-funkciók (helyi Linux, valódi Chromium, menüből kattintva)

Környezet: saját Docker-Supabase, production build + `next start` (helyi nyilvános konfiguráció), `VEDETT_ROUTE_ENABLED`
csak ebben a folyamatban, 6 szintetikus fiók. Nézet: 1280×900 (asztali). **Eredmény: 33 PASS · 0 FAIL · 2 NOT_TESTABLE.**

| # | Szerepkör | Funkció (menüút a kezdőoldalról) | Állapot |
|---|---|---|---|
| S1 | munkakereső | Fejléc → Védett Karrier | PASS |
| S2–S3 | munkakereső | Munkaprofil; Képességek és érdeklődés | PASS |
| S4–S6 | munkakereső | Karrieriránytű; Munkakörtípusok; munkakörtípus leírása | PASS |
| S7–S9 | munkakereső | Lehetőségek listája → részletek → Kompatibilitási térkép és magyarázat | PASS |
| S10–S11 | munkakereső | Mentett lehetőségeim; Fejlődési terv | PASS |
| S12 | munkakereső | Preferencialap (Munkakörülményeim) | PASS (elérhetőség; a lap összeállítása, PDF, megosztás, visszavonás funkcionálisan az F11/F16/F19 és W3 E2E-csoportokban ellenőrzött) |
| S13 | munkakereső | Adataim: hozzájárulás visszavonása, adattörlés | PASS (elérhetőség; a törlés funkcionálisan az F21/F34 csoportokban) |
| N1 | új munkakereső | Bevezetés és hozzájárulás | PASS |
| E1–E6 | munkáltató | Munkáltatói felület; szervezeti adatok; új munkakör (varázsló); munkakör kezelése/térképe; szerkesztés; lehetőség kezelése | PASS |
| E7 | függő munkáltató | „Jóváhagyásra vár” állapot | PASS |
| A1 | admin | Fejléc → Admin | PASS |
| A2–A10 | admin | Munkáltatók jóváhagyása; munkakörök; lehetőségek moderálása; szakértők; referenciaadatok; pilotok; auditnapló; áttekintés; szakértői validáció (olvasás) | PASS |
| X1 | szakértő | Védett Karrier → Szakértői validáció | PASS |
| R1 | munkakereső | Fejléc → Védett Útvonal (oldal betölt) | PASS |
| R2 | – | Védett Útvonal: tényleges útvonaltervezés | **NOT_TESTABLE** – helyben nincs útvonaltervező háttérszolgáltatás (MOTIS/BKK); productionben a tulajdonos 2026-12-21-én igazolta; helyben nem szimuláljuk, a logikához nem nyúltunk |
| X2 | – | Szakértői döntés valódi szakértői adattal | **NOT_TESTABLE** – csak szintetikus tételek (D3) |

**Nem ellenőrzött:** mobil nézetű menü (hamburger) – a menüellenőrzés asztali nézetben fut; a mobil nézetet a
meglévő E2E-csoportok (mobil munkáltatói folyamat, F40 akadálymentesség) fedik, a tulajdonosi UAT-ban érdemes
megnézni. **Natív Windows-futás: NEM történt** – ezt csak a tulajdonos gépén lehet igazolni.

## 4. Célzott ellenőrzések (nem teljes regresszió)

- Unit: **1066/1066 PASS** (köztük az új `vk-f32-uat-nav.test.ts`, 10 teszt); TypeScript PASS; lint (érintett fájlok) PASS.
- Menünavigációs előellenőrzés: javítás előtt 10 PASS · 23 FAIL; javítás után 33 PASS · 0 FAIL · 2 NOT_TESTABLE.
- Védett Család / Védett Útvonal érintetlenség: PASS (production-diff 0 fájl; 3210 PASS, 8 ismert FAIL, új 0).
- Helyi fixture (98): idempotens (kétszeri alkalmazás hibátlan); az `apply-db` terv a manifest 35. lépéseként listázza.
- Nem futott (indokolt): teljes E2E-regresszió – a termékkódban egyetlen oldal (Karrier kezdőlap) kapott egy
  feltételes linket; a DB-migrációk nem változtak (RLS/F21 változatlan).

## F32.1 – S9 React #418 (B-14), felfedező UAT-folytatás, v0.6 csomag

**Bemenet.** A tulajdonosi 69baab5 Windows-futás menüellenőrzése: 32 PASS, 1 FAIL (S9 uat-kitoltott – Kompatibilitási térkép – Minified React error #418), 2 NOT_TESTABLE. A hivatkozott diagnosztikai ZIP ebben a munkamenetben **nem érkezett meg**; a lenti elemzés a kódból, a helyi production buildből és az F9-es bizonyított #418-gyökérokból készült.

**Reprodukció (helyi, production build, valódi Chromium, uat-kitoltott fiók).** Asztali és Pixel 7 nézet; hu-HU/Europe/Budapest, UTC, en-US/New_York; mind a 4 lehetőség; hideg (goto), meleg (reload) és menüből (soft) navigálás; késleltetett JS-chunkok (0–1500 ms) + 6× CPU-lassítás; lassított dokumentumfolyam (20/60 kB/s). **Eredmény: 0 hiba** – a #418 Linux Chromiumon nem reprodukálódott. A tulajdonos gépén a böngésző a rendszer-Edge (E2E_BROWSER_CHANNEL=msedge) – ez itt nem futtatható.

**Gyökérok (valószínűsített, nem reprodukált – ezt nem jelöljük bizonyítottnak).** Ugyanaz a mintázat, mint az F9 szakértői felületen (4cd3f86, W2-F12-F9.md): a kompatibilitási oldal nagy RSC-folyamot ad (248 kB HTML, 74 Flight-sor, 119 lusta hivatkozás), a fában next/link kliens-hivatkozások vannak, és a tartalom NEM volt Suspense-határban. Lassabb kliensen (Windows + Edge, hideg gyorsítótár) a hidratálás egy még fel nem dolgozott sor miatt felfüggeszt, majd a host-elemet a kurzor visszaállítása nélkül újrajátssza → #418. Időbeli (verseny-) hiba, ezért nem determinisztikus. Az oldalon nincs idő-, locale- vagy véletlenfüggő renderelés (ellenőrizve).

**Javítás.** `app/vedett-karrier/kompatibilitas/[jobRoleId]/page.tsx`: a fő ág tartalma tartalék nélküli `<Suspense>`-határban – azonos a bizonyított F9-javítással. A szerver továbbra is a teljes tartalmat rendereli (nincs töltőképernyő); nincs `suppressHydrationWarning`, a hibaüzenet nincs elnyelve. Regressziós teszt: vk-f321-hydration-explore.test.ts.

**B-14 kapcsolat.** A B-14 ugyanez a hibaosztály (#418, nagy RSC-folyam + kliens-hivatkozás Suspense-határ nélkül). Az F9 a szakértői oldalon zárta; a kompatibilitási oldal kimaradt. A B-14 a kompatibilitási oldalra **nem zárható** a tulajdonosi Edge-futás bizonyítéka nélkül.

**Diagnosztika.** A menüellenőrzés a pageerror mellé az oldal útvonalát is rögzíti (melyik oldalon keletkezett a menüúton), és mobilnézetben is futtatható (`--viewport=mobile`: hamburger-menü, a süti-ablak semleges bezárása, ahogy a felhasználó tenné).

**Felfedező UAT.** `-Explore` módban legfeljebb két elszigetelt, nem biztonsági funkcióhiba nem akadályozza a többi funkció kipróbálását. A menülépés FAIL marad (a futás nem PASS), a hibás funkció a konzolon és a jegyzőkönyvben jelölt, és az eredmény „FELFEDEZŐ KIPRÓBÁLÁS – NEM elfogadás”. Belépési vagy jogosultsági hiba esetén a UAT nem indul. Elfogadási módban (kapuval) változatlanul blokkol.

**v0.6 csomag hiánya.** Két ok: (1) UAT módban a futtató az F8-csomaglépést csak a UAT-blokk UTÁN érné el (és UAT-ban a független lépések nem futnak), így a `f8-synthetic\out\…v0.6.0.json` friss worktree-ben nem létezett; (2) a valódi v0.6 csomagot a master csak teljes módban állítja elő (gyors/UAT módban a referenciaszakasz OUT_OF_SCOPE). Javítás: a master a korábban előállított valódi csomagot (`.vk-release\reference\v06-out1`) **újragenerálás nélkül** adja át a UAT-nak, kizárólag igazolt integritással (SHA256SUMS minden fájlra, v06-out1/out2 bájtazonos, verzió 0.6.0). Bármely eltérésnél nem használja, és ezt FAIL-ként jelenti. Csendes tartalék nincs.

**Saját ellenőrzőhiba az F32 menüellenőrzésben (hamis PASS, javítva).** Az N1 „Bevezetés és hozzájárulás” asztali PASS-át a süti-ablak szövege adta („…a hozzájárulásoddal…”). Új fióknál a hozzájárulási oldal első lépése a belépési nyilatkozat („Védett Karrier – mielőtt elkezded”), amelyben a „hozzájárul” szó nem szerepel. A termék helyesen működött; az elvárás volt hibás. Javítás (szigorítás): a tartalomellenőrzés a süti-ablak szövegét minden útvonalon kizárja, az N1 pedig az oldal saját címét várja. A 69baab5-ös Windows-futás N1-PASS-a ezért nem tekinthető bizonyítéknak.

**Mobil menüellenőrzés (`--viewport=mobile`).** Az első mobilfuttatások a két bezárható platformablak (süti-hozzájárulás; PWA-telepítési ajánló, 2,5 mp késleltetéssel) takarása miatt kattintási időtúllépéseket adtak. A Playwright locator-handler csak akkor zárja be őket, ha útban vannak, semleges választással („Csak szükséges sütik”, „Most nem”). A termék viselkedése nem változott.
