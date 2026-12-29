# Release readiness – Védett Karrier (2026-12-29, integrált ág)

| Státusz | Állapot | Bizonyíték |
|---|---|---|
| TECHNICAL_READY | **NEM, csak külső blokkolók maradtak** | Mind a hat 2. hullámos munkafolyamat integrálva. LINUX-LOCAL friss stacken: 44/45 lépés PASS; az egyetlen hibát (429) javítottam, és célzottan igazoltam (Karrier E2E 30/30 ×2, admin E2E 84/84 ×3). Karrier unit 770+, tsc 0, lint 0. F23: a 0a57e17 production kód az új sémán RLS 30/30, munkáltatói E2E 17/17 ×2. Windows CI zöld. |
| LOCAL_WINDOWS_VERIFIED | NEM | A Windows CI a unitot, a tsc-t, a lintet, a buildet és a PS 5.1 öntesztet igazolja. A helyi Windows-Docker E2E és az UAT még nem futott (B-01). |
| HOSTED_VERIFIED | NEM | B-03 |
| REFERENCE_DATA | BLOCKED | A valódi v0.6 csomag a tulajdonos gépén készül (B-02). A szintetikus csomag nem helyettesíti. |
| OWNER_DECISION_PENDING | IGEN | B-11 (napló-megőrzés, DPIA), B-13 (TRUNCATE-jog, javaslat). A B-12 lezárva. |
| PROFESSIONAL_VALIDATION_PENDING | IGEN | 0 szakértőileg validált referenciaérték |
| LEGAL_APPROVAL_PENDING | IGEN | B/C szakasz, DPIA |
| PRODUCTION_APPROVAL_PENDING | IGEN | Production main 0a57e17 változatlan, a funkciókapuk zárva |

## Technikai döntés: **TECHNICAL NO-GO – a fejlesztési munka kész, csak külső blokkolók maradtak**

- A kötelező F8–F23 funkcionális munkacsomagok implementálva vannak, és LINUX-LOCAL bizonyítékkal rendelkeznek (RTM).
- Fejlesztésből eredő nyitott blokkoló nincs.
- **Linux CI zöld a c984d5e commiton:** teljes integrált regresszió friss Docker-stacken, 45 lépés PASS, 0 FAIL. A referenciaadat-E2E SKIP (B-02). Windows CI: zöld.
- A B-12 lezárva: axe 4.14 szerint 24/24 oldal, a /belepes is.
- Az UAT-kapu (RC_FREEZE, `reference_data_processed`) a valódi v0.6 csomag nélkül zárva marad.
- A TECHNICAL GO sem jelentene production-telepítési engedélyt.
