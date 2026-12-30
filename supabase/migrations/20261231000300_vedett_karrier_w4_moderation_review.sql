-- Védett Karrier – W4 / F35: munkáltatói közzétételi folyamat – moderációs visszaküldés, újrabeküldés, előzmények.
-- ADDITÍV, IDEMPOTENS. Függ: 20261229000400_vedett_karrier_admin_pilot.sql (vk_admin_moderation_holds, vk_admin_audit, is_admin),
-- 20261212000000_vedett_karrier_vk_employers.sql (vk_employers, vk_opportunities.vk_employer_id).
--
-- A meglévő utólagos moderációs modell (F20: admin zárolás indoklással → a nyilvános elem piszkozatba kerül, a zárolás alatt
-- nem tehető közzé) nem változik. Új elemek:
--   • vk_opportunities.first_published_at – a „piszkozat” és a „szüneteltetett” (korábban már közzétett) állapot megkülönböztetése;
--     csak trigger írja, a kliens nem állíthatja (az első közzétételkor rögzül, utána változatlan).
--   • vk_moderation_review_requests – a munkáltató a visszaküldött (zárolt) elemét javítás után újra moderációra küldi
--     („moderációra vár”). Csak SECURITY DEFINER függvény írja (tulajdonos + jóváhagyott munkáltató + létező zárolás).
--   • vk_moderation_events – a munkáltató és az admin által látható moderációs előzmény (zárolás, újrabeküldés, visszaküldés,
--     feloldás); az admin személye NEM kerül bele (csak a szerep). Csak trigger/függvény írja (append-only).
--   • vk_admin_moderation_return – admin: visszaküldés javításra új indoklással (a függő újrabeküldés lezárul).
--   • vk_admin_opportunity_review_page – szerveroldali szűrés + lapozás (legfeljebb 100 sor/oldal) a mobil adminnézethez.
-- Nem módosul: Védett Család, Védett Útvonal, Tenyésztojás, Védett Helyek; a vk_settings kapuk; a közös profiles tábla.

-- ─── 1. első közzététel időpontja ──────────────────────────────────────────────
ALTER TABLE public.vk_opportunities ADD COLUMN IF NOT EXISTS first_published_at timestamptz;

CREATE OR REPLACE FUNCTION public.vk_opportunity_first_published()
RETURNS trigger LANGUAGE plpgsql SET search_path = public, pg_temp AS $$
BEGIN
  IF TG_OP = 'UPDATE' AND OLD.first_published_at IS NOT NULL THEN
    NEW.first_published_at := OLD.first_published_at;          -- egyszer rögzül, utána nem írható
  ELSIF NEW.status = 'active' THEN
    NEW.first_published_at := coalesce(CASE WHEN TG_OP = 'UPDATE' THEN OLD.first_published_at END, now());
  ELSE
    NEW.first_published_at := NULL;                              -- kliens nem állíthat be hamis közzétételi időt
  END IF;
  RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION public.vk_opportunity_first_published() FROM PUBLIC, anon, authenticated;
DROP TRIGGER IF EXISTS trg_vk_opportunities_first_published ON public.vk_opportunities;
CREATE TRIGGER trg_vk_opportunities_first_published BEFORE INSERT OR UPDATE ON public.vk_opportunities
  FOR EACH ROW EXECUTE FUNCTION public.vk_opportunity_first_published();

-- visszamenőleg: a jelenleg aktív lehetőség biztosan közzétett (a korábbi, nem aktív sorokról nem tudjuk – ismeretlen marad: NULL)
UPDATE public.vk_opportunities SET first_published_at = coalesce(updated_at, created_at, now())
 WHERE status = 'active' AND first_published_at IS NULL;

