# Release readiness – Védett Karrier (2026-12-28)

| Státusz | Állapot | Bizonyíték |
|---|---|---|
| TECHNICAL_READY | **NEM** (a teljes program hatókörére) | A meglévő kód minőségi kapui helyben PASS: unit 646/646, tsc 0, lint 0 hiba, build, E2E, DB/RLS, axe, CSP, SQL-audit, terhelés. A kötelező F9/F12/F13/F16–F20/F22–F23 funkciók azonban hiányosak (REQUIREMENTS_TRACEABILITY_MATRIX). |
| LOCAL_WINDOWS_VERIFIED | NEM | A v5 runner és az UAT még nem futott Windows-on (B-01). |
| HOSTED_VERIFIED | NEM | Nincs hosztolt teszt (B-03). |
| OWNER_UAT_PENDING | IGEN | UAT-indító kész: `vk-master-runner.ps1 -Uat`. |
| PROFESSIONAL_VALIDATION_PENDING | IGEN | 0 szakértőileg validált referenciaérték. |
| LEGAL_APPROVAL_PENDING | IGEN | B/C szakasz, DPIA. |
| PRODUCTION_APPROVAL_PENDING | IGEN | Production main 0a57e17 változatlan, funkciókapuk zárva. |

## Technikai döntés: **TECHNICAL NO-GO** (a teljes F8–F24 program hatókörére)

Indoklás:
- A meglévő, telepített A szakasz és a fejlesztési ág kódja helyben minden kapun átment. Új regresszió nincs.
- A program kötelező funkcionális munkacsomagjainak jelentős része viszont még nem készült el:
  - F9 dashboard és keresés;
  - 12 böngészős munkáltatói forgatókönyv;
  - pilot-admin-UI;
  - F16–F20 és F22–F23.
- Windows-bizonyíték nincs, és a valódi v0.6 referenciaadat BLOCKED.

A „TECHNICAL GO WITH EXTERNAL BLOCKERS” állapothoz először a B-06…B-08 fejlesztési blokkolóknak és a Windows-futásnak kell lezárulnia.

A TECHNICAL GO sem jelentene production-telepítési engedélyt.
