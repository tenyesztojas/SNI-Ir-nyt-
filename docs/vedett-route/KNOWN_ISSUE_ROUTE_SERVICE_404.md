# Ismert hiba: külső útvonal-szolgáltatás 404 (`routing_error`, `mode: route_service`)

Rögzítve: 2026-12-22, a platformbiztonsági release (1f7170c) utóellenőrzése során. **Most nincs kódmódosítás** – a Védett
Útvonal üzleti logikája ebben a munkacsomagban nem változhat.

| Jellemző | Érték (Vercel runtime-hibák) |
|---|---|
| Esemény | `{"module":"vedett-route","event":"routing_error","details":{"mode":"route_service","status":404}}` |
| Útvonal | `/api/admin/vedett-utvonal/search` (admin útvonal-keresés) |
| Először | 2026-09-21 – jóval a Next 15 release előtt |
| Deploymentek | a régi 65ab770 (`dpl_2oArk…`) és az új 1f7170c (`dpl_9Tg9…`) deploymenten egyaránt előfordul |
| Hatás | a tulajdonos 2026-12-22-én a térképes útvonaltervezést sikeresnek igazolta; a 404 egyes külső szolgáltatói kérésekre jön (`lib/vedett-route/motisClient.ts`, route_service mód), a hívó ezt kezelt hibaként naplózza |

Értékelés: **nem a security release regressziója** (azonos előfordulás a release előtt és után). Javasolt külön vizsgálat
(mely kérésre ad 404-et a külső szolgáltatás; konfiguráció vagy végpont-eltérés) a Védett Útvonal saját munkacsomagjában.
