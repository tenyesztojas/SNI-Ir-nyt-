# Védett Karrier 1.0 – visszaállítási terv (F45)

## Alapelvek
1. **Elsődleges védelem a kapu, nem a visszaállítás.** Bármely nyitás utáni kritikus hibánál az orchestrátor azonnal
   `EMERGENCY_RESTRICTED` módba zár (`vk_launch_emergency_close`); ez adatvesztés nélküli, azonnali és visszafordítható.
2. **Automatikus adatbázis-visszaállítás nincs.** Egy mentésből való visszaállítás a mentés óta keletkezett felhasználói
   adatokat törölné; csak külön tulajdonosi döntéssel, adatvesztési elemzés után.
3. **A kód visszaállítása** = a Vercel előző production deploymentjének (0a57e17) promóciója. A DB-delta additív, ezért a
   régi kód az új sémával is működik.

## A régi kód és az új séma kompatibilitása – bizonyíték
- Statikus kapu (`compatibilityViolations`, unit teszt + minden regressziós futás): a delta nem dob el táblát, oszlopot,
  nézetet vagy függvényt, nem nevez át, nem vált típust, nem tesz NOT NULL-t meglévő oszlopra, nem töröl adatot
  telepítéskor; mind a 31 eldobott RLS-szabályt ugyanazon a néven újra létrehozza; REVOKE csak a delta saját új
  objektumait érinti. Kivétel: a meglévő vk_ táblák TRUNCATE-joga (anon/authenticated) – a production kód nem ad ki TRUNCATE-et.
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
