# Védett Karrier – referenciaadat-lefedettségi audit (v0.5 → v0.6 előkészítés)

Állapot: módszertan + automatizált eszköz. A v0.5 állomány változatlan; érték, súly, szakmai jóváhagyás nem készül.

## Eszköz

`node scripts/vk-test-env/reference-coverage-audit.mjs` – offline, csak olvas (DB és hálózat nélkül). A valódi csomagból
(`.vk-test-env/reference`, gitignore-olt) a gitignore-olt `.vk-test-env/reference/audit/` mappába ír:
`lefedettseg-audit.md`, `lefedettseg-aldimenzio.csv`, `lefedettseg-csalad.csv`. Bontás: munkakörcsalád, fődimenzió,
aldimenzió, forrás, eredet (`provenance.kind`), valamint a jelenleg ismeretlen bejegyzések v0.6-kategóriája.
A readiness-frissítő a csomag jelenlétében automatikusan lefuttatja.

## A v0.5 ismert összesítése (tulajdonosi adat, 2026-12-22)

25 család × 51 aldimenzió = 1275 környezeti bejegyzés: 41 előzetes érték (3,2%), 1234 ismeretlen; 100 képességkapcsolat;
mind az 1375 sor `unvalidated`. Források: saját munkakörcsalád-definíciók és O*NET Database 31.0.

## Kategóriák (v0.6 forrás-leképezés tervezete: `v06-source-mapping.json`)

| Kategória | Aldimenzió | Bejegyzés (25 családra) | Jelentés |
|---|---|---|---|
| 1 – közvetlenül forrásolt | 0 | 0 | A VKMM-skálák eltérnek az O*NET-skáláktól, ezért egyik sem vehető át változtatás nélkül. |
| 2 – dokumentált transzformáció | 17 | legfeljebb 425 (33%) | Egy O*NET Work Context / Abilities elem + dokumentált skálaleképezés + család→O*NET-SOC megfeleltetés. |
| 3 – szakértői értékelés | 14 | legfeljebb 350 (27%) | Több elemből összevont vagy közvetett jelzés (pl. testhelyzet, műszak, hőmérséklet-kategória). |
| 4 – nem meghatározható | 20 | 500 (39%) | Munkahely- vagy munkáltatófüggő (támogatás, helyszín, csapatméret); a munkáltatói adatlapra tartozik. |

A 2–3. kategória felső korlát: a már értékkel bíró 41 bejegyzés ezekből levonódik (a pontos bontást az eszköz adja a valódi
csomagon). Mindkét kategóriában minden új érték `unvalidated` marad a szakértői jóváhagyásig (lásd
`SZAKERTOI_VALIDACIO_TERV.md`).

## Reprodukálhatósági feltételek a v0.6-hoz (2. kategória)

1. A munkakörcsalád → O*NET-SOC megfeleltetés listája, indoklással (több SOC-kód esetén az összevonási szabály, pl. medián).
2. Aldimenziónként a pontos O*NET-elemazonosító a letöltött O*NET 31.0 fájlból (a tervezetben szándékosan nincs kitalált azonosító).
3. Rögzített skálatranszformáció (pl. 1–5 gyakoriság → VKMM-ordinális sávok), verziózva, tesztelve.
4. Licenc: az O*NET adatbázis felhasználási feltételeinek (forrásmegjelölés) ellenőrzése a letöltött kiadás licencszövegében.
5. Amerikai munkaerőpiaci adat: a magyar környezetre való alkalmazhatóságot szakértő ítéli meg (különösen munkaidő, műszak).

## Hatás a kiadásra

A referenciaadat importja nem része az A szakasz (zárt funkciókapus technikai telepítés) migrációs útvonalának: a release
csak a sémamigrációt (`20261214000000_vedett_karrier_reference_provenance`) tartalmazza, adatot nem. A referenciaadat
production-importja külön, tulajdonosi jóváhagyáshoz kötött lépés (B szakasz).
