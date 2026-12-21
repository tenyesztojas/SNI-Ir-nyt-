# A Karrier-release előtti production mentés pontos hatóköre

Eszköz: `scripts/vk-backup/backup-and-restore-test-karrier.ps1` (mag: `backup-core.sh`, bájtazonosan rögzítve), egyparancsos
indító: `scripts/vk-release/prod-backup-preflight.ps1`. A mentés **csak a felhasználó helyi gépére** kerül (gitignore-olt
`scripts/vk-backup/backup-out/`), felhőbe vagy a repóba nem.

| Benne van | Nincs benne |
|---|---|
| `public` séma: minden tábla (szerkezet + adat), függvény, trigger, RLS-szabály, jogosultság – ebben vannak a Karrier-, VédettMunka-, Család-, Útvonal- és közösségi táblák | `auth` séma (felhasználói fiókok, jelszó-hashek, sessionök) – csak az azonosítók listája kerül a manifestbe az FK-ellenőrzéshez |
| `supabase_migrations` séma (migrációs napló) | `storage` (feltöltött fájlok és metaadatuk), `vault` (titkok – a Karrier HMAC-kulcsa a release előtt még nem létezik) |
| Manifest: táblánkénti sorszám és tartalom-hash ugyanabból a konzisztens snapshotból | szerepkörök, bővítmények, Auth-/API-/pooler-beállítások, Edge Function-ök, Vercel-környezet |

Igazolás minden futásnál: egyetlen REPEATABLE READ READ ONLY snapshot, AES-256 titkosítás + HMAC, visszafejtés, izolált
(`--network none`) visszaállítás production Postgres-verzión (17.6.1.127) `--exit-on-error` mellett, üres hibanapló,
manifest-egyezés, minden FK érvényesítve.

**Ez nem teljes katasztrófa-helyreállítási (DR) mentés.** Arra szolgál, hogy a Karrier-release adatbázis-változásai (F1
archiválás, F2 jogosultság-lezárás, F4/F5 új táblák) előtti `public` állapot ellenőrzötten visszaállítható legyen. A teljes
projekt helyreállítása a Supabase saját (napi/PITR) mentéseire támaszkodik, amelyet ez az eszköz nem vált ki és nem ellenőriz.
Teljes adatbázis-visszaállítás csak külön tulajdonosi jóváhagyással történhet.

Időzítés: a mentést a végleges Karrier release commit rögzítése és a security release után, **közvetlenül a Karrier-élesítés
előtt** kell futtatni (a release-check a bizonyíték frissességét és a release commitot is ellenőrzi).
