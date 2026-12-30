# Védett Karrier – helyi terheléses teszt (W4 / F42)

> **HELYI MÉRÉS – NEM PRODUCTION-EKVIVALENS.** Egyetlen fejlesztői gépen (4 vCPU, 15 GB RAM) futott a saját
> `next start` folyamat (1 Node-példány) és a helyi Docker-Supabase (PostgreSQL + PostgREST + GoTrue) **együtt**, a
> terhelő kliens is ugyanazon a gépen. Ez nem kapacitásgarancia, és nem helyettesíti a production (Vercel + felügyelt
> Supabase + Upstash) környezetben végzett mérést. Az eredmény relatív összehasonlításra és hibakeresésre alkalmas.

- Eszköz: `scripts/vk-test-env/w4-load-test.mjs` (új függőség nélkül: `fetch` + konkurens worker-ciklusok, `_watchdog.mjs` időkorláttal).
- Nyers eredmény: [`LOAD_TEST_RESULT_W4.json`](./LOAD_TEST_RESULT_W4.json) (szintenként, csoportonként, útvonalanként, státuszkódokkal).
- Szerver: `next build` + `next start -p 3404`, `RATE_LIMIT_ENV=development`.
- Adatok: kizárólag szintetikus fiókok (`w4load-*@e2e.invalid`), a futás végén törölve.

## Forgalom-összetétel (VU-nként, zárt ciklus, 100–300 ms gondolkodási idő)

| Csoport | Arány | Kérések |
|---|---|---|
| Nyilvános böngészés | 50% | `/vedett-karrier`, `/vedett-karrier/lehetosegek`, lehetőség részletei, `/vedett-karrier/munkakorcsaladok`, `/belepes` |
| Bejelentkezett álláskereső olvasás | 30% | `/vedett-karrier/munkaprofil`, `/vedett-karrier/preferencialap`, `/vedett-karrier/lehetosegek` (érvényes hozzájárulással – a válasz a valódi oldal, nem átirányítás; ellenőrizve) |
| Munkáltatói írás | 10% | saját piszkozat lehetőség módosítása a Supabase REST-en (RLS alatt, munkáltatói JWT-vel) |
| Munkáltatói olvasás | 10% | `/vedett-karrier/munkaltato` (kezdőlap, munkakörök + lehetőségek állapottal) |

Szintenként 20 s, két IP-profil:
- **egy-ip**: minden VU ugyanarról a címről (pl. egy intézményi NAT mögül) – itt érvényesül az IP-alapú rate limit.
- **vu-ip**: minden VU saját címmel (`X-Forwarded-For`) – különálló felhasználók.

## Eredmények

| Profil | VU | Kérés | Kérés/s | p50 (ms) | p95 (ms) | p99 (ms) | Hibaarány | 429-arány |
|---|---|---|---|---|---|---|---|---|
| egy-ip | 10 | 657 | 32,4 | 113 | 262 | 330 | 0,00% | 7,15% |
| egy-ip | 25 | 937 | 45,6 | 399 | 621 | 732 | 0,00% | 7,68% |
| egy-ip | 50 | 1020 | 48,5 | 970 | 1339 | 1439 | 0,00% | 7,84% |
| egy-ip | 100 | 1070 | 49,0 | 2120 | 2513 | 2572 | 0,00% | 7,48% |
| vu-ip | 10 | 717 | 35,4 | 82 | 200 | 245 | 0,00% | 0,00% |
| vu-ip | 25 | 851 | 41,5 | 422 | 777 | 985 | 0,00% | 0,00% |
| vu-ip | 50 | 940 | 46,2 | 921 | 1397 | 1503 | 0,00% | 0,00% |
| vu-ip | 100 | 1005 | 46,4 | 2009 | 2731 | 2782 | 0,00% | 0,00% |

Hibaarány = hálózati hiba + 5xx + nem 429-es 4xx. A 429-et külön számoljuk.

