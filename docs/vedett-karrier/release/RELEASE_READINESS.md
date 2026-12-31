# Release readiness – Védett Karrier 1.0 (2026-12-31, F29)

**Ítélet: TECHNICAL GO (Linux + CI) – natív Windows-futás és külső jóváhagyások függőben.**
- Production main `0a57e17`; minden production-kapu zárva; production érintetlen.

| Állapot | Teljesül? | Bizonyíték / hiányzó feltétel |
|---|---|---|
| TECHNICAL_READY | IGEN (Linux + CI) | friss teljes regresszió (18fbb3e): 2655 PASS / 0 FAIL / 2 SKIP (privát referenciacsomag); unit 1043/1043; TSC, lint, build; Linux CI és Windows CI zöld (52973492596, 52973492521) |
| PERFORMANCE (F38) | Linuxon IGEN; Windowson határeset | Linux: 43 / 54 ms (< 600). F29: admin-előtöltés 10 → 2; közös CPU-n a TBT mediánja −1…−28%. Windows/Edge lassítás-emuláció platformfüggő (F29_ADMIN_PERFORMANCE.md 7. pont) – B-17 |
| SECURITY_READY | IGEN (helyi) | F21 436/0, RLS-audit P0=P1=0, megosztás 25/25 (H7 napló-tokenkeresés), maszkoló napló; független külső audit nincs |
| ACCESSIBILITY_AUTOMATED_READY | IGEN | F40 akadálymentességi söprés PASS; F16 axe; teljes WCAG 2.2 AA-hoz kézi ellenőrzés kell |
| RUNNER_ROBUSTNESS | IGEN (CI) | felügyelő 20/20, böngészőkorlátok 8/8 valódi Edge-dzsel, worktree 59/59; felfüggesztés-tűrés, alvásgátlás, atomi csoporteredmények, `-Only` |
| PACKAGE_INTEGRITY | IGEN | az indító a teljes ZIP SHA256-át a kicsomagolás előtt ellenőrzi, majd fájlonként is |
| UAT_READY | IGEN | OWNER_UAT_CHECKLIST.md, Windows-indító `-Uat` |
| WINDOWS_NATIVE_VERIFIED | NEM | B-01 (nem futott) |
| REFERENCE_DATA_VALIDATED | NEM | B-02 |
| HOSTED_EVIDENCE | NEM | B-03 |
| LEGAL_APPROVAL_PENDING | IGEN (nyitott) | B-05 |
| PRODUCTION_APPROVAL_PENDING | IGEN (nyitott) | B-16 |

**Szakaszok.**
- **A (technikai telepítés zárt módban): GO** a natív Windows-futás és a friss production mentés után.
- **B (korlátozott pilot): NO-GO.**
- **C (nyilvános indulás): NO-GO** – jogi kapuk, valódi referenciaadat, szakértői validáció.
