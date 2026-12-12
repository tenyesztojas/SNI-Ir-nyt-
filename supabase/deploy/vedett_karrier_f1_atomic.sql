-- ============================================================================
-- GENERÁLT FÁJL – ne szerkeszd kézzel. Forrás: scripts/vk/build-f1-atomic-deploy.mjs
-- Védett Karrier F1 atomi telepítő: 20261212000000 → 20261212000100 → 20261212000200
--   supabase/migrations/20261212000000_vedett_karrier_vk_employers.sql  sha256=c84e7216fc0b7f386bebd6b4ef8147e67e7c4432d501813624a73aea248f60a9
--   supabase/migrations/20261212000100_vedett_karrier_env_note_privacy_vk_owner.sql  sha256=3a850a029c91acc73d1ddc7ff8d34572f0fa0e710d09ad5da6e5d44018ef64b4
--   supabase/migrations/20261212000200_vedett_karrier_vk_employers_cutover.sql  sha256=3e8ca050d717db7a018760ed989d27bb1bc3330dec02ba1cc4b91a3d79f96659
--
-- Előfeltétel: VK alap (20260903_*), régi employers tábla, és a biztonsági hotfix
-- (20261211000000, 20261211000050, 20261211000060) már alkalmazva.
-- Egyetlen tranzakció: hiba esetén semmi nem marad alkalmazva.
-- ============================================================================
BEGIN;
SET LOCAL lock_timeout = '10s';

-- Előfeltétel-ellenőrzés (fail-closed)
DO $pre$
BEGIN
  IF to_regclass('public.employers') IS NULL OR to_regclass('public.vk_job_roles') IS NULL
     OR to_regclass('public.vk_opportunities') IS NULL OR to_regclass('public.job_role_env_values') IS NULL THEN
    RAISE EXCEPTION 'precondition: Védett Karrier base schema (20260903_*) or employers table missing';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_trigger WHERE tgrelid = 'public.employers'::regclass AND tgname = 'trg_vm_employers_status_guard') THEN
    RAISE EXCEPTION 'precondition: security hotfix 20261211000000 not applied';
  END IF;
  IF has_column_privilege('anon', 'public.job_role_env_values', 'employer_note', 'SELECT') THEN
    RAISE EXCEPTION 'precondition: security hotfix 20261211000050 not applied';
  END IF;
  -- 20261211000060: a régi írási policy javított változata él, VAGY az F1 már korábban
  -- leválasztotta (ismételt futtatás) és nem maradt régi employers-alapú VK-policy.
  IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE tablename = 'vk_job_roles' AND policyname = 'vk_job_roles: employer_write_own' AND with_check ~* 'approved')
     AND NOT (to_regclass('public.vk_employers') IS NOT NULL
              AND NOT EXISTS (SELECT 1 FROM pg_policies WHERE schemaname = 'public'
                               AND tablename IN ('vk_employer_workplaces','vk_job_roles','vk_opportunities','job_role_env_values')
                               AND (coalesce(qual,'') || coalesce(with_check,'')) ~* '\memployers\M')) THEN
    RAISE EXCEPTION 'precondition: security hotfix 20261211000060 not applied';
  END IF;
END
$pre$;

-- >>>>> supabase/migrations/20261212000000_vedett_karrier_vk_employers.sql (sha256 c84e7216fc0b7f386bebd6b4ef8147e67e7c4432d501813624a73aea248f60a9)
-- ============================================================================
-- Védett Karrier – F1: önálló munkáltatói azonosítás (vk_employers)
-- Dátum: 2026-12-10
--
-- ADDITÍV migráció. Nem töröl táblát, oszlopot, sort vagy régi policyt.
--   • Új: vk_employers, vk_employer_status_events (append-only auditnapló),
--         vk_admin_set_employer_status(), vk_employer_resubmit(),
--         vk_employer_is_public(), védő triggerek.
--   • A három VK-táblán (vk_employer_workplaces, vk_job_roles, vk_opportunities):
--         új, nullable vk_employer_id oszlop + FK + index; az employer_id NOT NULL
--         feloldása; CHECK: legalább az egyik tulajdonosi oszlop kitöltött.
--   • Új RLS-policyk a vk_employers-alapú tulajdonláshoz (írás csak 'approved').
--   • A publikus olvasási policyk és a vk_public_job_role_env_values nézet
--     szigorítása: vk_employer_id-vel rendelkező sor csak 'approved' munkáltatónál
--     publikus. A vk_employer_id nélküli (régi) sorok láthatósága változatlan.
--
-- A régi employers-alapú policyk ebben a migrációban MEGMARADNAK; eltávolításuk
-- és a meglévő sorok átállítása tulajdonosi döntést igényel:
--   supabase/deferred_migrations/DRAFT_vedett_karrier_vk_employers_cutover.sql
--
-- Clean-room: a régi `employers` táblából sem adat, sem üzleti logika nem kerül át
-- (ADR-006, CLEAN_ROOM_BOUNDARY.md). Csak általános minták: auth.uid(), RLS,
-- profiles.role = 'admin'.
-- ============================================================================

-- ─────────────────────────────────────────────────────────────────────────────
-- 1. vk_employers – munkáltatói fiók (adatminimalizált)
-- ─────────────────────────────────────────────────────────────────────────────

CREATE TABLE IF NOT EXISTS public.vk_employers (
  id                 uuid        PRIMARY KEY DEFAULT gen_random_uuid(),
  owner_user_id      uuid        NOT NULL UNIQUE
                                 REFERENCES auth.users(id) ON DELETE CASCADE,
  organization_name  text        NOT NULL
                                 CHECK (char_length(btrim(organization_name)) BETWEEN 2 AND 200),
  contact_email      text        NOT NULL
                                 CHECK (char_length(contact_email) <= 254
                                        AND contact_email ~* '^[^@\s]+@[^@\s]+\.[^@\s]+$'),
  website_url        text
                                 CHECK (website_url IS NULL
                                        OR (char_length(website_url) <= 300
                                            AND website_url ~* '^https://[^\s]+$')),
  status             text        NOT NULL DEFAULT 'pending'
                                 CHECK (status IN ('pending', 'approved', 'rejected', 'suspended')),
  status_reason      text        CHECK (status_reason IS NULL OR char_length(status_reason) <= 1000),
  status_changed_at  timestamptz,
  status_changed_by  uuid,
  created_at         timestamptz NOT NULL DEFAULT now(),
  updated_at         timestamptz NOT NULL DEFAULT now()
);

COMMENT ON TABLE public.vk_employers IS
  'Védett Karrier munkáltatói fiók. Független a régi employers táblától. Státuszt csak vk_admin_set_employer_status() / vk_employer_resubmit() változtathat.';

CREATE INDEX IF NOT EXISTS idx_vk_employers_status ON public.vk_employers(status);