-- ─── 2. újrabeküldési kérelmek ─────────────────────────────────────────────────
CREATE TABLE IF NOT EXISTS public.vk_moderation_review_requests (
  target_kind  text        NOT NULL CHECK (target_kind IN ('job_role', 'opportunity')),
  target_id    uuid        NOT NULL,
  note         text        CHECK (note IS NULL OR length(note) <= 500),
  requested_by uuid        REFERENCES auth.users(id) ON DELETE SET NULL,
  requested_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (target_kind, target_id)
);
ALTER TABLE public.vk_moderation_review_requests ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.vk_moderation_review_requests FROM PUBLIC, anon, authenticated;
GRANT SELECT ON public.vk_moderation_review_requests TO authenticated;
DROP POLICY IF EXISTS vk_mod_review_admin_read ON public.vk_moderation_review_requests;
CREATE POLICY vk_mod_review_admin_read ON public.vk_moderation_review_requests FOR SELECT TO authenticated USING (public.is_admin());
DROP POLICY IF EXISTS vk_mod_review_owner_read ON public.vk_moderation_review_requests;
CREATE POLICY vk_mod_review_owner_read ON public.vk_moderation_review_requests FOR SELECT TO authenticated USING (
  (target_kind = 'job_role' AND target_id IN (SELECT jr.id FROM public.vk_job_roles jr JOIN public.vk_employers e ON e.id = jr.vk_employer_id WHERE e.owner_user_id = (SELECT auth.uid())))
  OR (target_kind = 'opportunity' AND target_id IN (SELECT o.id FROM public.vk_opportunities o JOIN public.vk_employers e ON e.id = o.vk_employer_id WHERE e.owner_user_id = (SELECT auth.uid()))));

