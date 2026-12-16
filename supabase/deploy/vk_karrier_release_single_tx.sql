-- ============================================================================
-- GENERÁLT FÁJL – ne szerkeszd kézzel. Forrás: scripts/vk-release/build-karrier-single-tx.mjs
-- Védett Karrier release: F1 → F2 → F4 → F5 → napló → HMAC-kulcs → utóellenőrzés, EGYETLEN tranzakcióban.
-- A hotfixet (20261211*) NEM futtatja újra: az F1 törzs előfeltételként ellenőrzi.
--   supabase/deploy/vedett_karrier_f1_atomic.sql  sha256=6722f82d45778f7db52378d4521ae568cc76dfbdcbb3fb84cc0cfd58fcf5139f
--   supabase/migrations/20261213000000_vedettmunka_legacy_access_lockdown.sql  sha256=840176fc9184ad0f9caaf4a54ff9e491af81fcb0acdf2196dc888c2ae55aa134
--   supabase/migrations/20261214000000_vedett_karrier_reference_provenance.sql  sha256=8f17514af686f2ba7f49d49a456b4d8e327b890a00241f84be6ffceba802dd97
--   supabase/migrations/20261215000000_vedett_karrier_legal_consent.sql  sha256=d9cedecfd119bf4905c4c92d3c7c174d4b12caa1288fefa78e73894240d2d604
--   supabase/deploy/vk_hmac_key_provision.sql  sha256=4325c1dc058ec2be2065f17a5b4df983f4c98a8ee5cf001a316286489cabfea6
-- ============================================================================
\set ON_ERROR_STOP 1
BEGIN;
-- >>>>> supabase/deploy/vedett_karrier_f1_atomic.sql (törzs)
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



-- >>>>> supabase/migrations/20261213000000_vedettmunka_legacy_access_lockdown.sql
-- ============================================================================
-- F2 – A régi VédettMunka közvetlen API-hozzáférésének lezárása (fail-closed)
--
-- A régi VédettMunka megszűnt (lib/vedettmunka/closure.ts). Ez a migráció a közvetlen PostgREST-hozzáférést
-- is lezárja: az anon és az authenticated szerepkör a régi táblákon semmilyen jogot nem kap (olvasás, írás,
-- törlés). Az adatok, táblák, RLS-szabályok és a hotfix triggerei változatlanul megmaradnak; a service_role
-- (adminisztratív adatvédelmi kérelmek, export, törlés) és az FK-kaszkádok (fióktörlés) működnek.
-- Idempotens; a nem létező táblákat kihagyja. Visszaállítás:
-- supabase/deferred_migrations/ROLLBACK_20261213000000_vedettmunka_legacy_access_lockdown.sql
-- ============================================================================
DO $$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['employers','job_posts','job_alerts','job_applications_log','job_reports',
                           'vm_admin_audit_log','vm_consent_log','vm_job_attributes','vm_job_attribute_values',
                           'vm_work_profiles'] LOOP
    IF to_regclass('public.' || t) IS NOT NULL THEN
      EXECUTE format('REVOKE ALL ON TABLE public.%I FROM PUBLIC, anon, authenticated', t);
      EXECUTE format('COMMENT ON TABLE public.%I IS %L', t,
        'Régi VédettMunka – megszűnt, csak megőrzött adat (F2, 20261213000000). Kliens-hozzáférés nincs.');
    END IF;
  END LOOP;
END $$;


-- >>>>> supabase/migrations/20261214000000_vedett_karrier_reference_provenance.sql
-- ============================================================================
-- F3/F4 – Referenciaadatok forráskövetése (csak bővítő, visszafelé kompatibilis)
-- Importszerződés: docs/vedett-karrier/f3/REFERENCE_IMPORT_CONTRACT.md, reference-import.schema.json
-- Nem töröl és nem módosít meglévő adatot; a meglévő RLS (publikus olvasás, service_role írás) változatlan.
-- ============================================================================
ALTER TABLE public.skills ADD COLUMN IF NOT EXISTS description_hu text;

ALTER TABLE public.job_family_skills
  ADD COLUMN IF NOT EXISTS provenance        jsonb,
  ADD COLUMN IF NOT EXISTS validation_status text NOT NULL DEFAULT 'unvalidated',
  ADD COLUMN IF NOT EXISTS dataset_id        text,
  ADD COLUMN IF NOT EXISTS dataset_version   text;
DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'job_family_skills_validation_status_check') THEN
    ALTER TABLE public.job_family_skills ADD CONSTRAINT job_family_skills_validation_status_check
      CHECK (validation_status IN ('unvalidated', 'internally_reviewed', 'expert_validated', 'rejected'));
  END IF;