-- ─────────────────────────────────────────────────────────────────────────────
-- 2. vk_employer_status_events – append-only auditnapló
-- ─────────────────────────────────────────────────────────────────────────────

CREATE TABLE IF NOT EXISTS public.vk_employer_status_events (
  id              bigint      GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  employer_id     uuid        REFERENCES public.vk_employers(id) ON DELETE SET NULL,
  actor_user_id   uuid        NOT NULL,
  actor_kind      text        NOT NULL CHECK (actor_kind IN ('admin', 'owner')),
  from_status     text        NOT NULL,
  to_status       text        NOT NULL,
  reason          text        CHECK (reason IS NULL OR char_length(reason) <= 1000),
  created_at      timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_vk_employer_status_events_employer
  ON public.vk_employer_status_events(employer_id, created_at DESC);

-- ─────────────────────────────────────────────────────────────────────────────
-- 3. Védő triggerek
-- ─────────────────────────────────────────────────────────────────────────────

-- 3a. Státuszmezők csak a dedikált függvényeken keresztül változhatnak.
--     A függvények tranzakció-lokális jelzőt állítanak (set_config(..., true));
--     PostgREST-en keresztül ez a jelző nem állítható.
CREATE OR REPLACE FUNCTION public.vk_employers_guard()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = public, pg_temp
AS $$
DECLARE
  v_via_rpc boolean := coalesce(current_setting('vk.employer_status_rpc', true), '') = 'on';
BEGIN
  IF TG_OP = 'INSERT' THEN
    IF NOT v_via_rpc THEN
      IF NEW.status <> 'pending'
         OR NEW.status_reason IS NOT NULL
         OR NEW.status_changed_at IS NOT NULL
         OR NEW.status_changed_by IS NOT NULL THEN
        RAISE EXCEPTION 'vk_employers: new employer must start as pending'
          USING ERRCODE = '42501';
      END IF;
    END IF;
    NEW.created_at := now();
    NEW.updated_at := now();
    RETURN NEW;
  END IF;

  -- UPDATE
  IF NEW.owner_user_id IS DISTINCT FROM OLD.owner_user_id THEN
    RAISE EXCEPTION 'vk_employers: owner_user_id is immutable' USING ERRCODE = '42501';
  END IF;
  IF NOT v_via_rpc AND (
       NEW.status            IS DISTINCT FROM OLD.status
    OR NEW.status_reason     IS DISTINCT FROM OLD.status_reason
    OR NEW.status_changed_at IS DISTINCT FROM OLD.status_changed_at
    OR NEW.status_changed_by IS DISTINCT FROM OLD.status_changed_by
  ) THEN
    RAISE EXCEPTION 'vk_employers: status may only change via vk_admin_set_employer_status()'
      USING ERRCODE = '42501';
  END IF;
  NEW.created_at := OLD.created_at;
  NEW.updated_at := now();
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_vk_employers_guard ON public.vk_employers;
CREATE TRIGGER trg_vk_employers_guard
  BEFORE INSERT OR UPDATE ON public.vk_employers
  FOR EACH ROW EXECUTE FUNCTION public.vk_employers_guard();

-- 3b. Auditnapló: nem módosítható; az egyetlen megengedett UPDATE a
--     munkáltató törlésekor (ON DELETE SET NULL) az employer_id nullázása.
CREATE OR REPLACE FUNCTION public.vk_employer_status_events_guard()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = public, pg_temp
AS $$
BEGIN
  IF TG_OP = 'UPDATE'
     AND NEW.employer_id IS NULL
     AND OLD.employer_id IS NOT NULL
     AND (NEW.id, NEW.actor_user_id, NEW.actor_kind, NEW.from_status, NEW.to_status,
          NEW.reason, NEW.created_at)
         IS NOT DISTINCT FROM
         (OLD.id, OLD.actor_user_id, OLD.actor_kind, OLD.from_status, OLD.to_status,
          OLD.reason, OLD.created_at) THEN
    RETURN NEW;
  END IF;
  RAISE EXCEPTION 'vk_employer_status_events is append-only' USING ERRCODE = '42501';
END;
$$;

DROP TRIGGER IF EXISTS trg_vk_employer_status_events_guard ON public.vk_employer_status_events;
CREATE TRIGGER trg_vk_employer_status_events_guard
  BEFORE UPDATE OR DELETE ON public.vk_employer_status_events
  FOR EACH ROW EXECUTE FUNCTION public.vk_employer_status_events_guard();

-- ─────────────────────────────────────────────────────────────────────────────
-- 4. Jogosultságok és RLS – vk_employers
-- ─────────────────────────────────────────────────────────────────────────────

ALTER TABLE public.vk_employers ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.vk_employer_status_events ENABLE ROW LEVEL SECURITY;

REVOKE ALL ON public.vk_employers FROM PUBLIC, anon, authenticated;
GRANT SELECT ON public.vk_employers TO authenticated;
GRANT INSERT (owner_user_id, organization_name, contact_email, website_url)
  ON public.vk_employers TO authenticated;
GRANT UPDATE (organization_name, contact_email, website_url)
  ON public.vk_employers TO authenticated;
GRANT ALL ON public.vk_employers TO service_role;

REVOKE ALL ON public.vk_employer_status_events FROM PUBLIC, anon, authenticated;
GRANT SELECT ON public.vk_employer_status_events TO authenticated;
GRANT SELECT, INSERT ON public.vk_employer_status_events TO service_role;

DROP POLICY IF EXISTS "vk_employers: owner_select" ON public.vk_employers;
CREATE POLICY "vk_employers: owner_select"
  ON public.vk_employers FOR SELECT TO authenticated
  USING (owner_user_id = (SELECT auth.uid()));

DROP POLICY IF EXISTS "vk_employers: admin_select" ON public.vk_employers;
CREATE POLICY "vk_employers: admin_select"
  ON public.vk_employers FOR SELECT TO authenticated
  USING (EXISTS (
    SELECT 1 FROM public.profiles p
    WHERE p.id = (SELECT auth.uid()) AND p.role = 'admin'
  ));

DROP POLICY IF EXISTS "vk_employers: owner_insert_pending" ON public.vk_employers;
CREATE POLICY "vk_employers: owner_insert_pending"
  ON public.vk_employers FOR INSERT TO authenticated
  WITH CHECK (owner_user_id = (SELECT auth.uid()) AND status = 'pending');

-- Adatmódosítás csak függő (pending) állapotban; jóváhagyott/felfüggesztett fiók
-- adatai csak új bírálattal változhatnak (későbbi fázis).
DROP POLICY IF EXISTS "vk_employers: owner_update_pending" ON public.vk_employers;
CREATE POLICY "vk_employers: owner_update_pending"
  ON public.vk_employers FOR UPDATE TO authenticated
  USING (owner_user_id = (SELECT auth.uid()) AND status = 'pending')
  WITH CHECK (owner_user_id = (SELECT auth.uid()) AND status = 'pending');

-- Nincs DELETE policy: a fiók a felhasználó törlésével (ON DELETE CASCADE) szűnik meg.

DROP POLICY IF EXISTS "vk_employer_status_events: admin_select" ON public.vk_employer_status_events;
CREATE POLICY "vk_employer_status_events: admin_select"
  ON public.vk_employer_status_events FOR SELECT TO authenticated
  USING (EXISTS (
    SELECT 1 FROM public.profiles p
    WHERE p.id = (SELECT auth.uid()) AND p.role = 'admin'
  ));

DROP POLICY IF EXISTS "vk_employer_status_events: owner_select" ON public.vk_employer_status_events;
CREATE POLICY "vk_employer_status_events: owner_select"
  ON public.vk_employer_status_events FOR SELECT TO authenticated
  USING (employer_id IN (
    SELECT e.id FROM public.vk_employers e WHERE e.owner_user_id = (SELECT auth.uid())
  ));

-- ─────────────────────────────────────────────────────────────────────────────
-- 5. Függvények
-- ─────────────────────────────────────────────────────────────────────────────

-- 5a. Adminisztrátori státuszdöntés (jóváhagyás, indokolt elutasítás,
--     indokolt felfüggesztés, visszaállítás). Auditnaplót ír.
CREATE OR REPLACE FUNCTION public.vk_admin_set_employer_status(
  p_employer_id uuid,
  p_new_status  text,
  p_reason      text DEFAULT NULL
)
RETURNS public.vk_employers
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_actor  uuid := auth.uid();
  v_reason text := nullif(btrim(coalesce(p_reason, '')), '');
  v_row    public.vk_employers;
  v_from   text;
BEGIN
  IF v_actor IS NULL THEN
    RAISE EXCEPTION 'not_authenticated' USING ERRCODE = '42501';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM public.profiles WHERE id = v_actor AND role = 'admin') THEN
    RAISE EXCEPTION 'not_admin' USING ERRCODE = '42501';
  END IF;
  IF p_new_status IS NULL OR p_new_status NOT IN ('approved', 'rejected', 'suspended') THEN
    RAISE EXCEPTION 'invalid_status' USING ERRCODE = '22023';
  END IF;
  IF p_new_status IN ('rejected', 'suspended')
     AND (v_reason IS NULL OR char_length(v_reason) < 10) THEN
    RAISE EXCEPTION 'reason_required' USING ERRCODE = '22023';
  END IF;
  IF v_reason IS NOT NULL AND char_length(v_reason) > 1000 THEN
    RAISE EXCEPTION 'reason_too_long' USING ERRCODE = '22023';
  END IF;

  SELECT * INTO v_row FROM public.vk_employers WHERE id = p_employer_id FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'employer_not_found' USING ERRCODE = 'P0002';
  END IF;
  IF v_row.owner_user_id = v_actor THEN
    RAISE EXCEPTION 'self_review_forbidden' USING ERRCODE = '42501';
  END IF;

  -- Megengedett átmenetek:
  --   pending   → approved | rejected
  --   approved  → suspended
  --   suspended → approved
  IF NOT (
       (v_row.status = 'pending'   AND p_new_status IN ('approved', 'rejected'))
    OR (v_row.status = 'approved'  AND p_new_status = 'suspended')
    OR (v_row.status = 'suspended' AND p_new_status = 'approved')
  ) THEN
    RAISE EXCEPTION 'invalid_transition' USING ERRCODE = '22023';
  END IF;
  v_from := v_row.status;

  PERFORM set_config('vk.employer_status_rpc', 'on', true);
  UPDATE public.vk_employers
     SET status            = p_new_status,
         status_reason     = CASE WHEN p_new_status = 'approved' THEN NULL ELSE v_reason END,
         status_changed_at = now(),
         status_changed_by = v_actor
   WHERE id = p_employer_id
  RETURNING * INTO v_row;
  PERFORM set_config('vk.employer_status_rpc', 'off', true);

  INSERT INTO public.vk_employer_status_events
    (employer_id, actor_user_id, actor_kind, from_status, to_status, reason)
  VALUES
    (p_employer_id, v_actor, 'admin', v_from, p_new_status, v_reason);

  RETURN v_row;