-- ─── 3. moderációs előzmények (append-only) ────────────────────────────────────
CREATE TABLE IF NOT EXISTS public.vk_moderation_events (
  id          bigint      GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  target_kind text        NOT NULL CHECK (target_kind IN ('job_role', 'opportunity')),
  target_id   uuid        NOT NULL,
  event       text        NOT NULL CHECK (event IN ('hold', 'review_requested', 'returned', 'released')),
  actor_role  text        NOT NULL CHECK (actor_role IN ('admin', 'employer', 'system')),
  reason      text        CHECK (reason IS NULL OR length(reason) <= 1000),
  created_at  timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS vk_moderation_events_target_idx ON public.vk_moderation_events (target_kind, target_id, created_at DESC);
ALTER TABLE public.vk_moderation_events ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.vk_moderation_events FROM PUBLIC, anon, authenticated;
GRANT SELECT ON public.vk_moderation_events TO authenticated;
DROP POLICY IF EXISTS vk_mod_events_admin_read ON public.vk_moderation_events;
CREATE POLICY vk_mod_events_admin_read ON public.vk_moderation_events FOR SELECT TO authenticated USING (public.is_admin());
DROP POLICY IF EXISTS vk_mod_events_owner_read ON public.vk_moderation_events;
CREATE POLICY vk_mod_events_owner_read ON public.vk_moderation_events FOR SELECT TO authenticated USING (
  (target_kind = 'job_role' AND target_id IN (SELECT jr.id FROM public.vk_job_roles jr JOIN public.vk_employers e ON e.id = jr.vk_employer_id WHERE e.owner_user_id = (SELECT auth.uid())))
  OR (target_kind = 'opportunity' AND target_id IN (SELECT o.id FROM public.vk_opportunities o JOIN public.vk_employers e ON e.id = o.vk_employer_id WHERE e.owner_user_id = (SELECT auth.uid()))));

CREATE OR REPLACE FUNCTION public.vk_moderation_events_append_only()
RETURNS trigger LANGUAGE plpgsql SET search_path = public, pg_temp AS $$
BEGIN RAISE EXCEPTION 'vk_moderation_events: az előzmény append-only' USING ERRCODE = '42501'; END $$;
REVOKE ALL ON FUNCTION public.vk_moderation_events_append_only() FROM PUBLIC, anon, authenticated;
DROP TRIGGER IF EXISTS trg_vk_moderation_events_append_only ON public.vk_moderation_events;
CREATE TRIGGER trg_vk_moderation_events_append_only BEFORE UPDATE ON public.vk_moderation_events
  FOR EACH ROW EXECUTE FUNCTION public.vk_moderation_events_append_only();

-- zárolás → előzmény; feloldás → a függő újrabeküldés is lezárul
CREATE OR REPLACE FUNCTION public.vk_moderation_hold_events()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
BEGIN
  IF TG_OP = 'INSERT' THEN
    INSERT INTO vk_moderation_events (target_kind, target_id, event, actor_role, reason) VALUES (NEW.target_kind, NEW.target_id, 'hold', 'admin', NEW.reason);
    RETURN NEW;
  ELSIF TG_OP = 'UPDATE' THEN
    IF NEW.reason IS DISTINCT FROM OLD.reason THEN
      INSERT INTO vk_moderation_events (target_kind, target_id, event, actor_role, reason) VALUES (NEW.target_kind, NEW.target_id, 'returned', 'admin', NEW.reason);
    END IF;
    RETURN NEW;
  END IF;
  DELETE FROM vk_moderation_review_requests WHERE target_kind = OLD.target_kind AND target_id = OLD.target_id;
  INSERT INTO vk_moderation_events (target_kind, target_id, event, actor_role) VALUES (OLD.target_kind, OLD.target_id, 'released', 'admin');
  RETURN OLD;
END $$;
REVOKE ALL ON FUNCTION public.vk_moderation_hold_events() FROM PUBLIC, anon, authenticated;
DROP TRIGGER IF EXISTS trg_vk_moderation_hold_events ON public.vk_admin_moderation_holds;
CREATE TRIGGER trg_vk_moderation_hold_events AFTER INSERT OR UPDATE OR DELETE ON public.vk_admin_moderation_holds
  FOR EACH ROW EXECUTE FUNCTION public.vk_moderation_hold_events();

-- törölt munkakör / lehetőség: a hozzá tartozó kérelem és előzmény is törlődik (adattakarékosság, megőrzési futás)
CREATE OR REPLACE FUNCTION public.vk_moderation_target_cleanup()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE k text := CASE WHEN TG_TABLE_NAME = 'vk_job_roles' THEN 'job_role' ELSE 'opportunity' END;
BEGIN
  DELETE FROM vk_moderation_review_requests WHERE target_kind = k AND target_id = OLD.id;
  DELETE FROM vk_moderation_events WHERE target_kind = k AND target_id = OLD.id;
  RETURN OLD;
END $$;
REVOKE ALL ON FUNCTION public.vk_moderation_target_cleanup() FROM PUBLIC, anon, authenticated;
DROP TRIGGER IF EXISTS trg_vk_job_roles_moderation_cleanup ON public.vk_job_roles;
CREATE TRIGGER trg_vk_job_roles_moderation_cleanup AFTER DELETE ON public.vk_job_roles
  FOR EACH ROW EXECUTE FUNCTION public.vk_moderation_target_cleanup();
DROP TRIGGER IF EXISTS trg_vk_opportunities_moderation_cleanup ON public.vk_opportunities;
CREATE TRIGGER trg_vk_opportunities_moderation_cleanup AFTER DELETE ON public.vk_opportunities
  FOR EACH ROW EXECUTE FUNCTION public.vk_moderation_target_cleanup();

-- ─── 4. munkáltató: újrabeküldés moderációra ───────────────────────────────────
CREATE OR REPLACE FUNCTION public.vk_employer_request_moderation_review(p_kind text, p_target uuid, p_note text DEFAULT NULL)
RETURNS boolean LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE emp uuid; st text; n int; note text := nullif(btrim(coalesce(p_note, '')), '');
BEGIN
  IF auth.uid() IS NULL THEN RAISE EXCEPTION 'vk_moderation_review: not_authenticated' USING ERRCODE = '42501'; END IF;
  IF p_kind NOT IN ('job_role', 'opportunity') THEN RAISE EXCEPTION 'vk_moderation_review: invalid_kind' USING ERRCODE = 'P0001'; END IF;
  IF note IS NOT NULL AND length(note) > 500 THEN RAISE EXCEPTION 'vk_moderation_review: note_too_long' USING ERRCODE = 'P0001'; END IF;
  IF p_kind = 'job_role' THEN
    SELECT jr.vk_employer_id, jr.status INTO emp, st FROM vk_job_roles jr WHERE jr.id = p_target FOR UPDATE;
  ELSE
    SELECT o.vk_employer_id, o.status INTO emp, st FROM vk_opportunities o WHERE o.id = p_target FOR UPDATE;
  END IF;
  -- nem létező és idegen elem ugyanazt a hibát adja (nem szivárogtat létezést)
  IF emp IS NULL OR NOT EXISTS (SELECT 1 FROM vk_employers e WHERE e.id = emp AND e.owner_user_id = auth.uid() AND e.status = 'approved') THEN
    RAISE EXCEPTION 'vk_moderation_review: not_owner' USING ERRCODE = '42501';
  END IF;
  IF st IN ('archived', 'closed') THEN RAISE EXCEPTION 'vk_moderation_review: archived' USING ERRCODE = 'P0001'; END IF;
  IF NOT EXISTS (SELECT 1 FROM vk_admin_moderation_holds h WHERE h.target_kind = p_kind AND h.target_id = p_target) THEN
    RAISE EXCEPTION 'vk_moderation_review: not_held' USING ERRCODE = 'P0001';
  END IF;
  INSERT INTO vk_moderation_review_requests (target_kind, target_id, note, requested_by) VALUES (p_kind, p_target, note, auth.uid())
  ON CONFLICT (target_kind, target_id) DO NOTHING;
  GET DIAGNOSTICS n = ROW_COUNT;
  IF n = 0 THEN RETURN false; END IF;
  INSERT INTO vk_moderation_events (target_kind, target_id, event, actor_role, reason) VALUES (p_kind, p_target, 'review_requested', 'employer', note);
  PERFORM vk_admin_audit('moderation.review_requested', p_kind, p_target::text, jsonb_build_object('has_note', note IS NOT NULL));
  RETURN true;
END $$;

-- ─── 5. admin: visszaküldés javításra (új indoklás) ────────────────────────────
CREATE OR REPLACE FUNCTION public.vk_admin_moderation_return(p_kind text, p_target uuid, p_reason text)
RETURNS boolean LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE n int;
BEGIN
  IF NOT is_admin() THEN RAISE EXCEPTION 'vk_moderation: csak admin' USING ERRCODE = '42501'; END IF;
  IF p_kind NOT IN ('job_role', 'opportunity') THEN RAISE EXCEPTION 'vk_moderation: ismeretlen elemtípus' USING ERRCODE = 'P0001'; END IF;
  IF p_reason IS NULL OR length(btrim(p_reason)) < 10 THEN RAISE EXCEPTION 'vk_moderation: legalább 10 karakteres indoklás szükséges' USING ERRCODE = 'P0001'; END IF;
  IF length(btrim(p_reason)) > 1000 THEN RAISE EXCEPTION 'vk_moderation: az indoklás túl hosszú' USING ERRCODE = 'P0001'; END IF;
  UPDATE vk_admin_moderation_holds SET reason = btrim(p_reason), created_by = auth.uid(), created_at = now()
   WHERE target_kind = p_kind AND target_id = p_target;
  GET DIAGNOSTICS n = ROW_COUNT;
  IF n = 0 THEN RAISE EXCEPTION 'vk_moderation: az elem nincs zárolva' USING ERRCODE = 'P0001'; END IF;
  DELETE FROM vk_moderation_review_requests WHERE target_kind = p_kind AND target_id = p_target;
  PERFORM vk_admin_audit('moderation.return', p_kind, p_target::text, jsonb_build_object('reason', btrim(p_reason)));
  RETURN true;
END $$;

-- ─── 6. admin: lapozott, szerveroldalon szűrt lehetőség-moderálási nézet ───────
-- p_filter: 'moderalando' (aktív vagy zárolt – alapértelmezés), 'varakozo' (újrabeküldve, moderációra vár), 'mind'
CREATE OR REPLACE FUNCTION public.vk_admin_opportunity_review_page(p_filter text DEFAULT 'moderalando', p_limit int DEFAULT 25, p_offset int DEFAULT 0)
RETURNS TABLE (id uuid, title text, status text, employer_name text, employer_status text, job_role_status text, description_hu text, requirements_hu text,
  application_method text, valid_from date, valid_until date, created_at timestamptz, updated_at timestamptz, hold_reason text, job_role_held boolean,
  review_requested_at timestamptz, review_note text, total_count bigint)
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public, pg_temp AS $$
BEGIN
  IF NOT is_admin() THEN RAISE EXCEPTION 'vk_admin: csak admin' USING ERRCODE = '42501'; END IF;
  RETURN QUERY
  WITH base AS (
    SELECT o.id, coalesce(o.title_override_hu, jr.title_hu) AS title, o.status, e.organization_name, e.status AS est, jr.status AS jst,
      o.description_hu, o.requirements_hu, o.application_method, o.valid_from, o.valid_until, o.created_at, o.updated_at,
      h.reason AS hold_reason,
      EXISTS (SELECT 1 FROM vk_admin_moderation_holds hj WHERE hj.target_kind = 'job_role' AND hj.target_id = o.job_role_id) AS job_role_held,
      rr.requested_at, rr.note
    FROM vk_opportunities o
    JOIN vk_employers e ON e.id = o.vk_employer_id
    JOIN vk_job_roles jr ON jr.id = o.job_role_id
    LEFT JOIN vk_admin_moderation_holds h ON h.target_kind = 'opportunity' AND h.target_id = o.id
    LEFT JOIN vk_moderation_review_requests rr ON rr.target_kind = 'opportunity' AND rr.target_id = o.id
    WHERE o.legacy_archived_at IS NULL
      AND CASE coalesce(p_filter, 'moderalando')
            WHEN 'mind' THEN true
            WHEN 'varakozo' THEN rr.requested_at IS NOT NULL
            ELSE (o.status = 'active' OR h.reason IS NOT NULL)
          END
  )
  SELECT b.id, b.title, b.status, b.organization_name, b.est, b.jst, b.description_hu, b.requirements_hu, b.application_method, b.valid_from, b.valid_until,
    b.created_at, b.updated_at, b.hold_reason, b.job_role_held, b.requested_at, b.note, count(*) OVER ()
  FROM base b
  ORDER BY (b.requested_at IS NOT NULL) DESC, (b.status = 'active') DESC, b.updated_at DESC, b.id
  LIMIT least(greatest(coalesce(p_limit, 25), 1), 100) OFFSET greatest(coalesce(p_offset, 0), 0);
END $$;

-- ─── 7. jogok ───────────────────────────────────────────────────────────────────
REVOKE ALL ON FUNCTION public.vk_employer_request_moderation_review(text, uuid, text) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.vk_admin_moderation_return(text, uuid, text) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.vk_admin_opportunity_review_page(text, int, int) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.vk_employer_request_moderation_review(text, uuid, text) TO authenticated;
GRANT EXECUTE ON FUNCTION public.vk_admin_moderation_return(text, uuid, text) TO authenticated;
GRANT EXECUTE ON FUNCTION public.vk_admin_opportunity_review_page(text, int, int) TO authenticated;
REVOKE TRUNCATE ON public.vk_moderation_review_requests FROM anon, authenticated;
REVOKE TRUNCATE ON public.vk_moderation_events FROM anon, authenticated;