END $$;

-- A környezeti profil forrásadatai entry-szinten a profile_entries jsonb-ben vannak; itt csak a készlet.
ALTER TABLE public.job_family_env_profile
  ADD COLUMN IF NOT EXISTS dataset_id      text,
  ADD COLUMN IF NOT EXISTS dataset_version text;

-- Importnapló (ki, mit, melyik fájlból) – csak service_role éri el.
CREATE TABLE IF NOT EXISTS public.vk_reference_import_log (
  id              uuid        PRIMARY KEY DEFAULT gen_random_uuid(),
  dataset_id      text        NOT NULL,
  dataset_version text        NOT NULL,
  file_sha256     text        NOT NULL,
  methodology_ref text,
  sources         jsonb       NOT NULL,
  counts          jsonb       NOT NULL,
  imported_at     timestamptz NOT NULL DEFAULT now(),
  UNIQUE (dataset_id, dataset_version, file_sha256)
);
ALTER TABLE public.vk_reference_import_log ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE public.vk_reference_import_log FROM PUBLIC, anon, authenticated;


-- >>>>> supabase/migrations/20261215000000_vedett_karrier_legal_consent.sql
-- ============================================================================
-- F5 – Védett Karrier jogi verziók, append-only eseménynapló, hozzájárulási kapu (additív)
--
-- Tervezet dokumentumok (VK-ASZF-1.0, VK-PRIV-1.0) – NEM hatályosak (status = 'draft').
-- - vk_legal_documents: verzió + sha256; csak olvasható.
-- - vk_legal_events: append-only (nincs UPDATE/DELETE kliensről; trigger tiltja), szerveroldali idő,
--   csak a hitelesített saját felhasználó írhat, kizárólag RPC-n; szabad szöveg/érzékeny tartalom nincs.
--   Fióktörléskor user_id → NULL, a minimális bizonyíték (subject_ref = a felhasználó azonosítójának
--   sha256-ja, esemény, verzió, idő) elkülönítve megmarad (megőrzés: 05 nyilvántartás).
-- - vk_consent_state: felhasználónkénti állapot; sorzárral véd a visszavonás közbeni versenyhelyzet ellen.
-- - RESTRICTIVE RLS: személyre szabott VK-táblák csak érvényes hozzájárulással olvashatók/írhatók.
-- - Visszavonás: egy tranzakcióban esemény + az összes személyre szabott VK-adat törlése.
-- - Megosztás: 7 napos szerveroldali lejárat, külön hozzájárulás, csak tokennel olvasható RPC;
--   a korábbi, token nélkül listázható publikus policy megszűnik; lejárat nélküli régi token fail-closed.
-- - Megőrzési cleanup: csak service_role, dry-run alapértelmezés.
-- ============================================================================

-- 0) Adatbázis-szintű funkciókapcsolók (alapértelmezés: ZÁRT). Csak service_role/postgres állíthatja.
--    Productionben a jogi jóváhagyás, DPIA és szakmai validáció nélkül zárva marad; a helyi tesztkörnyezet nyitja.
CREATE TABLE IF NOT EXISTS public.vk_settings (
  key        text PRIMARY KEY CHECK (key IN ('personal_features_enabled', 'employer_registration_enabled')),
  enabled    boolean NOT NULL DEFAULT false,
  updated_at timestamptz NOT NULL DEFAULT now()
);
ALTER TABLE public.vk_settings ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.vk_settings FROM PUBLIC, anon, authenticated;
CREATE OR REPLACE FUNCTION public.vk_setting_enabled(p_key text) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public, pg_temp AS $$
  SELECT coalesce((SELECT enabled FROM vk_settings WHERE key = p_key), false)
