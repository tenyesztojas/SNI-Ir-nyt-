# Release readiness – Védett Karrier 1.0 (2027-01-01, F31)

**Ítélet: TECHNICAL GO (Linux + CI) – natív Windows-futás és külső jóváhagyások függőben.**
- Production main `0a57e17`; minden production-kapu zárva; production érintetlen.
- **F31 – gyorsított, kockázatalapú kiadás** (`F31_FAST_RELEASE_GATE.md`): a kiadási kapu a **FAST_RELEASE_GATE** (17 RELEASE_CRITICAL
  csoport + infra + unit + Védett Család/Útvonal érintetlenség; ≈ 35–40 perc Windowson); a teljes regresszió külön mód, a gyors kapu
  sikere nem teljes PASS. Indulás fokozatokban: `launch/LAUNCH_STAGE_DECISIONS.md`. A d897fea futás 4 belső hibája a diag-ZIP
  hiányában NEM AZONOSÍTOTT.

| Állapot | Teljesül? | Bizonyíték / hiányzó feltétel |
|---|---|---|
| TECHNICAL_READY | IGEN (Linux + CI) | friss teljes regresszió (20cdc13, F30): 2667 PASS / 0 FAIL / 2 SKIP (privát referenciacsomag) / 50 N/A (dokumentált üzleti feltétel) / 3 WARN (B-11); munkáltatói E2E 17/17 + 17/17 (autosave DB-ellenőrzéssel); F12 13/13 egység (425 PASS); unit 1051/1051; TSC, lint, build; Linux CI és Windows CI zöld (53028235759, 53028235786) |
| PERFORMANCE (F38) | Linuxon IGEN; Windowson határeset | Linux: 43 / 54 ms (< 600). F29: admin-előtöltés 10 → 2; közös CPU-n a TBT mediánja −1…−28%. Windows/Edge lassítás-emuláció platformfüggő (F29_ADMIN_PERFORMANCE.md 7. pont) – B-17 |
| SECURITY_READY | IGEN (helyi) | F21 436/0, RLS-audit P0=P1=0, megosztás 25/25 (H7 napló-tokenkeresés), maszkoló napló; független külső audit nincs |
| ACCESSIBILITY_AUTOMATED_READY | IGEN | F40 akadálymentességi söprés PASS; F16 axe; teljes WCAG 2.2 AA-hoz kézi ellenőrzés kell |
| RUNNER_ROBUSTNESS | IGEN (CI) | felügyelő 20/20, böngészőkorlátok 8/8 valódi Edge-dzsel, worktree 59/59, indító-folyamatkezelés 14/14 (PS 5.1: kimenet ≠ kilépési kód, időkorlát, interaktív gyermek, UAT-kapu); F12 egységenként (TIMEOUT ≠ FAIL); ujjlenyomat v2 újrafelhasználás |
| PACKAGE_INTEGRITY | IGEN | az indító a teljes ZIP SHA256-át a kicsomagolás előtt ellenőrzi, majd fájlonként is |
| UAT_READY | IGEN | OWNER_UAT_CHECKLIST.md, Windows-indító `-Uat` |
| BACKWARD_COMPATIBILITY | IGEN (LINUX-LOCAL) | a production 0a57e17 build az új (16 migrációs) sémán: régi RLS 30/30, régi munkáltatói E2E 17/17 + 17/17 |
| WINDOWS_NATIVE_VERIFIED | NEM | B-01 – a 19c79d1 tulajdonosi futás hibái javítva, az F30 RC-n még nem futott |
| REFERENCE_DATA_VALIDATED | NEM | B-02 |
| HOSTED_EVIDENCE | NEM | B-03 |
| LEGAL_APPROVAL_PENDING | IGEN (nyitott) | B-05 |
| PRODUCTION_APPROVAL_PENDING | IGEN (nyitott) | B-16 |

**Szakaszok.**
- **A (technikai telepítés zárt módban): GO** a natív Windows-futás és a friss production mentés után.
- **B (korlátozott pilot): NO-GO.**
- **C (nyilvános indulás): NO-GO** – jogi kapuk, valódi referenciaadat, szakértői validáció.
