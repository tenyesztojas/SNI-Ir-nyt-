# Release readiness – Védett Karrier (2026-12-29, F25 stabilizáció, befagyasztott javító RC)

| Státusz | Állapot | Bizonyíték |
|---|---|---|
| TECHNICAL_READY (helyi/CI) | **IGEN (LINUX-LOCAL) – az f8f16f7 Windows-hibái javítva; a natív Windows-futás hátravan** | F25 regresszió friss Docker-stacken: minden lépés PASS (unit a javítás után 813/813), belső összesítés 2087 PASS / 0 FAIL / 2 SKIP (privát referenciacsomag hiánya), F12 413/0/0, F16 228/228, F21 389/0, CSP 22/22; valódi O*NET 31.0 17/17 – részletek: docs/vedett-karrier/f25/F25_LEZARAS.md |
| LOCAL_WINDOWS_VERIFIED | NEM | B-01 – az f8f16f7 futás NO-GO volt (3 FAIL, 1 BLOCKED); az F25 RC-n egyetlen indítóblokkal fut. Korábbi PASS nem örökölhető. |
| HOSTED_VERIFIED | NEM | B-03 (0 Ft feltétel) |
| REFERENCE_DATA | BLOCKED (B-02) | O*NET 31.0 hivatalos fájl kompatibilis (F25.1); a privát v0.5 csomag csak a tulajdonos gépén van – a valódi v0.6 ott készül, az UAT-kapu az adott futásból ellenőrzi. Szintetikus csomag nem helyettesíti. |
| PROFESSIONAL_VALIDATION_PENDING | IGEN | 0 szakértőileg validált érték; szintetikus szakértői fiókok (D3) |
| LEGAL_APPROVAL_PENDING | IGEN | B/C, DPIA, B-11 (napló-megőrzés) |
| OPEN_OBSERVATION | B-14, B-15 | B-14: egyszeri c1 React #418, NEM javítottként jelölve; B-15: F12 GoTrue-504 gyökéroka ideiglenes (Windows-diagnosztika nem érkezett meg) |
| PRODUCTION_APPROVAL_PENDING | IGEN | production main 0a57e17, production DB, Vercel, Auth változatlan; funkciókapuk zárva |

## Döntés

- **A szakasz (technikai):** a fejlesztés lezárva, RC befagyasztva (`RC_FREEZE.json`). A GO feltétele a natív Windows-futás
  teljes PASS-a valódi v0.6 referenciaadattal, majd az UAT – ez a tulajdonos következő, egyetlen lépése.
- **B és C szakasz:** NO-GO (jogi, szakmai, pilot-kapuk).
- A technikai GO sem production-telepítési engedély.

Részletek: `docs/vedett-karrier/f16-f24/F24_LEZARAS.md`, `BLOCKERS.md`.
