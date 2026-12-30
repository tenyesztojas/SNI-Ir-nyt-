# Védett Karrier – nyilvános indulás kapumátrixa (F39)

Állapot: 2026-12-30 · Forrás: `lib/vedett-karrier/gates/launch-gate.ts` (szerver), `supabase/migrations/20261231000000_vedett_karrier_launch_mode.sql` (DB).
Az egyetlen igazságforrás a `CAPABILITY_MATRIX`. A DB-függvény (`vk_launch_mode_allows`) ugyanezt írja le, és ezt két teszt ellenőrzi: forrásszinten (unit) és valódi Postgresen (108 mód×képesség pár).

## 1. Szabályok

- **Fail-closed:** ismeretlen, hiányzó, hibás vagy nem pontosan írt módérték → `CLOSED`, ismeretlen képesség → zárva. Ez a szerveren (`parseLaunchMode`) és a DB-ben (`vk_launch_mode()`, `vk_launch_mode_allows`) is így működik.
- **A mód csak szűkít.** Szerveroldali döntés = régi env-kapcsoló **ÉS** mód **ÉS** production-plafon. DB-oldali döntés = régi `vk_settings`-érték **ÉS** a mód engedélye (`vk_setting_enabled`).
- **Production (`VERCEL_ENV=production`):** a mód plafonja `PUBLIC_BROWSE`, a régi kapcsolók ott mindig zártak. Így a személyes funkciók, a munkáltatói regisztráció és a pilot productionben bármely mód mellett zárt marad (unit: minden mód + „nincs mód” eset). A DB-ben a production `vk_settings` minden sora `false`, ezért ott is zárt bármely mód mellett. Ezt a DB-teszt „production-állapot” esete ellenőrzi.
- **A mód forrása a szerveren:** `VK_LAUNCH_MODE`. Ha nincs megadva, nem-production környezetben `VK_PERSONAL_FEATURES_OPEN` / `VK_EMPLOYER_REGISTRATION_OPEN` = `true` esetén a plafon `PUBLIC_LAUNCH` (így a meglévő helyi/E2E indítás változatlan), egyébként `CLOSED`. Productionben `VK_LAUNCH_MODE` nélkül `CLOSED`.
- **DB-mód alapértéke:** `CLOSED`. Újrafuttatáskor a migráció nem írja felül. Írni csak a `vk_admin_set_launch_mode` és a `vk_launch_emergency_close` függvénnyel lehet (admin, vagy közvetlen `postgres`-munkamenet = release-orchestrator), és minden írás auditnaplóba kerül.
- A helyi tesztstack módja `PUBLIC_LAUNCH` (`supabase/test-env/karrier/97_local_launch_mode.sql`, a migráció UTÁN fut).

## 2. Mód × funkció

✔ = a mód engedi (a régi kapcsoló ettől függetlenül kötelező) · – = zárva

| Funkció (képesség) | CLOSED | PUBLIC_INFORMATION | PUBLIC_BROWSE | LIMITED_PILOT | PUBLIC_LAUNCH | EMERGENCY_RESTRICTED |
|---|---|---|---|---|---|---|
| Nyilvános tájékoztató (`public_information`) | – | ✔ | ✔ | ✔ | ✔ | ✔ |
| Nyilvános böngészés (`public_browse`) | – | – | ✔ | ✔ | ✔ | – |
| Álláskeresői személyes funkciók (`seeker_personal`) | – | – | – | ✔ | ✔ | – |
| Preferencialap megosztása (`preference_sharing`) | – | – | – | ✔ | ✔ | – |
| Saját adatok megtekintése/törlése (`own_data_access`) | – | – | – | ✔ | ✔ | ✔ |
| Új munkáltatói regisztráció (`employer_registration`) | – | – | – | – | ✔ | – |
| Munkáltatói hirdetés (`employer_posting`) | – | – | – | ✔ | ✔ | – |
| Szakértői felület (`expert_workspace`) | ✔ | ✔ | ✔ | ✔ | ✔ | – |
| Pilot (`pilot`) | – | – | – | ✔ | ✔ | – |
| Admin (`admin`) | ✔ | ✔ | ✔ | ✔ | ✔ | ✔ |

A szakértői felület `CLOSED` módban is él, mert a szakmai validációnak az indulás **előtt** kell megtörténnie (zárt kör, admin adja a jogot).

## 3. Funkció × szerver- és DB-kapu × teszt

