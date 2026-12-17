# Védett Karrier – összevont jóváhagyási és döntési csomag

Állapot: **egyik tétel sincs jóváhagyva.** A readiness és a release-check egyiket sem tekinti automatikusan teljesültnek, és nem
hoz létre elfogadási fájlt. A jóváhagyásokat a tulajdonos (illetve az illetékes szakértő) adja meg írásban; a technikai rögzítés:
`VK_RELEASE_APPROVALS` (vesszővel elválasztva) és a helyi, gitignore-olt `.vk-release/alt-risk-acceptance.json`.
Új infrastruktúraköltség egyik javasolt megoldásnál sincs (külső szakértői díj lehet).

## Az A szakaszhoz (technikai telepítés, zárt funkciókapuk) szükséges

| # | Döntés | Miért kell már a telepítéshez | Javaslat | Alternatíva | Kockázat | Következmény |
|---|---|---|---|---|---|---|
| **L0** | A telepítés saját adatkezelési hatása (`deploy-data`) | az F1 a meglévő munkáltatói rekordokat (kapcsolattartói adatok) új táblákba viszi; az F2 lezárja és megőrzi a régi VédettMunka-adatokat; az F5 üres hozzájárulás-/HMAC-táblákat hoz létre. Új felhasználói adatgyűjtés nem nyílik. | írásos megerősítés: a meglévő munkáltatói adatok átvitelének jogalapja, a régi adatok megőrzési ideje és törlési rendje | az F1/F2 nélküli, csak sémát telepítő változat (külön fejlesztés) | jogi (meglévő adat új célú kezelése) | nélküle az A NO-GO |
| **D1** | Hosztolt teszt nélküli technikai telepítés (alternatív bizonyíték) | a hosztolt kapu NOT_SATISFIED (0 Ft feltétel) | elfogadás a friss production mentés, read-only preflight és Windows E2E után | várni egy ingyenes hosztolt helyre | a DDL hosztolt platformon nincs előzetesen lefuttatva; mérsékli: egy tranzakció, PG 17.6 paritás, preflight | A=GO lehet, B/C zárva |

## A B szakaszhoz (korlátozott pilot) szükséges

| # | Döntés | Javaslat | Alternatíva | Kockázat | Költség | Következmény |
|---|---|---|---|---|---|---|
| **L1** | Jogi dokumentumok (adatkezelési tájékoztató, ÁSZF – jelenleg „tervezet” jelöléssel) | jogász írásos jóváhagyása (`legal`) | pilot elhalasztása | jogi | külső | B feltétele |
| **L2** | DPIA (különleges adat: neurodivergens önbevallás, egészséggel összefüggő preferenciák) | DPIA elkészítése/jóváhagyása (`dpia`) | – (kötelező) | magas, adatvédelmi | külső | B feltétele |
| **L3** | Adatfeldolgozók és adattovábbítás (Supabase, Vercel, e-mail, Upstash – régió, szerződés) | a meglévő szerződések/DPA-k listázása és jóváhagyása az L1 részeként | – | jogi | 0 Ft | B feltétele |
| **L4** | Munkaközvetítési jogi minősítés (munkáltatói lehetőségek megjelenítése) | írásos minősítés (`placement`) | lehetőségkártyák nélküli pilot | jogi/engedélyezési | külső | B feltétele |
| **L5** | Szakmai referenciaadat-validáció (v0.5) | a csomag importja (`import-reference-zip.ps1`), majd szakértői átnézés a CSV-exporton (`reference`) | pilot referenciaadat nélkül (ismeretlen = üres) | szakmai | külső | B feltétele |
| **D2** | Hosztolt teszt a pilot előtt | felülvizsgálat a pilot előtt | a pilot is alternatív bizonyítékkal | valódi felhasználói adat | 0 Ft / fizetős | a B kapu módja |
| **D3** | Pilot engedélyezése (allowlist, időtartam, visszavonás) | kis létszámú, nevesített pilot, a kapuk egyenkénti nyitásával | – | – | 0 Ft | B indítása |

## A C szakaszhoz

| # | Döntés | Javaslat |
|---|---|---|
| **D4** | Nyilvános indulás | a pilot értékelése után; a nem blokkoló függőségi tételek (supabase-js/ssr, gtfs-realtime-bindings) ütemezése |

## Rögzítés (csak a tényleges írásos jóváhagyás után)

- `VK_RELEASE_APPROVALS=deploy-data` → A; `deploy-data,legal,dpia,reference,placement` → B/C.
- D1: `.vk-release/alt-risk-acceptance.json` = `{"accepted_by":"<név>","accepted_at":"<ISO>","scope":"A-technical","commit":"<HEAD teljes SHA>"}`.
- Egy magas kockázatú függőségi tétel ideiglenes elfogadása csak a `docs/security/dependency-risk-register.json`-ban, a tulajdonos
  aláírásával, lejárati dátummal lehetséges (critical sosem). Jelenleg nincs ilyen tétel.
