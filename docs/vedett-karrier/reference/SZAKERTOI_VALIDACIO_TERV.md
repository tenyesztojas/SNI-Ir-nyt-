# Védett Karrier – a referenciaadat szakértői validációjának egyszerűsítése (terv)

Állapot: TERV. Szakmai jóváhagyást nem ad, adatot nem módosít. Nyilvános adminfelület nem kell: offline eszköz elegendő
(CSV/Excel + helyi parancssori ellenőrzés), mert a validálók köre szűk, és a nyers forrásadat nem kerülhet nyilvános felületre.

## 1. A jelenlegi `szakertoi-validacio.csv` (import-reference-zip.ps1 hozza létre)

Oszlopok: `tipus; munkakorcsalad; elem; ertek; adat_statusz; forras_id; forras_megnevezes; forras_licenc;
bizonytalansag_es_eredet; jovahagyasi_statusz; szakertoi_megjegyzes` – UTF-8 BOM, `;` elválasztó, CRLF (Excel-barát).
Tartalom (v0.5): 100 képességkapcsolat + 1275 környezeti bejegyzés = 1375 sor, mind „NEM VALIDÁLT”.

Hiányosságok:
- nincs stabil sorazonosító → a visszaimport nem tudja biztosan párosítani a sorokat;
- nincs fődimenzió és magyar aldimenziónév → egy validáló nem tud dimenziónként szűrni;
- az érték nyers kód (pl. `2`, `comfortable`), nincs mellette a felhasználói címke;
- nincs kötött döntés-oszlop (jóváhagy / módosít / elutasít / ismeretlen marad), sem javasolt új érték, sem validáló és dátum;
- egyetlen 1375 soros fájl: a 1234 ismeretlen bejegyzés elfedi a 41 értékes és a 100 kapcsolati sort.

## 2. Javasolt szerkezet (export v2 – a meglévő exportáló bővítése, nem új eszköz)

| Oszlop | Tartalom | Szerkeszthető |
|---|---|---|
| `sor_id` | stabil azonosító: `sha256(tipus|csalad|elem)` első 12 karaktere | nem |
| `tipus`, `munkakorcsalad`, `csalad_nev` | mint most + magyar családnév | nem |
| `fodimenzio`, `aldimenzio`, `aldimenzio_nev` | VKMM-kód + magyar név | nem |
| `ertek`, `ertek_cimke` | nyers érték + a felületen megjelenő címke | nem |
| `adat_statusz`, `eredet` (provenance.kind), `bizonytalansag` | mint most, szétbontva | nem |
| `forras_id`, `forras_megnevezes`, `forras_elem`, `forras_licenc` | forráshivatkozás (O*NET-elem neve, ha van) | nem |
| `v06_kategoria` | 1–4 a `v06-source-mapping.json` szerint (csak tájékoztató) | nem |
| `dontes` | `JOVAHAGY` · `MODOSIT` · `ELUTASIT` · `ISMERETLEN_MARAD` · üres (nem döntött) | **igen** |
| `javasolt_ertek` | csak `MODOSIT` esetén, az aldimenzió értéktartományán belül | **igen** |
| `indoklas`, `forras_megjegyzes` | `MODOSIT`/`ELUTASIT` esetén kötelező | **igen** |
| `validalo`, `datum` | név/kód és ISO dátum | **igen** |
| `sor_ellenorzo` | a nem szerkeszthető oszlopok hash-e (csendes átírás ellen) | nem |

## 3. Munkafolyamat – csoportosított, kisebb csomagok

1. **Export** (meglévő `reference-validation-export.mjs` bővítése): egy összesítő fájl + bontások
   - `kepessegkapcsolatok.csv` (100 sor) – külön, mert más szakértelem;
   - `ertekes-bejegyzesek.csv` (41 sor) – elsőként átnézendő;
   - dimenziónként (10 fájl) és munkakörcsaládonként (25 fájl) – a 1234 ismeretlen bejegyzés tömegesen
     `ISMERETLEN_MARAD` döntéssel lezárható, soronkénti indoklás nélkül.
2. **Átnézés** offline (Excel/LibreOffice). Bizonytalansági jelzés: `bizonytalansag` = high vagy `eredet` = professional_inference
   → feltételes formázás; ezek nem hagyhatók jóvá forrásmegjegyzés nélkül.
3. **Visszaimport-ellenőrzés** (új, helyi, csak olvasó parancs: `reference-validation-import.mjs --check`):
   - ismeretlen `sor_id`, hiányzó sor, duplikátum, módosított nem szerkeszthető oszlop (`sor_ellenorzo`) → elutasítás;
   - `dontes` csak a kötött értékek egyike; `MODOSIT` → `javasolt_ertek` az aldimenzió típusa és tartománya szerint érvényes;
   - `MODOSIT`/`ELUTASIT` indoklás nélkül → elutasítás; `JOVAHAGY` ismeretlen bejegyzésre → elutasítás (ismeretlen nem hagyható jóvá értékként);
   - kimenet: **módosítási napló** (JSON + MD: sor, régi → új, döntés, validáló, dátum, indoklás) és egy **v0.6-jelölt állomány**
     külön verziószámmal (a v0.5 változatlan marad).
4. **Szakmai jóváhagyás** (tulajdonos/szakértő, nem automatizált): a napló aláírt átnézése után a v0.6-jelölt állomány
   `validation_status` mezői `internally_reviewed`/`expert_validated` értéket kaphatnak – csak a ténylegesen jóváhagyott sorok.
5. **Import** a meglévő, idempotens importáló + `reference-data-check.mjs` + referencia-E2E (helyi Docker), majd a
   production-import külön, tulajdonosi jóváhagyással.

## 4. Mit NEM csinál

- nem hagy jóvá automatikusan, nem pótol hiányzó értéket, nem súlyoz, nem rangsorol;
- nem tesz közzé nyers forrásadatot, nem épít nyilvános adminfelületet;
- a 4. kategóriás (munkahelyfüggő) aldimenziókat nem tölti foglalkozási szintű adattal – ezek a munkáltatói adatlapra tartoznak.

## 5. Ráfordítás és sorrend

Export v2 + bontás + visszaimport-ellenőrzés: kb. 1 fejlesztési kör (helyi, 0 Ft). Szakértői munka: a 41 értékes bejegyzés és a
100 képességkapcsolat egyedi átnézése; az ismeretlenek dimenziónkénti tömeges lezárása. A v0.6 bővítés (új értékek O*NET-ből)
csak az 1–2. kategóriában, a `v06-source-mapping.json` tervezet szakmai elfogadása és a család→O*NET-SOC megfeleltetés
dokumentálása után kezdhető.