$$;
REVOKE ALL ON FUNCTION public.vk_setting_enabled(text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.vk_setting_enabled(text) TO anon, authenticated, service_role;

-- Új munkáltatói regisztráció közvetlen API-val sem lehetséges, amíg a kapcsoló zárt.
DROP POLICY IF EXISTS vk_employers_registration_gate ON public.vk_employers;
CREATE POLICY vk_employers_registration_gate ON public.vk_employers AS RESTRICTIVE FOR INSERT TO anon, authenticated
  WITH CHECK (public.vk_setting_enabled('employer_registration_enabled'));

-- 0b) Álnevesítés: HMAC-SHA256 verziózott titkos kulccsal (Supabase Vault: vault.decrypted_secrets,
--     név: vk_legal_hmac_v<N>). Ez álnevesítés, NEM anonimizálás. Hiányzó kulcsnál a jogi esemény NEM
--     rögzíthető (fail-closed, hash-alapú tartalék nincs). Új kulcsverzió csak az új eseményekre vonatkozik;
--     a meglévő bizonyítékokat nem írjuk át (a subject_ref előtagja rögzíti a verziót).
CREATE OR REPLACE FUNCTION public.vk__hmac_key(p_version int DEFAULT NULL, OUT version int, OUT key text)
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public, pg_temp AS $$
BEGIN
  SELECT substring(s.name from '^vk_legal_hmac_v([0-9]+)$')::int, s.decrypted_secret INTO version, key
    FROM vault.decrypted_secrets s
   WHERE s.name ~ '^vk_legal_hmac_v[0-9]+$'
     AND (p_version IS NULL OR substring(s.name from '^vk_legal_hmac_v([0-9]+)$')::int = p_version)
   ORDER BY substring(s.name from '^vk_legal_hmac_v([0-9]+)$')::int DESC LIMIT 1;
  IF key IS NULL OR length(key) < 32 THEN
    RAISE EXCEPTION 'vk_legal_hmac_key_missing' USING ERRCODE = '55000';
  END IF;
END $$;

CREATE OR REPLACE FUNCTION public.vk__subject_ref(p_user uuid, p_version int DEFAULT NULL) RETURNS text
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE k record;
BEGIN
  SELECT * INTO k FROM vk__hmac_key(p_version);
  RETURN 'hmac-v' || k.version || ':' || encode(extensions.hmac(p_user::text, k.key, 'sha256'), 'hex');
END $$;

-- Adatvédelmi megkereséshez (service_role): egy felhasználó lehetséges álnevei minden kulcsverzióval.
CREATE OR REPLACE FUNCTION public.vk_legal_subject_refs(p_user uuid) RETURNS SETOF text
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE v int;
BEGIN
  FOR v IN SELECT substring(name from '^vk_legal_hmac_v([0-9]+)$')::int FROM vault.decrypted_secrets
            WHERE name ~ '^vk_legal_hmac_v[0-9]+$' LOOP
    RETURN NEXT vk__subject_ref(p_user, v);
  END LOOP;
END $$;
REVOKE ALL ON FUNCTION public.vk__hmac_key(int), public.vk__subject_ref(uuid, int), public.vk_legal_subject_refs(uuid)
  FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.vk_legal_subject_refs(uuid) TO service_role;

-- 1) Dokumentumverziók
CREATE TABLE IF NOT EXISTS public.vk_legal_documents (
  code        text NOT NULL,
  version     text NOT NULL,
  sha256      text NOT NULL,
  title_hu    text NOT NULL,
  status      text NOT NULL DEFAULT 'draft' CHECK (status IN ('draft', 'active', 'archived')),
  effective_at timestamptz,
  created_at  timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (code, version)
);
ALTER TABLE public.vk_legal_documents ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS vk_legal_documents_read ON public.vk_legal_documents;
CREATE POLICY vk_legal_documents_read ON public.vk_legal_documents FOR SELECT USING (true);
REVOKE INSERT, UPDATE, DELETE ON public.vk_legal_documents FROM PUBLIC, anon, authenticated;
INSERT INTO public.vk_legal_documents (code, version, sha256, title_hu) VALUES
  ('VK-ASZF', '1.0', '296a86cff97f972f732d4a371d5938b28145af203664ba7a53b6a6eb79e7a54b', 'Védett Karrier – ÁSZF-kiegészítés (tervezet)'),
  ('VK-PRIV', '1.0', '8b283432dc8e4833753317ba7462c1d247c25c11b25fb12ffc465871b6e8f949', 'Védett Karrier – adatkezelési tájékoztató kiegészítése (tervezet)')
ON CONFLICT (code, version) DO NOTHING;

-- Aktuális verzió: a legutóbb létrehozott nem archivált (tervezet is, helyi/teszt használatra).
CREATE OR REPLACE FUNCTION public.vk_current_legal_version(p_code text) RETURNS text
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public, pg_temp AS $$
  SELECT version FROM public.vk_legal_documents WHERE code = p_code AND status <> 'archived'
  ORDER BY created_at DESC, version DESC LIMIT 1
$$;

