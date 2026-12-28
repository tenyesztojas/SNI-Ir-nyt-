# Védett Karrier – F8–F15 Windows-integrációs konszolidáció (master runner v4)

Kiindulás: `1670361` (runner v3) tényleges Windows-futása, 2026-12-28 (Windows 11, PowerShell 5.1.26100, Node 24.17,
Git 2.55, Docker 29.7.2, Edge 159, Playwright 1.66, Supabase CLI 3.6.0, Postgres 17.6.1.127).
A felhasználó által jelzett `vk-master-diagnosztika-20261228-182300.zip` ebbe a munkamenetbe NEM érkezett meg. A gyökérokok
a tulajdonos által idézett tényleges Windows-hibasorokból és a forráskódból lettek megállapítva, és mindegyik reprodukálva
vagy forráskóddal igazolva van.

## 1. Gyökérokok (7 sikertelen / blokkolt tesztcsoport)

| # | Csoport | Windows-tünet | Igazolt gyökérok | Javítás |
|---|---|---|---|---|
| 1 | F15 resume-integráció | `release.sh: line 23: exec: node: not found`, 127 ≠ 3 | A `spawnSync('bash')` a PATH-on a WSL-indítót (`System32\bash.exe` / WindowsApps) is elérheti. A WSL-ben nincs Windows-os `node`. | `scripts/vk-release/find-bash.mjs`: Git Bash a `git --exec-path`-ból / ProgramFiles / LOCALAPPDATA / VK_BASH; a WSL-indító elutasítva. A gyermek PATH-ja: a futó Node könyvtára elöl, egyetlen PATH-kulccsal. A teszt igazolja, hogy a release.sh `node`-ja = `process.execPath`. |
| 2 | F15 spawn-safe | 1 ≠ 3 | Windows-on minden parancs `.cmd`-t kapott: `node` → `node.cmd` (nem létezik → cmd 1). A `git` → `git.cmd` szintén hibás volt (push-ff, resume). | `node` = `process.execPath`. Az `npm`/`npx` az npm saját `npm-cli.js`/`npx-cli.js` szkriptjével indul, shell nélkül. Tartalék: tömb nélküli, metakarakter-szűrt cmd-sor. Minden más közvetlenül, shell nélkül. A hívó nem kapcsolhat shellt. |
| 3 | F12 munkáltatói E2E (desktop + mobil) | 7. lépés: `getByRole('button', { name: /^Mentés$/ })` 30 mp; 8 függő lépés SKIP | Az F12 (8238ef7) óta a `DimensionQuestionCard` azonnal ment. A „Mentés” gomb nem létezik, hiba esetén „Újrapróbálás” van. | Teszt az új UX-hez: `data-testid="vk-dimension-card"`, a mentés a szerveroldali POST válaszáig fut. Ellenőrzött: nincs hibaüzenet, a kijelölés megmarad, teljes újratöltés után minden mentett érték visszaolvasható, a kitöltöttség nő, aktiválás. Időkorlát nem nőtt. |
| 4 | F11–F13 DB/RLS | `ERR_MODULE_NOT_FOUND lib/vedett-karrier/seed/vkmm-seed` (completion.ts) | A `run-e2e-windows.ps1` a tsx-loader (`--import register.mjs`) nélkül indította. A natív Node ESM nem old fel kiterjesztés nélküli `.ts` importot. | A DB-teszt a dinamikus importok előtt maga regisztrálja a projekt loaderét, és a futtató is megadja. A `package.json` `type` változatlan, új függőség nincs. |
| 5 | F8 szintetikus v0.6 | `ENOENT C:\C:\Users\…\v06-methodology.json` | `new URL('../../', import.meta.url).pathname` → `/C:/…`; a `path.join` → `C:\C:\…`. | `scripts/vk-test-env/lib/paths.mjs` (`fileURLToPath`, karakterlánc-levágás nélkül). Statikus őr az összes F8–F15 szkriptre. |
| 6 | F9–F12 böngészős E2E, F9 axe | nem indult | Az 5. pont következménye: nem készült szintetikus csomag. | Az 5. pont javítása. A függő lépés mostantól `BLOCKED_DEPENDENCY`, ha az előfeltétel nem PASS (nem PASS, és nem önálló alkalmazáshiba). |
| 7 | F8 valódi források / F8.4 | mind a 7 MISSING; F8.4 BLOCKED | A kereső gyökere a worktree volt, ezért az eredeti repó `.vk-test-env\reference` mappáját nem nézte. A felhasználói mappáknak csak a legfelső szintjét vizsgálta, alternatív nevek nélkül. Az F8.4 mind a 7 forrást és egy `crosswalk-v06.json` fájlt követelt, pedig a pipeline-nak csak a v0.5 és az O*NET kell. A családok→SOC megfeleltetés a v0.5 forráskövetéséből (`--crosswalk=from-base`) dokumentáltan előáll. | Kereső: `-RepoRoot`, korlátos (≤3 szint) mélység a Letöltések és a Desktop\Projekt mappában, „ (1)” / „ - Másolat” nevek. A feldolgozott v0.5 JSON = PROCESSED, a ZIP hiánya látszik. `pipeline_ready` a jelentésben. `fetch-onet.mjs`: hivatalos O*NET 31.0 (CC BY 4.0) letöltés SHA256-tal és forráskövetéssel (`-FetchOnet`). |

Kísérő hibák:

