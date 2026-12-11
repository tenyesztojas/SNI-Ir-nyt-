# F1 – Önálló munkáltatói rendszer és átállási terv

**Dátum:** 2026-12-10 · **Branch:** `feature/vedett-karrier-f0-f1` · **Állapot:** helyi implementáció, élesben nincs alkalmazva

## 1. Mi készült el

| Réteg | Elem |
|---|---|
| Adatbázis (additív) | `supabase/migrations/20261210000000_vedett_karrier_vk_employers.sql`: `vk_employers`, `vk_employer_status_events` (append-only), `vk_admin_set_employer_status()`, `vk_employer_resubmit()`, `vk_employer_is_public()`, védő triggerek; `vk_employer_id` oszlop a `vk_employer_workplaces`, `vk_job_roles`, `vk_opportunities` táblán; új RLS-policyk; a publikus olvasás és a `vk_public_job_role_env_values` nézet csak jóváhagyott munkáltatót mutat |
| Regisztráció | `/vedett-karrier/munkaltato/regisztracio` (a „TEMPORARY LEGACY BRIDGE” helyett) |
| Adminisztráció | `/admin/vedett-karrier/munkaltatok`: függő lista, jóváhagyás, indokolt elutasítás, indokolt felfüggesztés, visszaállítás, auditnapló |
| Kód | `lib/vedett-karrier/employer/*` és `opportunity/*` a `vk_employers` / `vk_employer_id` modellt használja; a régi `employers` táblát a VK-kód nem olvassa |
| Tesztek | `__tests__/vedett-karrier/vk-employers-f1.test.ts`; adatbázis-szintű jogosultsági tesztek: `supabase/tests/vedett_karrier_vk_employers_test.sql` (eldobható helyi Postgres) |

## 2. Állapotmodell

```
pending ──admin──▶ approved ──admin (indoklás)──▶ suspended
   │                  ▲                               │
   │                  └──────────admin────────────────┘
   └──admin (indoklás)──▶ rejected ──tulajdonos (javítás)──▶ pending
```

- Írás (telephely, munkakör, környezeti érték, lehetőség) csak `approved` állapotban.
- Felfüggesztett munkáltató munkakörei és lehetőségei nyilvánosan nem látszanak; a tulajdonos olvashatja őket.
- Státuszt kizárólag a két RPC változtathat (oszlopjog + trigger), közvetlen `UPDATE` még `service_role`-lal sem.
- Admin a saját munkáltatói rekordjáról nem dönthet.

## 3. Az éles adatbázis meglévő rekordja

Az éles adatbázisban 1 `vk_job_roles` sor van, amely a régi `employers` táblára hivatkozik
(`employer_id`), 0 telephely és 0 lehetőség (állapotaudit, 2026-12-10). Ez a sor:

- az additív migráció után is megmarad, `vk_employer_id = NULL`;
- publikus láthatósága nem változik (ha aktív, látható marad);
- az új munkáltatói felületen **nem jelenik meg**, mert a VK-kód már csak `vk_employer_id` szerint keres;
- a régi employers-alapú policyk miatt a régi tulajdonosa közvetlen API-val továbbra is szerkesztheti,
  de idegen `vk_employer_id`-hez nem kötheti (trigger).

**Tulajdonosi döntés szükséges** a végleges átálláshoz
(`supabase/deferred_migrations/DRAFT_vedett_karrier_vk_employers_cutover.sql`):

| Változat | Lépések | Megjegyzés |
|---|---|---|
| A) Megőrzés az eredeti tulajdonosnál | 1. a sor tulajdonosa regisztrál az új VK-ban; 2. admin jóváhagyja; 3. migráció: `vk_employer_id` beállítása erre az egy sorra | Nincs adatmásolás a régi `employers` táblából; a kötés tulajdonosi beleegyezéssel történik |
| B) Archiválás | `status = 'archived'`, a sor megmarad, törlés nincs | Ha a régi munkáltató nem regisztrál |

A döntés után futtatható a vázlat 2–4. lépése (régi policyk eltávolítása, új sorok kötelező
`vk_employer_id`-je). A régi `employer_id` oszlop és FK eltávolítása külön, későbbi lépés.

## 4. Éles alkalmazás sorrendje (jóváhagyás után)

1. Teszt Supabase: additív migráció → jogosultsági SQL-teszt helyi Postgresen (már zöld) → a tesztkörnyezetben böngészős E2E
   (regisztráció → admin jóváhagyás → munkakör → lehetőség → felfüggesztés → visszaállítás).
2. Production: additív migráció **a kód deployja előtt** (a kód már a `vk_employers` táblát olvassa).
3. A tulajdonosi döntés után a cutover-vázlat véglegesítése, tesztkörnyezet, majd production.

## 5. Visszaállítás

- Kód: a branch commitjainak revertje.
- Additív migráció: a három `vk_employer_id` oszlop, az új policyk, triggerek, függvények és a két új tábla
  eltávolítása; az `employer_id NOT NULL` visszaállítása csak akkor lehetséges, ha nincs `vk_employer_id`-s sor.
  A régi policyk és adatok érintetlenek, ezért a régi működés visszaáll.
- A visszaállítás előtt a `vk_employers` és `vk_employer_status_events` tartalmát archiválni kell.

## 6. Ismert, nem F1-ben javított kockázatok

1. **Régi `employers` UPDATE-policy** (`20260829_vedettmunka.sql`): `USING (auth.uid() = user_id)`, `WITH CHECK` és
   oszlopkorlát nélkül – egy régi munkáltató a saját `status` mezőjét közvetlen API-hívással `approved`-ra állíthatja.
   Ez a régi rendszer hibája; az új VK a cutover után már nem függ tőle. A régi rendszer kivezetéséig javasolt külön javítani.
2. **`job_role_env_values.employer_note`**: a `public_read_active` policy sort szűr, oszlopot nem, ezért aktív munkakör
   belső megjegyzése közvetlen táblaolvasással más felhasználónak is látszik (a nézet helyesen kihagyja). Javaslat: külön
   F1.1 lépés (oszlopjog-szűkítés vagy a megjegyzés külön táblába).
3. A VK munkáltatói feltételek (ÁSZF, adatkezelési tájékoztató) még nem készültek el; éles jóváhagyások előtt szükségesek.
