# Függőség-biztonsági backlog (későbbi audithoz)

**Rögzítve:** 2026-12-16, a natív Windows paritásos futtató előkészítésekor (`npm i` kimenete a felhasználó gépén).
**Állapot:** NYITOTT – a függőségek ebben a körben szándékosan NEM módosultak.

- `npm audit`: 21 sérülékenység, ebből **2 kritikus**, **9 magas** (a többi közepes/alacsony; részletes lista még nincs rögzítve).
- **Next.js 14.2.5** biztonsági figyelmeztetés (ismert javított verziók a 14.2.x ágon is elérhetők).
- Kapcsolódó ág: `chore/security-upgrade-next-15` (a remote-on létezik; tartalma nem auditált ebben a körben).

## Teendő a külön audit során
1. `npm audit --json` mentése, csomagonkénti besorolás (futásidejű vs. fejlesztői függőség, elérhetőség productionben).
2. Next.js frissítési út (14.2.x javítás vs. 15) döntése, regressziós teszttel.
3. Kritikus/magas tételek javítása külön PR-ben; a Védett Család, Védett Útvonal és Védett Karrier modulok regressziójával.