| Tünet | Gyökérok | Javítás |
|---|---|---|
| `npm warn reify Removing non-directory` | Az `npm i --no-save` a junctionos (megosztott) `node_modules`-ba futott. | v4: a worktree saját `npm ci`-t kap. A repó `node_modules` bejegyzésszáma előtte és utána ellenőrizve. Junctionra az npm nem indul. |
| ESLint `@next/next was conflicted` | A repón belüli worktree-ben az ESLint a szülőrepó `.eslintrc.json`-ját is betöltötte. | `.eslintrc.json` `root: true`, és tényleges lint-lépés került a runnerbe. |
| Hibás ékezetek | A Process API OEM-kódlappal dekódolta a gyermekkimenetet. | `StandardOutputEncoding`/`StandardErrorEncoding = UTF-8`. |
| Üres unit-részletmező | A Node 23+ alapértelmezett „spec” riportere nem ír `# tests` sort. | `--test-reporter=tap` és a sikertelen tesztek neve a jelentésben. |

## 2. Javítási és regressziós mátrix (helyi Linux-konténer, saját Docker-Supabase – NEM Windows-bizonyíték)

| Csoport | Teszt | Eredmény |
|---|---|---|
| F15 spawn-safe | `vk-spawn-safe-f15.test.ts` (6, köztük valódi injektálás-negatív) | PASS |
| F15 resume / Bash | `vk-resume-integration-f15.test.ts` (8, valódi release.sh) | PASS |
| F11–F13 ESM | `vk-esm-chain-f11.test.ts` (3; a gyökérok reprodukálva) | PASS |
| F8 útvonal | `vk-paths-f8.test.ts` (3; Windows/UNC/ékezet/>260, POSIX, statikus őr) | PASS |
| F8 O*NET | `vk-fetch-onet-f8.test.ts` (2; valódi HTTP, manipulált/hiányos/veszélyes ZIP, 404 → BLOCKED) | PASS |
| F8 pipeline + sémakapu | `vk-reference-pipeline-v06.test.ts` 12/12; szintetikus v0.6 előáll, séma 0 hiba | PASS |
| F8 forráskereső | pwsh 7, ideiglenes HOME: mély találat, alternatív név, node_modules kihagyva, PROCESSED, hiányzó `Abilities.txt` → FAIL | PASS |
| Unit (teljes) | 632/632 (korábbi 620 + 12 új) | PASS |
| TypeScript / lint / build | tsc 0 hiba · lint 0 hiba (26 régi figyelmeztetés más modulokban) · next build | PASS |
| F11–F13 DB/RLS | 42/42 (`--import`-tal és anélkül is) | PASS |
| F12 munkáltatói E2E | desktop 17/17, mobil 17/17, 0 SKIP (next start, helyi stack) | PASS |
| F9–F12 böngészős E2E / F9 axe / CSP | 30/30 · 12/12 · 22/22 | PASS |
| Worktree-biztonság | `master-runner-worktree.test.ps1` 38/38 (pwsh 7; a v3 mag + régi junction + npm-őr) | PASS |
| Master runner v4 | Füstpróba pwsh 7-tel (ideiglenes klón) végig: `npm ci`, forrás és F8.4 BLOCKED, unit, tsc, lint, jelentés, kilépési kód | PASS (Linux; az E2E Linuxon `cmd.exe` híján nem fut) |

**Windows PASS-nak csak a tényleges Windows-futás után minősíthető.**

## 3. Referenciaforrások – pontos hiánylista és beszerzés

| Forrás | v0.6-hoz kell? | Beszerzés |
|---|---|---|
| `vedett-karrier-referencia-v0.5.zip` (SHA256 `9CEFDC9B…6C8A`) | igen (vagy a már importált `vk-reference-data-v1.json`) | Tulajdonosi csomag. A feldolgozott JSON PROCESSED-ként újrahasznosul; az eredeti ZIP hiánya jelezve marad. |
| `db_31_0_text.zip` (O*NET 31.0) | igen | **Automatikus:** `-FetchOnet` → `https://www.onetcenter.org/dl_files/database/db_31_0_text.zip` (USDOL/ETA, CC BY 4.0). A hash az első letöltéskor rögzül. |
| ESCO 1.2.1 hu csv | nem (a v0.6 pipeline nem használja) | Az ESCO portál letöltőfelülete űrlapos, stabil közvetlen URL nincs. Kézzel: esco.ec.europa.eu → Download → v1.2.1, hu, CSV, classification. |
| KSH FEOR–ISCO PDF-ek (3 db) | nem | A KSH honlapjáról kézzel, a KSH felhasználási feltételei szerint. Automatikus letöltés és publikálás nincs. |
| `vedett-karrier-f3-chatgpt-csomag.zip` | nem | Tulajdonosi, privát anyag. Letöltési forrása nincs. |
| `crosswalk-v06.json` | nem kötelező | Ha nincs: `from-base`, azaz a v0.5 `source_occupation_codes` (dokumentált forrás). A kód nélküli családok `unknown`/`no_crosswalk` jelölést kapnak, `unvalidated`. Szakértői validáció szükséges. |

Nyers forrásadat csak a gitignore-olt `.vk-test-env` alá kerül; repóba és bundle-be nem.

## 4. Biztonságos folytatás

- Azonos commiton a kész unit-, tsc- és lint-lépés ellenőrzőpontból jön, a stack-lépések az `e2e-state.json`-ból.
- A worktree csak érvényes kettős markerrel és saját, nem aktív zárral folytatható (v3 mag).
- A régi junctionos worktree nem folytatódik: biztonságosan bontódik, és saját `npm ci`-vel újraépül.
- Hiba után a saját `vk-karrier-parity` stack fut tovább. A jelentés listázza a saját konténereket és a worktree-ben futó folyamatokat. Más projekthez a runner nem nyúl.
- Globális Docker- vagy git worktree-prune nincs.
