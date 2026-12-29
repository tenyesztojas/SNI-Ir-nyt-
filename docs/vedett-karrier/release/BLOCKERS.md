# Blokkolók (2026-12-29, integrált ág – fejlesztési blokkoló nincs)

| ID | Blokkoló | Típus | Feloldás / állapot |
|---|---|---|---|
| B-01 | Nincs natív **helyi Windows-Docker** bizonyíték (master runner + böngészős E2E + UAT) | tulajdonosi gép | A végső RC-n egyetlen futás. A Windows CI (D1) a unit/tsc/lint/build/PS 5.1 öntesztet már igazolja, a Docker E2E-t nem. |
| B-02 | **Valódi v0.6 referenciaadat**: a privát v0.5 forrás és az O*NET 31.0 (onetcenter.org) ebből a felhőkörnyezetből nem érhető el | külső forrás / hálózat | A végső Windows-futás `-FetchOnet` lépése állítja elő; a pipeline, a forrásfeloldás és a lefedettségi jelentés előkészítése: W3. A szintetikus csomag NEM helyettesíti. |
| B-03 | Hosztolt Supabase-bizonyíték | infrastruktúra (0 Ft feltétel) | A kapu NOT_SATISFIED marad; a helyi és a CI-bizonyíték nem helyettesíti. |
| ~~B-04~~ | ~~Windows CI~~ | – | **LEZÁRVA:** aktív a fejlesztési ágon (D1), d6ee558: zöld. Linux CI integrációs regresszió: `vk-linux-ci.yml`. |
| B-05 | Jogi kapuk (B/C, DPIA, retention-ütemezés, pilot visszajelzési csatorna) | jogi | Nem része a munkának. |
| ~~B-06~~ | ~~Összevont F21 negatív teszt~~ | – | **LEZÁRVA (LINUX-LOCAL):** security-negative-f21 359/0, nyitott és zárt alkalmazás-kapuval. |
| ~~B-07~~ | ~~Visszafelé-kompatibilitás~~ | – | **LEZÁRVA (LINUX-LOCAL):** a 0a57e17 production kód a teljes új sémán (20261229*, 20261230*): RLS 30/30, munkáltatói E2E 17/17 asztali és mobil. |
| ~~B-08~~ | ~~Fennmaradó fejlesztés (F16, F12 profil, F9 #418, F8 alternatívák, F23)~~ | – | **LEZÁRVA:** W1–W3 integrálva, F23 igazolva. |
| ~~B-09~~ | ~~Memória-növekedés~~ | – | **LEZÁRVA:** két 5×1000 kéréses futás, élő heap terhelés után visszaáll (~121 MB); szivárgás nincs, a növekedés egyszeri cache-felépülés. |
| ~~B-10~~ | ~~Közös fejléc 200%~~ | – | **LEZÁRVA (D2):** csak megjelenítés; Család/Útvonal/Karrier fejléce mérve, kontraszt javítva. |
| B-11 | Adminisztratív naplókban fióktörlés után megmarad a törölt fiók azonosítója (vk_employer_status_events.actor_user_id, vk_employers.status_changed_by, vk_admin_audit_events.target_id) | jogi / DPIA | Megőrzési döntés; a negatív csomag WARN-ként jelzi. |
| B-12 | A közös `/belepes` oldal axe-hibái (kontraszt ×4, címke nélküli e-mail/jelszó mező) – meglévő, nem a Karrier változtatta | közös platform komponens | Tulajdonosi döntés kell (a D2 csak a fejlécet engedi); a Karrier-felhasználók is ezen jelentkeznek be. |
| B-13 | `anon`/`authenticated` TRUNCATE-jog sok táblán (Supabase-alapértelmezés, PostgREST-en nem elérhető) | keményítési javaslat | Több modult érint – tulajdonosi döntés. |
