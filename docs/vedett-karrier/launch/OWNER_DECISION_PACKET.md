# Védett Karrier 1.0 – tulajdonosi döntési csomag

> Ez a csomag a döntéshez szükséges tényeket gyűjti össze. Önmagában **nem** engedélyez telepítést. Production main
> `0a57e17`, production DB az A szakasz állapotán, minden kapu zárva – ebben a fejlesztési fázisban semmi nem változott.

## 1. Mi telepíthető most technikailag
- **Kód:** az RC (lásd RC_FREEZE.json) – F8–F45, a szakmai és jogi kapuk zárva.
- **DB-delta:** 16 additív migráció egyetlen tranzakcióban (`supabase/deploy/vk_launch_delta_single_tx.sql`), előellenőrzéssel
  (A szakasz megléte, részleges állapot kizárása, zárt kapcsolók) és utóellenőrzéssel (napló, RLS minden vk_ táblán, mód = CLOSED).
- **Régi kóddal kompatibilis:** a statikus kapu és a próbafuttatás szerint igen; a production-futásidejű bizonyíték a telepítés 11. lépése.
- **Telepíthető módok kódváltozás nélkül:** CLOSED, PUBLIC_INFORMATION, PUBLIC_BROWSE (a kód production-plafonja).

## 2. Mi NEM nyitható meg ezzel az RC-vel
LIMITED_PILOT és PUBLIC_LAUNCH productionben: a kód szándékosan zárja (jogi tervezetek, DPIA nyitott). Megnyitásukhoz:
jogi jóváhagyás (ÁSZF, adatkezelési tájékoztató, munkáltatói feltételek), DPIA, referenciaadat-validáció, munkaközvetítési
értékelés, hosztolt tesztbizonyíték (B-03), majd egy kis, külön jóváhagyott kódváltozás (a production-plafon emelése).

## 3. Eldöntendő kérdések (a munkafolyamatokból)
| # | Kérdés | Javaslat |
|---|---|---|
| D-L1 | Telepítés CLOSED módban most (technikai A+ szakasz)? | igen, 24 órás megfigyeléssel |
| D-L2 | A szakértői felület CLOSED módban is működjön (validáció az indulás előtt)? | igen (csak szintetikus/kijelölt szakértők) |
| D-L3 | LIMITED_PILOT-ban a munkáltatói regisztráció zárva maradjon? | igen (óvatos alapérték) |
| D-L4 | Megosztási link lejárata: 1/3/7 nap, maximum 7 nap | elfogadni |
| D-L5 | A lejárt link 410-zel jelzi, hogy létezett (az okot nem) | elfogadni |
| D-L6 | Moderáció: utólagos (jelenlegi) vagy előzetes kötelező? | indulásra előzetes moderáció erősen javasolt – külön döntés |
| D-L7 | `/belepes` 20/perc/IP: intézményi NAT mögött lassíthat | figyelni; módosítás csak külön döntéssel |
| D-L8 | Bejelentések és lezárási megjegyzések megőrzési ideje | jogi döntés |
| D-L9 | Hozzájárulás megtartása melletti adattörlés kell-e külön? | jogi/termék döntés |
| D-L10 | Kezdőlap: „a dokumentumok tervezetek” mondat és a kapcsolati e-mail | tulajdonosi megerősítés |
| D-L11 | Az aggregált valódi referenciariport közzétehető-e a repóban? | csak jogi jóváhagyás után |

## 4. A végleges jóváhagyás menete
1. Friss production mentés + izolált visszaállítási teszt (meglévő eszköz).
2. Natív Windows master runner az RC-n (B-01) → `.vk-test-env/launch-delta-rehearsal.json` és UAT.
3. `node scripts/vk-release/launch-orchestrator.mjs --rc=<RC> --open-mode=CLOSED --print-approval` → a kiírt szöveget
   a tulajdonos jóváhagyja (fájlba mentve), majd `--approval-file=… --execute`.
4. Kapunyitás (PUBLIC_INFORMATION / PUBLIC_BROWSE): a Vercel `VK_LAUNCH_MODE` környezeti változót a tulajdonos a push
   ELŐTT állítja be a célmódra (a deploy így már ezzel indul; a DB-mód a 16. lépésig CLOSED marad, ezért ez önmagában
   nem nyit semmit), majd az orchestrátor `--open-mode=<mód>` futása – a mód a jóváhagyási szöveg része; a 17. lépés
   ellenőrzi, hogy a DB-mód, a health-mód és a szerver-mód egyezik.
