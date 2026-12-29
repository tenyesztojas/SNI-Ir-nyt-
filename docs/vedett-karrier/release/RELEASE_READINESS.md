# Release readiness – Védett Karrier (2026-12-29, F24 lezárás, befagyasztott RC)

| Státusz | Állapot | Bizonyíték |
|---|---|---|
| TECHNICAL_READY (helyi/CI) | **IGEN – csak külső blokkolók maradtak** | CI-LINUX 194036b: teljes integrált regresszió friss Docker-stacken 45 PASS, 0 FAIL, 2 SKIP (privát referenciacsomag – B-02); unit 800/800; F21 389/0. CI-WINDOWS 194036b: zöld (unit, tsc, lint, build, PS 5.1 öntesztek). LINUX-LOCAL friss futás: 45 PASS / 0 FAIL / 2 SKIP. |
| LOCAL_WINDOWS_VERIFIED | NEM | B-01 – a végső tulajdonosi futás adja (egy indítóblokk). A Windows-futtató most a Linux integrált blokk minden csomagját futtatja. |
| HOSTED_VERIFIED | NEM | B-03 (0 Ft feltétel) |
| REFERENCE_DATA | BLOCKED (B-02) | A valódi v0.6 a tulajdonos gépén készül (v0.5 + O*NET 31.0); az UAT-kapu ezt az adott futásból ellenőrzi. Szintetikus csomag nem helyettesíti. |
| PROFESSIONAL_VALIDATION_PENDING | IGEN | 0 szakértőileg validált érték; szintetikus szakértői fiókok (D3) |
| LEGAL_APPROVAL_PENDING | IGEN | B/C, DPIA, B-11 (napló-megőrzés) |
| OPEN_OBSERVATION | B-14 | egyszeri c1 React #418 (CI 8f2b316), helyben nem reprodukálható; a teszt nem lazult |
| PRODUCTION_APPROVAL_PENDING | IGEN | production main 0a57e17, production DB, Vercel, Auth változatlan; funkciókapuk zárva |

## Döntés

- **A szakasz (technikai):** a fejlesztés lezárva, RC befagyasztva (`RC_FREEZE.json`). A GO feltétele a natív Windows-futás
  teljes PASS-a valódi v0.6 referenciaadattal, majd az UAT – ez a tulajdonos következő, egyetlen lépése.
- **B és C szakasz:** NO-GO (jogi, szakmai, pilot-kapuk).
- A technikai GO sem production-telepítési engedély.

Részletek: `docs/vedett-karrier/f16-f24/F24_LEZARAS.md`, `BLOCKERS.md`.
