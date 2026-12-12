# F1.4 – Elkülönített Karrier teszt-Supabase: telepítés és tesztelés Windows PowerShellből

**Frissítve:** 2026-12-12 · **Branch:** `feature/vedett-karrier-f1-on-hotfix`

Ez az útmutató egy **új, üres, csak a Védett Karrierhez használt** Supabase projektre vonatkozik.
A production (`swrhxhbjkrbjrhlcepjb`) és a Védett Család tesztprojektje (`csyjctsgmmxubibwrapv`) tiltólistán van:
a szkriptek ezekre nem indulnak el. Production adat nem kerül át, csak szintetikus („E2E-SZINTETIKUS”) adat.

## 0. Ajánlott: teljesen automatizált futtatás helyi Docker-Supabase-zel (F1.5)

Hosztolt projekt, kulcsmásolás és kézi lépés nélkül, költségmentesen:

```bash
bash scripts/vk-test-env/run-local-docker.sh          # a végén leállítja a helyi stacket
bash scripts/vk-test-env/run-local-docker.sh --keep   # a stack fut tovább
```

A szkript a hivatalos Supabase CLI-vel (`supabase start`, csak adatbázis, Auth, PostgREST és API-átjáró)
elindítja a helyi stacket egy külön, gitignore-olt mappában (`.vk-test-env/supabase-local`), majd végigfuttatja a
manifestet, a hotfixet, a szintetikus legacy-adatot, az F1 atomi csomagot, a tesztfiókokat, a 31 PostgREST/RLS
ellenőrzést, a helyi Next.js szervert és a 15 lépéses E2E-t asztali és mobil nézetben. A célvédelem helyi módban
(`VK_TEST_TARGET=local`) csak loopback címet enged. Kilépési kód 0, ha minden ellenőrzés sikeres.

Windowson Docker Desktop és WSL2 vagy Git Bash szükséges; a lenti PowerShell-folyamat a hosztolt projekthez kell.

## 1. Mit kell megadnod az új projekt létrehozása után

| # | Adat | Hol találod | Titok? | Mire kell |
|---|---|---|---|---|
| 1 | Projektazonosító (20 karakter) | Dashboard → Project Settings → General → Project ID | nem | `VK_TEST_PROJECT_REF` |
| 2 | Projekt URL (`https://<ref>.supabase.co`) | Project Settings → Data API | nem | `VK_TEST_SUPABASE_URL` |
| 3 | `anon` (publishable) kulcs | Project Settings → API Keys | nem (kliensoldali) | `VK_TEST_ANON_KEY` |
| 4 | `service_role` (secret) kulcs | Project Settings → API Keys | **igen** | tesztfiókok létrehozása, helyi szerver; csak a PowerShell-munkamenetben |
| 5 | Adatbázis-kapcsolat (Session pooler URI, jelszóval) | Connect → Session pooler | **igen** | `VK_TEST_DB_URL` – a migrációk alkalmazása |
| 6 | SSL-tanúsítvány (a tanúsítvány-ellenőrzés miatt várhatóan szükséges) | Project Settings → Database → SSL Configuration | nem | `VK_TEST_DB_CA_FILE` |
| 7 | Döntés: megerősítettként jöhetnek-e létre a tesztfiókok | – | – | a `users` lépés `--confirm-emails` kapcsolója |

A 4. és 5. adatot **ne küldd el** a chatben, és ne írd fájlba: a szkript rejtett beviteli mezőben kéri, és csak
az adott PowerShell-ablak folyamatában él. A tesztfiókok véletlen jelszavai a gitignore-olt
`.vk-test-env\credentials.local.json` fájlba kerülnek.

A 7. ponthoz: a tesztfiókok `@example.test` címet kapnak, amelyre levél nem kézbesíthető, ezért az Auth Admin API
megerősítettként hozza létre őket. Ez csak ebben a dedikált tesztprojektben elfogadható; a valódi regisztrációs
folyamat e-mail-megerősítését nem érinti.

## 2. Előfeltételek

- Node.js 20+ és a repó `npm ci` után; a szkript szükség esetén ideiglenesen (`--no-save`) telepíti a `pg@8` és a
  `playwright@1` csomagot.
- Az új projektben a Supabase Auth alapbeállítása elég; egyedi SMTP nem kell.
- PowerShell 5.1 vagy 7. Ha a szkriptfuttatás tiltott: `Set-ExecutionPolicy -Scope Process Bypass`.

## 3. Lépések

```powershell
cd C:\Users\holva\Desktop\Projekt\0624\<a Védett Karrier munkamappa>
git switch feature/vedett-karrier-f1-on-hotfix

# Nem titkos adatok (1–3.)
$env:VK_TEST_PROJECT_REF   = '<20 karakteres azonosító>'
$env:VK_TEST_SUPABASE_URL  = 'https://<azonosító>.supabase.co'
$env:VK_TEST_ANON_KEY      = '<anon kulcs>'

# 1) Ellenőrzés (semmit nem módosít): manifest, hash, atomi fájl, célvédelem
.\scripts\vk-test-env\karrier-test-env.ps1 -Step verify

# 2) Terv (semmit nem módosít): kéri a DB-kapcsolatot, kiírja az alkalmazandó lépéseket
.\scripts\vk-test-env\karrier-test-env.ps1 -Step plan

# 3) Alapséma + VK történeti migrációk + hotfix (megerősítést kér: írd be a projektazonosítót)
.\scripts\vk-test-env\karrier-test-env.ps1 -Step apply

# 4) Öt szintetikus tesztfiók (kéri a service_role kulcsot)
.\scripts\vk-test-env\karrier-test-env.ps1 -Step users

# 5) Szintetikus régi munkáltató + archiválandó munkakör, F1 atomi csomag, B munkáltató jóváhagyása
.\scripts\vk-test-env\karrier-test-env.ps1 -Step fixture

# 6) PostgREST/RLS jogosultsági tesztek a valódi API-n
.\scripts\vk-test-env\karrier-test-env.ps1 -Step rls

# 7) Helyi Next.js szerver a teszt-Supabase-zel (új ablakban; Vercel-deploy nem kell)
.\scripts\vk-test-env\karrier-test-env.ps1 -Step dev

# 8) Böngészős E2E asztali és mobil nézetben (amikor a http://localhost:3000 betölt)
.\scripts\vk-test-env\karrier-test-env.ps1 -Step e2e
```

