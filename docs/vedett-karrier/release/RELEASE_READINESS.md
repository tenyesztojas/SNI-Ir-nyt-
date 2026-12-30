# Release readiness – Védett Karrier 1.0 (2026-12-30)

**Ítélet: TECHNICAL GO – EXTERNAL APPROVALS PENDING.** Production main `0a57e17`, minden production-kapu zárva, production érintetlen.

| Állapot | Teljesül? | Bizonyíték / hiányzó feltétel |
|---|---|---|
| TECHNICAL_READY | IGEN (Linux + CI) | friss teljes regresszió 2655 PASS / 0 FAIL; unit 1030/1030; TSC, lint, build; Linux- és Windows-CI zöld |
| SECURITY_READY | IGEN (helyi) | F21 436/0, RLS-audit P0=P1=0, megosztás 25/25, maszkoló napló; független külső audit nincs |
| ACCESSIBILITY_AUTOMATED_READY | IGEN | F40 175/175 (7 nézet); teljes WCAG 2.2 AA-hoz kézi ellenőrzés kell |
| UAT_READY | IGEN | OWNER_UAT_CHECKLIST.md, Windows-indító `-Uat` |
| WINDOWS_NATIVE_VERIFIED | NEM | B-01 |
| REFERENCE_DATA_VALIDATED | NEM | B-02 |
| HOSTED_EVIDENCE | NEM | B-03 |
| LEGAL_APPROVAL_PENDING | IGEN (nyitott) | B-05 |
| PRODUCTION_APPROVAL_PENDING | IGEN (nyitott) | egyetlen jóváhagyás az orchestrátor által kiírt szöveggel |

Szakaszok: **A (technikai telepítés zárt vagy PUBLIC_INFORMATION/PUBLIC_BROWSE módban): GO a natív Windows-futás és a friss production mentés után.**
**B (korlátozott pilot): NO-GO.** **C (nyilvános indulás): NO-GO** – jogi kapuk, valódi referenciaadat, szakértői validáció.