-- 2) Eseménynapló (append-only)
CREATE TABLE IF NOT EXISTS public.vk_legal_events (
  id            bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  user_id       uuid REFERENCES auth.users(id) ON DELETE SET NULL,
  subject_ref   text NOT NULL,
  event_type    text NOT NULL CHECK (event_type IN (
                  'terms_accepted', 'privacy_acknowledged', 'age_18_confirmed',
                  'personalization_consent_given', 'personalization_consent_withdrawn',
                  'share_consent_given', 'share_revoked', 'employer_terms_accepted')),
  document_code text,
  document_version text,
  document_sha256 text,
  created_at    timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS vk_legal_events_user_idx ON public.vk_legal_events (user_id, event_type, created_at DESC);
ALTER TABLE public.vk_legal_events ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS vk_legal_events_own_read ON public.vk_legal_events;
CREATE POLICY vk_legal_events_own_read ON public.vk_legal_events FOR SELECT TO authenticated USING (user_id = auth.uid());
REVOKE INSERT, UPDATE, DELETE, TRUNCATE ON public.vk_legal_events FROM PUBLIC, anon, authenticated;

CREATE OR REPLACE FUNCTION public.vk_legal_events_append_only() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  -- Kivételek: fióktörlés FK-kaszkádja (csak user_id → NULL) és az ellenőrzött megőrzési törlés.
  IF TG_OP = 'UPDATE' AND NEW.user_id IS NULL AND OLD.user_id IS NOT NULL
     AND (NEW.id, NEW.subject_ref, NEW.event_type, NEW.document_code, NEW.document_version, NEW.document_sha256, NEW.created_at)
       IS NOT DISTINCT FROM (OLD.id, OLD.subject_ref, OLD.event_type, OLD.document_code, OLD.document_version, OLD.document_sha256, OLD.created_at) THEN
    RETURN NEW;
  END IF;
  IF TG_OP = 'DELETE' AND current_setting('vk.retention_cleanup', true) = 'on' THEN RETURN OLD; END IF;
  RAISE EXCEPTION 'vk_legal_events is append-only' USING ERRCODE = '42501';
END $$;
DROP TRIGGER IF EXISTS trg_vk_legal_events_append_only ON public.vk_legal_events;
CREATE TRIGGER trg_vk_legal_events_append_only BEFORE UPDATE OR DELETE ON public.vk_legal_events
  FOR EACH ROW EXECUTE FUNCTION public.vk_legal_events_append_only();

-- 3) Hozzájárulási állapot (versenyhelyzet elleni sorzár)
CREATE TABLE IF NOT EXISTS public.vk_consent_state (
  user_id         uuid PRIMARY KEY REFERENCES auth.users(id) ON DELETE CASCADE,
  personalization boolean NOT NULL DEFAULT false,
  updated_at      timestamptz NOT NULL DEFAULT now()
);
ALTER TABLE public.vk_consent_state ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS vk_consent_state_own_read ON public.vk_consent_state;
CREATE POLICY vk_consent_state_own_read ON public.vk_consent_state FOR SELECT TO authenticated USING (user_id = auth.uid());
REVOKE INSERT, UPDATE, DELETE ON public.vk_consent_state FROM PUBLIC, anon, authenticated;

-- Belépési feltételek: az aktuális ÁSZF elfogadva, az aktuális tájékoztató megismerve, 18+ nyilatkozat.
-- Kliens-szerepkör csak a SAJÁT állapotát kérdezheti le (különben más felhasználóról is választ adna).
CREATE OR REPLACE FUNCTION public.vk__access_ok(p_user uuid) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public, pg_temp AS $$
  SELECT p_user IS NOT NULL
    AND EXISTS (SELECT 1 FROM vk_legal_events WHERE user_id = p_user AND event_type = 'terms_accepted'
                AND document_code = 'VK-ASZF' AND document_version = vk_current_legal_version('VK-ASZF'))
    AND EXISTS (SELECT 1 FROM vk_legal_events WHERE user_id = p_user AND event_type = 'privacy_acknowledged'
                AND document_code = 'VK-PRIV' AND document_version = vk_current_legal_version('VK-PRIV'))
    AND EXISTS (SELECT 1 FROM vk_legal_events WHERE user_id = p_user AND event_type = 'age_18_confirmed')
$$;

