# F31 – gyorsított, kockázatalapú kiadási stratégia

## 1. A d897fea natív Windows-futás hibái – állapot: NEM AZONOSÍTOTT

A tulajdonosi jelentés: 51 PASS / 2 FAIL / 2 INTERRUPTED / 2 N/A csoport; 2052 belső PASS, 4 belső FAIL; UAT-füstpróba 21/21;
valódi v0.5 és v0.6 referencia-E2E PASS; munkáltatói alapfolyamat desktop + mobil PASS; F11–F13 DB/RLS PASS; F38 PASS; 0 REUSED.

A hivatkozott diagnosztikai csomag (`vk-master-diag-d897fea-….zip`) **nem érkezett meg** (a legutóbbi feltöltés a 19c79d1-es).
Bizonyíték nélkül a 2 FAIL csoport 4 belső hibáját nem nevezzük meg és nem soroljuk be (termék / biztonság / tesztprogram /
környezet / nem kritikus). A 2 INTERRUPTED csoport nem PASS; a jelentés szerint a gép felfüggesztése és a böngésző bezárása
okozta – ez környezeti megszakítás, automatikusan nem termékhiba. A 2 N/A a csak `-Uat` módban futó két csoport (helyes).

Teendő: a diag-ZIP alapján besorolás; ha a két FAIL csoport RELEASE_CRITICAL, a javítás kiadási feltétel, ha REGRESSION/
DIAGNOSTIC, a kiadást nem blokkolja (külön jegy). A FAST_RELEASE_GATE ezt futtatáskor maga is eldönti.

## 2. Tesztbesorolás

`TEST_RISK_CLASSIFICATION.md` (a katalógus `tier` mezőjéből generálva): 17 RELEASE_CRITICAL, 25 REGRESSION, 3 DIAGNOSTIC tesztcsoport
+ 12 infra (ebből 2 csak `-Uat` módban). Tesztet nem töröltünk; a teljes regresszió változatlanul mind az 57-et futtatja.

## 3. FAST_RELEASE_GATE

- Futtatás: master runner `-Fast` (a launcher alapmódja); teljes regresszió: `$env:VK_FULL = '1'`.
- Tartalom: RELEASE_CRITICAL csoportok + tesztcsoport-előfeltételeik (f8-synthetic) + minden infra (stack, A szakasz, indulási
  delta próbafuttatás, Karrier-delta migrációk, build, szerver) + unit (Karrier + platformbiztonság) + **Védett Család és Védett
  Útvonal érintetlenség** (`protected-modules-check.mjs`: production-diff 0 fájl, saját tesztjeik 3210 PASS, a 8 sikertelen
  azonos a production 0a57e17-en mérttel → `protected-modules-baseline.json`).
- Kimarad (OUT_OF_SCOPE, nem PASS): REGRESSION/DIAGNOSTIC csoportok, O*NET/v0.6 referenciaadat-feldolgozás (productionben a
  referenciaadat-import tilos), külön tsc/lint (a `next build` típusellenőrzése és lint-hibaellenőrzése fedi).
- Hamis teljes PASS kizárva: a végső jelentés `strict_pass = false`, ha van OUT_OF_SCOPE; a master `FAST_GATE_PASS`-t ír, a
  jelentés fejléce „NEM teljes regresszió”. A teljes módban az OUT_OF_SCOPE és a NOT_RUN blokkol.
- Újrafelhasználás: a meglévő ujjlenyomat-alapú REUSED (azonos bemenet + sértetlen korábbi PASS). Javítva: a master eddig a
  REUSED-et FAIL-nak vette át – most bizonyítékkal átvett PASS.
- Várható idő a tulajdonos gépén (19c79d1-es mért csoportidők alapján): infra ≈ 17 perc (ebből production build + szerver ≈ 11 perc,
  stack ≈ 3,7 perc), kritikus tesztcsoportok ≈ 12 perc, npm ci ≈ 4 perc, unit + ellenőrzések ≈ 3–5 perc → **≈ 35–40 perc**.
  A 15–25 perces cél a build, a függőségtelepítés és a stackindítás fix költsége miatt hitelesen nem érhető el; a build
  korábbi eredménye nem vehető át bizonyíthatóan. Megszakítás utáni újrafuttatás azonos commiton: a kész csoportok REUSED.

## 4. Lezárási (cleanup) hiba külön státusz

`browser.close` / `context.close` / `page.close` időtúllépése nem dob kivételt: `VK_CLEANUP_FAIL` sor → csoportrekord
`cleanup: 'FAIL'`, futtatói állapot `PASS · CLEANUP_FAIL`, master külön `E2E cleanup:` lépés (nem írja felül az üzleti
eredményt). Kényszerített kilépés nincs (hamis PASS-t okozhatna); a függő böngészőt a futtató saját folyamatfa-leállítása zárja.
Az ellenőrzési időkorlátok (evaluate, pdf) változatlanul hibát adnak. INTERRUPTED és NOT_RUN: nem PASS, de nem FAIL (NEM TELJES).

## 5. Tulajdonosi UAT

- Elfogadási UAT: a gyors kapu (vagy teljes) PASS-a után, azonos commiton (`Test-UatGate` elfogadja a `FAST_GATE_PASS`-t).
- Felfedező kipróbálás (`-Uat -Explore`): kapu nélkül, izolált saját stack, szintetikus fiókok; eredménye mindig NEM TELJES
  (kilépés 3) – soha nem elfogadási és nem release-bizonyíték.
- Ellenőrzőlista: `docs/vedett-karrier/launch/OWNER_UAT_CHECKLIST.md` (20–30 perc).

## 6. Fokozatos indulás

`docs/vedett-karrier/launch/LAUNCH_STAGE_DECISIONS.md`: TECHNICAL_DEPLOY_GO / PUBLIC_INFORMATION_GO / PUBLIC_BROWSE_GO /
LIMITED_PILOT_GO / FULL_PUBLIC_LAUNCH_GO – a meglévő F39 üzemmód-mátrixra építve.
