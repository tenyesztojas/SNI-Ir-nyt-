# W1 – F16 teljes UX-optimalizálás a Védett Karrier felületen

Ág: `worktree-agent-a4728beb01c3a62bd` (alap: `d6ee558`). Csak helyi (Linux) bizonyíték; production, Vercel, production DB nem érintett.
Migráció nincs. Üzleti logika, adatlekérdezés, jogosultság nem változott (a lekérdezések ugyanazok, legfeljebb egy Suspense-határ
mögötti gyermekkomponensbe kerültek). A közös fejléc (`components/HeaderClient.tsx`) és a W2-területek (`munkaltato/**`,
`szakertoi-validacio/**`) nem módosultak.

## 1. Útvonal- és funkcióleltár

- `scripts/vk-test-env/f16-route-inventory.mjs` – statikus forráselemzés az `app/vedett-karrier` könyvtárból (Windows-on is fut):
  szerep, kapu, cél, bejövő/kimenő linkek (az oldal + az importált Karrier-komponensek, a fejléc, az admin és a szerverműveletek
  átirányításai), loading / error / not-found (saját vagy szülő szegmens, ill. oldalon belüli `<Suspense>`), üres állapot (heurisztika),
  lépésjelző, „Mi a következő lépés?”, mobil E2E-lefedettség. W1-hiánynál kilépési kód 1.
- Eredmény: `docs/vedett-karrier/f16-f24/W1_F16_INVENTORY.md` (27 oldal, 4 végpont). W1-hiány: 0.
- **W2-nek átadott megállapítás:** `/vedett-karrier/szakertoi-validacio` – nincs Karrier-oldalról bejövő link és nincs továbbvezető
  Karrier-link (a szakértő csak közvetlen URL-lel éri el). A W2 területe, nem módosítottam.

## 2. Javított hiányok

| Terület | Változás |
|---|---|
| Lépésjelző | `KarrierFlowNav` bevezetve: Karrieriránytű, munkatípus-összehasonlítás, fejlődési terv, mentett lehetőségek, munkakörtípusok + adatlap, lehetőségek + részletek + összehasonlítás, Kompatibilitási Térkép. Új `sub` paraméter („Hol tartok? … Lehetőségek › Mentett lehetőségeim”); oldalanként pontosan egy `aria-current="step"`. |
| Zsákutcák | Minden W1-oldalon „Mi a következő lépés?” (`KarrierNextStep`, új `primary` és több `extra` link). Pl. munkatípus-összehasonlítás → a munkatípus lehetőségei (`?csalad=`), adatlap → a munkakörtípus lehetőségei, lehetőség részletei → Kompatibilitási Térkép / mentett / preferencialap, összehasonlítás → preferencialap. Hozzájárulás és pilot oldal: vissza/tovább linkek. |
| Átjárás | munkaprofil ↔ képességek ↔ Karrieriránytű ↔ lehetőségek ↔ preferencialap mindkét irányban (unit teszt őrzi). |
| Onboarding | Kezdőoldal: „Hogyan kezdj hozzá?” (3 lépés, időigény, bármikor abbahagyható, hozzájárulás → munkaprofil). |
| Mentési visszajelzés | Lehetőség mentése után a visszajelzésben link a „Mentett lehetőségeim”-re (lista és részletek). |
| Hibaállapot | `error.tsx`: Karrier-gyökér + minden személyes és C2 útvonal saját, konkrét szöveggel (a megosztott linkhez a címzettnek szóló szöveg). `KarrierError` „Újrapróbálom”: `router.refresh()` + `reset()` (korábban a `reset()` önmagában nem kért friss szerveradatot). |
| Nem található | `app/vedett-karrier/not-found.tsx` – 404 marad, továbblépéssel; a megosztott link saját not-found-ja érintetlen. |
| Betöltési állapot | Oldalon belüli `<Suspense>` a kapu UTÁN: Karrieriránytű, munkaprofil, képességek, munkakörtípusok. |

