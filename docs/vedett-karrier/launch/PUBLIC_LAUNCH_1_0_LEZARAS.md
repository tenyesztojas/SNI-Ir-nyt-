# Védett Karrier PUBLIC LAUNCH 1.0 (F26–F45) – lezárás (2026-12-30)

**Ítélet: TECHNICAL GO – EXTERNAL APPROVALS PENDING.** Production main `0a57e17`; a production DB, a Vercel, az Auth, a Vault,
a HMAC és a funkciókapuk érintetlenek. Új infrastruktúraköltség: 0 Ft.

## Elkészült
- **F27 – a Windows-futás leállásának javítása:** watchdog (eset- és csoportkorlát, kemény határidő, kilépési kód 124, első
  hiba megőrzése), atomi részeredmények, képernyőképek, életjel-fájl, korlátos folyamatleállítás, a konzol QuickEdit-fagyásának
  kizárása. Bizonyított gyökérok: a lépéskorlát nem érvényesült. A böngészőoldali ok hipotézis; diag-ZIP nem érkezett.
- **F28–F30:** nyilvános kezdőlap (kitalált tartalom nélkül, üres állapottal); onboarding automatikus mentéssel,
  folytatással, visszavonással és törléssel; Iránytű 3.0 pontszám nélkül.
- **F31–F34:** referenciaminőségi riport; lapozás és bejelentés; tulajdonság-alapú és metamorf motortesztek (egy valódi hibát
  találtak és javítottak); megosztás hash-elt tokennel, 1/3/7 napos lejárattal, 410/404 válasszal.
- **F35–F38:** munkáltatói életciklus előnézettel, 51 súgószöveg „nem tudom” / „helyzettől függ” kezeléssel, szakértői
  munkaterület, mobilra kész admin szerveroldali lapozással.
- **F39:** központi kapu 6 móddal, DB- és szerveroldali konzisztencia, production-plafon (PUBLIC_BROWSE), vészzárás, health végpont.
- **F40–F43:** WCAG-söprés 7 nézetben; RLS-audit (P0=P1=0); helyi terheléses teszt; üzemeltetési eszközök és runbook.
- **F44:** teljes integráció; keresztmodulos regressziós jelentés.
- **F45:** egy tranzakciós indulási delta (16 migráció) próbafuttatással és kompatibilitási kapuval; 18 lépéses,
  egy jóváhagyásos orchestrátor automatikus kapuzárással (DB-visszaállítás nélkül); telepítési és visszaállítási terv.

## Bizonyíték (FINAL_TEST_EVIDENCE.json)
- Friss teljes Linux-regresszió (PG 17.6 paritás, `2786818`): 59/59 csoport PASS; belsőleg 2655 PASS / 0 FAIL / 2 SKIP / 3 WARN.
- Unit 1030/1030, TypeScript, lint és build PASS; a Linux- és a Windows-CI zöld (`44d4ccb`).
- F40: 175/175. F21: 436/0. Indulási delta próbafuttatás: PASS, 0 kompatibilitási sértés. React #418: 0.
- Más modulok: Család 32/32, pihenőhelyek 27/27, közös biztonság 20/20. Védett Útvonal: 3146/3154, a 8 hiba soronként
  azonos a production `0a57e17`-tel.

## Az integráció során talált és javított hibák
- Két ügynök tesztjének ütközése a merge után (szöveg-, illetve tartományszabály).
- Az orchestrátor nem ismerte a kód production-plafonját.
- A próbafuttatás negatív próbája az üres `vk_settings` miatt hamisan bukott.
- Két régi E2E-teszt még nem az új specifikációt követte (kötelező megerősítés, 410).
- Admin érintési célpont 20 px volt (24 px kell).
- Gépspecifikus útvonalak két tesztszkriptben (a CI fogta meg).
- Windows-útvonalelválasztó egy biztonsági szkennerben.
- Két új tábla célzott negatív teszt nélkül maradt (16 új eset).

## Nyitott (BLOCKERS.md)
- B-01: natív Windows-futás és UAT.
- B-02: valódi referenciaadat és szakértői validáció.
- B-03: hosztolt bizonyíték.
- B-05: jogi kapuk.
- B-11, B-15: megfigyelés.
- B-16: production jóváhagyás.
- Teljes WCAG-megfelelést, jogi megfelelést és natív Windows PASS-t ez a dokumentum **nem** állít.