### Értelmezés

- **Nincs hiba egyik szinten sem** (0 db 5xx, 0 hálózati hiba, 0 váratlan 4xx); a munkáltatói írások mind sikeresek (204), az utolsó írás
  visszaolvasva megmaradt.
- **Telítődés ~45–50 kérés/s-nál**: 25 VU fölött az átvitel nem nő, a válaszidő a VU-számmal arányosan nő (sorban állás egyetlen
  Node-folyamaton, amely ugyanazon a 4 magon osztozik a Docker-Supabase-szel és a terhelő klienssel). 100 VU-nál p95 ≈ 2,5–2,8 s.
  Ez a helyi, egyfolyamatos összeállítás korlátja; productionben (horizontálisan skálázott serverless futtatás) más a profil –
  ott külön mérni kell.
- **A munkáltatói írás (Supabase REST) gyors marad** (p95 ≤ 31 ms) – a szűk keresztmetszet a Next-oldali renderelés, nem az adatbázis.
- **429**: kizárólag a `/belepes` útvonalon (login-page, 20 kérés/perc/IP) az „egy-ip” profilban: szintenként 47–80 db, ez a nyilvános
  forgalom ≈ 15%-a, az összes kérés ≈ 7–8%-a. Ez a várt, szándékos védelem (brute-force ellen); a többi mért útvonalon nincs
  IP-limit. A „vu-ip” profilban 0 db 429.

## Rate limit – NEM lazítva

`RATE_LIMIT_ENV=development` csak a **tárolót** választja (memória a Redis helyett); a limitek ugyanazok, mint productionben
(`middleware.ts`, `RATE_RULES`, kulcs: útvonalcímke + kliens-IP, ablak 60 s):

| Útvonal | Production limit |
|---|---|
| `/api/contact` | 5 / perc / IP |
| `/api/igenylas-verify` | 10 / perc / IP |
| `/api/auth`, `/belepes` | 20 / perc / IP |
| `/elfelejtett-jelszo` | 5 / perc / IP |
| `/akademia/meghivo/…` | 30 / perc / IP |
| `/vedett-karrier/preferencialap/megosztas/…` | 30 / perc / IP |
| `/vedett-karrier/kompatibilitas/…` | 20 / perc / IP |
| `/vedett-karrier/pilot…` | 30 / perc / IP |
| `/api/admin/…` | 30 / perc / IP |
| egyéb `/api/…` | 60 / perc / IP |

Productionben a tároló Upstash Redis (példányok között közös számláló); Redis-konfiguráció hiányában a production
**fail-closed** (nem enged memóriás tartalékot). A helyi memóriás tároló egyetlen folyamaton belül számol, ezért a helyi
429-arány a production viselkedés jó közelítése egy példányra.

**Figyelem (tulajdonosi döntéshez):** az IP-kulcs az `X-Forwarded-For` első eleméből származik. Vercelen ezt a platform
állítja be; ha a rendszer valaha más proxy mögé kerül, a fejléc hamisíthatósága miatt a limit megkerülhető – ezt a
telepítési ellenőrzőlistán érdemes rögzíteni. Közös NAT mögül (iskola, intézmény) érkező sok felhasználónál a `/belepes`
20/perc limitje valós felhasználókat is lassíthat (a mérésben 10 párhuzamos felhasználónál már jelentkezett).

## Újrafuttatás

```bash
set -a; . <helyi kapcsolati adatok>; set +a
VK_TEST_TARGET=local VK_APP_URL=http://127.0.0.1:3404 \
  node --import ./scripts/vk-test-env/_watchdog.mjs scripts/vk-test-env/w4-load-test.mjs \
  [--levels=10,25,50,100] [--seconds=20] [--think=200] [--profiles=egy-ip,vu-ip] [--out=<json>]
```

Csak helyi célra fut (a `_guard.mjs` és a helyi URL-ellenőrzés más célt megtagad).