### Gyökérok-alapú javítás: a C1 `loading.tsx` rontotta a HTTP-státuszt
Mérve (saját build): a `munkaprofil`, `kepessegek`, `hozzajarulas` szegmensszintű `loading.tsx`-e miatt az anonim (és hozzájárulás
nélküli) kérés **200-as, meta-refresh-es** választ kapott 307 helyett (ugyanaz a hibaosztály, amit C1 a megosztott linken a 404-re
talált). Javítás: a `loading.tsx` törölve, a kapu (bejelentkezés, hozzájárulás) a Suspense ELŐTT dönt, a lassú rész Suspense-ben
streamel. Most: valódi 307 (E2E és unit teszt őrzi). Szegmensszintű `loading.tsx` szándékosan nincs: preferencialap (C1), lehetőségek,
Karrieriránytű, munkakörtípusok, kompatibilitás (404 / 307 védelme).

### Mért hiba és döntés: szerverművelet-átirányítás Suspense-ben
A lehetőségek listáját először Suspense-be tettem; a meglévő `discovery-browser-e2e` 3 futásból 1-szer elbukott: a mentés POST-ja
303-at adott (`x-action-redirect: …?ok=mentve`), de a kliens nem navigált. Az ugyanarra az oldalra visszairányító szerverművelet-űrlapok
ezért NEM lehetnek Suspense-határon belül: a lehetőségek listája és a hozzájárulási oldal Suspense nélkül maradt (betöltési állapot
nélkül; unit teszt őrzi). Ezután 3/3 futás PASS mindkét E2E-ben.

## 3. Tesztek (tényleges eredmények, helyi Linux, 2026-12-29, saját build a 3211-es porton, közös helyi stack)

| Teszt | Eredmény |
|---|---|
| `__tests__/vedett-karrier/vk-f16-route-inventory.test.ts` (leltár, linkkinyerés, minden oldalon error.tsx, személyes útvonalon saját error.tsx, nincs zsákutca/árva oldal, lépésjelző + következő lépés, átjárás, loading.tsx-tilalom a státuszvédelemhez, kapu a Suspense előtt, not-found, retry) | 11/11 PASS |
| Teljes Karrier unit-csomag | 749/749 PASS |
| `scripts/vk-test-env/f16-flow-e2e.mjs` – új felhasználó: kezdőoldal → hozzájárulás → munkaprofil → képességek → Karrieriránytű → munkatípus-összehasonlítás → fejlődési terv → lehetőségek → részletek → mentés → Kompatibilitási Térkép → mentett → összehasonlítás → preferencialap → munkakörtípusok → adatlap; desktop 1280 + mobil 375 (minden lépésen 320 px is); anon 307/404 | 228/228 PASS, 3 egymást követő futásban |
| `discovery-browser-e2e.mjs` | 71/71 PASS, 3/3 futás |
| `c1-header-pref-e2e.mjs` | 167/167 PASS |
| `karrier-browser-e2e-local.mjs --package=<szintetikus v0.6>` | 30/30 PASS |
| `security-negative-f21.mjs` (nyitott kapu) | 371 PASS / 0 FAIL / 5 WARN (dokumentált DPIA-kivételek) |
| `csp-local-smoke.mjs` | 22/22 PASS |
| tsc / next lint | 0 hiba |

Az új csomagok bekerültek a `scripts/vk-test-env/run-local-docker.sh` „F8–F21 integrált csomagok” blokkjába (leltár + folyamat-E2E).

## 4. Nyitott pontok
- Windows-futtatás nem igazolt (a leltár-szkript platformfüggetlen; a Windows E2E-futtatóba nem vettem fel).
- `szakertoi-validacio` bejövő link / továbblépés hiánya – W2.
- Személyes oldalak közül a fejlődési terv, a mentett lehetőségek, a munkatípus-összehasonlítás, a kompatibilitás és a preferencialap
  betöltési állapot nélkül marad (gyors lekérdezések, ill. szerverművelet-űrlapok / 404-védelem); hibaállapotuk megvan.
- Az F8 valódi v0.6 referenciaadatcsomagja továbbra is külön kötelező feladat; itt csak a szintetikus csomag futott.
