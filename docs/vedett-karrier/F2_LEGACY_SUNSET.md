# F2 – A régi VédettMunka funkcionális kivezetése

**Állapot:** 2026-12-12, helyben implementálva és tesztelve (`feature/vedett-karrier-f1-on-hotfix`); élesben nincs telepítve.

## Mi zárult le

| Réteg | Megoldás |
|---|---|
| Oldalak | `next.config.mjs`: célzott, ideiglenes (307) átirányítás a megfelelő Védett Karrier oldalra; ahol nincs megfelelő funkció (önéletrajz, értesítő, jelentkezés), a `/vedett-karrier/vedettmunka-megszunt` tájékoztatóra. A régi admin felület → `/admin/vedett-karrier/munkaltatok`. |
| Server actionök | `app/vedettmunka/actions.ts`: mind a 10 művelet első utasítása `assertLegacyVedettmunkaOpen()` (fail-closed). |
| API, cron | `/api/vedettmunka/jelentkezes`, `/api/cron/expire-vedettmunka-jobs`, `/api/cron/send-weekly-job-alerts`: 410 adatbázis-hívás előtt; a két cron kikerült a `vercel.json`-ból. |
| Közvetlen PostgREST | `20261213000000_vedettmunka_legacy_access_lockdown.sql`: az anon és authenticated szerepkör semmilyen jogot nem kap a 10 régi táblán. |
| Navigáció | a fejléc és a lábléc már korábban is a `/vedett-karrier`-re mutatott; az admin főoldal régi hivatkozása törölve. Sitemap nincs a repóban. |

**Kivétel:** az állásértesítő-leiratkozás (`/api/vedettmunka/ertesito/leiratkozas`) működik, mert adatvédelmi jog.

## Adatmegőrzés

- A régi táblák, sorok, RLS-szabályok, történeti migrációk és Git-előzmények megmaradnak; nincs törlés és nincs átvitel a Védett Karrierbe.
- Hozzáférés csak `service_role`-lal (adminisztratív adatvédelmi kérelmek: betekintés, export, törlés). A fióktörlés FK-kaszkádjai működnek.
- **Nyitott jogi döntés:** megőrzési idő és jogalap. Az archiválás nem jelent korlátlan megőrzést; a döntés után külön, jóváhagyott migráció anonimizál vagy töröl.
- A régi kód (`app/vedettmunka`, `lib/vedettmunka`, `components/vedettmunka`) a visszaállíthatóság miatt még a repóban van; eltávolítása a megőrzési döntés után külön lépés.

## Telepítés és visszaállítás

- Telepítés (külön jóváhagyással): az F1 atomi csomag után a `20261213000000`, utána a kód deployja.
- Visszaállítás: a F2 commit revertje + `supabase/deferred_migrations/ROLLBACK_20261213000000_vedettmunka_legacy_access_lockdown.sql`. A biztonsági hotfix (önjóváhagyási trigger, `employer_note` oszlopjog, jóváhagyáshoz kötött írás) érintetlen marad, így a visszaállítás nem nyitja újra a javított hibákat.

## Tesztek

`supabase/tests/security/run_legacy_lockdown_test.sh` (előtte reprodukál, utána zár, visszaállítás után nyit, a hotfix marad), `__tests__/vedett-karrier/vk-legacy-sunset-f2.test.ts`, `scripts/vk-test-env/legacy-sunset-http-test.mjs`, és a `postgrest-rls-test.mjs` F2-ellenőrzései – mind a `run-local-docker.sh` része.