-- Személyre szabás: belépési feltételek + érvényes kifejezett hozzájárulás az aktuális tájékoztatóhoz.
-- A sorzár (FOR SHARE) miatt egy folyamatban lévő visszavonás után az írás elutasításra kerül.
CREATE OR REPLACE FUNCTION public.vk__personalization_ok(p_user uuid) RETURNS boolean
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE v boolean;
BEGIN
  IF p_user IS NULL OR NOT vk__access_ok(p_user) OR NOT vk_setting_enabled('personal_features_enabled') THEN RETURN false; END IF;
  SELECT personalization INTO v FROM vk_consent_state WHERE user_id = p_user FOR SHARE;
  IF NOT coalesce(v, false) THEN RETURN false; END IF;
  RETURN (SELECT event_type = 'personalization_consent_given' AND document_version = vk_current_legal_version('VK-PRIV')
          FROM vk_legal_events WHERE user_id = p_user
            AND event_type IN ('personalization_consent_given', 'personalization_consent_withdrawn')
          ORDER BY created_at DESC, id DESC LIMIT 1);
END $$;

-- Olvasási változat (sorzár nélkül): az olvasó (read-only) tranzakciókban is használható RLS USING-feltétel.
CREATE OR REPLACE FUNCTION public.vk__personalization_active(p_user uuid) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public, pg_temp AS $$
  SELECT p_user IS NOT NULL AND vk__access_ok(p_user) AND vk_setting_enabled('personal_features_enabled')
    AND coalesce((SELECT personalization FROM vk_consent_state WHERE user_id = p_user), false)
    AND coalesce((SELECT event_type = 'personalization_consent_given' AND document_version = vk_current_legal_version('VK-PRIV')
          FROM vk_legal_events WHERE user_id = p_user
            AND event_type IN ('personalization_consent_given', 'personalization_consent_withdrawn')
          ORDER BY created_at DESC, id DESC LIMIT 1), false)
$$;

-- Nyilvános burkolók: kliens-szerepkör (anon/authenticated) csak a SAJÁT állapotát kérdezheti le,
-- így a függvények nem szolgálnak orákulumként más felhasználók hozzájárulásáról (F6 biztonsági javítás).
CREATE OR REPLACE FUNCTION public.vk__caller_may_ask(p_user uuid) RETURNS boolean
LANGUAGE sql STABLE AS $$
  SELECT coalesce(current_setting('role', true), '') NOT IN ('anon', 'authenticated') OR p_user = auth.uid()
$$;
CREATE OR REPLACE FUNCTION public.vk_karrier_access_ok(p_user uuid) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public, pg_temp AS $$
  SELECT vk__caller_may_ask(p_user) AND vk__access_ok(p_user) $$;
CREATE OR REPLACE FUNCTION public.vk_personalization_active(p_user uuid) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public, pg_temp AS $$
  SELECT vk__caller_may_ask(p_user) AND vk__personalization_active(p_user) $$;
CREATE OR REPLACE FUNCTION public.vk_personalization_ok(p_user uuid) RETURNS boolean
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = public, pg_temp AS $$
BEGIN RETURN vk__caller_may_ask(p_user) AND vk__personalization_ok(p_user); END $$;
REVOKE ALL ON FUNCTION public.vk__access_ok(uuid), public.vk__personalization_active(uuid), public.vk__personalization_ok(uuid)
  FROM PUBLIC, anon, authenticated;

-- 4) Esemény rögzítése (csak a saját, hitelesített felhasználó; csak az aktuális verzió)
CREATE OR REPLACE FUNCTION public.vk_record_legal_event(p_event_type text) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE uid uuid := auth.uid(); doc text; ver text; sha text;
BEGIN
  IF uid IS NULL THEN RAISE EXCEPTION 'not_authenticated' USING ERRCODE = '42501'; END IF;
  doc := CASE p_event_type
           WHEN 'terms_accepted' THEN 'VK-ASZF' WHEN 'employer_terms_accepted' THEN 'VK-ASZF'
           WHEN 'privacy_acknowledged' THEN 'VK-PRIV' WHEN 'personalization_consent_given' THEN 'VK-PRIV'
           WHEN 'age_18_confirmed' THEN NULL
           ELSE 'invalid' END;
  IF doc = 'invalid' THEN RAISE EXCEPTION 'invalid_event_type' USING ERRCODE = '22023'; END IF;
  IF p_event_type = 'personalization_consent_given' AND (NOT vk__access_ok(uid) OR NOT vk_setting_enabled('personal_features_enabled')) THEN
    RAISE EXCEPTION 'karrier_terms_required' USING ERRCODE = '42501';
  END IF;
  IF doc IS NOT NULL THEN
    ver := vk_current_legal_version(doc);
    SELECT sha256 INTO sha FROM vk_legal_documents WHERE code = doc AND version = ver;
  END IF;
  INSERT INTO vk_legal_events (user_id, subject_ref, event_type, document_code, document_version, document_sha256)
  VALUES (uid, vk__subject_ref(uid), p_event_type, doc, ver, sha);
  IF p_event_type = 'personalization_consent_given' THEN
    INSERT INTO vk_consent_state (user_id, personalization) VALUES (uid, true)
    ON CONFLICT (user_id) DO UPDATE SET personalization = true, updated_at = now();
  END IF;
