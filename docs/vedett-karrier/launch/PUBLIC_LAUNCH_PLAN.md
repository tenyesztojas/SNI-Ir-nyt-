# Védett Karrier 1.0 – nyilvános indulási terv

## Fokozatos nyitás (F39 üzemmódok)
| Mód | Ki mit lát | Feltétel |
|---|---|---|
| CLOSED | csak a meglévő, zárt állapot | – (a telepítés alapértéke) |
| PUBLIC_INFORMATION | nyilvános tájékoztató oldalak | technikai telepítés (A) |
| PUBLIC_BROWSE | + nyilvános munkakörcsaládok és lehetőségek böngészése | jogi szövegek véglegesítése, adatkezelési tájékoztató |
| LIMITED_PILOT | + meghívásos álláskeresői/munkáltatói funkciók | jogi + DPIA + pilot visszajelzési csatorna |
| PUBLIC_LAUNCH | + nyilvános regisztráció és személyes funkciók | minden külső jóváhagyás, hosztolt tesztbizonyíték, UAT |
| EMERGENCY_RESTRICTED | csak tájékoztató + saját adatok olvasása/törlése | bármikor, azonnal |

## Javasolt ütem
1. T0: telepítés CLOSED módban (orchestrátor, egy jóváhagyás), 24 órás megfigyelés.
2. T0+1 nap: PUBLIC_INFORMATION (ugyanazzal az orchestrátorral, új jóváhagyás – a mód a jóváhagyási szöveg része).
3. A külső jóváhagyások beérkezése után: LIMITED_PILOT → PUBLIC_LAUNCH.

## Megfigyelés indulás után
Vercel runtime-hibák, `/api/vedett-karrier/health`, admin napló, moderációs sor, bejelentések. Bármely személyes adatot
érintő hiba → vészzárás, majd vizsgálat (OPERATIONS_RUNBOOK.md).
