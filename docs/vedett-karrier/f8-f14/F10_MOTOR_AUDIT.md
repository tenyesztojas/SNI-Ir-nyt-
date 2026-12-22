# F10 – Karrieriránytű és kompatibilitási motor: szakmai audit és tesztjelentés

Hatókör: `compatibility/engine.ts`, `handlers.ts`, `discovery/family-env.ts`, `discovery/engine.ts`, VKMM seed (10 fődimenzió, 51 aldimenzió).
Állapot: a motor nem módosult (rollback-kompatibilis); új, additív magyarázóréteg: `compatibility/explain.ts`.

## Megállapítások

| # | Kérdés | Eredmény |
|---|---|---|
| 1 | Hiányzó adat félreértelmezése | RENDBEN – hiányzó munkáltatói/felhasználói sor → UNKNOWN; boolean `false` érvényes adat (=== null) |
| 2 | Ismeretlen = negatív? | RENDBEN a motorban; **HIBA a megjelenítési rétegben**: a munkáltatói és a felhasználói hiány egy „ismeretlen” csoportba olvad → javítva: `UNKNOWN_CONDITION` ≠ `INSUFFICIENT_INFO` |
| 3 | Egyeztetés vs nehézség | **HIBA** a családszintű nézetben (`family-env.ts`: CLARIFY a „nehézséget jelenthet” csoportban) → az új réteg külön `NEEDS_DISCUSSION` kategóriát ad; a családnézet UI-átállítása F11-ben |
| 4 | Preferencia vs képesség | RENDBEN – a környezeti motor csak VKMM-preferenciát hasonlít; képesség a discovery-ben külön forrásból |
| 5 | Képesség vs környezeti igény | RENDBEN – a környezeti összevetés tájékoztató, nem befolyásolja a családajánlást (F4) |
| 6 | Család vs konkrét munkahely | RENDBEN – referencia sosem CONFIRMED; új réteg: `reference_unvalidated` → „előzetes”, bizonyíték: preliminary |
| 7 | Kettős súlyozás / duplikáció | RENDBEN – Map-alapú: kétszer megadott adat nem hat kétszer (metamorf teszt) |
| 8 | Összesített pontszám, rangsor | NINCS – az összegzés darabszám; teszt tiltja a score/percentage/rank/suitability mezőt |
| 9 | Egy dimenzió aránytalan hatása | NINCS – aldimenziónként független; metamorf teszt: egy érték változása csak a saját megállapítását módosítja |
| 10 | Összehasonlítási típusok | 5 típus (HI 25, RP 10, SM 6, BP 6, FR 4 – a seed szerint, géppel ellenőrizve) mind lefedve |
| 11 | Fontosság hatása | RENDBEN – csak ACCEPTABLE → CLARIFY; LOAD_POINT-ot soha nem enyhít |
| 12 | Nyitott szakmai kérdés | HI-ban `acceptable_max` nélkül a `preferred_max` feletti érték LOAD_POINT – dokumentált viselkedés, szakértői megerősítést igényel (nem módosítva) |

## Tesztek (`__tests__/vedett-karrier/vk-compat-matrix-f10.test.ts`, 13/13 PASS)
Tulajdonság-alapú (300 véletlen profil × munkahely, determinisztikus mag), metamorf (adat eltávolítása, duplikálás, pontosítás),
monotonitás (HI), fontosság, „nem tudom”, határértékek (boolean false, HI/RP határ), magyarázhatóság (preferencia + környezeti eredet +
szabály + bizonyíték), profilizoláció, 12 szintetikus, nem diagnózisalapú igényprofil, családszintű előzetes jelölés.