END $$;

-- 5) Visszavonás: atomi; a személyre szabott VK-adatok törlése (más modul és munkáltatói adat érintetlen)
CREATE OR REPLACE FUNCTION public.vk_withdraw_personalization() RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE uid uuid := auth.uid(); n jsonb;
BEGIN
  IF uid IS NULL THEN RAISE EXCEPTION 'not_authenticated' USING ERRCODE = '42501'; END IF;
  -- Sorzár: a párhuzamos írások (FOR SHARE a kapuban) erre várnak, utána elutasítást kapnak.
  INSERT INTO vk_consent_state (user_id, personalization) VALUES (uid, false)
  ON CONFLICT (user_id) DO UPDATE SET personalization = false, updated_at = now();
  INSERT INTO vk_legal_events (user_id, subject_ref, event_type, document_code, document_version)
  VALUES (uid, vk__subject_ref(uid), 'personalization_consent_withdrawn', 'VK-PRIV', vk_current_legal_version('VK-PRIV'));
  WITH d1 AS (DELETE FROM work_preference_documents WHERE user_id = uid RETURNING 1),
       d2 AS (DELETE FROM vk_compatibility_results WHERE user_id = uid RETURNING 1),
       d3 AS (DELETE FROM career_interests WHERE user_id = uid RETURNING 1),
       d4 AS (DELETE FROM user_skills WHERE user_id = uid RETURNING 1),
       d5 AS (DELETE FROM career_profile_dimensions WHERE career_profile_id IN (SELECT id FROM career_profiles WHERE user_id = uid) RETURNING 1),
       d6 AS (DELETE FROM career_profiles WHERE user_id = uid RETURNING 1)
  SELECT jsonb_build_object('documents', (SELECT count(*) FROM d1), 'results', (SELECT count(*) FROM d2),
         'interests', (SELECT count(*) FROM d3), 'skills', (SELECT count(*) FROM d4),
         'dimensions', (SELECT count(*) FROM d5), 'profiles', (SELECT count(*) FROM d6)) INTO n;
  RETURN n;
END $$;

REVOKE ALL ON FUNCTION public.vk_record_legal_event(text), public.vk_withdraw_personalization(),
  public.vk_personalization_ok(uuid), public.vk_karrier_access_ok(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.vk_record_legal_event(text), public.vk_withdraw_personalization(),
  public.vk_personalization_ok(uuid), public.vk_karrier_access_ok(uuid) TO authenticated;
GRANT EXECUTE ON FUNCTION public.vk_current_legal_version(text) TO anon, authenticated;
-- A kapufüggvényeket az anon szerepkör RLS-ellenőrzése is hívja (NULL felhasználóra false-t adnak).
GRANT EXECUTE ON FUNCTION public.vk_personalization_ok(uuid), public.vk_karrier_access_ok(uuid), public.vk_personalization_active(uuid), public.vk__caller_may_ask(uuid) TO anon, authenticated;

-- 6) Fail-closed kapu a személyre szabott táblákon (RESTRICTIVE: a meglévő tulajdonosi policyk mellé)
DO $$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['career_profiles', 'career_profile_dimensions', 'user_skills', 'career_interests',
                           'vk_compatibility_results', 'work_preference_documents'] LOOP
    EXECUTE format('DROP POLICY IF EXISTS vk_personalization_gate ON public.%I', t);
    EXECUTE format('CREATE POLICY vk_personalization_gate ON public.%I AS RESTRICTIVE FOR ALL TO anon, authenticated
                    USING (public.vk_personalization_active(auth.uid())) WITH CHECK (public.vk_personalization_ok(auth.uid()))', t);
  END LOOP;
END $$;

-- 7) Megosztás: 7 napos lejárat, külön hozzájárulás, csak tokennel olvasható
ALTER TABLE public.work_preference_documents ADD COLUMN IF NOT EXISTS share_expires_at timestamptz;
DROP POLICY IF EXISTS "work_pref_doc_shared_read" ON public.work_preference_documents;   -- token nélkül listázható volt

