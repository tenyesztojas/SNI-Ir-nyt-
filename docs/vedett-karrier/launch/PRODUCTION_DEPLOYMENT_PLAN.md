# Védett Karrier 1.0 – production telepítési terv (F45)

> Állapot: **előkészítve, nem végrehajtva.** Production main `0a57e17`, production DB az A szakasz állapotán, minden kapu zárva.
> A végrehajtás egyetlen, kifejezett tulajdonosi jóváhagyáshoz kötött (lásd OWNER_DECISION_PACKET.md).

## Eszköz
`node scripts/vk-release/launch-orchestrator.mjs --rc=<RC> --open-mode=<MÓD> [--approval-file=jovahagyas.txt] [--execute]`
– alapértelmezés DRY-RUN; a `--print-approval` kiírja a pontos jóváhagyási szöveget (RC + delta sha256 + mentésazonosító + mód).

## Sorrend (18 lépés) és indoklás
| # | Lépés | Ír? | Megállási feltétel |
|---|---|---|---|
| 1 | RC-integritás: HEAD = RC, tiszta munkakönyvtár, `rc-freeze --check`, delta naprakész | – | bármely eltérés |
| 2 | origin/main = `0a57e17`, az RC ennek leszármazottja | – | eltérés (más publikált) |
| 3 | környezet: a cél a production projekt (`swrhxhbjkrbjrhlcepjb`), https URL, bizonyítékfájlok | – | hiány |
| 4 | release-kapu (`release-check --mode=preflight`), célszint a módból: CLOSED/PUBLIC_INFORMATION → A-technical, LIMITED_PILOT → B-pilot, PUBLIC_BROWSE/PUBLIC_LAUNCH → C-public (jogi, DPIA, hosztolt bizonyíték kötelező) | – | bármely kapu |
| 5 | production read-only preflight | – | FAIL |
| 6 | friss (≤ 24 óra), visszaállítás-tesztelt production mentés bizonyítéka | – | hiány/elavult |
| 7 | delta-próbafuttatás bizonyítéka ugyanarra a delta-sha256-ra (ALT-DOCKER-PARITY, PASS) | – | eltérés |
| 8 | pontos jóváhagyási szöveg | – | nem egyezik |
| 9 | **DB-delta egy tranzakcióban** (beépített elő- és utóellenőrzés) | **igen** | hiba → automatikus teljes visszagörgetés, semmi nem változik |
| 10 | DB-postflight, üzemmód = CLOSED | – | FAIL |
| 11 | a régi (0a57e17) kód smoke-ja az új sémán | – | FAIL |
| 12 | **fast-forward push** a main ágra (nem kényszerített) | **igen** | elutasítás |
| 13 | deploy-várakozás: `/api/vedett-karrier/health` commit = RC (≤ 20 perc) | – | időtúllépés |
| 14 | új kód smoke zárt kapukkal | – | FAIL |
| 15 | biztonsági smoke (CSP, HSTS, védett utak, megosztási token) | – | FAIL |
| 16 | **kapunyitás** a jóváhagyott módra (csak `--open-mode` mellett) | **igen** | FAIL |
| 17 | nyitás utáni smoke, DB- és health-mód egyezik | – | FAIL → automatikus kapuzárás |
| 18 | zárójelentés (`.vk-release/launch-report.json`) | – | – |

A DB-delta megelőzi a kódpublikálást, mert additív és a régi kóddal kompatibilis (statikus kapu + próbafuttatás, lásd
PRODUCTION_ROLLBACK_PLAN.md), így a telepítés bármely pontján megszakítva a production működőképes marad.

## Előfeltételek (a 4–7. lépés ellenőrzi)
- Friss production mentés + izolált visszaállítási teszt (a meglévő `backup-and-restore-test-karrier.ps1`), bizonyíték JSON:
  `{ "project_ref": "swrhxhbjkrbjrhlcepjb", "backup_id": "…", "created_at": "ISO", "restore_tested": true }`.
- Delta-próbafuttatás: a natív Windows master runner (vagy Linux regresszió) `.vk-test-env/launch-delta-rehearsal.json`-ja.
- Nyitott módhoz: jogi, DPIA, referencia- és munkaközvetítési jóváhagyás (`VK_RELEASE_APPROVALS`), hosztolt tesztbizonyíték
  (B-03) – ezek nélkül a 4. lépés STOP. A CLOSED és a PUBLIC_INFORMATION mód ezek nélkül is telepíthető (A-technical).

## Várható időtartam
Előellenőrzés 5–10 perc · DB-delta < 1 perc · deploy 3–8 perc · smoke + biztonsági smoke 2–4 perc · összesen ~15–25 perc.
