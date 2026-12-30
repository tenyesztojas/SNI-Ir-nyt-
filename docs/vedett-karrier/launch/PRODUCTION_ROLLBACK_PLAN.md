# Védett Karrier 1.0 – visszaállítási terv (F45)

## Alapelvek
1. **Elsődleges védelem a kapu, nem a visszaállítás.** Bármely nyitás utáni kritikus hibánál az orchestrátor azonnal
   `EMERGENCY_RESTRICTED` módba zár (`vk_launch_emergency_close`); ez adatvesztés nélküli, azonnali és visszafordítható.
2. **Automatikus adatbázis-visszaállítás nincs.** Egy mentésből való visszaállítás a mentés óta keletkezett felhasználói
   adatokat törölné; csak külön tulajdonosi döntéssel, adatvesztési elemzés után.
3. **A kód visszaállítása** = a Vercel előző production deploymentjének (0a57e17) promóciója. A DB-delta additív, ezért a
   régi kód az új sémával is működik.

## A régi kód és az új séma kompatibilitása – bizonyíték
- Statikus kapu (`compatibilityViolations`, unit teszt + minden regressziós futás) a végleges, 16 migrációs deltán: nem dob el
  táblát, oszlopot vagy nézetet, nem nevez át, nem vált típust, nem tesz NOT NULL-t meglévő oszlopra, nem töröl adatot
  telepítéskor; minden eldobott RLS-szabályt (38) ugyanazon a néven újra létrehoz.
- Egyetlen DROP FUNCTION: `vk_share_preference_document(uuid)` → ugyanazon a néven `(p_document_id uuid, p_days integer DEFAULT 7)`.
  A régi kód névvel hívja (`{ p_document_id }`), ez az alapértelmezett `p_days`-szel feloldódik – a kapu ezt pontosan ellenőrzi.
  Viselkedési különbség a régi kóddal: a megosztási link token csak lenyomatként tárolódik, ezért a régi felület linket nem
  tud megjeleníteni. Productionben a megosztás zárt funkció, így ez felhasználót nem érint.
- REVOKE: a delta saját új objektumai, továbbá (W1/F41) az anon szerep írásjoga (INSERT/UPDATE/DELETE/TRUNCATE) a meglévő vk_
  táblákon, valamint a meglévő vk_ táblák TRUNCATE-, REFERENCES- és TRIGGER-joga (anon, authenticated). A production kód anonként nem ír vk_ táblába, és egyiket sem használja
  (W1 RLS-audit, SECURITY_EVIDENCE.md).
- Próbafuttatás (`launch-delta-rehearsal.mjs`): a valódi generált fájl a production A szakasz állapotán, negatív próbákkal.
- Nyitott tétel: a régi kód **futásidejű** smoke-ja az új sémán productionben a telepítés 11. lépése (helyben nem futott
  a régi kód teljes E2E-je az új sémán – ezt a bizonyítékot nem állítjuk).

## Forgatókönyvek
| Hiba helye | Állapot | Teendő |
|---|---|---|
| 1–8. lépés | semmi nem változott | javítás, újrafuttatás |
| 9. DB-delta | a tranzakció visszagörgetett, semmi nem változott | ok elemzése; a delta ismételhető (előellenőrzés) |
| 10–11. | új séma, régi kód, kapuk zárva | a delta marad (additív); vizsgálat; szükség esetén külön döntés |
| 12–15. | új kód deployolva vagy folyamatban, kapuk zárva | Vercel: előző deployment promóciója (régi kód + új séma = kompatibilis) |
| 16–17. | kapu nyitva volt | automatikus `EMERGENCY_RESTRICTED`; utána a fenti kódvisszaállítás, ha szükséges |
| később (üzem közben) | | admin: `vk_launch_emergency_close('<ok>')` vagy az admin felület vészzárása |

## DB-delta kézi visszavonása (csak végső esetben, külön döntéssel)
A delta táblái új táblák; eltávolításuk adatvesztéssel jár. Nem része az automatikus folyamatnak, nincs előre megírt
DROP-szkript – a kapu zárása elégséges, a séma maradhat.