END;
$$;

-- 5b. Elutasított munkáltató újrabeküldése (tulajdonos): rejected → pending.
CREATE OR REPLACE FUNCTION public.vk_employer_resubmit(
  p_organization_name text,
  p_contact_email     text,
  p_website_url       text DEFAULT NULL
)
RETURNS public.vk_employers
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_actor uuid := auth.uid();
  v_row   public.vk_employers;
BEGIN
  IF v_actor IS NULL THEN
    RAISE EXCEPTION 'not_authenticated' USING ERRCODE = '42501';
  END IF;
  SELECT * INTO v_row FROM public.vk_employers WHERE owner_user_id = v_actor FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'employer_not_found' USING ERRCODE = 'P0002';
  END IF;
  IF v_row.status <> 'rejected' THEN
    RAISE EXCEPTION 'invalid_transition' USING ERRCODE = '22023';
  END IF;

  PERFORM set_config('vk.employer_status_rpc', 'on', true);
  UPDATE public.vk_employers
     SET organization_name = p_organization_name,
         contact_email     = p_contact_email,
         website_url       = nullif(btrim(coalesce(p_website_url, '')), ''),
         status            = 'pending',
         status_reason     = NULL,
         status_changed_at = now(),
         status_changed_by = v_actor
   WHERE id = v_row.id
  RETURNING * INTO v_row;
  PERFORM set_config('vk.employer_status_rpc', 'off', true);

  INSERT INTO public.vk_employer_status_events
    (employer_id, actor_user_id, actor_kind, from_status, to_status, reason)
  VALUES (v_row.id, v_actor, 'owner', 'rejected', 'pending', NULL);

  RETURN v_row;
END;
$$;

-- 5c. Publikus láthatóság segédfüggvénye (RLS-ben anon számára is használható;
--     csak egy boolean-t ad vissza, munkáltatói adatot nem).
CREATE OR REPLACE FUNCTION public.vk_employer_is_public(p_employer_id uuid)
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
  SELECT EXISTS (
    SELECT 1 FROM public.vk_employers
    WHERE id = p_employer_id AND status = 'approved'
  );
$$;

