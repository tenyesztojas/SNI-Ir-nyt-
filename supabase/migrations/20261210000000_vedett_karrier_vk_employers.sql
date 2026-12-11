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
