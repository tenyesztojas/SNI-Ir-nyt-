# Védett Útvonal – országos vasúti integráció: kiadási terv (2026-11-29)

Állapot: **csak terv és alkalmazásoldali kód**. A VPS-en az új kód nincs telepítve/aktiválva, production integráció és production flag-aktiválás TILOS, amíg a MÁV/GYSEV adatfelhasználási jogosultság nincs tisztázva.

## 1. Alkalmazásoldali változások (ez a commit)

- `stationNameSearch`: `gysevgtfs` ismert sidecar dataset (4 elemű, határolt lista). Vasút-jellegű szó (vasútállomás, pályaudvar, állomás…) → `mavgtfs` + `gysevgtfs`; busz-jellegű szó → csak `volangtfs`.
- Új `GYSEV_RAIL` állomáskeresési provider-címke (`transit_station`). NEM került be a `motisIdNormalization` / `accessibilityLookupClient` / `nearbyTransitJourneyCandidates` regiszterekbe: a GYSEV MOTIS-azonosítók továbbra is `UNKNOWN`-ra esnek, az akadálymentesség nem minősül igazoltnak.
- Közös fizikai állomás (azonos normalizált név ÉS ≤ 400 m, MÁV↔GYSEV) egy találat; a másik szolgáltató azonosítója az `alternateProviderIds` mezőben megmarad. Névegyezés önmagában nem egyesít.
- `status.ts`: a státusz-válasz alakja változatlan (`GYSEV_RAIL` kizárva a `providers` rekordból).
- Sidecar (`vps-accessibility-sidecar`): `gysevgtfs → GYSEV_RAIL` manifest-címke és típus; a sidecar dataset-agnosztikus, GYSEV-hez csak az env-lista bővítése kell. Nincs hardkódolt állomásazonosító.

## 2. Vercel – branch-specifikus környezetiváltozó-terv

Ellenőrzött állapot (csak metaadat; titkos értéket nem olvastam ki): a projekt `sni-iranytu`. A `VEDETT_ROUTE_ADAPTIVE_WALK_FALLBACK_ENABLED` változó **csak Preview** célra van beállítva, értéke `true`, Production-ben nincs (ott a kód alapértelmezésben kikapcsolja). A legfrissebb Preview deployment (`release/vedett-route-adaptive-rail-20261128`, commit `116f1be`, READY) 28 másodperccel a változó létrehozása után készült, tehát tartalmazza.

Jelenleg Production+Preview között KÖZÖS (egy rekord, mindkét target): `NEXT_PUBLIC_SUPABASE_URL`, `NEXT_PUBLIC_SUPABASE_ANON_KEY`, `SUPABASE_SERVICE_ROLE_KEY`, `RESEND_API_KEY`, `VAPID_PRIVATE_KEY`, `NEXT_PUBLIC_VAPID_PUBLIC_KEY`, `KV_*` és `REDIS_URL` (Vercel KV integráció, egy store), `NEXT_PUBLIC_SITE_URL`, `GITHUB_CLIENT_ID/SECRET`, `RECAPTCHA_*`, `GOOGLE_MAPS_API_KEY`, `MAPBOX_ACCESS_TOKEN`, `ROUTE_SERVICE_URL/AUTH_TOKEN/TIMEOUT_MS`. Már szétválasztott: `ACCESSIBILITY_SIDECAR_URL/AUTH_TOKEN` (külön Production és Preview rekord), `VEDETT_ROUTE_ENABLED`. Production-only: `UPSTASH_*`, `CRON_SECRET`, `BKK_API_KEY`. A `vercel.json` cronjai kizárólag Production deploymenten futnak.

Teendők (a Vercel felületen, titkos értékek beillesztése a tulajdonos által; ide nem kerülnek):

| Változó | Production rekord | Preview rekord (új) |
|---|---|---|
| NEXT_PUBLIC_SUPABASE_URL / _ANON_KEY | marad, target = csak Production | teszt projekt (`csyjctsgmmxubibwrapv`) értékei, target = Preview |
| SUPABASE_SERVICE_ROLE_KEY | marad, csak Production | a TESZT projekt service role kulcsa, Preview |
| RESEND_API_KEY | marad, csak Production | külön teszt kulcs (vagy Resend sandbox), Preview; ne legyen production domain-küldés |
| VAPID_PRIVATE_KEY + NEXT_PUBLIC_VAPID_PUBLIC_KEY | marad, csak Production | külön teszt VAPID-pár (generálható: `npx web-push generate-vapid-keys`), Preview |
| KV_* / REDIS_URL | marad (integráció), levenni a Preview targetről | külön teszt Redis/KV store (vagy hagyd üresen: a rate-limit modul Preview-ban fail-safe viselkedését előbb ellenőrizni), Preview |
| NEXT_PUBLIC_SITE_URL | marad | a Preview URL / teszt domain, Preview |
| GITHUB_CLIENT_ID/SECRET | marad | külön OAuth app teszt callbackkel, vagy Preview-ban kikapcsolva |
| ROUTE_SERVICE_* | marad | csak olvasó útvonaltervezés: megosztható, DE ha a candidate/izolált motor kell, külön URL a Preview-nak |
| VEDETT_ROUTE_ADAPTIVE_WALK_FALLBACK_ENABLED | NINCS (marad így) | `true` (már beállítva, Preview) |

