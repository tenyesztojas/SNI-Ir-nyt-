# Keresztmodulos regressziós jelentés (F44)

Mérés: 2026-12-30, Linux konténer, helyi futtatás. Natív Windows-eredmény ebben a fázisban NEM áll rendelkezésre (B-01).

## 1. Más VédettSarok-modulok egységtesztjei (változatlan modulok)
| Modul | Tesztek | PASS | FAIL | Megjegyzés |
|---|---|---|---|---|
| Védett Család (`__tests__/family`) | 32 | 32 | 0 | |
| hooks | 5 | 5 | 0 | |
| pihenőhelyek (`__tests__/rest-points`) | 27 | 27 | 0 | |
| közös biztonság (`__tests__/security`) | 20 | 20 | 0 | |
| Védett Útvonal (`__tests__/vedett-route`) | 3154 | 3146 | **8** | alaphiba, lásd 2. pont |

## 2. A 8 Védett Útvonal-hiba elkülönítése (bizonyítás)
Ugyanez a tesztkészlet a **production main `0a57e17`** külön worktree-jében is lefutott: 3154 / 3146 / 8, és a hibás
tesztek listája **soronként azonos** (`diff` üres). A hibák tehát meglévő alapállapotból erednek, nem ennek az ágnak a
regressziói. A 8 hibás tesztcsoport: natív iOS-oldal (1), iOS OAuth-visszahívás (1), Android natív hangutasítás (5: magyar
nyelv, be/kikapcsolás, sorrend, leállítás, audio focus), fióktörlés RPC-szerződés (1). Hét natív/mobil forrásszintű ellenőrzés és
egy Védett Útvonal fióktörlési szerződésteszt; egyik sem Karrier-kód. A Védett Útvonal fájljaihoz ez az ág nem nyúlt (`git diff 0a57e17..HEAD` szerint).

## 3. Közös infrastruktúra módosításai (0a57e17 óta)
| Fájl | Változás | Indok és ellenőrzés |
|---|---|---|
| `middleware.ts` | +1 rate limit szabály (`/vedett-karrier/pilot`, 30/perc); no-store útvonallista bővítve 2 Karrier-útvonallal | csak `/vedett-karrier/*`; F13/F20 E2E |
| `next.config.mjs` | `outputFileTracingRoot` a projekt mappájára | izolált worktree-build; normál checkoutban azonos az alapértelmezéssel; build PASS |
| `app/globals.css` | elsődleges gomb szövegszíne fehér → sötétkék | WCAG AA kontraszt (F11); minden modult érint, csak színváltozás |
| `components/Footer.tsx` | gray-400 → gray-500 | kontraszt |
| `components/HeaderClient.tsx` | fejléc mobil/a11y javítás (F11) | C1 fejléc E2E |
| `app/belepes/page.tsx` | kontrasztjavítás (tulajdonosi jóváhagyással) | a11y |
| `.eslintrc.json` | `root: true` | izolált worktree lint |
| `supabase/migrations` | 16 új `vedett_karrier` migráció, más modul migrációja nincs | indulási delta, próbafuttatás |

## 4. B-14 / B-15 újraértékelése
Lásd BLOCKERS.md – a két tétel státusza a végső integrált futás alapján frissítve.
