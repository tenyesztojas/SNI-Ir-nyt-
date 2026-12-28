# Döntések (önálló, visszafordítható – 2026-12-28)

1. **v3→v5 átállás:** a saját worktree valódi node_modules-a, ha tiszta npm-telepítés (`.package-lock.json`, nincs benne reparse point), regenerálható, ezért törölhető. Bármi más esetén átnevezés a `.vk-test-env\quarantine` alá, törlés nélkül. A worktree módosított és nem követett fájljai bontás előtt SHA256-manifesttel a karanténba kerülnek.
2. **Jelentések:** a jelentések UTF-8 BOM-mal íródnak, mert a PowerShell 5.1 `Get-Content` a BOM nélküli UTF-8-at ANSI-ként olvassa (ez a hibás ékezetek valószínű forrása). Az indítóblokk a konzolt UTF-8-ra állítja.
3. **UAT a meglévő futtatókban** (`-Uat`), nem új, párhuzamos implementációként. A gyermekfolyamat a konzolt örökli, ezért a kérdések láthatók. Az automatizált tesztek UAT-ban nem futnak, és az eredményük nem PASS.
4. **UAT-jelszavak** csak a gitignore-olt `.vk-test-env\uat-accounts.local.md` fájlba kerülnek (0600), konzolra és naplóba nem.
5. **Windows CI** csak inaktív sablonként: a korábbi tulajdonosi tiltás a CI-workflow pusholására érvényben van.
6. **Anon-végrehajtás:** az SQL-audit 8 olvasó predikátumot indoklással ellátott, zárt kivétellistára vett. Új tétel csak átnézés után kerülhet rá.
7. **Rate limit a kompatibilitási oldalon:** a 429-es válasz szándékos védelem, nem hiba. A késleltetést a limiten belül, külön mértük.