A 3–6. lépés egyben: `-Step all`. Az E2E-t ezután külön indítsd (7., 8.).

## 4. Mit csinálnak a lépések

**apply / fixture** – `scripts/vk-test-env/apply-db.mjs`, a `supabase/test-env/karrier/MANIFEST.json` szerint:

| # | Lépés | Fájl | Megjegyzés |
|---|---|---|---|
| 1 | base | `supabase/test-env/karrier/00_base_shared_profiles.sql` | közös `profiles`, `is_admin`, `handle_new_user`, szerepkör-emelés tiltása |
| 2 | legacy-stub | `supabase/test-env/karrier/01_legacy_employers_minimal.sql` | a régi `employers` tábla **technikai** minimuma (nincs régi szakmai tartalom, kérdőív vagy seed) |
| 3–7 | vk-foundation, vk-sprint3–6 | a Védett Karrier saját migrációi | VKMM-taxonómia, munkakörök, lehetőségek, kompatibilitás |
| 8–10 | hotfix | `20261211000000/000050/000060` | biztonsági hotfix |
| 11 | fixture-legacy (opcionális) | `supabase/test-env/karrier/90_synthetic_legacy_fixture.sql` | egy szintetikus, jóváhagyott régi munkáltató és munkakör, amelyet az F1 archivál |
| 12 | f1-atomic | `supabase/deploy/vedett_karrier_f1_atomic.sql` | az F1 három migrációja egy tranzakcióban |

Kizárva: a régi VédettMunka migrációi (`20260829_vedettmunka`, `…_legal`, `20260901_vm_attributes`,
`20260902_vm_pictogram_system`), a függő `20260922_vedett_karrier_easy_language_job_families`, és más modulok.

Biztonsági viselkedés:
- a manifest minden fájl sha256-ját ellenőrzi (CRLF-független), eltérésnél leáll;
- leáll, ha a projektben más modul táblái vannak (nem üres vagy nem Karrier-projekt);
- minden lépés saját tranzakcióban fut, és a `vk_test_env.applied` táblában naplózódik: ismételt futtatáskor a
  már alkalmazott lépés kimarad, megváltozott tartalomnál a szkript leáll;
- a kapcsolat SSL-lel, tanúsítvány-ellenőrzéssel épül fel.

**users** – `scripts/vk-test-env/create-test-users.mjs`: öt fiók (`vk-e2e-employer-a`, `-employer-b`, `-admin`,
`-legacy`, `vk-rls-employer` `@example.test`), az admin fiók `profiles.role = 'admin'`. A jelszavak nem jelennek meg.

**rls** – `scripts/vk-test-env/postgrest-rls-test.mjs`: anon, bejelentkezett, függő, jóváhagyott, felfüggesztett,
másik munkáltató, admin és régi munkáltató szerepkörrel ellenőrzi a jogosultságokat a valódi PostgREST API-n.
Minden sor PASS vagy FAIL; a kilépési kód csak hibátlan futásnál 0.

**e2e** – `scripts/e2e/vedett-karrier-employer-e2e.mjs`, a 15 lépés asztali (1366×900) és mobil (Pixel 7)
nézetben; eredmény: `e2e-results\<nézet>\results.json` és lépésenkénti képernyőkép. A hibás lépéstől függő
lépések SKIP állapotot kapnak.

## 5. Ismételt futtatás

- Az `apply`, `users`, `fixture` lépések ismételhetők (idempotens).
- Az E2E az „A” munkáltatót a felületen regisztrálja, ezért egy második E2E-futáshoz új „A” fiók kell:
  töröld a `vk-e2e-employer-a@example.test` fiókot a Dashboardon (Authentication → Users), majd futtasd újra a
  `users` lépést.
- A teljes tesztprojekt bármikor törölhető és újra létrehozható; production adatot nem tartalmaz.

## 6. Hibaelhárítás

| Üzenet | Teendő |
|---|---|
| `MEGTAGADVA: … tiltólistán van` | Rossz projekt. Csak az új Karrier tesztprojekt használható. |
| `A célban más modul táblái vannak` | A projekt nem üres. Hozz létre új, üres projektet. |
| `Hash-eltérés: …` | A munkamappa fájljai eltérnek a commitolttól. `git status`, majd `git restore`. |
| `self-signed certificate` | Töltsd le a projekt SSL-tanúsítványát, és add meg: `$env:VK_TEST_DB_CA_FILE`. |
| E2E: `Hiányzó környezeti változó` | Előbb futtasd a `users` lépést (a hitelesítő fájlból olvas). |