REVOKE ALL ON FUNCTION public.vk_admin_set_employer_status(uuid, text, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.vk_admin_set_employer_status(uuid, text, text) TO authenticated;
REVOKE ALL ON FUNCTION public.vk_employer_resubmit(text, text, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.vk_employer_resubmit(text, text, text) TO authenticated;
REVOKE ALL ON FUNCTION public.vk_employer_is_public(uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.vk_employer_is_public(uuid) TO anon, authenticated, service_role;
REVOKE ALL ON FUNCTION public.vk_employers_guard() FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.vk_employer_status_events_guard() FROM PUBLIC, anon, authenticated;

-- ─────────────────────────────────────────────────────────────────────────────
-- 6. VK-táblák: új tulajdonosi oszlop (additív)
-- ─────────────────────────────────────────────────────────────────────────────

ALTER TABLE public.vk_employer_workplaces
  ADD COLUMN IF NOT EXISTS vk_employer_id uuid REFERENCES public.vk_employers(id) ON DELETE CASCADE;
ALTER TABLE public.vk_job_roles
  ADD COLUMN IF NOT EXISTS vk_employer_id uuid REFERENCES public.vk_employers(id) ON DELETE CASCADE;
ALTER TABLE public.vk_opportunities
  ADD COLUMN IF NOT EXISTS vk_employer_id uuid REFERENCES public.vk_employers(id) ON DELETE CASCADE;

CREATE INDEX IF NOT EXISTS idx_vk_employer_workplaces_vk_employer ON public.vk_employer_workplaces(vk_employer_id);
CREATE INDEX IF NOT EXISTS idx_vk_job_roles_vk_employer          ON public.vk_job_roles(vk_employer_id);
CREATE INDEX IF NOT EXISTS idx_vk_opportunities_vk_employer      ON public.vk_opportunities(vk_employer_id);

-- Az új sorok már nem kapnak régi employer_id-t. A meglévő sorok értéke marad.
ALTER TABLE public.vk_employer_workplaces ALTER COLUMN employer_id DROP NOT NULL;
ALTER TABLE public.vk_job_roles           ALTER COLUMN employer_id DROP NOT NULL;
ALTER TABLE public.vk_opportunities       ALTER COLUMN employer_id DROP NOT NULL;

ALTER TABLE public.vk_employer_workplaces DROP CONSTRAINT IF EXISTS ck_vk_workplace_has_owner;
ALTER TABLE public.vk_employer_workplaces ADD CONSTRAINT ck_vk_workplace_has_owner
  CHECK (employer_id IS NOT NULL OR vk_employer_id IS NOT NULL);
ALTER TABLE public.vk_job_roles DROP CONSTRAINT IF EXISTS ck_vk_job_role_has_owner;
ALTER TABLE public.vk_job_roles ADD CONSTRAINT ck_vk_job_role_has_owner
  CHECK (employer_id IS NOT NULL OR vk_employer_id IS NOT NULL);
ALTER TABLE public.vk_opportunities DROP CONSTRAINT IF EXISTS ck_vk_opportunity_has_owner;
ALTER TABLE public.vk_opportunities ADD CONSTRAINT ck_vk_opportunity_has_owner
  CHECK (employer_id IS NOT NULL OR vk_employer_id IS NOT NULL);

-- Tulajdonosi konzisztencia:
--   • bejelentkezett felhasználó csak a SAJÁT vk_employers rekordjára hivatkozhat
--     (a régi employers-alapú policyk mellett sem lehet idegen munkáltatóhoz kötni);
--   • munkakör telephelye és lehetőség munkaköre ugyanahhoz a munkáltatóhoz tartozik.
CREATE OR REPLACE FUNCTION public.vk_owner_consistency_guard()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_uid   uuid := auth.uid();
  v_other uuid;
BEGIN
  IF NEW.vk_employer_id IS NULL THEN
    RETURN NEW;
  END IF;
  IF v_uid IS NOT NULL
     AND (TG_OP = 'INSERT' OR NEW.vk_employer_id IS DISTINCT FROM OLD.vk_employer_id)
     AND NOT EXISTS (
       SELECT 1 FROM public.vk_employers
       WHERE id = NEW.vk_employer_id AND owner_user_id = v_uid
     ) THEN
    RAISE EXCEPTION 'vk_employer_id does not belong to the caller' USING ERRCODE = '42501';
  END IF;
  IF TG_TABLE_NAME = 'vk_job_roles' THEN
    IF NEW.workplace_id IS NOT NULL THEN
      SELECT vk_employer_id INTO v_other FROM public.vk_employer_workplaces WHERE id = NEW.workplace_id;
      IF v_other IS DISTINCT FROM NEW.vk_employer_id THEN
        RAISE EXCEPTION 'workplace belongs to another employer' USING ERRCODE = '42501';
      END IF;
    END IF;
  ELSIF TG_TABLE_NAME = 'vk_opportunities' THEN
    SELECT vk_employer_id INTO v_other FROM public.vk_job_roles WHERE id = NEW.job_role_id;
    IF v_other IS DISTINCT FROM NEW.vk_employer_id THEN
      RAISE EXCEPTION 'job role belongs to another employer' USING ERRCODE = '42501';
    END IF;
  END IF;
  RETURN NEW;
END;
$$;
REVOKE ALL ON FUNCTION public.vk_owner_consistency_guard() FROM PUBLIC, anon, authenticated;

DROP TRIGGER IF EXISTS trg_vk_workplaces_owner_consistency ON public.vk_employer_workplaces;
CREATE TRIGGER trg_vk_workplaces_owner_consistency
  BEFORE INSERT OR UPDATE OF vk_employer_id ON public.vk_employer_workplaces
  FOR EACH ROW EXECUTE FUNCTION public.vk_owner_consistency_guard();

DROP TRIGGER IF EXISTS trg_vk_job_roles_owner_consistency ON public.vk_job_roles;
CREATE TRIGGER trg_vk_job_roles_owner_consistency
  BEFORE INSERT OR UPDATE OF vk_employer_id, workplace_id ON public.vk_job_roles
  FOR EACH ROW EXECUTE FUNCTION public.vk_owner_consistency_guard();

DROP TRIGGER IF EXISTS trg_vk_opportunities_owner_consistency ON public.vk_opportunities;
CREATE TRIGGER trg_vk_opportunities_owner_consistency
  BEFORE INSERT OR UPDATE OF vk_employer_id, job_role_id ON public.vk_opportunities
  FOR EACH ROW EXECUTE FUNCTION public.vk_owner_consistency_guard();

-- ─────────────────────────────────────────────────────────────────────────────
-- 7. RLS a vk_employers-alapú tulajdonláshoz
--    Olvasás: a tulajdonos bármely státuszban látja a saját adatait.
--    Írás:    csak 'approved' munkáltató.
-- ─────────────────────────────────────────────────────────────────────────────

-- vk_employer_workplaces
DROP POLICY IF EXISTS "vk_employer_workplaces: vk_owner_read" ON public.vk_employer_workplaces;
CREATE POLICY "vk_employer_workplaces: vk_owner_read"
  ON public.vk_employer_workplaces FOR SELECT TO authenticated
  USING (vk_employer_id IN (
    SELECT e.id FROM public.vk_employers e WHERE e.owner_user_id = (SELECT auth.uid())
  ));

DROP POLICY IF EXISTS "vk_employer_workplaces: vk_approved_write" ON public.vk_employer_workplaces;
CREATE POLICY "vk_employer_workplaces: vk_approved_write"
  ON public.vk_employer_workplaces FOR ALL TO authenticated
  USING (vk_employer_id IN (
    SELECT e.id FROM public.vk_employers e
    WHERE e.owner_user_id = (SELECT auth.uid()) AND e.status = 'approved'
  ))
  WITH CHECK (employer_id IS NULL AND vk_employer_id IN (
    SELECT e.id FROM public.vk_employers e
    WHERE e.owner_user_id = (SELECT auth.uid()) AND e.status = 'approved'
  ));

-- vk_job_roles
DROP POLICY IF EXISTS "vk_job_roles: public_read_active" ON public.vk_job_roles;
CREATE POLICY "vk_job_roles: public_read_active"
  ON public.vk_job_roles FOR SELECT
  USING (
    status = 'active'
    AND (expires_at IS NULL OR expires_at > now())
    AND (vk_employer_id IS NULL OR public.vk_employer_is_public(vk_employer_id))
  );

DROP POLICY IF EXISTS "vk_job_roles: vk_owner_read" ON public.vk_job_roles;
CREATE POLICY "vk_job_roles: vk_owner_read"
  ON public.vk_job_roles FOR SELECT TO authenticated
  USING (vk_employer_id IN (
    SELECT e.id FROM public.vk_employers e WHERE e.owner_user_id = (SELECT auth.uid())
  ));

DROP POLICY IF EXISTS "vk_job_roles: vk_approved_write" ON public.vk_job_roles;
CREATE POLICY "vk_job_roles: vk_approved_write"
  ON public.vk_job_roles FOR ALL TO authenticated
  USING (vk_employer_id IN (
    SELECT e.id FROM public.vk_employers e
    WHERE e.owner_user_id = (SELECT auth.uid()) AND e.status = 'approved'
  ))
  WITH CHECK (employer_id IS NULL AND vk_employer_id IN (
    SELECT e.id FROM public.vk_employers e
    WHERE e.owner_user_id = (SELECT auth.uid()) AND e.status = 'approved'
  ));

-- job_role_env_values (tulajdon a munkakörön keresztül)
DROP POLICY IF EXISTS "job_role_env_values: public_read_active" ON public.job_role_env_values;
CREATE POLICY "job_role_env_values: public_read_active"
  ON public.job_role_env_values FOR SELECT
  USING (
    job_role_id IN (
      SELECT jr.id FROM public.vk_job_roles jr
      WHERE jr.status = 'active'
        AND (jr.expires_at IS NULL OR jr.expires_at > now())
        AND (jr.vk_employer_id IS NULL OR public.vk_employer_is_public(jr.vk_employer_id))
    )
  );

DROP POLICY IF EXISTS "job_role_env_values: vk_owner_read" ON public.job_role_env_values;
CREATE POLICY "job_role_env_values: vk_owner_read"
  ON public.job_role_env_values FOR SELECT TO authenticated
  USING (job_role_id IN (
    SELECT jr.id FROM public.vk_job_roles jr
    JOIN public.vk_employers e ON e.id = jr.vk_employer_id
    WHERE e.owner_user_id = (SELECT auth.uid())
  ));

DROP POLICY IF EXISTS "job_role_env_values: vk_approved_write" ON public.job_role_env_values;
CREATE POLICY "job_role_env_values: vk_approved_write"
  ON public.job_role_env_values FOR ALL TO authenticated
  USING (job_role_id IN (
    SELECT jr.id FROM public.vk_job_roles jr
    JOIN public.vk_employers e ON e.id = jr.vk_employer_id
    WHERE e.owner_user_id = (SELECT auth.uid()) AND e.status = 'approved'
  ))
  WITH CHECK (job_role_id IN (
    SELECT jr.id FROM public.vk_job_roles jr
    JOIN public.vk_employers e ON e.id = jr.vk_employer_id
    WHERE e.owner_user_id = (SELECT auth.uid()) AND e.status = 'approved'
  ));

-- vk_opportunities (nincs DELETE – a lezárás státuszváltás)
DROP POLICY IF EXISTS "vk_opp_public_select_active" ON public.vk_opportunities;
CREATE POLICY "vk_opp_public_select_active"
  ON public.vk_opportunities FOR SELECT
  USING (
    status = 'active'
    AND (vk_employer_id IS NULL OR public.vk_employer_is_public(vk_employer_id))
  );

DROP POLICY IF EXISTS "vk_opp_vk_owner_select" ON public.vk_opportunities;
CREATE POLICY "vk_opp_vk_owner_select"
  ON public.vk_opportunities FOR SELECT TO authenticated
  USING (vk_employer_id IN (
    SELECT e.id FROM public.vk_employers e WHERE e.owner_user_id = (SELECT auth.uid())
  ));

DROP POLICY IF EXISTS "vk_opp_vk_approved_insert" ON public.vk_opportunities;
CREATE POLICY "vk_opp_vk_approved_insert"
  ON public.vk_opportunities FOR INSERT TO authenticated
  WITH CHECK (employer_id IS NULL AND vk_employer_id IN (
    SELECT e.id FROM public.vk_employers e
    WHERE e.owner_user_id = (SELECT auth.uid()) AND e.status = 'approved'
  ));

DROP POLICY IF EXISTS "vk_opp_vk_approved_update" ON public.vk_opportunities;
CREATE POLICY "vk_opp_vk_approved_update"
  ON public.vk_opportunities FOR UPDATE TO authenticated
  USING (vk_employer_id IN (
    SELECT e.id FROM public.vk_employers e
    WHERE e.owner_user_id = (SELECT auth.uid()) AND e.status = 'approved'
  ))
  WITH CHECK (employer_id IS NULL AND vk_employer_id IN (
    SELECT e.id FROM public.vk_employers e
    WHERE e.owner_user_id = (SELECT auth.uid()) AND e.status = 'approved'
  ));

-- ─────────────────────────────────────────────────────────────────────────────
-- 8. Publikus nézet: csak jóváhagyott (vagy régi, vk_employer_id nélküli)
--    munkáltató aktív munkakörének értékei. Oszlopkészlet változatlan.
-- ─────────────────────────────────────────────────────────────────────────────

CREATE OR REPLACE VIEW public.vk_public_job_role_env_values AS
SELECT
  jrev.id,
  jrev.job_role_id,
  jrev.sub_dimension_code,
  jrev.ordinal_value,
  jrev.categorical_value,
  jrev.boolean_value,
  jrev.frequency_value,
  jrev.data_source,
  jrev.public_context_note,
  jrev.last_reviewed_at,
  jrev.created_at,
  jrev.updated_at
  -- employer_note szándékosan kimarad
FROM public.job_role_env_values jrev
JOIN public.vk_job_roles jr ON jr.id = jrev.job_role_id
WHERE jr.status = 'active'
  AND (jr.expires_at IS NULL OR jr.expires_at > now())
  AND (jr.vk_employer_id IS NULL OR public.vk_employer_is_public(jr.vk_employer_id));
-- <<<<< supabase/migrations/20261212000000_vedett_karrier_vk_employers.sql

-- >>>>> supabase/migrations/20261212000100_vedett_karrier_env_note_privacy_vk_owner.sql (sha256 3a850a029c91acc73d1ddc7ff8d34572f0fa0e710d09ad5da6e5d44018ef64b4)
-- ============================================================================
-- Védett Karrier – F1.1: employer_note védelme a vk_employers tulajdonmodellben
-- Dátum: 2026-12-11 (verzió átszámozva 2026-12-12: a biztonsági hotfix után fut)
--
-- Viszony a hotfixhez: a 20261211000050 (hotfix) már bevezeti az oszlopszintű
-- jogosultságot és a vk_get_own_job_role_env_notes() függvényt a RÉGI tulajdonmodellel.
-- Ez a migráció az oszlopjogot idempotensen újra érvényesíti (hotfix nélkül is
-- biztonságos), és a függvényt azonos szignatúrával a vk_employers-alapú tulajdonra cseréli.
--
-- Hiba: a job_role_env_values "public_read_active" policy SORT szűr, oszlopot nem,
-- ezért aktív munkakör belső munkáltatói megjegyzése (employer_note) közvetlen
-- táblaolvasással (PostgREST select=*) bármely anon/authenticated hívónak látszott.
-- A vk_public_job_role_env_values nézet helyesen kihagyta, de a tábla nem.
--
-- Javítás (oszlopszintű jogosultság, adatmódosítás nélkül):
--   • anon/authenticated/PUBLIC: táblaszintű SELECT visszavonva, SELECT csak az
--     employer_note KIVÉTELÉVEL minden oszlopra (dinamikusan, a tényleges sémából).
--   • INSERT/UPDATE/DELETE jogok változatlanok (RLS továbbra is szabályoz).
--   • A munkáltató saját megjegyzését a vk_get_own_job_role_env_notes() RPC-vel
--     olvashatja: csak a saját (vk_employers-tulajdonú) munkakörére, bármely státuszban.
--   • service_role változatlan.
--
-- Visszaállítás: GRANT SELECT ON public.job_role_env_values TO anon, authenticated;
--                DROP FUNCTION public.vk_get_own_job_role_env_notes(uuid);
-- ============================================================================

REVOKE SELECT ON public.job_role_env_values FROM PUBLIC, anon, authenticated;

DO $$
DECLARE
  v_cols text;
BEGIN
  SELECT string_agg(quote_ident(column_name), ', ' ORDER BY ordinal_position)
    INTO v_cols
    FROM information_schema.columns
   WHERE table_schema = 'public'
     AND table_name = 'job_role_env_values'
     AND column_name <> 'employer_note';
  IF v_cols IS NULL THEN
    RAISE EXCEPTION 'job_role_env_values columns not found';
  END IF;
  -- Oszlopszintű REVOKE is: ha korábban oszlopra adott jog lett volna.
  REVOKE SELECT (employer_note) ON public.job_role_env_values FROM PUBLIC, anon, authenticated;
  EXECUTE format('GRANT SELECT (%s) ON public.job_role_env_values TO anon, authenticated', v_cols);
END $$;

GRANT SELECT ON public.job_role_env_values TO service_role;

-- A munkáltató saját belső megjegyzései (csak a saját munkakörére).
CREATE OR REPLACE FUNCTION public.vk_get_own_job_role_env_notes(p_job_role_id uuid)
RETURNS TABLE (sub_dimension_code text, employer_note text)
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
  SELECT v.sub_dimension_code, v.employer_note
    FROM public.job_role_env_values v
    JOIN public.vk_job_roles jr ON jr.id = v.job_role_id
    JOIN public.vk_employers e  ON e.id = jr.vk_employer_id
   WHERE v.job_role_id = p_job_role_id
     AND e.owner_user_id = auth.uid()
     AND auth.uid() IS NOT NULL;
$$;

REVOKE ALL ON FUNCTION public.vk_get_own_job_role_env_notes(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.vk_get_own_job_role_env_notes(uuid) TO authenticated, service_role;

COMMENT ON COLUMN public.job_role_env_values.employer_note IS
  'Belső munkáltatói megjegyzés. Nem publikus: anon/authenticated nem olvashatja (oszlopjog); a tulajdonos a vk_get_own_job_role_env_notes() RPC-vel éri el.';
-- <<<<< supabase/migrations/20261212000100_vedett_karrier_env_note_privacy_vk_owner.sql

-- >>>>> supabase/migrations/20261212000200_vedett_karrier_vk_employers_cutover.sql (sha256 3e8ca050d717db7a018760ed989d27bb1bc3330dec02ba1cc4b91a3d79f96659)
-- ============================================================================
-- Védett Karrier – F1.2: végleges leválasztás a régi `employers` táblától
-- Dátum: 2026-12-11 · Előfeltétel: 20261212000000_vedett_karrier_vk_employers.sql
--
-- Tulajdonosi döntés (2026-12-11): a régi munkáltatóhoz kötött meglévő VK-sor(ok)
-- ARCHIVÁLÁSA, törlés és adatátvitel nélkül (B változat).
--
-- Mit csinál:
--   1. Archiválási metaadat-oszlopok (additív) a visszaállíthatósághoz.
--   2. Minden vk_employer_id nélküli (régi kötésű) sor archiválása:
--        vk_job_roles → 'archived', vk_opportunities → 'closed',
--        vk_employer_workplaces → is_active = false; az előző állapot mentve.
--      Sor, kapcsolódó környezeti érték vagy kompatibilitási eredmény NEM törlődik.
--   3. Kaszkádvédelem: a régi employer_id FK ON DELETE CASCADE → ON DELETE SET NULL,
--      így egy régi munkáltató törlése sem törli az archivált sorokat.
--   4. Tulajdonosi CHECK: új sor csak vk_employer_id-vel; a régi, archivált sorok
--      tulajdonos nélkül is megmaradhatnak.
--   5. A régi employers-alapú RLS-policyk eltávolítása (nincs kerülőút).
--   6. Publikus olvasás csak vk_employers-tulajdonú, jóváhagyott munkáltatónál.
--   7. Az archivált régi sorok befagyasztása (anon/authenticated nem módosíthatja).
--
-- Nem csinál: táblát/oszlopot/sort nem töröl; régi adatot nem másol; a régi
-- employer_id oszlop és FK megmarad (a régi rendszer kivezetésekor dönthető el).
-- Visszaállítás: supabase/deferred_migrations/ROLLBACK_20261212000200_vedett_karrier_vk_employers_cutover.sql
--
-- Telepítés: a 20261212000000 migrációval EGY lépésben (azonos karbantartási
-- ablakban), hogy ne legyen átmeneti állapot a két rendszer között.
-- ============================================================================

-- ─────────────────────────────────────────────────────────────────────────────
-- 1. Archiválási metaadat (additív)
-- ─────────────────────────────────────────────────────────────────────────────
ALTER TABLE public.vk_job_roles
  ADD COLUMN IF NOT EXISTS legacy_archived_at          timestamptz,
  ADD COLUMN IF NOT EXISTS legacy_archived_from_status text;
ALTER TABLE public.vk_opportunities
  ADD COLUMN IF NOT EXISTS legacy_archived_at          timestamptz,
  ADD COLUMN IF NOT EXISTS legacy_archived_from_status text;
ALTER TABLE public.vk_employer_workplaces
  ADD COLUMN IF NOT EXISTS legacy_archived_at             timestamptz,
  ADD COLUMN IF NOT EXISTS legacy_archived_from_is_active boolean;

COMMENT ON COLUMN public.vk_job_roles.legacy_archived_at IS
  'F1.2: a régi employers-kötésű sor archiválásának ideje (NULL = nem régi sor). Visszaállításhoz: legacy_archived_from_status.';

-- ─────────────────────────────────────────────────────────────────────────────
-- 2. Régi kötésű sorok archiválása (idempotens; törlés nélkül)
-- ─────────────────────────────────────────────────────────────────────────────
UPDATE public.vk_opportunities
   SET legacy_archived_from_status = status,
       legacy_archived_at          = now(),
       status                      = 'closed'
 WHERE vk_employer_id IS NULL
   AND legacy_archived_at IS NULL;

UPDATE public.vk_job_roles
   SET legacy_archived_from_status = status,
       legacy_archived_at          = now(),
       status                      = 'archived'
 WHERE vk_employer_id IS NULL
   AND legacy_archived_at IS NULL;

UPDATE public.vk_employer_workplaces
   SET legacy_archived_from_is_active = is_active,
       legacy_archived_at             = now(),
       is_active                      = false
 WHERE vk_employer_id IS NULL
   AND legacy_archived_at IS NULL;

-- ─────────────────────────────────────────────────────────────────────────────
-- 3. Kaszkádvédelem: régi employer_id FK → ON DELETE SET NULL
-- ─────────────────────────────────────────────────────────────────────────────
DO $$
DECLARE
  r record;
BEGIN
  FOR r IN
    SELECT c.conrelid::regclass AS tbl, c.conname
      FROM pg_constraint c
      JOIN pg_attribute a ON a.attrelid = c.conrelid AND a.attnum = ANY (c.conkey)
     WHERE c.contype = 'f'
       AND c.confrelid = 'public.employers'::regclass
       AND a.attname = 'employer_id'
       AND c.conrelid IN ('public.vk_employer_workplaces'::regclass,
                          'public.vk_job_roles'::regclass,
                          'public.vk_opportunities'::regclass)
  LOOP
    EXECUTE format('ALTER TABLE %s DROP CONSTRAINT %I', r.tbl, r.conname);
    EXECUTE format('ALTER TABLE %s ADD CONSTRAINT %I FOREIGN KEY (employer_id) REFERENCES public.employers(id) ON DELETE SET NULL',
                   r.tbl, r.conname);
  END LOOP;
END $$;

-- ─────────────────────────────────────────────────────────────────────────────
-- 4. Tulajdonosi CHECK: új sor csak vk_employers-tulajdonnal
-- ─────────────────────────────────────────────────────────────────────────────
ALTER TABLE public.vk_employer_workplaces DROP CONSTRAINT IF EXISTS ck_vk_workplace_has_owner;
ALTER TABLE public.vk_employer_workplaces ADD CONSTRAINT ck_vk_workplace_has_owner
  CHECK (vk_employer_id IS NOT NULL OR legacy_archived_at IS NOT NULL);
ALTER TABLE public.vk_job_roles DROP CONSTRAINT IF EXISTS ck_vk_job_role_has_owner;
ALTER TABLE public.vk_job_roles ADD CONSTRAINT ck_vk_job_role_has_owner
  CHECK (vk_employer_id IS NOT NULL OR (legacy_archived_at IS NOT NULL AND status = 'archived'));
ALTER TABLE public.vk_opportunities DROP CONSTRAINT IF EXISTS ck_vk_opportunity_has_owner;
ALTER TABLE public.vk_opportunities ADD CONSTRAINT ck_vk_opportunity_has_owner
  CHECK (vk_employer_id IS NOT NULL OR (legacy_archived_at IS NOT NULL AND status = 'closed'));

-- ─────────────────────────────────────────────────────────────────────────────
-- 5. Régi employers-alapú policyk eltávolítása (a régi táblák és adatok maradnak)
-- ─────────────────────────────────────────────────────────────────────────────
DROP POLICY IF EXISTS "vk_employer_workplaces: employer_read_own"  ON public.vk_employer_workplaces;
DROP POLICY IF EXISTS "vk_employer_workplaces: employer_write_own" ON public.vk_employer_workplaces;
DROP POLICY IF EXISTS "vk_job_roles: employer_read_own"            ON public.vk_job_roles;
DROP POLICY IF EXISTS "vk_job_roles: employer_write_own"           ON public.vk_job_roles;
DROP POLICY IF EXISTS "job_role_env_values: employer_read_own"     ON public.job_role_env_values;
DROP POLICY IF EXISTS "job_role_env_values: employer_write_own"    ON public.job_role_env_values;
DROP POLICY IF EXISTS "vk_opp_employer_own_select"                 ON public.vk_opportunities;
DROP POLICY IF EXISTS "vk_opp_employer_own_insert"                 ON public.vk_opportunities;
DROP POLICY IF EXISTS "vk_opp_employer_own_update"                 ON public.vk_opportunities;

-- Biztosíték: egyetlen VK-tábla policyja sem hivatkozhat a régi employers táblára.
DO $$
BEGIN
  IF EXISTS (
    SELECT 1 FROM pg_policies
     WHERE schemaname = 'public'
       AND tablename IN ('vk_employer_workplaces', 'vk_job_roles', 'vk_opportunities', 'job_role_env_values')
       AND (coalesce(qual, '') ~* '\memployers\M' OR coalesce(with_check, '') ~* '\memployers\M')
       AND (coalesce(qual, '') || coalesce(with_check, '')) !~* 'vk_employers'
  ) THEN
    RAISE EXCEPTION 'cutover: a legacy employers-based VK policy still exists';
  END IF;
END $$;

-- ─────────────────────────────────────────────────────────────────────────────
-- 6. Publikus olvasás csak vk_employers-tulajdonú, jóváhagyott munkáltatónál
-- ─────────────────────────────────────────────────────────────────────────────
DROP POLICY IF EXISTS "vk_job_roles: public_read_active" ON public.vk_job_roles;
CREATE POLICY "vk_job_roles: public_read_active"
  ON public.vk_job_roles FOR SELECT
  USING (
    status = 'active'
    AND (expires_at IS NULL OR expires_at > now())
    AND vk_employer_id IS NOT NULL
    AND public.vk_employer_is_public(vk_employer_id)
  );

DROP POLICY IF EXISTS "job_role_env_values: public_read_active" ON public.job_role_env_values;
CREATE POLICY "job_role_env_values: public_read_active"
  ON public.job_role_env_values FOR SELECT
  USING (
    job_role_id IN (
      SELECT jr.id FROM public.vk_job_roles jr
       WHERE jr.status = 'active'
         AND (jr.expires_at IS NULL OR jr.expires_at > now())
         AND jr.vk_employer_id IS NOT NULL
         AND public.vk_employer_is_public(jr.vk_employer_id)
    )
  );

DROP POLICY IF EXISTS "vk_opp_public_select_active" ON public.vk_opportunities;
CREATE POLICY "vk_opp_public_select_active"
  ON public.vk_opportunities FOR SELECT
  USING (
    status = 'active'
    AND vk_employer_id IS NOT NULL
    AND public.vk_employer_is_public(vk_employer_id)
  );

CREATE OR REPLACE VIEW public.vk_public_job_role_env_values AS
SELECT
  jrev.id,
  jrev.job_role_id,
  jrev.sub_dimension_code,
  jrev.ordinal_value,
  jrev.categorical_value,
  jrev.boolean_value,
  jrev.frequency_value,
  jrev.data_source,
  jrev.public_context_note,
  jrev.last_reviewed_at,
  jrev.created_at,
  jrev.updated_at
  -- employer_note szándékosan kimarad
FROM public.job_role_env_values jrev
JOIN public.vk_job_roles jr ON jr.id = jrev.job_role_id
WHERE jr.status = 'active'
  AND (jr.expires_at IS NULL OR jr.expires_at > now())
  AND jr.vk_employer_id IS NOT NULL
  AND public.vk_employer_is_public(jr.vk_employer_id);

-- ─────────────────────────────────────────────────────────────────────────────
-- 7. Archivált régi sorok és archiválási mezők védelme
--    anon/authenticated: régi kötés (employer_id) nem adható meg, archiválási mező
--    nem írható, archivált régi sor nem módosítható.
-- ─────────────────────────────────────────────────────────────────────────────
CREATE OR REPLACE FUNCTION public.vk_legacy_archive_guard()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = public, pg_temp
AS $$
BEGIN
  IF current_user NOT IN ('anon', 'authenticated') THEN
    RETURN NEW;
  END IF;
  IF TG_OP = 'INSERT' THEN
    IF NEW.employer_id IS NOT NULL OR NEW.legacy_archived_at IS NOT NULL THEN
      RAISE EXCEPTION 'legacy employer binding is closed' USING ERRCODE = '42501';
    END IF;
    RETURN NEW;
  END IF;
  IF OLD.legacy_archived_at IS NOT NULL
     OR NEW.employer_id IS DISTINCT FROM OLD.employer_id
     OR NEW.legacy_archived_at IS DISTINCT FROM OLD.legacy_archived_at THEN
    RAISE EXCEPTION 'archived legacy rows and legacy fields are read-only' USING ERRCODE = '42501';
  END IF;
  RETURN NEW;
END;
$$;
REVOKE ALL ON FUNCTION public.vk_legacy_archive_guard() FROM PUBLIC, anon, authenticated;

DROP TRIGGER IF EXISTS trg_vk_job_roles_legacy_archive_guard ON public.vk_job_roles;
CREATE TRIGGER trg_vk_job_roles_legacy_archive_guard
  BEFORE INSERT OR UPDATE ON public.vk_job_roles
  FOR EACH ROW EXECUTE FUNCTION public.vk_legacy_archive_guard();
DROP TRIGGER IF EXISTS trg_vk_opportunities_legacy_archive_guard ON public.vk_opportunities;
CREATE TRIGGER trg_vk_opportunities_legacy_archive_guard
  BEFORE INSERT OR UPDATE ON public.vk_opportunities
  FOR EACH ROW EXECUTE FUNCTION public.vk_legacy_archive_guard();
DROP TRIGGER IF EXISTS trg_vk_workplaces_legacy_archive_guard ON public.vk_employer_workplaces;
CREATE TRIGGER trg_vk_workplaces_legacy_archive_guard
  BEFORE INSERT OR UPDATE ON public.vk_employer_workplaces
  FOR EACH ROW EXECUTE FUNCTION public.vk_legacy_archive_guard();

-- Utóellenőrzés: nincs aktív, régi kötésű sor.
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM public.vk_job_roles WHERE vk_employer_id IS NULL AND status <> 'archived')
     OR EXISTS (SELECT 1 FROM public.vk_opportunities WHERE vk_employer_id IS NULL AND status <> 'closed')
     OR EXISTS (SELECT 1 FROM public.vk_employer_workplaces WHERE vk_employer_id IS NULL AND is_active) THEN
    RAISE EXCEPTION 'cutover: active legacy-bound rows remain';
  END IF;
END $$;
-- <<<<< supabase/migrations/20261212000200_vedett_karrier_vk_employers_cutover.sql

-- Utóellenőrzés
DO $post$
BEGIN
  IF to_regclass('public.vk_employers') IS NULL OR to_regclass('public.vk_employer_status_events') IS NULL THEN
    RAISE EXCEPTION 'postcheck: vk_employers objects missing';
  END IF;
  IF EXISTS (SELECT 1 FROM pg_policies WHERE schemaname = 'public'
              AND tablename IN ('vk_employer_workplaces','vk_job_roles','vk_opportunities','job_role_env_values')
              AND (coalesce(qual,'') || coalesce(with_check,'')) ~* '\memployers\M') THEN
    RAISE EXCEPTION 'postcheck: legacy employers-based VK policy remains';
  END IF;
  IF has_column_privilege('anon', 'public.job_role_env_values', 'employer_note', 'SELECT') THEN
    RAISE EXCEPTION 'postcheck: employer_note readable by anon';
  END IF;
END
$post$;

-- Migrációs napló (ha a Supabase CLI napló létezik), hogy a CLI ne alkalmazza újra
DO $hist$
BEGIN
  IF to_regclass('supabase_migrations.schema_migrations') IS NOT NULL THEN
    INSERT INTO supabase_migrations.schema_migrations(version, name) VALUES ('20261212000000', 'vedett_karrier_vk_employers') ON CONFLICT (version) DO NOTHING;
    INSERT INTO supabase_migrations.schema_migrations(version, name) VALUES ('20261212000100', 'vedett_karrier_env_note_privacy_vk_owner') ON CONFLICT (version) DO NOTHING;
    INSERT INTO supabase_migrations.schema_migrations(version, name) VALUES ('20261212000200', 'vedett_karrier_vk_employers_cutover') ON CONFLICT (version) DO NOTHING;
  END IF;
END
$hist$;

COMMIT;
