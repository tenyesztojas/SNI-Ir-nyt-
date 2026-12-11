-- ============================================================================
-- VÁZLAT – NEM FUTTATHATÓ ÉLESBEN TULAJDONOSI DÖNTÉS NÉLKÜL
-- Védett Karrier – F1 átállás: a régi employers-függőség végleges megszüntetése
--
-- Előfeltétel: 20261210000000_vedett_karrier_vk_employers.sql alkalmazva.
-- Ez a fájl szándékosan a deferred_migrations mappában van (a CLI nem futtatja).
--
-- NYITOTT DÖNTÉS (lásd docs/vedett-karrier/F1_EMPLOYER_CUTOVER_PLAN.md):
--   Az éles adatbázisban 1 vk_job_roles sor van, amely a régi employers táblára
--   hivatkozik (employer_id). Lehetséges utak:
--     A) A sor tulajdonosa regisztrál az új VK-ban, egy admin jóváhagyja, majd az
--        alábbi 1. lépés az ő vk_employers rekordjához köti a sort (adatmásolás nélkül).
--     B) A sor archiválása (status = 'archived') tulajdonos nélkül; törlés nincs.
--   Amíg ez nincs eldöntve, az 1. lépés nem írható meg, és a 3. lépés sem futhat,
--   mert a sort az új policyk nem engednék kezelni.
-- ============================================================================

BEGIN;

-- 0. Előellenőrzés: pontosan ismert-e a régi kötésű sorok száma? (Csak olvasás.)
--    SELECT 'vk_employer_workplaces', count(*) FROM vk_employer_workplaces WHERE vk_employer_id IS NULL
--    UNION ALL SELECT 'vk_job_roles', count(*) FROM vk_job_roles WHERE vk_employer_id IS NULL
--    UNION ALL SELECT 'vk_opportunities', count(*) FROM vk_opportunities WHERE vk_employer_id IS NULL;

-- 1. [DÖNTÉSRE VÁR] A meglévő sor(ok) kezelése – A) vagy B) változat.
--    A) UPDATE vk_job_roles SET vk_employer_id = '<jóváhagyott vk_employers.id>'
--       WHERE id = '<a meglévő munkakör id-je>' AND vk_employer_id IS NULL;
--    B) UPDATE vk_job_roles SET status = 'archived'
--       WHERE id = '<a meglévő munkakör id-je>' AND vk_employer_id IS NULL;

-- 2. Biztosíték: ha maradt régi kötésű, tulajdonos nélküli sor, álljon le.
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM vk_employer_workplaces WHERE vk_employer_id IS NULL)
     OR EXISTS (SELECT 1 FROM vk_job_roles WHERE vk_employer_id IS NULL AND status <> 'archived')
     OR EXISTS (SELECT 1 FROM vk_opportunities WHERE vk_employer_id IS NULL AND status <> 'closed') THEN
    RAISE EXCEPTION 'cutover aborted: rows still bound only to legacy employers';
  END IF;
END $$;

-- 3. A régi employers-alapú policyk eltávolítása (a régi táblák és adatok maradnak).
DROP POLICY IF EXISTS "vk_employer_workplaces: employer_read_own"  ON vk_employer_workplaces;
DROP POLICY IF EXISTS "vk_employer_workplaces: employer_write_own" ON vk_employer_workplaces;
DROP POLICY IF EXISTS "vk_job_roles: employer_read_own"            ON vk_job_roles;
DROP POLICY IF EXISTS "vk_job_roles: employer_write_own"           ON vk_job_roles;
DROP POLICY IF EXISTS "job_role_env_values: employer_read_own"     ON job_role_env_values;
DROP POLICY IF EXISTS "job_role_env_values: employer_write_own"    ON job_role_env_values;
DROP POLICY IF EXISTS "vk_opp_employer_own_select"                 ON vk_opportunities;
DROP POLICY IF EXISTS "vk_opp_employer_own_insert"                 ON vk_opportunities;
DROP POLICY IF EXISTS "vk_opp_employer_own_update"                 ON vk_opportunities;

-- 4. Új sor már csak vk_employers-hez köthető. (NOT VALID: a régi, archivált sorokat
--    nem ellenőrzi visszamenőleg; a régi employer_id oszlop és FK megmarad.)
ALTER TABLE vk_employer_workplaces ADD CONSTRAINT ck_vk_workplace_vk_owner_required
  CHECK (vk_employer_id IS NOT NULL) NOT VALID;
ALTER TABLE vk_job_roles ADD CONSTRAINT ck_vk_job_role_vk_owner_required
  CHECK (vk_employer_id IS NOT NULL) NOT VALID;
ALTER TABLE vk_opportunities ADD CONSTRAINT ck_vk_opportunity_vk_owner_required
  CHECK (vk_employer_id IS NOT NULL) NOT VALID;

-- 5. A régi employer_id oszlopok és FK-k eltávolítása KÜLÖN, későbbi döntés
--    (a régi rendszer kivezetési tervének K7 lépése után). Itt nincs DROP COLUMN.

COMMIT;

-- Visszaállítás (ha a 3–4. lépés után szükséges):
--   a foundation és sprint6 migráció eredeti CREATE POLICY utasításainak újrafuttatása,
--   valamint: ALTER TABLE … DROP CONSTRAINT ck_vk_*_vk_owner_required;