| Funkció | Szerveroldali kapu (bekötés) | DB-kapu | Teszt |
|---|---|---|---|
| Személyes funkciók | `isKarrierPersonalOpen()` → `isKarrierCapabilityOpen('seeker_personal')`. Változatlan API. Minden meglévő hívó (hozzájárulás, consent, discovery, pilot) automatikusan a központi kaput használja. | `vk_setting_enabled('personal_features_enabled')` = régi ÉS mód. Ugyanez írásra: RESTRICTIVE `vk_personalization_gate` WITH CHECK (`vk__personalization_ok`). | unit F39 (mátrix, régi viselkedés, production); DB: „mód × RLS” (írás) |
| Saját adat olvasása/törlése | `hasKarrierOwnDataToManage()` (hozzájárulás oldala: zárt személyes funkciók mellett is van törlés) | RLS USING `vk__personalization_active`: régi kapcsoló ÉS `own_data_access` a tulajdonosnál | DB: olvasás + törlés minden módban, vészmódban is |
| Megosztott preferencialap | `isKarrierSharingOpen()` (megosztási oldal és PDF) | `vk__personalization_active` nem-tulajdonosnál `seeker_personal`-t kér → vészmódban a token sem olvasható. A megosztó függvényt nem definiáljuk újra (más munkafolyamat hash-alapúra cserélte). | DB: anon tokenes olvasás minden módban |
| Munkáltatói regisztráció | `isEmployerRegistrationOpen()` → `employer_registration` (változatlan API, productionben kódszinten is `false`) | RESTRICTIVE `vk_employers_registration_gate` → `vk_setting_enabled('employer_registration_enabled')` | unit; DB: INSERT minden módban + zárt `vk_settings` |
| Pilot | `isKarrierPersonalOpen() && isKarrierPilotOpen()` (pilotoldal, részvételi műveletek) | `vk_setting_enabled('pilot_enabled')` (`vk_pilot_set_status`, csatlakozás) | unit; DB: `vk_setting_enabled` mátrix |
| Szakértői felület | `getValidationAccess().isExpert` ÉS `expert_workspace` (vészmódban zárt; admin olvasás marad) | – (nincs DB-szűkítés: a validáció productionben is folyhat) | unit (bekötés) |
| Munkáltatói hirdetés | **nincs bekötve** (production-viselkedés megőrzése: `VK_LAUNCH_MODE` nélkül `CLOSED` módban a meglévő munkáltatók nem aktiválhatnának) | – (moderálási zárolás a meglévő eszköz) | nyitott tétel |
| Nyilvános tájékoztató / böngészés | **nincs bekötve** (productionben élő; bekötés csak `VK_LAUNCH_MODE=PUBLIC_BROWSE` production-beállítása után) | – | nyitott tétel |
| Admin | mindig (az admin-guard dönt) | `vk_launch_mode_admin_status`, `vk_admin_set_launch_mode` csak admin | DB: jogosultsági esetek; böngésző: admin-szakasz |

## 4. Interfész (az integrátor / release-orchestrator számára)

```
public.vk_launch_mode() RETURNS text                                  -- STABLE, SECURITY DEFINER, anon+authenticated; alapérték 'CLOSED'
public.vk_admin_set_launch_mode(p_mode text, p_reason text) RETURNS text   -- admin vagy postgres (actor_label 'release-orchestrator'); indoklás 10–500; naplózva; azonos módnál idempotens
public.vk_launch_emergency_close(p_reason text) RETURNS text          -- EMERGENCY_RESTRICTED; admin vagy postgres; idempotens; rövid/üres indoklással sem bukik el
public.vk_launch_mode_admin_status() RETURNS jsonb                    -- admin: mód, utolsó váltás, képességek, régi és hatályos kapcsolók
public.vk_launch_capability_allowed(p_capability text) RETURNS boolean    -- belső (service_role)
public.vk_launch_mode_allows(p_mode text, p_capability text) RETURNS boolean -- belső, tiszta mátrix (service_role)
GET /api/vedett-karrier/health → { ok, commit, mode, server_mode, db: 'ok'|'error', checked_at }   (Cache-Control: no-store; DB-hiba: 503, mode 'CLOSED')
```

Bármely két mód között lehet váltani. Szigorúbb módra vagy vészmódra mindig lehet váltani. A tágabb mód önmagában semmit nem nyit meg, amíg a régi kapcsolók zártak.
Audit: `vk_admin_audit_events` (`target_kind='launch_mode'`, `action='launch_mode.changed'`, `detail = {from, to, reason, actor_label}`).