CREATE OR REPLACE FUNCTION public.vk_share_preference_document(p_document_id uuid) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE uid uuid := auth.uid(); tok uuid := gen_random_uuid(); exp timestamptz := now() + interval '7 days';
BEGIN
  IF NOT vk_personalization_ok(uid) THEN RAISE EXCEPTION 'personalization_consent_required' USING ERRCODE = '42501'; END IF;
  UPDATE work_preference_documents SET is_shared = true, share_token = tok, share_expires_at = exp
   WHERE id = p_document_id AND user_id = uid;
  IF NOT FOUND THEN RAISE EXCEPTION 'not_found' USING ERRCODE = 'P0002'; END IF;
  INSERT INTO vk_legal_events (user_id, subject_ref, event_type, document_code, document_version)
  VALUES (uid, vk__subject_ref(uid), 'share_consent_given', 'VK-PRIV', vk_current_legal_version('VK-PRIV'));
  RETURN jsonb_build_object('share_token', tok, 'share_expires_at', exp);
END $$;

CREATE OR REPLACE FUNCTION public.vk_revoke_preference_share(p_document_id uuid) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE uid uuid := auth.uid();
BEGIN
  IF uid IS NULL THEN RAISE EXCEPTION 'not_authenticated' USING ERRCODE = '42501'; END IF;
  UPDATE work_preference_documents SET is_shared = false, share_token = NULL, share_expires_at = NULL
   WHERE id = p_document_id AND user_id = uid;
  INSERT INTO vk_legal_events (user_id, subject_ref, event_type)
  VALUES (uid, vk__subject_ref(uid), 'share_revoked');
END $$;

-- Tokennel olvasás: csak érvényes (nem lejárt) token, a tulajdonos élő hozzájárulása mellett, és csak a
-- megjelenítéshez szükséges oszlopok (a tulajdonos azonosítója és a token nem kerül ki – F6 javítás).
DROP FUNCTION IF EXISTS public.vk_get_shared_preference_document(uuid);
CREATE FUNCTION public.vk_get_shared_preference_document(p_token uuid)
RETURNS TABLE (title_hu text, generated_text_hu text, selected_dimension_codes jsonb, updated_at timestamptz, share_expires_at timestamptz)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public, pg_temp AS $$
  SELECT d.title_hu, d.generated_text_hu, d.selected_dimension_codes, d.updated_at, d.share_expires_at
    FROM work_preference_documents d
   WHERE p_token IS NOT NULL AND d.share_token = p_token AND d.is_shared
     AND d.share_expires_at IS NOT NULL AND d.share_expires_at > now()
     AND vk__personalization_active(d.user_id)
$$;
REVOKE ALL ON FUNCTION public.vk_share_preference_document(uuid), public.vk_revoke_preference_share(uuid),
  public.vk_get_shared_preference_document(uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.vk_share_preference_document(uuid), public.vk_revoke_preference_share(uuid) TO authenticated;
GRANT EXECUTE ON FUNCTION public.vk_get_shared_preference_document(uuid) TO anon, authenticated;

-- 8a) A munkáltatói auditnapló guardja: változatlan append-only, kivéve az ellenőrzött megőrzési törlést
--     (a GUC-ot csak a vk_retention_cleanup állítja; DELETE-jog a kliens-szerepköröknek nincs).
CREATE OR REPLACE FUNCTION public.vk_employer_status_events_guard()
RETURNS trigger LANGUAGE plpgsql SET search_path = public, pg_temp AS $$
BEGIN
  IF TG_OP = 'UPDATE' AND NEW.employer_id IS NULL AND OLD.employer_id IS NOT NULL
     AND (NEW.id, NEW.actor_user_id, NEW.actor_kind, NEW.from_status, NEW.to_status, NEW.reason, NEW.created_at)
         IS NOT DISTINCT FROM (OLD.id, OLD.actor_user_id, OLD.actor_kind, OLD.from_status, OLD.to_status, OLD.reason, OLD.created_at) THEN
    RETURN NEW;
  END IF;
  IF TG_OP = 'DELETE' AND current_setting('vk.retention_cleanup', true) = 'on' THEN RETURN OLD; END IF;
  RAISE EXCEPTION 'vk_employer_status_events is append-only' USING ERRCODE = '42501';
END $$;
REVOKE DELETE, UPDATE, TRUNCATE ON public.vk_employer_status_events FROM PUBLIC, anon, authenticated;

