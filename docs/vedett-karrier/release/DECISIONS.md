# Döntések (önálló, visszafordítható – frissítve 2026-12-29)

1. **v3→v5 átállás:** a saját worktree valódi node_modules-a, ha tiszta npm-telepítés (`.package-lock.json`, nincs benne reparse point), regenerálható, ezért törölhető. Bármi más esetén átnevezés a `.vk-test-env\quarantine` alá, törlés nélkül. A worktree módosított és nem követett fájljai bontás előtt SHA256-manifesttel a karanténba kerülnek.
2. **Jelentések:** a jelentések UTF-8 BOM-mal íródnak, mert a PowerShell 5.1 `Get-Content` a BOM nélküli UTF-8-at ANSI-ként olvassa (ez a hibás ékezetek valószínű forrása). Az indítóblokk a konzolt UTF-8-ra állítja.
3. **UAT a meglévő futtatókban** (`-Uat`), nem új, párhuzamos implementációként. A gyermekfolyamat a konzolt örökli, ezért a kérdések láthatók. Az automatizált tesztek UAT-ban nem futnak, és az eredményük nem PASS.
4. **UAT-jelszavak** csak a gitignore-olt `.vk-test-env\uat-accounts.local.md` fájlba kerülnek (0600), konzolra és naplóba nem.
5. **Windows CI:** a tulajdonos D1 döntése alapján aktív a fejlesztési ágon (0 Ft, nincs deploy, nincs production-hozzáférés, nincs titok). Mellette fut a Linux CI is: integrált regresszió friss Docker-stacken. (A korábbi „inaktív sablon” döntés helyébe lépett.)
6. **Anon-végrehajtás:** az SQL-audit 8 olvasó predikátumot indoklással ellátott, zárt kivétellistára vett. Új tétel csak átnézés után kerülhet rá.
7. **Rate limit a kompatibilitási oldalon:** a 429-es válasz szándékos védelem, nem hiba. A késleltetést a limiten belül, külön mértük.
8. **Tulajdonosi döntések (2026-12-29 mandátum):** D1 Windows CI; D2 a közös fejléc csak megjelenítésben javítható (200%); D3 csak szintetikus szakértői fiókok; D4 a jogi csomag kimarad, B/C zárva; D5 teljes pilot-admin UI valódi pilot nélkül; D6 F16–F22 zárt kapuk mögött.
9. **UAT-kapu:** a `-Uat` csak FROZEN_RC, üres `open_critical_items`, `reference_data_processed = true`, PASS master-jelentés és ExpectedHead = tesztelt commit esetén indul.
10. **/belepes akadálymentesség (B-12):** a tulajdonos 2026-12-29-én engedélyezte („Belepes javítás mehet”). Csak megjelenítés változott: címke–mező kötés és kontraszt. A bejelentkezési logika változatlan.
11. **Előtöltés tiltása a sebességkorlátozott útvonalakon:** a `prefetch={false}` beállítás a compat és a megosztott lap linkjein valódi 429-et előz meg. A korlát maga változatlan; regressziós teszt őrzi.
12. **WCAG 2.5.3:** a gombok akadálymentes neve a látható szövegből áll (axe 4.14 label-content-name-mismatch). A tesztek az új axe-verziót is futtatják (VK_AXE_PATH).
13. **Admin-visszajelzés:** a VkAdminFlash állandó helyű role=status üzenet, mert a `router.refresh()` áthelyezheti a műveletgomb sorát.
14. **E2E és sebességkorlát:** a teszt a 429-et a Retry-After kivárásával és egyetlen újrapróbával kezeli, naplózva. A korlát nem lazul.