Branch-specifikus változat: a route-hoz kötött változók (pl. `ROUTE_SERVICE_URL` az izolált tesztmotorra) a Vercel „Preview → adott Git branch” opcióval (`release/vedett-route-adaptive-rail-20261128`) vehetők fel, hogy más preview-branchek (pl. Családi funkciók) ne érintsék. Az adatbázis/e-mail/push változókat Preview-szinten (összes branch) érdemes a teszt erőforrásokra állítani, mert bármely preview-branch írhat.

Előfeltételek a teszt Supabase-en: a séma/migrációk megléte (NEM ellenőrizve, ebben a munkamenetben nem nyúltam hozzá), Auth redirect URL-ek a preview domainre, Google/GitHub OAuth teszt konfig. Az env-változtatás után **újra kell deployolni** a Preview-t.

## 3. VPS-oldali módosítások (egyetlen csomag, NEM telepítve)

A VPS aktuális recovery/integrációs scriptjének teljes forrása nincs a munkakörnyezetben, ezért vakon futtatható patch nem készült. Szükséges módosítások:

1. **Negyedik dataset**: a `gysevgtfs` felvétele minden dataset-listába (import, motor-konfig, sidecar). Sidecar: `ACCESSIBILITY_SIDECAR_DATASETS=bkkgtfs,mavgtfs,volangtfs,gysevgtfs`, majd `buildIndex gysevgtfs <gtfs.zip>` → generation → atomi active-pointer → poll-reload (meglévő pipeline).
2. **Források**: a MÁV és GYSEV statikus GTFS és GTFS-RT URL-jeit a candidate-konfigurációból kell átvenni (itt nem ismertek, nem találtam ki). Hitelesítő adatok csak a VPS env-fájljában.
3. **Szolgáltatónkénti validálás** PROMOTE előtt: letöltés/méret/zip-integritás, kötelező GTFS fájlok, érvényességi ablak (calendar/calendar_dates), minimum stop/trip szám, MOTIS-import siker, a 36 útvonalteszt + decemberi vasúti teszt, realtime lefedettség-küszöb szolgáltatónként (BKK/Volán/MÁV/GYSEV).
4. **Meglévő tranzakciós PREPARE/PROMOTE megőrzése**: új dataset csak candidate-ben épül, élesre csak sikeres validálás után promótálódik; egyik szolgáltató hibája ne állítsa le a többit.
5. **Visszaállítás**: az előző aktív dataset/DB generation megőrzése, egy-parancsos visszaállás; tesztportok (8087/8088) csak izolált ellenőrzéshez, éles motor 8085/8086 érintetlen a PROMOTE-ig.
6. **GTFS lejárati figyelmeztetés**: szolgáltatónként a `feed_end_date`/utolsó `calendar_dates` dátum figyelése, riasztás pl. 14 és 3 nappal előtte; a Volán december 13. utáni lefedettségét külön jelezni.
7. **Realtime monitoring**: szolgáltatónként friss-ség és lefedettség (%), riasztás küszöb alatt; a monitor ne írjon production adatbázisba.
8. **Állomáskereső sidecar**: a négy dataset betöltése után `stationSearch` próbák (pl. közös állomás MÁV/GYSEV) és `/health`.
9. **Tárhely/napló**: a meglévő tárhelyvédelmi és logrotációs szabályok változatlanul maradjanak; az új dataset-könyvtárakra ugyanazok a megőrzési korlátok.
10. **Jogi kapu**: production aktiválás csak a MÁV/GYSEV adatfelhasználási jogosultság írásos tisztázása után.

## 4. Végső élesítési ellenőrzőlista

- [ ] MÁV/GYSEV adatfelhasználási jog tisztázva.
- [ ] Teszt Supabase séma ellenőrizve; Preview env szétválasztva (2. pont) és újradeployolva.
- [ ] Preview kézi/böngészős ellenőrzés (Pécs–Kaposvár, GYSEV állomáskeresés, mobilnézet) — még NEM történt meg.
- [ ] VPS csomag (3. pont) megvalósítva, candidate-en validálva, PROMOTE jóváhagyva.
- [ ] Sidecar négy datasettel él; `UNKNOWN` akadálymentesség nem jelenik meg igazoltként.
- [ ] Production flag (`VEDETT_ROUTE_ADAPTIVE_WALK_FALLBACK_ENABLED=true`) csak a fentiek után, külön döntéssel.
- [ ] Production merge csak jóváhagyott PR-ral.