-- 8) Megőrzési cleanup (05: eredmény 90 nap, lejárt lehetőség 90 nap, munkáltatói audit 12 hónap).
--    Csak service_role; alapból dry-run. Az audit-trigger csak ezen a szűk úton enged törlést.
CREATE OR REPLACE FUNCTION public.vk_retention_cleanup(p_dry_run boolean DEFAULT true) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE r jsonb;
BEGIN
  r := jsonb_build_object(
    'compatibility_results_90d', (SELECT count(*) FROM vk_compatibility_results WHERE updated_at < now() - interval '90 days'),
    'expired_opportunities_90d', (SELECT count(*) FROM vk_opportunities WHERE valid_until IS NOT NULL AND valid_until < (now() - interval '90 days')::date),
    'employer_audit_12m', (SELECT count(*) FROM vk_employer_status_events WHERE created_at < now() - interval '12 months'),
    'dry_run', p_dry_run);
  IF NOT p_dry_run THEN
    PERFORM set_config('vk.retention_cleanup', 'on', true);
    DELETE FROM vk_compatibility_results WHERE updated_at < now() - interval '90 days';
    DELETE FROM vk_opportunities WHERE valid_until IS NOT NULL AND valid_until < (now() - interval '90 days')::date;
    DELETE FROM vk_employer_status_events WHERE created_at < now() - interval '12 months';
    PERFORM set_config('vk.retention_cleanup', 'off', true);
  END IF;
  RETURN r;
END $$;
REVOKE ALL ON FUNCTION public.vk_retention_cleanup(boolean) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.vk_retention_cleanup(boolean) TO service_role;


-- >>>>> migrációs napló (F2/F4/F5, névvel; az F1 verzióit az F1 törzs rögzíti)
INSERT INTO supabase_migrations.schema_migrations (version, name) VALUES
  ('20261213000000', 'vedettmunka_legacy_access_lockdown'),
  ('20261214000000', 'vedett_karrier_reference_provenance'),
  ('20261215000000', 'vedett_karrier_legal_consent')
ON CONFLICT (version) DO UPDATE SET name = EXCLUDED.name WHERE supabase_migrations.schema_migrations.name IS NULL;

-- >>>>> supabase/deploy/vk_hmac_key_provision.sql (törzs)
-- Védett Karrier – jogi napló HMAC-kulcsának idempotens létrehozása (adatbázison belül).
-- A kulcs a Vaultban keletkezik (32 bájt véletlen), értéke nem kerül kiolvasásra, naplóba vagy kimenetbe.
-- Meglévő kulcsot NEM ír felül (csak a név létezését vizsgálja). Rotációhoz új verziónév kell (runbook).
DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM vault.secrets WHERE name ~ '^vk_legal_hmac_v[0-9]+$') THEN
    PERFORM vault.create_secret(encode(extensions.gen_random_bytes(32), 'hex'), 'vk_legal_hmac_v1', 'VK jogi napló HMAC v1');
    RAISE NOTICE 'vk_legal_hmac_v1 létrehozva';
  ELSE
    RAISE NOTICE 'HMAC-kulcs már létezik – nincs változás';
  END IF;
END $$;


-- >>>>> beépített utóellenőrzés: bármely eltérés esetén a teljes tranzakció visszagörget
DO $vkpost$
DECLARE v_missing int; v_open int;
BEGIN
  SELECT count(*) INTO v_missing FROM unnest(ARRAY['20261211000000','20261211000050','20261211000060','20261212000000','20261212000100',
    '20261212000200','20261213000000','20261214000000','20261215000000']) x(v)
   WHERE NOT EXISTS (SELECT 1 FROM supabase_migrations.schema_migrations m WHERE m.version = x.v AND coalesce(m.name, '') <> '');
  IF v_missing > 0 THEN RAISE EXCEPTION 'postcheck: % verzió hiányzik vagy név nélküli a migrációs naplóban', v_missing; END IF;
  IF to_regclass('public.vk_employers') IS NULL OR to_regclass('public.vk_settings') IS NULL THEN RAISE EXCEPTION 'postcheck: F1/F5 objektum hiányzik'; END IF;
  EXECUTE 'SELECT count(*) FROM public.vk_settings WHERE enabled' INTO v_open;
  IF v_open > 0 THEN RAISE EXCEPTION 'postcheck: % funkciókapcsoló nyitva – a release zárt kapukkal fut', v_open; END IF;
  IF NOT EXISTS (SELECT 1 FROM vault.secrets WHERE name ~ '^vk_legal_hmac_v[0-9]+$') THEN RAISE EXCEPTION 'postcheck: HMAC-kulcs hiányzik'; END IF;
  IF (SELECT count(*) FROM pg_trigger WHERE tgname = 'trg_vm_employers_status_guard') <> 1 THEN RAISE EXCEPTION 'postcheck: hotfix-trigger hiányzik'; END IF;
END $vkpost$;
COMMIT;
